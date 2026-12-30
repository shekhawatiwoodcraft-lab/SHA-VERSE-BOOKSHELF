/**
 * Universal Reading Quality Diagnostics & Trust Engine.
 *
 * Classifies every ReflowBook honestly into one of three reader trust states:
 *   - `verified`: Clean digital text extraction, trustworthy for Flow Mode.
 *   - `needs_review`: Some pages used OCR, legacy Hindi conversion, low confidence,
 *                     unmapped glyphs, or had retention warnings — inspect Original PDF if unsure.
 *   - `image_fallback`: Text could not be extracted reliably; pages render cleanly
 *                       as original page images instead of showing corrupted words.
 *
 * Pinpoints exact root causes across Extraction, OCR, Unicode/Encoding,
 * Font Rendering, and Paragraph Reconstruction — never rewriting original words.
 */
import type { ReflowBook } from "./types";

export type ReadingTrustStatus = "verified" | "needs_review" | "image_fallback";

export type DiagnosticCategory =
  | "extraction"
  | "ocr"
  | "unicode"
  | "font"
  | "paragraph";

export interface DiagnosticRootCause {
  category: DiagnosticCategory;
  severity: "info" | "warning" | "error";
  title: string;
  message: string;
  pages?: number[];
}

export interface BookReadingDiagnostics {
  status: ReadingTrustStatus;
  badgeLabel: string;
  summary: string;
  rootCauses: DiagnosticRootCause[];
  pageStatuses: Record<number, ReadingTrustStatus>;
  verifiedPages: number[];
  reviewPages: number[];
  fallbackPages: number[];
  stats: {
    totalPages: number;
    digitalPages: number;
    ocrPages: number;
    imageFallbackPages: number;
    retentionPercent: number | null;
    retentionBasis: "exact" | "estimated" | "unavailable";
    avgConfidencePercent: number | null;
  };
}

function uniqueSorted(pages: number[]): number[] {
  return Array.from(new Set(pages.filter((p) => Number.isFinite(p) && p >= 1))).sort((a, b) => a - b);
}

/** Compute an honest 3-state quality verdict and exact root-cause breakdown for any ReflowBook. */
export function diagnoseBookReadingQuality(book: ReflowBook): BookReadingDiagnostics {
  const report = book.meta.qualityReport;
  const integrity = report?.integrity;
  const totalPages = Math.max(1, book.meta.totalPages || 1);

  const pageStatuses: Record<number, ReadingTrustStatus> = {};
  const fallbackSet = new Set<number>();
  const reviewSet = new Set<number>();
  const rootCauses: DiagnosticRootCause[] = [];

  // Derive page-level states from pageClassifications + blocks + integrity warnings
  if (report?.pageClassifications?.length) {
    for (const pc of report.pageClassifications) {
      if (pc.decision === "raster_fallback" || pc.classification === "unreadable") {
        fallbackSet.add(pc.page);
      } else if (pc.decision === "ocr" || pc.confidence < 0.78) {
        reviewSet.add(pc.page);
      }
    }
  } else {
    for (const block of book.blocks) {
      if (block.type === "image" && block.fullPage) {
        fallbackSet.add(block.page);
      } else if (block.sourceType === "ocr" || block.lowConfidence) {
        reviewSet.add(block.page);
      }
    }
  }

  for (const p of report?.lowConfidencePages ?? []) {
    if (!fallbackSet.has(p)) reviewSet.add(p);
  }
  for (const p of report?.legacyHindiPages ?? []) {
    if (!fallbackSet.has(p)) reviewSet.add(p);
  }

  const ocrPages = report?.ocrPages ?? book.meta.ocrPages ?? 0;
  const imageFallbackPages =
    report?.rasterizedPages ?? book.meta.rasterizedPages ?? fallbackSet.size;
  const digitalPages =
    report?.digitalPages ?? Math.max(0, totalPages - ocrPages - imageFallbackPages);

  // Root-cause analysis across the 5 failure domains
  if (imageFallbackPages > 0) {
    rootCauses.push({
      category: "ocr",
      severity: imageFallbackPages >= Math.ceil(totalPages * 0.5) ? "error" : "warning",
      title: "Original page image fallback",
      message: `${imageFallbackPages} page${imageFallbackPages === 1 ? "" : "s"} could not be extracted reliably and are shown as original images to prevent corrupted words.`,
      pages: uniqueSorted(Array.from(fallbackSet)),
    });
  }

  if (ocrPages > 0) {
    const lowConfOcr = (report?.lowConfidencePages ?? []).filter((p) => !fallbackSet.has(p));
    rootCauses.push({
      category: "ocr",
      severity: lowConfOcr.length > 0 ? "warning" : "info",
      title: "Scanned pages converted with OCR",
      message: `${ocrPages} scanned page${ocrPages === 1 ? "" : "s"} used OCR text recognition. Verify critical spellings, numbers, or diacritics against Original PDF.`,
      pages: lowConfOcr.length ? uniqueSorted(lowConfOcr) : undefined,
    });
  }

  const legacyHindiPages = report?.legacyHindiPages ?? integrity?.legacyHindiPagesConverted ?? [];
  if (legacyHindiPages.length > 0) {
    rootCauses.push({
      category: "font",
      severity: "warning",
      title: "Legacy Hindi font mapping",
      message: `Converted non-Unicode legacy Hindi font encoding (KrutiDev/Chanakya style) on ${legacyHindiPages.length} page${legacyHindiPages.length === 1 ? "" : "s"}.`,
      pages: uniqueSorted(legacyHindiPages),
    });
  }

  if (integrity) {
    const warningPages = (code: string) =>
      uniqueSorted(
        integrity.warnings
          .filter((w) => w.code === code && typeof w.page === "number")
          .map((w) => w.page as number),
      );

    for (const w of integrity.warnings) {
      if (typeof w.page === "number" && !fallbackSet.has(w.page) && w.severity !== "info") {
        reviewSet.add(w.page);
      }
    }

    if (integrity.puaGlyphsUnmapped > 0) {
      rootCauses.push({
        category: "unicode",
        severity: "warning",
        title: "Unmapped font glyphs",
        message: `${integrity.puaGlyphsUnmapped} private-use glyph${integrity.puaGlyphsUnmapped === 1 ? "" : "s"} lacked Unicode mapping in the source PDF font.`,
      });
    }

    const matraPages = warningPages("SCRIPT_MATRA_WARNING");
    if (matraPages.length > 0) {
      rootCauses.push({
        category: "unicode",
        severity: "warning",
        title: "Devanagari vowel-sign check",
        message: `Low matra density detected on page(s) ${matraPages.slice(0, 6).join(", ")}. Source PDF ToUnicode mapping may be incomplete.`,
        pages: matraPages,
      });
    }

    const lowLegacyPages = warningPages("LOW_CONFIDENCE_LEGACY_FONT");
    if (lowLegacyPages.length > 0) {
      rootCauses.push({
        category: "font",
        severity: "warning",
        title: "Unverified legacy font",
        message: `Legacy Hindi font could not be verified confidently on page(s) ${lowLegacyPages.slice(0, 6).join(", ")}; original text was preserved safely.`,
        pages: lowLegacyPages,
      });
    }

    if (
      integrity.retentionBasis !== "unavailable" &&
      integrity.rawCharCount >= 200 &&
      integrity.retentionRatio < 0.65 &&
      digitalPages > 0
    ) {
      rootCauses.push({
        category: "extraction",
        severity: "warning",
        title: "Text retention mismatch",
        message: `Flow text retains ${Math.round(integrity.retentionRatio * 100)}% of raw extracted characters (headers/footers/noise may be removed, or sidebars skipped).`,
      });
    }

    const duplicatePages = warningPages("DUPLICATE_BLOCK");
    if (duplicatePages.length > 0) {
      rootCauses.push({
        category: "extraction",
        severity: "info",
        title: "Repeated paragraph detected",
        message: `Identical long paragraph detected near page(s) ${duplicatePages.slice(0, 6).join(", ")}.`,
        pages: duplicatePages,
      });
    }

    if (integrity.runsMismatchesRepaired > 0) {
      rootCauses.push({
        category: "paragraph",
        severity: "info",
        title: "Inline formatting reconciled",
        message: `Repaired ${integrity.runsMismatchesRepaired} formatting run mismatch${integrity.runsMismatchesRepaired === 1 ? "" : "es"} so no continuation words were hidden.`,
      });
    }
  }

  // Finalize per-page status map
  const verifiedPages: number[] = [];
  const reviewPages: number[] = [];
  const fallbackPages: number[] = [];
  for (let p = 1; p <= totalPages; p++) {
    if (fallbackSet.has(p)) {
      pageStatuses[p] = "image_fallback";
      fallbackPages.push(p);
    } else if (reviewSet.has(p)) {
      pageStatuses[p] = "needs_review";
      reviewPages.push(p);
    } else {
      pageStatuses[p] = "verified";
      verifiedPages.push(p);
    }
  }

  const hasWarningOrError = rootCauses.some(
    (rc) => rc.severity === "warning" || rc.severity === "error",
  );
  const predominantlyFallback =
    imageFallbackPages > 0 &&
    (imageFallbackPages >= totalPages * 0.5 || digitalPages + ocrPages === 0);

  let status: ReadingTrustStatus;
  let badgeLabel: string;
  let summary: string;

  if (predominantlyFallback) {
    status = "image_fallback";
    badgeLabel = "Image Fallback";
    summary = `${imageFallbackPages} of ${totalPages} pages use original page images because text could not be extracted reliably.`;
  } else if (
    hasWarningOrError ||
    reviewPages.length > 0 ||
    imageFallbackPages > 0 ||
    ocrPages > 0
  ) {
    status = "needs_review";
    badgeLabel = "Needs Review";
    const flagged = reviewPages.length + fallbackPages.length;
    summary =
      flagged > 0
        ? `Flow Mode is ready with ${flagged} page${flagged === 1 ? "" : "s"} flagged for OCR, font, or fallback review.`
        : "Flow Mode is ready, with conversion notes to review against the original page.";
  } else {
    status = "verified";
    badgeLabel = "Verified Flow";
    summary = "Clean digital text extraction with original words preserved.";
  }

  const rawRetentionBasis: "exact" | "estimated" | "unavailable" =
    !integrity || integrity.retentionBasis === "unavailable" || integrity.rawCharCount <= 0
      ? "unavailable"
      : ocrPages > 0 || imageFallbackPages > 0
        ? "estimated"
        : integrity.retentionBasis ?? "exact";

  const retentionPercent =
    rawRetentionBasis !== "unavailable" && integrity
      ? Math.round(Math.min(1, Math.max(0, integrity.retentionRatio)) * 100)
      : null;
  const avgConfidencePercent =
    typeof report?.avgConfidence === "number"
      ? Math.round(Math.max(0, Math.min(1, report.avgConfidence)) * 100)
      : null;

  return {
    status,
    badgeLabel,
    summary,
    rootCauses,
    pageStatuses,
    verifiedPages,
    reviewPages,
    fallbackPages,
    stats: {
      totalPages,
      digitalPages,
      ocrPages,
      imageFallbackPages,
      retentionPercent,
      retentionBasis: rawRetentionBasis,
      avgConfidencePercent,
    },
  };
}
