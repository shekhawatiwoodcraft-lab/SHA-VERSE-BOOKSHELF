/**
 * Pure PDF visual preservation helpers for Sha-Verse: Bookshelf.
 *
 * Handles:
 *  - Vector diagram/chart/graph bounding-box clustering from PDF drawing ops
 *  - Spatial overlap deduplication across raster XObjects, inline images, and vector clusters
 *  - Content-based image resource fingerprinting (fixes dimKey WxH collision bug)
 *  - Exact bbox-driven interleaving of visual blocks with text blocks (single & multi-column)
 *  - Caption & figure-label linking (English, Hindi, Urdu/Arabic labels)
 *  - OCR-inside-image deduplication against existing digital PDF text layer
 *  - Adaptive resolution crop math for clipped/rotated/masked/vector PDF regions
 *
 * Zero browser / PDF.js imports so Node unit tests exercise every algorithm directly.
 */
import type { Block, ImageBlock, ImageVisualKind } from "./types";

/** PDF coordinate bounding box [x, y, width, height] (bottom-up Y origin). */
export type PdfBbox = [number, number, number, number];

export interface VisualRegionCandidate {
  id: string;
  source: "raster-xobject" | "inline-image" | "image-mask" | "vector-cluster";
  name?: string;
  bbox: PdfBbox;
  /** True if rotated, skewed, clipped, masked, or vector — requires rendered page-region crop. */
  needsRegionRender: boolean;
  visualKind: ImageVisualKind;
  rawWidth?: number;
  rawHeight?: number;
  /** Inline image payload when supplied directly by PDF.js operator list. */
  inlineData?: {
    width?: number;
    height?: number;
    kind?: number;
    data?: Uint8ClampedArray | Uint8Array;
    bitmap?: unknown;
  };
  /** Number of drawing operations folded into this cluster (vector heuristic). */
  opCount?: number;
}

const CAPTION_LABEL_RE =
  /^\s*((?:Figure|Fig\.?|Diagram|Chart|Graph|Plate|Illustration|Table|Map|Image|Scheme|Exhibit|चित्र|आकृति|तालिका|चार्ट|ग्राफ|नक्शा|شکل|تصویر|جدول|نقشہ)\s*[0-9०-९٠-٩]+(?:[.-][0-9०-९٠-٩]+)*[A-Za-z]?)\s*(?:[:.\-—–]\s*|\s+)(.*)$/iu;

const SHORT_VISUAL_LABEL_RE =
  /^\s*((?:Figure|Fig\.?|Diagram|Chart|Graph|Plate|Illustration|Table|Map|Exhibit|चित्र|आकृति|तालिका|चार्ट|ग्राफ|شکل|تصویر|جدول)\s*[0-9०-९٠-٩]+(?:[.-][0-9०-९٠-٩]+)*[A-Za-z]?)\s*$/iu;

export function parseVisualCaption(text: string): { label: string; full: string; kind: ImageVisualKind } | null {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  if (!clean || clean.length > 360) return null;
  const m = clean.match(CAPTION_LABEL_RE) || clean.match(SHORT_VISUAL_LABEL_RE);
  if (!m) return null;
  const label = m[1].trim();
  const kind = inferVisualKindFromLabel(label);
  return { label, full: clean, kind };
}

export function inferVisualKindFromLabel(text: string): ImageVisualKind {
  const t = (text || "").toLowerCase();
  if (/(?:diagram|scheme|flowchart|circuit|आकृति|नक्शा|نقشہ)/.test(t)) return "diagram";
  if (/(?:chart|graph|plot|histogram|चार्ट|ग्राफ)/.test(t)) return "chart";
  if (/(?:table|तालिका|جدول)/.test(t)) return "table-image";
  if (/(?:equation|formula|theorem|समीकरण)/.test(t)) return "formula";
  if (/(?:figure|fig\.?|plate|illustration|exhibit|चित्र|شکل)/.test(t)) return "figure";
  return "image";
}

export function bboxArea(b: PdfBbox): number {
  return Math.max(0, b[2]) * Math.max(0, b[3]);
}

export function bboxOverlapArea(a: PdfBbox, b: PdfBbox): number {
  const x0 = Math.max(a[0], b[0]);
  const y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y1 = Math.min(a[1] + a[3], b[1] + b[3]);
  if (x1 <= x0 || y1 <= y0) return 0;
  return (x1 - x0) * (y1 - y0);
}

export function bboxIoU(a: PdfBbox, b: PdfBbox): number {
  const inter = bboxOverlapArea(a, b);
  if (inter <= 0) return 0;
  const union = bboxArea(a) + bboxArea(b) - inter;
  return union > 0 ? inter / union : 0;
}

export function bboxContainsRatio(outer: PdfBbox, inner: PdfBbox): number {
  const innerArea = bboxArea(inner);
  if (innerArea <= 0) return 0;
  return bboxOverlapArea(outer, inner) / innerArea;
}

export function mergeBboxes(a: PdfBbox, b: PdfBbox): PdfBbox {
  const x0 = Math.min(a[0], b[0]);
  const y0 = Math.min(a[1], b[1]);
  const x1 = Math.max(a[0] + a[2], b[0] + b[2]);
  const y1 = Math.max(a[1] + a[3], b[1] + b[3]);
  return [x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)];
}

/** Transforms the unit square [0,0]..[1,1] through a PDF CTM [a,b,c,d,e,f]. */
export function transformUnitSquareToBbox(ctm: readonly number[]): PdfBbox {
  const a = ctm[0] ?? 1;
  const b = ctm[1] ?? 0;
  const c = ctm[2] ?? 0;
  const d = ctm[3] ?? 1;
  const e = ctm[4] ?? 0;
  const f = ctm[5] ?? 0;
  const corners = [
    [e, f],
    [a + e, b + f],
    [c + e, d + f],
    [a + c + e, b + d + f],
  ];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [px, py] of corners) {
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }
  return [minX, minY, Math.max(0, maxX - minX), Math.max(0, maxY - minY)];
}

/** Returns true when a PDF CTM contains non-trivial rotation, skew, or axis flip. */
export function isCtmRotatedOrFlipped(ctm: readonly number[]): boolean {
  const a = ctm[0] ?? 1;
  const b = ctm[1] ?? 0;
  const c = ctm[2] ?? 0;
  const d = ctm[3] ?? 1;
  const magX = Math.hypot(a, b) || 1;
  const magY = Math.hypot(c, d) || 1;
  // Rotation or skew
  if (Math.abs(b) / magX > 0.02 || Math.abs(c) / magY > 0.02) return true;
  // Mirroring / inverted axes (PDF image unit square maps +Y upward)
  if (a < 0 || d < 0) return true;
  return false;
}

/**
 * Lightweight content fingerprint over sampled pixel bytes + image dimensions.
 * Two distinct images of identical width×height produce distinct fingerprints,
 * while repeated identical logos/illustrations reuse the same resource key.
 */
export function computeImageResourceFingerprint(
  data: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): string {
  // FNV-1a 32-bit over dimension metadata + evenly sampled bytes (fast even on 4K images)
  let hash = 2166136261 >>> 0;
  const mix = (byte: number) => {
    hash ^= byte & 0xff;
    hash = Math.imul(hash, 16777619) >>> 0;
  };
  mix(width & 0xff);
  mix((width >> 8) & 0xff);
  mix(height & 0xff);
  mix((height >> 8) & 0xff);
  mix(data.length & 0xff);
  mix((data.length >> 8) & 0xff);
  mix((data.length >> 16) & 0xff);

  const maxSamples = 256;
  const step = Math.max(1, Math.floor(data.length / maxSamples));
  for (let i = 0; i < data.length; i += step) {
    mix(data[i]);
  }
  if (data.length > 0) {
    mix(data[data.length - 1]);
  }
  return `img:${width}x${height}:${hash.toString(16).padStart(8, "0")}`;
}

export interface VectorGraphicOpBox {
  bbox: PdfBbox;
  /** Number of segments / primitives in this single PDF path op. */
  segmentCount: number;
  /** True for filled rects/bars/polygons, false for bare strokes. */
  filled: boolean;
}

/**
 * Clusters PDF vector drawing bounding boxes into meaningful diagram / chart /
 * graph regions while ignoring:
 *  - Thin divider lines / underlines / table borders alone
 *  - Full-page outer border frames / background tints
 *  - Tiny decorative bullet dots or icons
 */
export function detectVectorGraphicClusters(
  ops: ReadonlyArray<VectorGraphicOpBox>,
  pageWidth: number,
  pageHeight: number,
  options?: {
    mergeMarginPt?: number;
    minClusterOps?: number;
    minWidthPt?: number;
    minHeightPt?: number;
  },
): VisualRegionCandidate[] {
  if (!ops.length || pageWidth <= 0 || pageHeight <= 0) return [];
  const pageArea = pageWidth * pageHeight;
  const mergeMargin = options?.mergeMarginPt ?? Math.max(14, Math.min(pageWidth, pageHeight) * 0.032);
  const minOps = options?.minClusterOps ?? 4;
  const minW = options?.minWidthPt ?? Math.max(56, pageWidth * 0.12);
  const minH = options?.minHeightPt ?? Math.max(44, pageHeight * 0.06);

  // Filter out full-page background rectangles and ultra-thin microscopic noise
  const usable = ops.filter((op) => {
    const [, , w, h] = op.bbox;
    if (w <= 0.5 && h <= 0.5) return false;
    const area = w * h;
    // Drop full-page background fills / outer frames
    if (area > pageArea * 0.78) return false;
    if (w > pageWidth * 0.94 && h > pageHeight * 0.94) return false;
    return true;
  });

  if (usable.length < 2) return [];

  interface Cluster {
    bbox: PdfBbox;
    opCount: number;
    segmentTotal: number;
    filledCount: number;
  }

  const expand = (b: PdfBbox, m: number): PdfBbox => [b[0] - m, b[1] - m, b[2] + m * 2, b[3] + m * 2];

  const clusters: Cluster[] = usable.map((op) => ({
    bbox: [op.bbox[0], op.bbox[1], Math.max(1, op.bbox[2]), Math.max(1, op.bbox[3])],
    opCount: 1,
    segmentTotal: Math.max(1, op.segmentCount),
    filledCount: op.filled ? 1 : 0,
  }));

  // Agglomerative proximity merge (bounded loop for speed on vector-heavy pages)
  let merged = true;
  let guard = 0;
  while (merged && guard < 12) {
    merged = false;
    guard += 1;
    for (let i = 0; i < clusters.length; i++) {
      const a = clusters[i];
      if (!a) continue;
      for (let j = i + 1; j < clusters.length; j++) {
        const b = clusters[j];
        if (!b) continue;
        if (bboxOverlapArea(expand(a.bbox, mergeMargin), b.bbox) > 0) {
          a.bbox = mergeBboxes(a.bbox, b.bbox);
          a.opCount += b.opCount;
          a.segmentTotal += b.segmentTotal;
          a.filledCount += b.filledCount;
          clusters.splice(j, 1);
          j -= 1;
          merged = true;
        }
      }
    }
  }

  const results: VisualRegionCandidate[] = [];
  clusters.forEach((c, idx) => {
    const [x, y, w, h] = c.bbox;
    const area = w * h;
    // Skip tiny icons, isolated underline runs, or sparse single boxes
    if (w < minW || h < minH) return;
    if (area > pageArea * 0.85) return;
    if (c.opCount < minOps && c.segmentTotal < 8) return;

    // Heuristic: filled bar-like clusters lean "chart", multi-stroke drawings lean "diagram"
    const visualKind: ImageVisualKind =
      c.filledCount >= Math.max(2, Math.floor(c.opCount * 0.45)) ? "chart" : "diagram";

    results.push({
      id: `vec-${idx}`,
      source: "vector-cluster",
      bbox: [
        Math.max(0, x),
        Math.max(0, y),
        Math.min(pageWidth - Math.max(0, x), w),
        Math.min(pageHeight - Math.max(0, y), h),
      ],
      needsRegionRender: true,
      visualKind,
      opCount: c.opCount,
    });
  });

  return results;
}

/**
 * Deduplicates visual candidates across raster XObjects, inline images, and
 * vector graphic clusters. Keeps the richest representation when boxes overlap:
 *  - Vector cluster covering an un-labeled raster chart keeps the vector crop
 *    (so axis labels/arrows/text drawn as vectors around an embedded image stay intact!)
 *  - Two overlapping raster candidates keep the higher-area / cleaner one.
 */
export function mergeVisualCandidates(
  candidates: ReadonlyArray<VisualRegionCandidate>,
  maxPerPage = 24,
): VisualRegionCandidate[] {
  if (!candidates.length) return [];

  const sorted = [...candidates].sort((a, b) => {
    // Prefer raster-xobject/inline over mask, and larger area first
    const areaDiff = bboxArea(b.bbox) - bboxArea(a.bbox);
    if (Math.abs(areaDiff) > 50) return areaDiff;
    return (b.opCount ?? 0) - (a.opCount ?? 0);
  });

  const kept: VisualRegionCandidate[] = [];
  for (const cand of sorted) {
    if (bboxArea(cand.bbox) <= 0) continue;

    let mergedIntoExisting = false;
    for (let i = 0; i < kept.length; i++) {
      const ex = kept[i];
      const iou = bboxIoU(ex.bbox, cand.bbox);
      const candInsideEx = bboxContainsRatio(ex.bbox, cand.bbox);
      const exInsideCand = bboxContainsRatio(cand.bbox, ex.bbox);

      if (iou >= 0.55 || candInsideEx >= 0.72) {
        // If a vector cluster overlaps a raster candidate, expand & mark for rendered-region crop
        // so overlaid arrows, axes, labels, and legends are preserved together in one clean figure!
        if (cand.source === "vector-cluster" && ex.source !== "vector-cluster") {
          ex.bbox = mergeBboxes(ex.bbox, cand.bbox);
          ex.needsRegionRender = true;
          if (ex.visualKind === "image") ex.visualKind = cand.visualKind;
        }
        mergedIntoExisting = true;
        break;
      }

      if (exInsideCand >= 0.72 && cand.source === "vector-cluster") {
        // Larger vector diagram encloses a smaller image: keep combined rendered region
        ex.bbox = mergeBboxes(ex.bbox, cand.bbox);
        ex.needsRegionRender = true;
        if (ex.visualKind === "image") ex.visualKind = cand.visualKind;
        mergedIntoExisting = true;
        break;
      }
    }

    if (!mergedIntoExisting) {
      kept.push({ ...cand, bbox: [...cand.bbox] as PdfBbox });
    }
    if (kept.length >= maxPerPage) break;
  }

  // Reading order top-to-bottom (PDF Y descending), then left-to-right
  kept.sort((a, b) => {
    const aTop = a.bbox[1] + a.bbox[3];
    const bTop = b.bbox[1] + b.bbox[3];
    if (Math.abs(aTop - bTop) > 18) return bTop - aTop;
    return a.bbox[0] - b.bbox[0];
  });

  return kept;
}

/**
 * Computes a safe adaptive pixel crop rectangle on a rendered page canvas
 * corresponding to a PDF bottom-up bounding box `[x, y, w, h]`.
 */
export function computeVisualRegionClip(input: {
  bbox: PdfBbox;
  pageWidth: number;
  pageHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  paddingPt?: number;
}): { sx: number; sy: number; sw: number; sh: number } {
  const pad = input.paddingPt ?? 4;
  const scaleX = input.canvasWidth / Math.max(1, input.pageWidth);
  const scaleY = input.canvasHeight / Math.max(1, input.pageHeight);

  const bx = Math.max(0, input.bbox[0] - pad);
  const by = Math.max(0, input.bbox[1] - pad);
  const br = Math.min(input.pageWidth, input.bbox[0] + input.bbox[2] + pad);
  const bt = Math.min(input.pageHeight, input.bbox[1] + input.bbox[3] + pad);

  const sx = Math.max(0, Math.floor(bx * scaleX));
  // Convert bottom-up PDF Y into top-down canvas Y
  const sy = Math.max(0, Math.floor((input.pageHeight - bt) * scaleY));
  const sw = Math.max(1, Math.min(input.canvasWidth - sx, Math.ceil((br - bx) * scaleX)));
  const sh = Math.max(1, Math.min(input.canvasHeight - sy, Math.ceil((bt - by) * scaleY)));

  return { sx, sy, sw, sh };
}

/**
 * Chooses an adaptive render scale so diagram labels & chart text stay sharp
 * without blowing up RAM/IndexedDB on huge poster PDFs.
 */
export function computeAdaptivePageRenderScale(
  pageWidth: number,
  pageHeight: number,
  targetLongEdgePx = 1400,
): number {
  const maxDim = Math.max(1, pageWidth, pageHeight);
  const raw = targetLongEdgePx / maxDim;
  return Math.min(2.4, Math.max(1.0, raw));
}

function getBlockCenterY(block: Block): number | null {
  if (!block.bbox || block.bbox.length < 4) return null;
  return block.bbox[1] + block.bbox[3] * 0.5;
}

function getBlockTopY(block: Block): number | null {
  if (!block.bbox || block.bbox.length < 4) return null;
  return block.bbox[1] + block.bbox[3];
}

/**
 * Interleaves visual blocks (`image`, `figure`, `diagram`, `chart`, etc.) into
 * their TRUE logical reading order among `textBlocks` using PDF bottom-up Y
 * coordinates, and preserves column grouping when text spans multiple columns.
 */
export function interleaveVisualBlocksWithText(
  textBlocks: ReadonlyArray<Block>,
  visualBlocks: ReadonlyArray<ImageBlock>,
  pageWidth = 600,
): Block[] {
  if (!visualBlocks.length) return [...textBlocks];
  if (!textBlocks.length) return [...visualBlocks];

  // Detect if text blocks actually have two distinct horizontal columns
  const textWithBbox = textBlocks.filter((b) => b.bbox && b.bbox.length === 4);
  const leftColCount = textWithBbox.filter((b) => b.bbox![0] + b.bbox![2] <= pageWidth * 0.54).length;
  const rightColCount = textWithBbox.filter((b) => b.bbox![0] >= pageWidth * 0.46).length;
  const hasTwoColumns = textWithBbox.length >= 4 && leftColCount >= 2 && rightColCount >= 2;

  const columnOf = (b: Block): 0 | 1 | 2 => {
    if (!hasTwoColumns || !b.bbox) return 0;
    const [x, , w] = b.bbox;
    // Full-width spanning elements stay in band 0 (sorted directly by Y)
    if (w >= pageWidth * 0.62) return 0;
    return x + w * 0.5 < pageWidth * 0.5 ? 1 : 2;
  };

  // Start from text blocks in their already-resolved reading order and insert
  // each visual block right before the first text block whose top Y lies BELOW
  // the visual's center Y (matching column when in two-column layouts).
  const result: Block[] = [...textBlocks];
  const orderedVisuals = [...visualBlocks].sort((a, b) => {
    const aTop = getBlockTopY(a) ?? 0;
    const bTop = getBlockTopY(b) ?? 0;
    return bTop - aTop;
  });

  for (const vis of orderedVisuals) {
    const visCenterY = getBlockCenterY(vis);
    if (visCenterY === null) {
      result.push(vis);
      continue;
    }
    const visCol = columnOf(vis);
    let insertAt = result.length;

    for (let i = 0; i < result.length; i++) {
      const candidate = result[i];
      if (candidate.type === "pagebreak") {
        insertAt = i;
        break;
      }
      const candTopY = getBlockTopY(candidate);
      if (candTopY === null) continue;
      const candCol = columnOf(candidate);

      if (hasTwoColumns && visCol !== 0 && candCol !== 0 && visCol !== candCol) {
        // In a 2-column page, never jump into the opposite column solely by Y
        continue;
      }
      // In PDF bottom-up coords, a text block strictly below the visual has a smaller topY
      if (candTopY <= visCenterY + 6) {
        insertAt = i;
        break;
      }
    }

    result.splice(insertAt, 0, vis);
  }

  return result;
}

/**
 * Links nearby caption blocks (`Figure 1 — ...`, `Chart 2: ...`, `चित्र 1`)
 * directly onto their associated `ImageBlock` so captions never float detached
 * and aren't duplicated twice in the DOM.
 */
export function linkCaptionsToVisuals(blocks: ReadonlyArray<Block>): Block[] {
  if (!blocks.length) return [];
  const out: Block[] = blocks.map((b) => ({ ...b }));
  const dropIndices = new Set<number>();

  for (let i = 0; i < out.length; i++) {
    const blk = out[i];
    if (blk.type !== "paragraph") continue;
    const parsed = parseVisualCaption(blk.text);
    if (!parsed) continue;
    // Do not absorb Table captions into an image block unless no table is adjacent
    const isTableCaption = parsed.kind === "table-image";

    // Look immediately above (i - 1) or immediately below (i + 1) for a visual block
    const prev = i > 0 ? out[i - 1] : null;
    const next = i + 1 < out.length ? out[i + 1] : null;

    let target: Block | null = null;
    if (!isTableCaption && prev && prev.type === "image" && !prev.caption && !prev.fullPage) {
      target = prev;
    } else if (!isTableCaption && next && next.type === "image" && !next.caption && !next.fullPage) {
      target = next;
    } else if (isTableCaption && next && next.type === "table" && !next.caption) {
      target = next;
    } else if (isTableCaption && prev && prev.type === "table" && !prev.caption) {
      target = prev;
    }

    if (target && target.type === "image") {
      target.caption = parsed.full;
      target.figureLabel = parsed.label;
      if (!target.visualKind || target.visualKind === "image") {
        target.visualKind = parsed.kind;
      }
      target.alt = parsed.full;
      dropIndices.add(i);
    } else if (target && target.type === "table") {
      target.caption = parsed.full;
      dropIndices.add(i);
    }
  }

  return out.filter((_, idx) => !dropIndices.has(idx));
}

function tokenizeForDedupe(text: string): string[] {
  return (text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2);
}

/**
 * Removes OCR text segments that are already present in the page's digital PDF
 * text layer so users never see duplicate paragraphs below an image.
 * Preserves unique text actually embedded inside diagrams, charts, photos, and
 * screenshots (Hindi, Urdu, Arabic, English, etc.).
 */
export function dedupeOcrTextAgainstPageText(
  ocrText: string,
  pageText: string,
): { text: string; keptRatio: number } {
  const cleanOcr = (ocrText || "").replace(/\s+/g, " ").trim();
  if (!cleanOcr) return { text: "", keptRatio: 0 };

  const ocrTokens = tokenizeForDedupe(cleanOcr);
  if (ocrTokens.length === 0) return { text: "", keptRatio: 0 };

  // Filter out pure punctuation/speckle noise
  const alphaNumLen = cleanOcr.replace(/[^\p{L}\p{N}]+/gu, "").length;
  if (alphaNumLen < 3) return { text: "", keptRatio: 0 };

  const pageTokens = new Set(tokenizeForDedupe(pageText));
  if (pageTokens.size === 0) return { text: cleanOcr, keptRatio: 1 };

  let uniqueCount = 0;
  for (const tok of ocrTokens) {
    if (!pageTokens.has(tok)) uniqueCount += 1;
  }
  const keptRatio = uniqueCount / ocrTokens.length;

  // If >= 80% of recognized tokens already exist in the page's selectable PDF text,
  // treat it as duplicate text overlay rather than genuine image-embedded text.
  if (keptRatio < 0.2) {
    return { text: "", keptRatio };
  }

  return { text: cleanOcr, keptRatio };
}
