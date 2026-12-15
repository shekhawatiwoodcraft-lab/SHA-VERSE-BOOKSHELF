import type { Block } from "./types";
import { isBoilerplate, isGarbageLine } from "./quality";
import { isHiddenMetadata, normalizeReaderText } from "./sanitize";
import { reconcileRunsWithBlockText } from "./integrity";

export interface InferOcrLanguageInput {
  ocrLanguage?: string;
  metadataLanguage?: string;
  title?: string;
  author?: string;
  sampleTexts?: string[];
}

/**
 * Choose a clean OCR language string based on explicit user option, PDF metadata,
 * sampled text layers across the book, and title/author hints.
 * Avoids forcing multi-script "eng+hin" on Latin/English books where Tesseract
 * hallucinates Devanagari particles out of scanned paper grain.
 */
export function inferBookOcrLanguage({
  ocrLanguage,
  metadataLanguage,
  title,
  author,
  sampleTexts = [],
}: InferOcrLanguageInput): string {
  const explicit = (ocrLanguage || "").trim();
  if (explicit && !/^(auto|und|unknown|default)$/i.test(explicit)) {
    return explicit;
  }

  const meta = (metadataLanguage || "").trim().toLowerCase();
  if (meta && !/^(auto|und|unknown|default)$/i.test(meta)) {
    const base = meta.split(/[-_]/)[0];
    if (base === "en" || base === "eng" || base === "english") return "eng";
    if (base === "hi" || base === "hin" || base === "hindi") return "hin+eng";
    if (base === "ur" || base === "urd" || base === "urdu") return "urd+eng";
    if (base === "ar" || base === "ara" || base === "arabic") return "ara+eng";
    return meta;
  }

  const joinedSamples = sampleTexts.join(" ");
  const sampleDevanagari = joinedSamples.match(/[\u0900-\u097F]/g)?.length ?? 0;
  if (sampleDevanagari >= 6) return "hin+eng";

  const sampleRtl = joinedSamples.match(/[\u0600-\u06FF]/g)?.length ?? 0;
  if (sampleRtl >= 6) {
    return /[ٹڈڑںےہھچپژگ]/.test(joinedSamples) ? "urd+eng" : "ara+eng";
  }

  const sampleLatin = joinedSamples.match(/[A-Za-zÀ-ÿ]/g)?.length ?? 0;
  if (sampleLatin >= 20) return "eng";

  const metaTitle = `${title || ""} ${author || ""}`.trim();
  if (/[\u0900-\u097F]/.test(metaTitle) || /\b(?:hindi|devanagari|sanskrit|marathi|nepali)\b/i.test(metaTitle)) {
    return "hin+eng";
  }
  if (/[\u0600-\u06FF]/.test(metaTitle) || /\b(?:urdu)\b/i.test(metaTitle)) {
    return "urd+eng";
  }
  if (/\b(?:arabic)\b/i.test(metaTitle)) {
    return "ara+eng";
  }

  // Default cleanly to English for Latin-titled / untagged scans so speckles don't invent Hindi glyphs
  return "eng";
}

export interface PageImageFilterInput {
  hasUsableText: boolean;
  hasInvisibleOcrText: boolean;
  pageWidth: number;
  pageHeight: number;
  paintedWidth: number;
  paintedHeight: number;
  rawWidth: number;
  rawHeight: number;
}

/**
 * Determine whether an image XObject extracted from a PDF page is actually a
 * full-page background scan / MRC scan layer behind OCR text rather than an
 * inline figure/diagram.
 */
export function shouldSkipExtractedPageImage({
  hasUsableText,
  hasInvisibleOcrText,
  pageWidth,
  pageHeight,
  paintedWidth,
  paintedHeight,
  rawWidth,
  rawHeight,
}: PageImageFilterInput): boolean {
  if (!hasUsableText) return false;

  const safePageW = Math.max(1, pageWidth);
  const safePageH = Math.max(1, pageHeight);
  const paintedAreaRatio =
    paintedWidth > 0 && paintedHeight > 0
      ? (paintedWidth * paintedHeight) / (safePageW * safePageH)
      : 0;

  // PDFs with invisible OCR text (TextRenderingMode === 3) draw the page scan behind text
  if (hasInvisibleOcrText && (paintedAreaRatio === 0 || paintedAreaRatio >= 0.25)) {
    return true;
  }

  // Full-page or near-full-page image behind extracted digital text
  if (paintedAreaRatio >= 0.45) return true;
  if (paintedWidth >= safePageW * 0.72 && paintedHeight >= safePageH * 0.62) return true;

  // Fallback when CTM transform was unavailable/identity while raw image matches page scan proportions
  if (
    paintedAreaRatio === 0 &&
    rawWidth >= 450 &&
    rawHeight >= 600 &&
    rawHeight / Math.max(1, rawWidth) >= 1.15
  ) {
    return true;
  }

  return false;
}

/**
 * Returns true when an RGBA page image's interior (ignoring outer 12% binding/shadow
 * margins) has virtually no contrast or ink strokes — e.g. blank yellowed flyleafs
 * or endpapers in Archive.org scanned books.
 */
export function isMostlyBlankPageRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): boolean {
  if (width < 32 || height < 32 || rgba.length < width * height * 4) return false;
  const x0 = Math.floor(width * 0.12);
  const x1 = Math.ceil(width * 0.88);
  const y0 = Math.floor(height * 0.12);
  const y1 = Math.ceil(height * 0.88);
  const stepX = Math.max(1, Math.floor((x1 - x0) / 96));
  const stepY = Math.max(1, Math.floor((y1 - y0) / 128));

  const samples: number[] = [];
  for (let y = y0; y < y1; y += stepY) {
    for (let x = x0; x < x1; x += stepX) {
      const idx = (y * width + x) * 4;
      const lum = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      samples.push(lum);
    }
  }
  if (samples.length < 24) return false;

  const sorted = [...samples].sort((a, b) => a - b);
  const p5 = sorted[Math.floor(sorted.length * 0.05)];
  const p50 = sorted[Math.floor(sorted.length * 0.5)];
  const p95 = sorted[Math.floor(sorted.length * 0.95)];

  let distinctInkCount = 0;
  for (const lum of samples) {
    if (Math.abs(lum - p50) >= 30) distinctInkCount += 1;
  }

  return p95 - p5 < 34 && distinctInkCount / samples.length < 0.002;
}

/**
 * Defensive filter applied before rendering flowing blocks:
 * drops OCR garbage lines, hidden metadata, and redundant fullPage scan images
 * on any page that already has >= 40 characters of readable extracted prose.
 */
export function sanitizeAndFilterFlowingBlocks(rawBlocks: Block[]): Block[] {
  const proseCharsByPage = new Map<number, number>();
  for (const block of rawBlocks) {
    let chars = 0;
    if (block.type === "paragraph" || block.type === "heading") {
      const clean = normalizeReaderText(block.text);
      if (clean && !isHiddenMetadata(clean) && !isBoilerplate(clean) && !isGarbageLine(clean)) {
        chars = clean.length;
      }
    } else if (block.type === "list") {
      chars = block.items.join(" ").trim().length;
    } else if (block.type === "table") {
      chars = block.rows.flat().join(" ").trim().length;
    }
    if (chars > 0) {
      proseCharsByPage.set(block.page, (proseCharsByPage.get(block.page) ?? 0) + chars);
    }
  }

  const out: Block[] = [];
  for (const raw of rawBlocks) {
    if (raw.type === "paragraph" || raw.type === "heading") {
      const text = normalizeReaderText(raw.text);
      if (!text || isHiddenMetadata(text) || isBoilerplate(text) || isGarbageLine(text)) continue;
      const reconciled = reconcileRunsWithBlockText(text, raw.runs);
      out.push({
        ...raw,
        text,
        ...(reconciled.runs ? { runs: reconciled.runs } : { runs: undefined }),
      });
    } else if (
      raw.type === "image" &&
      raw.fullPage &&
      (proseCharsByPage.get(raw.page) ?? 0) >= 40
    ) {
      continue;
    } else {
      out.push(raw);
    }
  }
  return out;
}
