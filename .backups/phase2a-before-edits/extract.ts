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
  bitmap?: ImageBitmap;
  data?: Uint8ClampedArray;
}

function detectPageOpSignals(
  ops: Awaited<ReturnType<pdfjsLib.PDFPageProxy["getOperatorList"]>> | null,
): { hasInvisibleOcrText: boolean; hasImageOps: boolean } {
  if (!ops) return { hasInvisibleOcrText: false, hasImageOps: false };
  const OPS = pdfjsLib.OPS as Record<string, number>;
  const imageOps = [OPS.paintImageXObject, OPS.paintJpegXObject, OPS.paintInlineImageXObject].filter(
    (op) => typeof op === "number",
  );
  const textShowOps = [
    OPS.showText,
    OPS.showSpacedText,
    OPS.nextLineShowText,
    OPS.nextLineSetSpacingShowText,
  ].filter((op) => typeof op === "number");

  let textMode = 0;
  let hasInvisibleOcrText = false;
  let hasImageOps = false;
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
    }
    if (hasInvisibleOcrText && hasImageOps) break;
  }
  return { hasInvisibleOcrText, hasImageOps };
}

async function extractPageImages(
  page: pdfjsLib.PDFPageProxy,
  pageNumber: number,
  nextId: () => string,
  pageWidth: number,
  pageHeight: number,
  hasUsableText: boolean,
  preloadedOps?: Awaited<ReturnType<pdfjsLib.PDFPageProxy["getOperatorList"]>> | null,
): Promise<Block[]> {
  const blocks: Block[] = [];
  if (typeof document === "undefined") return blocks;
  try {
    const ops = preloadedOps ?? (await page.getOperatorList());
    const OPS = pdfjsLib.OPS as Record<string, number>;
    const imageOps = [OPS.paintImageXObject, OPS.paintJpegXObject].filter(
      (op) => typeof op === "number",
    );
    const textShowOps = [
      OPS.showText,
      OPS.showSpacedText,
      OPS.nextLineShowText,
      OPS.nextLineSetSpacingShowText,
    ].filter((op) => typeof op === "number");

    let ctm = [1, 0, 0, 1, 0, 0];
    const stack: Array<{ ctm: number[]; textMode: number }> = [];
    let textMode = 0;
    let hasInvisibleOcrText = false;

    const candidates = new Map<string, { name: string; paintedWidth: number; paintedHeight: number }>();

    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i];
      if (fn === OPS.save) {
        stack.push({ ctm: [...ctm], textMode });
      } else if (fn === OPS.restore) {
        const prev = stack.pop();
        if (prev) {
          ctm = prev.ctm;
          textMode = prev.textMode;
        }
      } else if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
        ctm = multiplyCtm(ctm, args.slice(0, 6).map(Number));
      } else if (fn === OPS.setTextRenderingMode && Array.isArray(args)) {
        textMode = Number(args[0] ?? 0);
      } else if (textShowOps.includes(fn)) {
        if (textMode === 3) hasInvisibleOcrText = true;
      } else if (imageOps.includes(fn)) {
        const name = args?.[0];
        if (typeof name === "string") {
          const paintedWidth = Math.hypot(ctm[0], ctm[1]);
          const paintedHeight = Math.hypot(ctm[2], ctm[3]);
          const existing = candidates.get(name);
          if (
            !existing ||
            paintedWidth * paintedHeight > existing.paintedWidth * existing.paintedHeight
          ) {
            candidates.set(name, { name, paintedWidth, paintedHeight });
          }
        }
      }
    }

    const seenDimKeys = new Set<string>();
    for (const candidate of Array.from(candidates.values()).slice(0, 6)) {
      const img = await new Promise<PdfPageImageObj | null>((resolve) => {
        try {
          if (page.objs.has(candidate.name)) {
            resolve(page.objs.get(candidate.name) as PdfPageImageObj | null);
          } else {
            page.objs.get(candidate.name, (val: unknown) => {
              resolve((val as PdfPageImageObj | null) ?? null);
            });
          }
        } catch {
          resolve(null);
        }
      });
      if (!img || !img.width || !img.height) continue;
      if (img.width < 120 || img.height < 120) continue;

      if (
        shouldSkipExtractedPageImage({
          hasUsableText,
          hasInvisibleOcrText,
          pageWidth,
          pageHeight,
          paintedWidth: candidate.paintedWidth,
          paintedHeight: candidate.paintedHeight,
          rawWidth: img.width,
          rawHeight: img.height,
        })
      ) {
        continue;
      }

      if (hasUsableText) {
        const dimKey = `${img.width}x${img.height}`;
        if (seenDimKeys.has(dimKey)) continue;
        seenDimKeys.add(dimKey);
      }

      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx2d = canvas.getContext("2d");
      if (!ctx2d) continue;

      if (img.bitmap) {
        ctx2d.drawImage(img.bitmap, 0, 0);
      } else if (img.data) {
        const imageData = ctx2d.createImageData(img.width, img.height);
        const src = img.data as Uint8ClampedArray;
        const dst = imageData.data;
        if (src.length === img.width * img.height * 4) {
          dst.set(src);
        } else if (src.length === img.width * img.height * 3) {
          for (let p = 0, q = 0; p < src.length; p += 3, q += 4) {
            dst[q] = src[p];
            dst[q + 1] = src[p + 1];
            dst[q + 2] = src[p + 2];
            dst[q + 3] = 255;
          }
        } else {
          continue;
        }
        if (isFlatUniformImage(dst)) continue;
        ctx2d.putImageData(imageData, 0, 0);
      } else {
        continue;
      }

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), "image/webp", 0.82),
      );
      if (!blob) continue;
      blocks.push({
        id: nextId(),
        page: pageNumber,
        type: "image",
        blob,
        width: img.width,
        height: img.height,
        alt: `Illustration from page ${pageNumber}`,
        confidence: 1,
        sourceType: "digital",
      });
    }
  } catch {
    // Image extraction is best-effort — never block text extraction.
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
  const loadingTask = pdfjsLib.getDocument({
    url,
    cMapUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjsLib.version}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjsLib.version}/standard_fonts/`,
    disableStream: false,
    disableAutoFetch: false,
    rangeChunkSize: 1048576,
    withCredentials: false,
  });
  const pdf = await loadingTask.promise;

  let counter = 0;
  const nextId = () => `b${counter++}`;
  const ctx: GroupContext = { bodySize: 12, bodySamples: [], dehyphenatedCount: 0 };
  const edgeStats: EdgeFilterStats = { removedHeaders: 0, removedFooters: 0, removedRecords: [] };

  interface PdfMetadataInfo {
    Title?: string;
    Author?: string;
    Language?: string;
  }

  // Kick off outline resolution in the background so Page 1 renders immediately
  // without waiting for dozens of sequential getDestination/getPageIndex calls.
  const outlinePages = new Map<number, string>();
  const pageFirstBlockIndex = new Map<number, number>();
  const outlinePromise = (async () => {
    const resolvedChapters: ReflowBook["chapters"] = [];
    try {
      const outline = await pdf.getOutline();
      if (outline?.length) {
        type PdfOutlineNode = NonNullable<typeof outline>[number];
        const walk = async (items: PdfOutlineNode[], level: number) => {
          for (const item of items) {
            try {
              const dest =
                typeof item.dest === "string" ? await pdf.getDestination(item.dest) : item.dest;
              if (dest?.[0]) {
                const pageIndex = await pdf.getPageIndex(dest[0]);
                const pageNum = pageIndex + 1;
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
              }
            } catch {
              /* skip unresolvable outline entries */
            }
            if (item.items?.length && level < 2) await walk(item.items, level + 1);
          }
        };
        await walk(outline, 0);
      }
    } catch {
      /* outline is optional */
    }
    return resolvedChapters;
  })();

  let info: PdfMetadataInfo = {};
  try {
    info = ((await pdf.getMetadata())?.info as PdfMetadataInfo | undefined) ?? {};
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
          rawCharCount += it.str.trim().length;
        }
        return {
          ...it,
          fontName: combinedFont,
        };
      });

      let lines = buildLines(rawItems);
      for (const l of lines) {
        normalizedCharCount += l.text.length;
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
        const imageBlocks = await extractPageImages(
          page,
          pageNumber,
          nextId,
          viewport.width,
          viewport.height,
          hasUsableText,
          pageOps,
        );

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

        book.blocks.push(...textBlocks, ...imageBlocks);

        if (lastLineFull && !imageBlocks.length) {
          const last =
            textBlocks.length > 0
              ? book.blocks[book.blocks.length - 1]
              : mergedIntoCarry
                ? carry
                : undefined;
          if (last && last.type === "paragraph") pendingContinuation = last;
        }

        const hasTables = textBlocks.some((b) => b.type === "table");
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

  try {
    await pdf.destroy();
  } catch {
    /* ignore */
  }

  yield { page: pdf.numPages, totalPages: pdf.numPages, book, done: true, ocrUsed };
}
