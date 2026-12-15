import type { Direction, PageClassificationSummary } from "../reader/types";
import { assessPageText } from "../reader/quality";

export interface PdfTextSpanSignal {
  str: string;
  x: number;
  y: number;
  width: number;
}

export interface RawPageSignals {
  pageNumber: number;
  pageWidth: number;
  pageHeight: number;
  textSpans: PdfTextSpanSignal[];
  rawLines: string[];
  imageOpCount: number;
  lineRuleCount: number;
  hasInvisibleOcrText?: boolean;
}

const DEVANAGARI_RE = /[\u0900-\u097F]/g;
const ARABIC_URDU_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g;
const LATIN_RE = /[A-Za-z]/g;

export function detectPageLanguageHint(text: string): { scriptProfile: string; dir: Direction } {
  const clean = text.trim();
  if (!clean) return { scriptProfile: "und", dir: "ltr" };

  const dev = (clean.match(DEVANAGARI_RE) || []).length;
  const arb = (clean.match(ARABIC_URDU_RE) || []).length;
  const lat = (clean.match(LATIN_RE) || []).length;
  const totalAlpha = dev + arb + lat;

  if (totalAlpha === 0) return { scriptProfile: "und", dir: "ltr" };
  if (arb > dev && arb >= totalAlpha * 0.25) {
    const hasUrduChars = /[پچژگٹڈڑںےہ]/.test(clean);
    return { scriptProfile: hasUrduChars ? "ur" : "ar", dir: "rtl" };
  }
  if (dev >= totalAlpha * 0.2 && lat >= totalAlpha * 0.2) {
    return { scriptProfile: "hi-en", dir: "ltr" };
  }
  if (dev >= totalAlpha * 0.25) {
    return { scriptProfile: "hi", dir: "ltr" };
  }
  return { scriptProfile: "en", dir: "ltr" };
}

function isTabularYBuckets(yBuckets: Map<number, PdfTextSpanSignal[]>): boolean {
  let multiCellRows = 0;
  let totalCells = 0;
  let shortOrNumericCells = 0;

  for (const row of yBuckets.values()) {
    if (row.length < 2) continue;
    const sorted = [...row].sort((a, b) => a.x - b.x);
    let wideGaps = 0;
    for (let i = 1; i < sorted.length; i++) {
      const prevEnd = sorted[i - 1].x + Math.max(8, sorted[i - 1].width);
      if (sorted[i].x - prevEnd > 22) wideGaps += 1;
    }
    if (wideGaps >= 1) {
      multiCellRows += 1;
      for (const cell of sorted) {
        const clean = cell.str.trim();
        totalCells += 1;
        if (
          clean.split(/\s+/).length <= 2 &&
          clean.length <= 20 &&
          (/^(?:[-+]?\$?\d[\d,.]*(?:%|ms|s|kg|mb|gb|km)?|n\/a)$/i.test(clean) || clean.length <= 12)
        ) {
          shortOrNumericCells += 1;
        }
      }
    }
  }

  return multiCellRows >= 3 && totalCells >= 6 && shortOrNumericCells >= totalCells * 0.65;
}

/**
 * Estimates whether a PDF page contains 1, 2, or 3 text columns by measuring
 * distinct X-interval gutters across substantial text spans.
 */
export function estimatePageColumns(
  items: PdfTextSpanSignal[],
  pageWidth: number,
): 1 | 2 | 3 {
  if (items.length < 4 || pageWidth <= 0) return 1;

  const leftItems = items.filter((i) => i.x < pageWidth * 0.42 && i.str.trim().length > 1);
  const midItems = items.filter((i) => i.x >= pageWidth * 0.34 && i.x <= pageWidth * 0.66 && i.str.trim().length > 1);
  const rightItems = items.filter((i) => i.x > pageWidth * 0.48 && i.str.trim().length > 1);

  const band3A = items.filter(
    (i) => i.str.trim().length > 2 && i.x < pageWidth * 0.31 && i.x + i.width > pageWidth * 0.35,
  );
  const band3B = items.filter(
    (i) => i.str.trim().length > 2 && i.x < pageWidth * 0.64 && i.x + i.width > pageWidth * 0.68,
  );

  let dualRowPairs = 0;
  let tripleRowTriples = 0;
  const yBuckets = new Map<number, PdfTextSpanSignal[]>();
  for (const item of items) {
    if (!item.str.trim()) continue;
    const yb = Math.round(item.y / 6) * 6;
    const arr = yBuckets.get(yb) ?? [];
    arr.push(item);
    yBuckets.set(yb, arr);
  }

  // Do not misclassify aligned data tables as multi-column prose
  if (isTabularYBuckets(yBuckets)) {
    return 1;
  }

  for (const row of yBuckets.values()) {
    if (row.length < 2) continue;
    const sorted = [...row].sort((a, b) => a.x - b.x);
    let wideGaps = 0;
    for (let i = 1; i < sorted.length; i++) {
      const prevEnd = sorted[i - 1].x + Math.max(8, sorted[i - 1].width);
      if (sorted[i].x - prevEnd > pageWidth * 0.045) {
        wideGaps += 1;
      }
    }
    if (wideGaps >= 2) tripleRowTriples += 1;
    else if (
      wideGaps === 1 &&
      sorted[sorted.length - 1].x > pageWidth * 0.48 &&
      sorted[0].x < pageWidth * 0.42
    ) {
      dualRowPairs += 1;
    }
  }

  if (
    tripleRowTriples >= 3 &&
    leftItems.length >= 3 &&
    midItems.length >= 3 &&
    rightItems.length >= 3 &&
    band3A.length <= Math.max(2, items.length * 0.12) &&
    band3B.length <= Math.max(2, items.length * 0.12)
  ) {
    return 3;
  }

  if (dualRowPairs >= 3 && leftItems.length >= 3 && rightItems.length >= 3) {
    return 2;
  }
  return 1;
}

/**
 * Classifies an individual PDF page as digital, scanned, mixed, or unreadable
 * using extracted text count, font encoding health, raster image operators,
 * and column/table cues.
 */
export function classifyPdfPage(
  signals: RawPageSignals,
): PageClassificationSummary & { dir: Direction; needsOcr: boolean } {
  const joined = signals.textSpans.map((i) => i.str).join(" ").trim();
  const nonWsCount = joined.replace(/\s+/g, "").length;
  const hasImages = signals.imageOpCount > 0;
  const quality = assessPageText(signals.rawLines, {
    hasInvisibleOcrText: signals.hasInvisibleOcrText,
    hasFullPageImage: hasImages,
  });
  const { scriptProfile, dir } = detectPageLanguageHint(joined);
  const columns = estimatePageColumns(signals.textSpans, signals.pageWidth);

  const yBuckets = new Map<number, PdfTextSpanSignal[]>();
  for (const item of signals.textSpans) {
    if (!item.str.trim()) continue;
    const yb = Math.round(item.y / 6) * 6;
    const arr = yBuckets.get(yb) ?? [];
    arr.push(item);
    yBuckets.set(yb, arr);
  }
  const hasTables =
    (signals.lineRuleCount >= 4 && signals.textSpans.length >= 6) || isTabularYBuckets(yBuckets);

  let classification: PageClassificationSummary["classification"] = "digital";
  let decision: PageClassificationSummary["decision"] = "digital_text";
  let needsOcr = false;
  let confidence = 0.99;

  if (nonWsCount < 25) {
    if (hasImages) {
      classification = "scanned";
      decision = "ocr";
      needsOcr = true;
      confidence = 0.78;
    } else if (signals.textSpans.length === 0) {
      classification = "unreadable";
      decision = "raster_fallback";
      needsOcr = false;
      confidence = 0;
    } else {
      classification = "digital";
      decision = "digital_text";
      needsOcr = false;
      confidence = 0.95;
    }
  } else if (quality.unusable) {
    classification = hasImages ? "scanned" : "mixed";
    decision = hasImages ? "ocr" : "raster_fallback";
    // Trigger raster/OCR fallback even when glyph damage occurs without embedded image XObjects
    needsOcr =
      hasImages ||
      quality.reason === "glyph-damage" ||
      quality.reason === "broken-script" ||
      quality.reason === "ocr-noise";
    confidence = Number(Math.max(0.2, 1 - quality.glyphDamage - quality.garbageRatio).toFixed(3));
  } else if (hasImages && nonWsCount < 140) {
    classification = "mixed";
    decision = "hybrid";
    needsOcr = true;
    confidence = 0.85;
  } else {
    classification = "digital";
    decision = "digital_text";
    needsOcr = false;
    confidence = Number(Math.max(0.75, 1 - quality.glyphDamage).toFixed(3));
  }

  return {
    page: signals.pageNumber,
    classification,
    decision,
    columns,
    hasImages,
    hasTables,
    scriptProfile,
    confidence,
    dir,
    needsOcr,
  };
}
