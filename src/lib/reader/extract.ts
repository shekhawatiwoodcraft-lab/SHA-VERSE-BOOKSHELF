/**
 * PDF → reflowable book extractor.
 *
 * Runs incrementally (page by page) so the reader can start showing content
 * immediately while the rest of the book is still being processed. Heavy
 * parsing happens inside the pdf.js worker thread; grouping heuristics run
 * progressively with UI yields so the interface remains responsive.
 */
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type {
  Block,
  ExtractionQualityReport,
  ImageBlock,
  PageClassificationSummary,
  ParagraphBlock,
  ReflowBook,
  ReflowBookMeta,
} from "./types";

import { FLOW_ALGORITHM_VERSION, REFLOW_MODEL_VERSION } from "./types";
import {
  assessPageText,
  filterAndAssessOcrParagraphs,
  isBoilerplate,
  isComplexScriptText,
  isGarbageLine,
} from "./quality";
import { normalizeReaderText } from "./sanitize";
import { verifyAndRepairBookIntegrity } from "./integrity";
import {
  getAlternateOcrLanguages,
  inferBookOcrLanguage,
  isMostlyBlankPageRgba,
  shouldSkipExtractedPageImage,
  shouldYieldToUi,
} from "./extractHeuristics";
import {
  buildLines,
  countDirectionalChars,
  dedupeRawItems,
  filterRunningEdges,
  isCrossPageContinuation,
  isPredominantlyRtl,
  linesToBlocks,
  mergeParagraphContinuation,
  normalizeEdgePattern,
  orderColumns,
  resolveDirectionFromCounts,
  type EdgeFilterStats,
  type GroupContext,
  type Line,
  type RawTextItem,
} from "./layoutEngine";
import type { OcrWorker } from "./ocr";
import {
  acquirePdfSession,
  getSessionPdfMetadata,
  getSessionPdfOutline,
  type PdfMetadataInfo,
  type PdfOutlineNode,
} from "./pdfSession";
import {
  bboxArea,
  computeAdaptivePageRenderScale,
  computeImageResourceFingerprint,
  computeVisualRegionClip,
  dedupeOcrTextAgainstPageText,
  detectVectorGraphicClusters,
  interleaveVisualBlocksWithText,
  isCtmRotatedOrFlipped,
  linkCaptionsToVisuals,
  mergeVisualCandidates,
  transformUnitSquareToBbox,
  type PdfBbox,
  type VectorGraphicOpBox,
  type VisualRegionCandidate,
} from "./visualPreservation";

export {
  buildLines,
  dedupeRawItems,
  filterRunningEdges,
  linesToBlocks,
  normalizeEdgePattern,
  orderColumns,
  type Line,
  type RawTextItem,
};

if (typeof window !== "undefined") {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

export interface ExtractProgress {
  page: number;
  totalPages: number;
  /** Blocks produced for this page (already appended to `book.blocks`). */
  book: ReflowBook;
  done: boolean;
  ocrUsed: boolean;
}

export { shouldYieldToUi };

const yieldToUi = () =>
  new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });

function isFlatUniformImage(data: Uint8ClampedArray): boolean {
  if (data.length < 16) return true;
  const sampleStep = Math.max(4, Math.floor(data.length / 400) * 4);
  const r0 = data[0];
  const g0 = data[1];
  const b0 = data[2];
  let diff = 0;
  let count = 0;
  for (let i = 0; i < data.length - 3; i += sampleStep) {
    diff += Math.abs(data[i] - r0) + Math.abs(data[i + 1] - g0) + Math.abs(data[i + 2] - b0);
    count++;
  }
  return count > 0 && diff / count < 4;
}

function detectScriptProfile(samples: string[]): string {
  const joined = samples.join(" ");
  const hasDevanagari = /[\u0900-\u097F]/.test(joined);
  const hasRtl = /[\u0600-\u06FF\u0590-\u05FF]/.test(joined);
  const hasLatin = /[A-Za-z]/.test(joined);
  if (hasDevanagari && hasLatin) return "hi-en";
  if (hasDevanagari) return "hi";
  if (hasRtl && hasLatin) return "rtl-en";
  if (hasRtl) return "rtl";
  return "en";
}

function multiplyCtm(m: number[], a: number[]): number[] {
  return [
    m[0] * a[0] + m[2] * a[1],
    m[1] * a[0] + m[3] * a[1],
    m[0] * a[2] + m[2] * a[3],
    m[1] * a[2] + m[3] * a[3],
    m[0] * a[4] + m[2] * a[5] + m[4],
    m[1] * a[4] + m[3] * a[5] + m[5],
  ];
}

async function sampleBookTexts(pdf: pdfjsLib.PDFDocumentProxy, initialSamples: string[]): Promise<string[]> {
  const samples = [...initialSamples];
  const total = pdf.numPages;
  const candidatePages = Array.from(
    new Set([
      1,
      2,
      Math.min(total, 5),
      Math.min(total, 10),
      Math.min(total, Math.max(1, Math.floor(total * 0.15))),
      Math.min(total, Math.max(1, Math.floor(total * 0.4))),
    ]),
  ).filter((p) => p >= 1 && p <= total);

  for (const pNum of candidatePages) {
    try {
      const p = await pdf.getPage(pNum);
      const tc = await p.getTextContent();
      const txt = (tc.items as Array<{ str?: unknown }>)
        .map((it) => (typeof it?.str === "string" ? it.str : ""))
        .join(" ")
        .trim();
      if (txt) samples.push(txt.slice(0, 600));
      p.cleanup();
    } catch {
      /* ignore sample read errors */
    }
  }
  return samples;
}

interface PdfPageImageObj {
  width?: number;
  height?: number;
  kind?: number;
  bitmap?: ImageBitmap;
  data?: Uint8ClampedArray | Uint8Array;
}

function detectPageOpSignals(
  ops: Awaited<ReturnType<pdfjsLib.PDFPageProxy["getOperatorList"]>> | null,
): { hasInvisibleOcrText: boolean; hasImageOps: boolean; hasVectorOps: boolean } {
  if (!ops) return { hasInvisibleOcrText: false, hasImageOps: false, hasVectorOps: false };
  const OPS = pdfjsLib.OPS as Record<string, number>;
  const imageOps = [
    OPS.paintImageXObject,
    OPS.paintJpegXObject,
    OPS.paintInlineImageXObject,
    OPS.paintImageXObjectRepeat,
    OPS.paintImageMaskXObject,
  ].filter((op) => typeof op === "number");
  const textShowOps = [
    OPS.showText,
    OPS.showSpacedText,
    OPS.nextLineShowText,
    OPS.nextLineSetSpacingShowText,
  ].filter((op) => typeof op === "number");
  const vectorOps = [
    OPS.constructPath,
    OPS.stroke,
    OPS.fill,
    OPS.eoFill,
    OPS.fillStroke,
    OPS.eoFillStroke,
  ].filter((op) => typeof op === "number");

  let textMode = 0;
  let hasInvisibleOcrText = false;
  let hasImageOps = false;
  let hasVectorOps = false;
  const stack: number[] = [];

  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i];
    const args = ops.argsArray[i];
    if (fn === OPS.save) {
      stack.push(textMode);
    } else if (fn === OPS.restore) {
      if (stack.length > 0) textMode = stack.pop()!;
    } else if (fn === OPS.setTextRenderingMode && Array.isArray(args)) {
      textMode = Number(args[0] ?? 0);
    } else if (textShowOps.includes(fn)) {
      if (textMode === 3) hasInvisibleOcrText = true;
    } else if (imageOps.includes(fn)) {
      hasImageOps = true;
    } else if (vectorOps.includes(fn)) {
      hasVectorOps = true;
    }
    if (hasInvisibleOcrText && hasImageOps && hasVectorOps) break;
  }
  return { hasInvisibleOcrText, hasImageOps, hasVectorOps };
}

function transformPoint(ctm: readonly number[], x: number, y: number): [number, number] {
  return [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
}

function computeConstructPathBbox(
  pathOps: unknown,
  pathCoords: unknown,
  ctm: readonly number[],
): { bbox: PdfBbox; segmentCount: number } | null {
  if (!Array.isArray(pathOps) || !Array.isArray(pathCoords) || !pathCoords.length) return null;
  const OPS = pdfjsLib.OPS as Record<string, number>;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let ci = 0;
  let segmentCount = 0;

  const addPt = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const [tx, ty] = transformPoint(ctm, x, y);
    if (tx < minX) minX = tx;
    if (ty < minY) minY = ty;
    if (tx > maxX) maxX = tx;
    if (ty > maxY) maxY = ty;
  };

  for (let i = 0; i < pathOps.length; i++) {
    const op = pathOps[i];
    if (op === OPS.moveTo || op === OPS.lineTo) {
      addPt(Number(pathCoords[ci++]), Number(pathCoords[ci++]));
      segmentCount += 1;
    } else if (op === OPS.curveTo) {
      addPt(Number(pathCoords[ci++]), Number(pathCoords[ci++]));
      addPt(Number(pathCoords[ci++]), Number(pathCoords[ci++]));
      addPt(Number(pathCoords[ci++]), Number(pathCoords[ci++]));
      segmentCount += 1;
    } else if (op === OPS.curveTo2 || op === OPS.curveTo3) {
      addPt(Number(pathCoords[ci++]), Number(pathCoords[ci++]));
      addPt(Number(pathCoords[ci++]), Number(pathCoords[ci++]));
      segmentCount += 1;
    } else if (op === OPS.rectangle) {
      const rx = Number(pathCoords[ci++]);
      const ry = Number(pathCoords[ci++]);
      const rw = Number(pathCoords[ci++]);
      const rh = Number(pathCoords[ci++]);
      addPt(rx, ry);
      addPt(rx + rw, ry);
      addPt(rx, ry + rh);
      addPt(rx + rw, ry + rh);
      segmentCount += 1;
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return {
    bbox: [minX, minY, Math.max(0, maxX - minX), Math.max(0, maxY - minY)],
    segmentCount,
  };
}

function drawPdfImageObjToCanvas(img: PdfPageImageObj): {
  canvas: HTMLCanvasElement;
  rgba: Uint8ClampedArray | null;
} | null {
  if (!img.width || !img.height || img.width <= 0 || img.height <= 0) return null;
  const w = img.width;
  const h = img.height;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx2d = canvas.getContext("2d");
  if (!ctx2d) return null;

  if (img.bitmap) {
    ctx2d.drawImage(img.bitmap, 0, 0);
    return { canvas, rgba: null };
  }
  if (!img.data) return null;

  const imageData = ctx2d.createImageData(w, h);
  const src = img.data;
  const dst = imageData.data;
  const pixels = w * h;

  if (src.length === pixels * 4) {
    dst.set(src);
  } else if (src.length === pixels * 3) {
    for (let p = 0, q = 0; p < src.length; p += 3, q += 4) {
      dst[q] = src[p];
      dst[q + 1] = src[p + 1];
      dst[q + 2] = src[p + 2];
      dst[q + 3] = 255;
    }
  } else if (src.length === pixels) {
    // 8-bit grayscale raster
    for (let p = 0, q = 0; p < pixels; p += 1, q += 4) {
      const v = src[p];
      dst[q] = v;
      dst[q + 1] = v;
      dst[q + 2] = v;
      dst[q + 3] = 255;
    }
  } else if (img.kind === 1 && src.length >= Math.ceil((w * h) / 8)) {
    // 1-bit monochrome mask/scan (MSB first per PDF spec)
    const rowBytes = Math.ceil(w / 8);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const byteIdx = y * rowBytes + (x >> 3);
        const bit = (src[byteIdx] >> (7 - (x & 7))) & 1;
        const v = bit ? 255 : 0;
        const q = (y * w + x) * 4;
        dst[q] = v;
        dst[q + 1] = v;
        dst[q + 2] = v;
        dst[q + 3] = 255;
      }
    }
  } else {
    return null;
  }

  if (isFlatUniformImage(dst)) return null;
  ctx2d.putImageData(imageData, 0, 0);
  return { canvas, rgba: dst };
}

/**
 * Extracts safe plain-text PDF annotations (comments, sticky notes, popup notes).
 * Strips control chars and ignores actions/scripts.
 */
async function extractPageAnnotations(
  page: pdfjsLib.PDFPageProxy,
  pageNumber: number,
  nextId: () => string,
): Promise<Block[]> {
  const out: Block[] = [];
  try {
    const annots = await page.getAnnotations({ intent: "display" });
    if (!Array.isArray(annots) || !annots.length) return out;
    const seen = new Set<string>();
    for (const raw of annots) {
      const a = raw as {
        subtype?: string;
        contents?: string;
        contentsObj?: { str?: string };
        title?: string;
        rect?: number[];
      };
      if (!a || (a.subtype !== "Text" && a.subtype !== "FreeText" && a.subtype !== "Highlight" && a.subtype !== "Popup")) {
        continue;
      }
      const txt = normalizeReaderText(String(a.contentsObj?.str ?? a.contents ?? "")).trim();
      if (!txt || txt.length < 3 || seen.has(txt)) continue;
      seen.add(txt);
      const rect = Array.isArray(a.rect) && a.rect.length === 4 ? a.rect : undefined;
      const bbox: PdfBbox | undefined = rect
        ? [
            Math.min(rect[0], rect[2]),
            Math.min(rect[1], rect[3]),
            Math.max(1, Math.abs(rect[2] - rect[0])),
            Math.max(1, Math.abs(rect[3] - rect[1])),
          ]
        : undefined;
      const prefix = a.title ? `${normalizeReaderText(a.title)}: ` : "Note: ";
      const fullText = `${prefix}${txt}`;
      out.push({
        id: nextId(),
        page: pageNumber,
        type: "paragraph",
        text: fullText,
        dir: isPredominantlyRtl(fullText) ? "rtl" : "ltr",
        small: true,
        subtype: "footnote",
        bbox,
        confidence: 1,
        sourceType: "digital",
        ocrEngine: "pdfjs-annotation",
      });
    }
  } catch {
    /* annotations are optional */
  }
  return out;
}

interface SharedBlobAsset {
  blob: Blob;
  width: number;
  height: number;
}

async function extractPageVisuals(
  page: pdfjsLib.PDFPageProxy,
  pageNumber: number,
  nextId: () => string,
  pageWidth: number,
  pageHeight: number,
  hasUsableText: boolean,
  preloadedOps: Awaited<ReturnType<pdfjsLib.PDFPageProxy["getOperatorList"]>> | null,
  sharedAssetCache: Map<string, SharedBlobAsset>,
): Promise<ImageBlock[]> {
  const blocks: ImageBlock[] = [];
  if (typeof document === "undefined") return blocks;
  try {
    const ops = preloadedOps ?? (await page.getOperatorList());
    const OPS = pdfjsLib.OPS as Record<string, number>;
    const textShowOps = [
      OPS.showText,
      OPS.showSpacedText,
      OPS.nextLineShowText,
      OPS.nextLineSetSpacingShowText,
    ].filter((op) => typeof op === "number");
    const vectorPaintOps = new Set(
      [
        OPS.stroke,
        OPS.closeStroke,
        OPS.fill,
        OPS.eoFill,
        OPS.fillStroke,
        OPS.closeFillStroke,
        OPS.eoFillStroke,
        OPS.closeEOFillStroke,
      ].filter((op) => typeof op === "number"),
    );

    interface GraphicsState {
      ctm: number[];
      textMode: number;
      hasClip: boolean;
    }

    let state: GraphicsState = { ctm: [1, 0, 0, 1, 0, 0], textMode: 0, hasClip: false };
    const stack: GraphicsState[] = [];
    let hasInvisibleOcrText = false;
    let pendingPath: { bbox: PdfBbox; segmentCount: number } | null = null;
    let nextClipPending = false;

    const candidates: VisualRegionCandidate[] = [];
    const vectorOps: VectorGraphicOpBox[] = [];

    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i];

      if (fn === OPS.save) {
        stack.push({ ctm: [...state.ctm], textMode: state.textMode, hasClip: state.hasClip });
      } else if (fn === OPS.restore) {
        const prev = stack.pop();
        if (prev) state = prev;
        pendingPath = null;
        nextClipPending = false;
      } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        state.ctm = multiplyCtm(state.ctm, args.slice(0, 6).map(Number));
      } else if (fn === OPS.paintFormXObjectBegin && Array.isArray(args)) {
        stack.push({ ctm: [...state.ctm], textMode: state.textMode, hasClip: state.hasClip });
        if (Array.isArray(args[0]) && args[0].length >= 6) {
          state.ctm = multiplyCtm(state.ctm, args[0].slice(0, 6).map(Number));
        }
      } else if (fn === OPS.paintFormXObjectEnd) {
        const prev = stack.pop();
        if (prev) state = prev;
      } else if (fn === OPS.clip || fn === OPS.eoClip) {
        nextClipPending = true;
      } else if (fn === OPS.endPath) {
        if (nextClipPending) {
          state.hasClip = true;
          nextClipPending = false;
        }
        pendingPath = null;
      } else if (fn === OPS.setTextRenderingMode && Array.isArray(args)) {
        state.textMode = Number(args[0] ?? 0);
      } else if (textShowOps.includes(fn)) {
        if (state.textMode === 3) hasInvisibleOcrText = true;
      } else if (fn === OPS.constructPath && Array.isArray(args)) {
        pendingPath = computeConstructPathBbox(args[0], args[1], state.ctm);
      } else if (vectorPaintOps.has(fn)) {
        if (pendingPath) {
          const isFilled =
            fn === OPS.fill ||
            fn === OPS.eoFill ||
            fn === OPS.fillStroke ||
            fn === OPS.closeFillStroke ||
            fn === OPS.eoFillStroke ||
            fn === OPS.closeEOFillStroke;
          vectorOps.push({
            bbox: pendingPath.bbox,
            segmentCount: pendingPath.segmentCount,
            filled: isFilled,
          });
          pendingPath = null;
        }
      } else if (fn === OPS.paintImageXObject || fn === OPS.paintJpegXObject) {
        const name = args?.[0];
        if (typeof name === "string") {
          const bbox = transformUnitSquareToBbox(state.ctm);
          const rotatedOrFlipped = isCtmRotatedOrFlipped(state.ctm);
          candidates.push({
            id: `xobj-${i}`,
            source: "raster-xobject",
            name,
            bbox,
            needsRegionRender: rotatedOrFlipped || state.hasClip,
            visualKind: "image",
          });
        }
      } else if (fn === OPS.paintInlineImageXObject && args?.[0]) {
        const inlineObj = args[0] as PdfPageImageObj;
        const bbox = transformUnitSquareToBbox(state.ctm);
        const rotatedOrFlipped = isCtmRotatedOrFlipped(state.ctm);
        candidates.push({
          id: `inline-${i}`,
          source: "inline-image",
          bbox,
          needsRegionRender: rotatedOrFlipped || state.hasClip,
          visualKind: "image",
          rawWidth: inlineObj.width,
          rawHeight: inlineObj.height,
          inlineData: inlineObj,
        });
      } else if (fn === OPS.paintImageMaskXObject) {
        const bbox = transformUnitSquareToBbox(state.ctm);
        if (bbox[2] >= 48 && bbox[3] >= 48) {
          candidates.push({
            id: `mask-${i}`,
            source: "image-mask",
            bbox,
            needsRegionRender: true,
            visualKind: "figure",
          });
        }
      } else if (fn === OPS.paintImageXObjectRepeat && Array.isArray(args)) {
        const name = args[0];
        if (typeof name === "string") {
          const bbox = transformUnitSquareToBbox(state.ctm);
          candidates.push({
            id: `rep-${i}`,
            source: "raster-xobject",
            name,
            bbox,
            needsRegionRender: true,
            visualKind: "image",
          });
        }
      }
    }

    // Add vector graphic clusters (diagrams, charts, graphs, flowcharts, plotted math)
    const vectorClusters = detectVectorGraphicClusters(vectorOps, pageWidth, pageHeight);
    candidates.push(...vectorClusters);

    // Filter out tiny icons & full-page background scans behind OCR/digital text
    const filteredCandidates = candidates.filter((cand) => {
      const [, , bw, bh] = cand.bbox;
      if (bw < 36 || bh < 36) return false;
      if (cand.source === "vector-cluster") {
        // Skip vector cluster covering almost the entire page (outer frame)
        return bboxArea(cand.bbox) < pageWidth * pageHeight * 0.85;
      }
      return !shouldSkipExtractedPageImage({
        hasUsableText,
        hasInvisibleOcrText,
        pageWidth,
        pageHeight,
        paintedWidth: bw,
        paintedHeight: bh,
        rawWidth: cand.rawWidth ?? Math.round(bw),
        rawHeight: cand.rawHeight ?? Math.round(bh),
      });
    });

    const merged = mergeVisualCandidates(filteredCandidates, 24);
    if (!merged.length) return blocks;

    // Lazy single rendered page canvas ONLY if at least one visual needs region crop
    // (clipped, rotated, masked, inline fallback, or vector diagram/chart).
    let pageRenderCanvas: HTMLCanvasElement | null = null;
    let pageRenderAttempted = false;
    const ensurePageCanvas = async (): Promise<HTMLCanvasElement | null> => {
      if (pageRenderAttempted) return pageRenderCanvas;
      pageRenderAttempted = true;
      try {
        const scale = computeAdaptivePageRenderScale(pageWidth, pageHeight, 1450);
        const vp = page.getViewport({ scale });
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.floor(vp.width));
        c.height = Math.max(1, Math.floor(vp.height));
        const ctx2d = c.getContext("2d");
        if (!ctx2d) return null;
        await page.render({ canvasContext: ctx2d, viewport: vp, canvas: c }).promise;
        pageRenderCanvas = c;
        return c;
      } catch {
        return null;
      }
    };

    const cropRegionToBlock = async (cand: VisualRegionCandidate): Promise<ImageBlock | null> => {
      const srcCanvas = await ensurePageCanvas();
      if (!srcCanvas) return null;
      const clip = computeVisualRegionClip({
        bbox: cand.bbox,
        pageWidth,
        pageHeight,
        canvasWidth: srcCanvas.width,
        canvasHeight: srcCanvas.height,
        paddingPt: 6,
      });
      if (clip.sw < 48 || clip.sh < 36) return null;

      const outCanvas = document.createElement("canvas");
      outCanvas.width = clip.sw;
      outCanvas.height = clip.sh;
      const outCtx = outCanvas.getContext("2d");
      if (!outCtx) return null;
      outCtx.drawImage(srcCanvas, clip.sx, clip.sy, clip.sw, clip.sh, 0, 0, clip.sw, clip.sh);

      let resourceKey: string | undefined;
      try {
        const sample = outCtx.getImageData(0, 0, clip.sw, clip.sh);
        if (isFlatUniformImage(sample.data)) return null;
        resourceKey = computeImageResourceFingerprint(sample.data, clip.sw, clip.sh);
      } catch {
        /* ignore canvas readback errors */
      }

      if (resourceKey && sharedAssetCache.has(resourceKey)) {
        const cached = sharedAssetCache.get(resourceKey)!;
        return {
          id: nextId(),
          page: pageNumber,
          type: "image",
          blob: cached.blob,
          width: cached.width,
          height: cached.height,
          alt: `${cand.visualKind === "chart" ? "Chart" : cand.visualKind === "diagram" ? "Diagram" : "Figure"} from page ${pageNumber}`,
          visualKind: cand.visualKind,
          bbox: cand.bbox,
          resourceKey,
          renderMode: "rendered-region",
          confidence: 0.95,
          sourceType: "digital",
        };
      }

      const blob = await new Promise<Blob | null>((resolve) =>
        outCanvas.toBlob((b) => resolve(b), "image/webp", 0.86),
      );
      if (!blob) return null;
      if (resourceKey) {
        sharedAssetCache.set(resourceKey, { blob, width: clip.sw, height: clip.sh });
      }
      return {
        id: nextId(),
        page: pageNumber,
        type: "image",
        blob,
        width: clip.sw,
        height: clip.sh,
        alt: `${cand.visualKind === "chart" ? "Chart" : cand.visualKind === "diagram" ? "Diagram" : "Figure"} from page ${pageNumber}`,
        visualKind: cand.visualKind,
        bbox: cand.bbox,
        resourceKey,
        renderMode: "rendered-region",
        confidence: 0.95,
        sourceType: "digital",
      };
    };

    for (const cand of merged) {
      if (cand.needsRegionRender) {
        const cropped = await cropRegionToBlock(cand);
        if (cropped) blocks.push(cropped);
        continue;
      }

      let img: PdfPageImageObj | null = null;
      if (cand.inlineData) {
        img = cand.inlineData;
      } else if (cand.name) {
        img = await new Promise<PdfPageImageObj | null>((resolve) => {
          try {
            if (page.objs.has(cand.name!)) {
              resolve(page.objs.get(cand.name!) as PdfPageImageObj | null);
            } else {
              page.objs.get(cand.name!, (val: unknown) => {
                resolve((val as PdfPageImageObj | null) ?? null);
              });
            }
          } catch {
            resolve(null);
          }
        });
      }

      // If raw object extraction fails, gracefully fall back to rendered region crop
      if (!img || !img.width || !img.height) {
        const cropped = await cropRegionToBlock(cand);
        if (cropped) {
          cropped.fallbackReason = "raw-xobject-unavailable";
          blocks.push(cropped);
        }
        continue;
      }

      if (img.width < 64 || img.height < 64) continue;
      if (
        shouldSkipExtractedPageImage({
          hasUsableText,
          hasInvisibleOcrText,
          pageWidth,
          pageHeight,
          paintedWidth: cand.bbox[2],
          paintedHeight: cand.bbox[3],
          rawWidth: img.width,
          rawHeight: img.height,
        })
      ) {
        continue;
      }

      const drawn = drawPdfImageObjToCanvas(img);
      if (!drawn) {
        const cropped = await cropRegionToBlock(cand);
        if (cropped) {
          cropped.fallbackReason = "unsupported-color-space";
          blocks.push(cropped);
        }
        continue;
      }

      let resourceKey: string | undefined;
      if (drawn.rgba) {
        resourceKey = computeImageResourceFingerprint(drawn.rgba, img.width, img.height);
      } else {
        try {
          const c2d = drawn.canvas.getContext("2d");
          if (c2d) {
            const sample = c2d.getImageData(0, 0, img.width, img.height);
            if (isFlatUniformImage(sample.data)) continue;
            resourceKey = computeImageResourceFingerprint(sample.data, img.width, img.height);
          }
        } catch {
          /* ignore */
        }
      }

      // Reuse already-encoded identical images without dropping distinct images of equal W×H!
      if (resourceKey && sharedAssetCache.has(resourceKey)) {
        const cached = sharedAssetCache.get(resourceKey)!;
        blocks.push({
          id: nextId(),
          page: pageNumber,
          type: "image",
          blob: cached.blob,
          width: cached.width,
          height: cached.height,
          alt: `Illustration from page ${pageNumber}`,
          visualKind: cand.visualKind,
          bbox: cand.bbox,
          resourceKey,
          renderMode: "extracted-xobject",
          confidence: 1,
          sourceType: "digital",
        });
        continue;
      }

      const blob = await new Promise<Blob | null>((resolve) =>
        drawn.canvas.toBlob((b) => resolve(b), "image/webp", 0.85),
      );
      if (!blob) continue;
      if (resourceKey) {
        sharedAssetCache.set(resourceKey, { blob, width: img.width, height: img.height });
      }
      blocks.push({
        id: nextId(),
        page: pageNumber,
        type: "image",
        blob,
        width: img.width,
        height: img.height,
        alt: `Illustration from page ${pageNumber}`,
        visualKind: cand.visualKind,
        bbox: cand.bbox,
        resourceKey,
        renderMode: "extracted-xobject",
        confidence: 1,
        sourceType: "digital",
      });
    }

    // Release temporary full-page render canvas backing store immediately
    if (pageRenderCanvas) {
      pageRenderCanvas.width = 0;
      pageRenderCanvas.height = 0;
    }
  } catch {
    // Visual extraction is best-effort — never block text extraction.
  }
  return blocks;
}

/** Render a page to a Blob (used for high-clarity OCR and fallback for scanned / corrupt-font pages). */
async function renderPageToBlob(
  page: pdfjsLib.PDFPageProxy,
  targetWidth = 1500,
): Promise<{ blob: Blob; width: number; height: number; isMostlyBlank: boolean } | null> {
  if (typeof document === "undefined") return null;
  const base = page.getViewport({ scale: 1 });
  const maxHeightScale = 2600 / Math.max(1, base.height);
  const scale = Math.min(2.6, maxHeightScale, Math.max(1.2, targetWidth / Math.max(1, base.width)));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const context = canvas.getContext("2d");
  if (!context) return null;
  await page.render({ canvasContext: context, viewport, canvas }).promise;
  let isMostlyBlank = false;
  try {
    const imgData = context.getImageData(0, 0, canvas.width, canvas.height);
    isMostlyBlank = isMostlyBlankPageRgba(imgData.data, canvas.width, canvas.height);
  } catch {
    /* ignore tainted canvas readback */
  }
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), "image/webp", 0.85),
  );
  return blob ? { blob, width: canvas.width, height: canvas.height, isMostlyBlank } : null;
}

export interface ExtractOptions {
  bookId: string;
  title?: string;
  author?: string;
  /** Optional saved catalog language hint (e.g. "Hindi", "Urdu", "English"). */
  metadataLanguage?: string;
  /** Run OCR on pages that contain no extractable text. Loaded lazily. */
  ocr?: boolean;
  ocrLanguage?: string;
  signal?: AbortSignal;
}

/**
 * Incrementally converts a PDF into the internal reflowable model.
 * Yields after every page so callers can render progressively.
 */
export async function* extractReflowBook(
  url: string,
  options: ExtractOptions,
): AsyncGenerator<ExtractProgress> {
  const startedAt = Date.now();
  const acquired = await acquirePdfSession({
    bookId: options.bookId,
    url,
    signal: options.signal,
  });
  const pdf = acquired.session.pdf;
  try {
  let counter = 0;
  const nextId = () => `b${counter++}`;
  const ctx: GroupContext = { bodySize: 12, bodySamples: [], dehyphenatedCount: 0 };
  const edgeStats: EdgeFilterStats = { removedHeaders: 0, removedFooters: 0, removedRecords: [] };

  // Reuse cached/deduplicated outline from the shared PDF session so Page 1 renders immediately.
  const outlinePages = new Map<number, string>();
  const pageFirstBlockIndex = new Map<number, number>();
  const outlinePromise = (async () => {
    const resolvedChapters: ReflowBook["chapters"] = [];
    try {
      const outline = await getSessionPdfOutline(acquired.session);
      if (outline?.length) {
        const walk = (items: PdfOutlineNode[], level: number) => {
          for (const item of items) {
            const pageNum = Math.max(1, item.pageNumber || 1);
            if (!outlinePages.has(pageNum)) {
              outlinePages.set(pageNum, item.title);
            }
            resolvedChapters.push({
              id: `c${resolvedChapters.length}`,
              title: item.title,
              blockIndex: pageFirstBlockIndex.get(pageNum) ?? -1,
              page: pageNum,
              level,
            });
            if (item.items?.length && level < 2) walk(item.items, level + 1);
          }
        };
        walk(outline, 0);
      }
    } catch {
      /* outline is optional */
    }
    return resolvedChapters;
  })();

  let info: PdfMetadataInfo = {};
  try {
    info = await getSessionPdfMetadata(acquired.session);
  } catch {
    /* metadata is optional */
  }

  const meta: ReflowBookMeta = {
    title: options.title || info.Title || undefined,
    author: options.author || info.Author || undefined,
    language: info.Language || undefined,
    totalPages: pdf.numPages,
    scanned: false,
    ocrPages: 0,
    rasterizedPages: 0,
    extractionWarnings: [],
    dir: "ltr",
  };

  const book: ReflowBook = {
    version: REFLOW_MODEL_VERSION,
    bookId: options.bookId,
    meta,
    blocks: [],
    chapters: [],
  };

  let outlineApplied = false;
  void outlinePromise.then((resolved) => {
    if (outlineApplied || !resolved.length) return;
    outlineApplied = true;
    for (const ch of resolved) {
      if (ch.blockIndex === -1 && pageFirstBlockIndex.has(ch.page)) {
        ch.blockIndex = pageFirstBlockIndex.get(ch.page)!;
      }
    }
    book.chapters = resolved;
  });

  let ocrUsed = false;
  let ocrWorker: OcrWorker | null = null;
  let resolvedOcrLang: string | null = null;
  let fallbackProbeAttempts = 0;
  const seenTextSamples: string[] = [];
  const edgeTextCounts = new Map<string, number>();
  let pendingContinuation: ParagraphBlock | null = null;
  const pageClassifications: PageClassificationSummary[] = [];
  const lowConfidencePages: number[] = [];
  let digitalPages = 0;
  let confidenceSum = 0;
  let rawCharCount = 0;
  let normalizedCharCount = 0;
  let puaGlyphsMapped = 0;
  let puaGlyphsUnmapped = 0;
  const legacyHindiPages = new Set<number>();
  const legacyHindiLowConfidencePages = new Set<number>();

  let rtlCharTotal = 0;
  let ltrCharTotal = 0;
  const sharedAssetCache = new Map<string, SharedBlobAsset>();
  const ocrByResourceCache = new Map<string, { text: string; confidence: number }>();
  let lastYieldAt = typeof performance !== "undefined" ? performance.now() : Date.now();

  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      if (options.signal?.aborted) return;

      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      let pageOps: Awaited<ReturnType<pdfjsLib.PDFPageProxy["getOperatorList"]>> | null = null;
      try {
        pageOps = await page.getOperatorList();
      } catch {
        /* operator list optional */
      }
      const content = await page.getTextContent();
      const styles = (content.styles || {}) as Record<string, { fontFamily?: string }>;
      const rawItems = (
        content.items as Array<{
          str?: unknown;
          transform?: number[];
          width?: number;
          fontName?: string;
        }>
      ).map((it) => {
        const fn = String(it.fontName || "");
        const family = styles[fn]?.fontFamily || "";
        let realFontName = "";
        try {
          if (fn && page.commonObjs?.has?.(fn)) {
            const fObj = page.commonObjs.get(fn) as
              | { name?: string; bold?: boolean; italic?: boolean }
              | undefined;
            if (fObj?.name) realFontName = fObj.name;
            if (fObj?.bold && !/bold|black|heavy|semibold|demi/i.test(realFontName)) {
              realFontName = `${realFontName} Bold`.trim();
            }
            if (fObj?.italic && !/italic|oblique|slanted/i.test(realFontName)) {
              realFontName = `${realFontName} Italic`.trim();
            }
          }
        } catch {
          /* commonObjs lookup optional */
        }
        const combinedFont = [fn, realFontName, family].filter(Boolean).join(" ");
        if (typeof it.str === "string") {
          rawCharCount += it.str.replace(/\s+/g, "").length;
        }
        return {
          ...it,
          fontName: combinedFont,
        };
      });

      let lines = buildLines(rawItems);
      for (const l of lines) {
        normalizedCharCount += l.text.replace(/\s+/g, "").length;
        puaGlyphsMapped += l.puaMapped ?? 0;
        puaGlyphsUnmapped += l.puaUnmapped ?? 0;
        if (l.legacyHindiConverted) legacyHindiPages.add(pageNumber);
        if (l.legacyHindiLowConfidence) legacyHindiLowConfidencePages.add(pageNumber);
      }
      lines = orderColumns(lines, viewport.width);
      lines = filterRunningEdges(
        lines,
        viewport.height,
        ctx.bodySize || 12,
        edgeTextCounts,
        outlinePages.get(pageNumber),
        edgeStats,
        { pageNumber },
      );

      if (lines.length && seenTextSamples.length < 12) {
        seenTextSamples.push(lines.map((l) => l.text).join(" ").slice(0, 400));
      }

      const { hasInvisibleOcrText, hasImageOps } = detectPageOpSignals(pageOps);
      const quality = assessPageText(
        lines.map((l) => l.text),
        { hasInvisibleOcrText, hasFullPageImage: hasImageOps },
      );
      const startIndex = book.blocks.length;
      const scriptProfile = detectScriptProfile(lines.map((l) => l.text));

      if (quality.unusable) {
        pendingContinuation = null;
        meta.scanned = true;

        const rendered = await renderPageToBlob(page);
        let recognised = false;
        const blankInteriorPage = Boolean(rendered?.isMostlyBlank && pageNumber > 1);

        // Run fresh high-DPI OCR when no extractable text exists, CMap script is corrupted,
        // or an embedded Tr=3 hidden OCR layer failed fidelity checks (falling back cleanly to
        // original page image whenever fresh OCR is still uncertain or fragmented).
        if (
          options.ocr &&
          rendered &&
          !blankInteriorPage &&
          (quality.reason === "empty" ||
            quality.reason === "broken-script" ||
            quality.reason === "glyph-damage" ||
            quality.reason === "ocr-noise")
        ) {
          try {
            const { createOcrWorker } = await import("./ocr");
            if (!ocrWorker) {
              if (!resolvedOcrLang) {
                const samples =
                  seenTextSamples.length >= 2
                    ? seenTextSamples
                    : await sampleBookTexts(pdf, seenTextSamples);
                resolvedOcrLang = inferBookOcrLanguage({
                  ocrLanguage: options.ocrLanguage,
                  metadataLanguage: info.Language || options.metadataLanguage,
                  title: meta.title,
                  author: meta.author,
                  sampleTexts: samples,
                });
              }
              ocrWorker = await createOcrWorker(resolvedOcrLang);
            }
            let ocrRes = await ocrWorker.recognizeDetailed(rendered.blob);
            let normalizedParagraphs = ocrRes.paragraphs.map((p) => ({
              ...p,
              text: normalizeReaderText(p.text),
            }));
            let fidelity = filterAndAssessOcrParagraphs(normalizedParagraphs);

            // If an untagged scanned page failed OCR with the initial default language,
            // probe at most 1 alternate script pass so the whole book never stalls on
            // repeated WASM language-pack downloads.
            const hasExplicitOcrLang = Boolean(
              options.ocrLanguage && !/^(auto|und|unknown|default)$/i.test(options.ocrLanguage.trim()),
            );
            if (
              (!fidelity.usable || fidelity.paragraphs.length === 0) &&
              !hasExplicitOcrLang &&
              fallbackProbeAttempts < 1 &&
              resolvedOcrLang &&
              quality.reason !== "ocr-noise"
            ) {
              fallbackProbeAttempts += 1;
              const alternates = getAlternateOcrLanguages(resolvedOcrLang).slice(0, 2);
              for (const altLang of alternates) {
                let altWorker: OcrWorker | null = null;
                try {
                  altWorker = await createOcrWorker(altLang);
                  const altRes = await altWorker.recognizeDetailed(rendered.blob);
                  const altNorm = altRes.paragraphs.map((p) => ({
                    ...p,
                    text: normalizeReaderText(p.text),
                  }));
                  const altFidelity = filterAndAssessOcrParagraphs(altNorm);
                  if (altFidelity.usable && altFidelity.paragraphs.length > 0) {
                    const oldWorker = ocrWorker;
                    ocrWorker = altWorker;
                    altWorker = null;
                    resolvedOcrLang = altLang;
                    ocrRes = altRes;
                    normalizedParagraphs = altNorm;
                    fidelity = altFidelity;
                    void oldWorker?.terminate?.().catch(() => {});
                    break;
                  }
                } catch {
                  /* skip unavailable language pack and continue */
                } finally {
                  if (altWorker?.terminate) {
                    await altWorker.terminate().catch(() => {});
                  }
                }
              }
            }

            if (fidelity.usable && fidelity.paragraphs.length > 0) {
              ocrUsed = true;
              recognised = true;
              meta.ocrPages = (meta.ocrPages ?? 0) + 1;
              confidenceSum += fidelity.weightedConfidence;
              const pageComplex = isComplexScriptText(
                fidelity.paragraphs.map((p) => p.text).join(" "),
              );
              const pageLowConfCutoff = pageComplex ? 0.58 : 0.78;
              const blockLowConfCutoff = pageComplex ? 0.55 : 0.72;
              if (fidelity.weightedConfidence < pageLowConfCutoff) lowConfidencePages.push(pageNumber);

              for (const item of fidelity.paragraphs) {
                book.blocks.push({
                  id: nextId(),
                  page: pageNumber,
                  type: "paragraph",
                  text: item.text,
                  dir: isPredominantlyRtl(item.text) ? "rtl" : "ltr",
                  confidence: Number(item.confidence.toFixed(3)),
                  lowConfidence: item.confidence < blockLowConfCutoff,
                  ocrEngine: ocrRes.ocrEngine,
                  sourceType: "ocr",
                  bbox: item.bbox,
                });
              }

              pageClassifications.push({
                page: pageNumber,
                classification: "scanned",
                decision: "ocr",
                columns: 1,
                hasImages: true,
                hasTables: false,
                scriptProfile: ocrRes.language,
                confidence: fidelity.weightedConfidence,
              });
            }
          } catch {
            /* OCR is best-effort — fall back to crisp Original Page Image rather than unreliable guesses */
          }
        }

        if (!recognised && rendered && !blankInteriorPage) {
          meta.rasterizedPages = (meta.rasterizedPages ?? 0) + 1;
          lowConfidencePages.push(pageNumber);
          confidenceSum += 0.4;
          book.blocks.push({
            id: nextId(),
            page: pageNumber,
            type: "image",
            blob: rendered.blob,
            width: rendered.width,
            height: rendered.height,
            alt: `Original scanned page ${pageNumber}`,
            visualKind: "scanned-page",
            renderMode: "rendered-page",
            fullPage: true,
            confidence: 0.4,
            lowConfidence: true,
            sourceType: "ocr",
          });
          pageClassifications.push({
            page: pageNumber,
            classification: quality.reason === "empty" ? "scanned" : "unreadable",
            decision: "raster_fallback",
            columns: 1,
            hasImages: true,
            hasTables: false,
            scriptProfile,
            confidence: 0.4,
          });
        }
      } else {
        digitalPages += 1;
        confidenceSum += 1.0;
        const keptLines: Line[] = [];
        for (const line of lines) {
          if (isBoilerplate(line.text)) {
            edgeStats.removedRecords?.push({
              page: pageNumber,
              kind: "boilerplate",
              text: line.text.slice(0, 120),
              reason: "Distributor/archive boilerplate",
              confidence: 0.95,
            });
            continue;
          }
          if (isGarbageLine(line.text)) {
            edgeStats.removedRecords?.push({
              page: pageNumber,
              kind: "noise",
              text: line.text.slice(0, 120),
              reason: "Non-prose OCR/glyph noise",
              confidence: 0.9,
            });
            continue;
          }
          keptLines.push(line);
        }
        lines = keptLines;

        const hasOutlineHeading = outlinePages.has(pageNumber);
        const carry = pendingContinuation;
        pendingContinuation = null;
        const { blocks: textBlocks, lastLineFull, firstLineIndent } = linesToBlocks(
          lines,
          pageNumber,
          ctx,
          nextId,
        );
        const hasUsableText = textBlocks.some((b) => b.type !== "pagebreak");
        const imageBlocks = await extractPageVisuals(
          page,
          pageNumber,
          nextId,
          viewport.width,
          viewport.height,
          hasUsableText,
          pageOps,
          sharedAssetCache,
        );
        const annotationBlocks = await extractPageAnnotations(page, pageNumber, nextId);

        const firstBlock = textBlocks[0];
        let mergedIntoCarry = false;
        if (
          carry &&
          !hasOutlineHeading &&
          !firstLineIndent &&
          firstBlock &&
          firstBlock.type === "paragraph" &&
          isCrossPageContinuation(carry, firstBlock)
        ) {
          mergeParagraphContinuation(carry, firstBlock, ctx);
          textBlocks.shift();
          mergedIntoCarry = true;
        }

        // Selective OCR for text embedded inside diagrams/charts/screenshots on mixed pages
        if (options.ocr && imageBlocks.length > 0) {
          const pagePlainText = textBlocks
            .map((b) => (b.type === "paragraph" || b.type === "heading" ? b.text : ""))
            .join(" ");
          const ocrTargets = imageBlocks
            .filter((img) => img.blob && img.width >= 180 && img.height >= 90)
            .slice(0, 4);
          for (const imgBlk of ocrTargets) {
            if (options.signal?.aborted) break;
            if (imgBlk.resourceKey && ocrByResourceCache.has(imgBlk.resourceKey)) {
              const cachedOcr = ocrByResourceCache.get(imgBlk.resourceKey)!;
              const deduped = dedupeOcrTextAgainstPageText(cachedOcr.text, pagePlainText);
              if (deduped.text) {
                imgBlk.ocrText = deduped.text;
                imgBlk.ocrDir = isPredominantlyRtl(deduped.text) ? "rtl" : "ltr";
                imgBlk.ocrConfidence = cachedOcr.confidence;
              }
              continue;
            }
            try {
              const { createOcrWorker } = await import("./ocr");
              if (!ocrWorker) {
                if (!resolvedOcrLang) {
                  resolvedOcrLang = inferBookOcrLanguage({
                    ocrLanguage: options.ocrLanguage,
                    metadataLanguage: info.Language || options.metadataLanguage,
                    title: meta.title,
                    author: meta.author,
                    sampleTexts: seenTextSamples,
                  });
                }
                ocrWorker = await createOcrWorker(resolvedOcrLang);
              }
              const imgOcr = await ocrWorker.recognizeDetailed(imgBlk.blob!);
              const joined = normalizeReaderText(
                imgOcr.paragraphs
                  .filter((p) => p.confidence >= 0.52)
                  .map((p) => p.text)
                  .join(" "),
              ).trim();
              if (imgBlk.resourceKey && joined) {
                ocrByResourceCache.set(imgBlk.resourceKey, {
                  text: joined,
                  confidence: imgOcr.avgConfidence,
                });
              }
              const deduped = dedupeOcrTextAgainstPageText(joined, pagePlainText);
              if (deduped.text) {
                imgBlk.ocrText = deduped.text;
                imgBlk.ocrDir = isPredominantlyRtl(deduped.text) ? "rtl" : "ltr";
                imgBlk.ocrConfidence = Number(imgOcr.avgConfidence.toFixed(3));
                ocrUsed = true;
              }
            } catch {
              /* OCR inside images is best-effort — NEVER discard the original image */
            }
          }
        }

        // Interleave visual blocks in TRUE reading order by PDF coordinates and attach captions
        const interleaved = interleaveVisualBlocksWithText(
          [...textBlocks, ...annotationBlocks],
          imageBlocks,
          viewport.width,
        );
        const linked = linkCaptionsToVisuals(interleaved);

        book.blocks.push(...linked);

        if (lastLineFull && !imageBlocks.length) {
          const last =
            linked.length > 0
              ? book.blocks[book.blocks.length - 1]
              : mergedIntoCarry
                ? carry
                : undefined;
          if (last && last.type === "paragraph") pendingContinuation = last;
        }

        const hasTables = linked.some((b) => b.type === "table");
        pageClassifications.push({
          page: pageNumber,
          classification: imageBlocks.length > 0 ? "mixed" : "digital",
          decision: "digital_text",
          columns: 1,
          hasImages: imageBlocks.length > 0,
          hasTables,
          scriptProfile,
          confidence: 1.0,
        });
      }

      book.blocks.push({ id: nextId(), page: pageNumber, type: "pagebreak" });
      pageFirstBlockIndex.set(pageNumber, startIndex);

      for (const chapter of book.chapters) {
        if (chapter.blockIndex === -1 && chapter.page === pageNumber) {
          chapter.blockIndex = startIndex;
        }
      }

      // O(page) incremental direction tracking instead of O(book) rescanning per page
      const pageDirCounts = countDirectionalChars(book.blocks.slice(startIndex));
      rtlCharTotal += pageDirCounts.rtlChars;
      ltrCharTotal += pageDirCounts.ltrChars;
      meta.dir = resolveDirectionFromCounts(rtlCharTotal, ltrCharTotal);

      page.cleanup();
      yield { page: pageNumber, totalPages: pdf.numPages, book, done: false, ocrUsed };

      const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
      if (shouldYieldToUi(pageNumber, nowMs - lastYieldAt)) {
        await yieldToUi();
        lastYieldAt = typeof performance !== "undefined" ? performance.now() : Date.now();
      }
    }
  } finally {
    if (ocrWorker?.terminate) {
      await ocrWorker.terminate().catch(() => {});
    }
  }

  // Ensure background outline resolution finished before finalizing chapters
  if (!outlineApplied) {
    const resolved = await outlinePromise;
    outlineApplied = true;
    if (resolved.length) {
      for (const ch of resolved) {
        if (ch.blockIndex === -1 && pageFirstBlockIndex.has(ch.page)) {
          ch.blockIndex = pageFirstBlockIndex.get(ch.page)!;
        }
      }
      book.chapters = resolved;
    }
  }

  if (!book.chapters.length) {
    book.blocks.forEach((block, index) => {
      if (block.type === "heading" && block.level <= 2) {
        book.chapters.push({
          id: `c${book.chapters.length}`,
          title: block.text,
          blockIndex: index,
          page: block.page,
          level: block.level - 1,
        });
      }
    });
  }
  book.chapters = book.chapters.filter((c) => c.blockIndex >= 0);

  const convertedHindiArr = Array.from(legacyHindiPages).sort((a, b) => a - b);
  const lowConfHindiArr = Array.from(legacyHindiLowConfidencePages).sort((a, b) => a - b);

  const integrity = verifyAndRepairBookIntegrity({
    blocks: book.blocks,
    rawCharCount,
    normalizedCharCount,
    legacyHindiPagesConverted: convertedHindiArr,
    legacyHindiLowConfidencePages: lowConfHindiArr,
    puaGlyphsMapped,
    puaGlyphsUnmapped,
    removedSegments: edgeStats.removedRecords ?? [],
  });

  const warnings: string[] = [];
  if ((meta.ocrPages ?? 0) > 0) {
    warnings.push(`OCR extracted text on ${meta.ocrPages} scanned page${meta.ocrPages === 1 ? "" : "s"}.`);
  }
  if ((meta.rasterizedPages ?? 0) > 0) {
    warnings.push(
      `Original page rendering used on ${meta.rasterizedPages} page${meta.rasterizedPages === 1 ? "" : "s"} where text glyphs could not be safely decoded.`,
    );
  }
  for (const iw of integrity.warnings) {
    if ((iw.severity === "warning" || iw.severity === "error" || iw.code === "LEGACY_HINDI_CONVERTED") && !warnings.includes(iw.message)) {
      warnings.push(iw.message);
    }
  }
  meta.extractionWarnings = warnings;

  const avgConfidence =
    pdf.numPages > 0 ? Number((confidenceSum / pdf.numPages).toFixed(3)) : 1.0;

  const qualityReport: ExtractionQualityReport = {
    algorithmVersion: FLOW_ALGORITHM_VERSION,
    digitalPages,
    ocrPages: meta.ocrPages ?? 0,
    rasterizedPages: meta.rasterizedPages ?? 0,
    removedHeadersCount: edgeStats.removedHeaders,
    removedFootersCount: edgeStats.removedFooters,
    dehyphenatedWordsCount: ctx.dehyphenatedCount ?? 0,
    avgConfidence,
    lowConfidencePages,
    warnings,
    processingDurationMs: Date.now() - startedAt,
    pageClassifications,
    legacyHindiPages: convertedHindiArr,
    integrity,
  };
  meta.qualityReport = qualityReport;

  yield { page: pdf.numPages, totalPages: pdf.numPages, book, done: true, ocrUsed };
  } finally {
    // Release shared session reference WITHOUT destroying the PDFDocumentProxy so
    // switching back to Original PDF Mode stays instantaneous (safe on abort/error too).
    acquired.release();
  }
}
