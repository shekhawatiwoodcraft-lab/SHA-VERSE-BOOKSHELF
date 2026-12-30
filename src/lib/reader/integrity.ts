/**
 * Content Integrity Verification & Transformation Audit for Pure Flow Mode.
 *
 * Compares Stage A (raw extracted character volume), Stage B (normalized lines),
 * and Stage C (reconstructed paragraph/heading/list/table blocks + inline runs)
 * to ensure formatting `runs` NEVER hide continuation text, no silent deletions
 * occur untracked, and uncertain script conversions are explicitly flagged.
 */

import {
  FLOW_ALGORITHM_VERSION,
  type Block,
  type ExtractionIntegritySummary,
  type InlineRun,
  type IntegrityWarning,
  type RemovedSegmentRecord,
} from "./types";
import { devanagariLooksBroken } from "./quality";
import { normalizeReaderText } from "./sanitize";

function normalizeCompactForMatch(input: string): string {
  return normalizeReaderText(input).replace(/\s+/g, " ").trim();
}

/** Count visible (non-whitespace) characters consistently across raw and reconstructed text. */
export function countNonWhitespaceChars(input: string): number {
  if (!input) return 0;
  return input.replace(/\s+/g, "").length;
}

export function reconcileRunsWithBlockText(
  text: string,
  runs?: InlineRun[],
): { runs?: InlineRun[]; repaired: boolean } {
  if (!runs || runs.length === 0) {
    return { runs: undefined, repaired: false };
  }
  const normalizedTarget = normalizeCompactForMatch(text);
  const joinedRuns = normalizeCompactForMatch(runs.map((r) => r.text).join(""));

  if (!normalizedTarget) {
    return { runs: undefined, repaired: true };
  }

  if (joinedRuns === normalizedTarget) {
    // Only keep `runs` when styling actually varies or contains styled segments
    const hasStyled = runs.some((r) => Boolean(r.bold || r.italic || r.underline));
    return {
      runs: hasStyled ? runs : undefined,
      repaired: false,
    };
  }

  // Runs diverged from text -> drop stale runs so UI always renders complete `block.text`
  return { runs: undefined, repaired: true };
}

export interface VerifyIntegrityParams {
  blocks: Block[];
  rawCharCount: number;
  normalizedCharCount: number;
  legacyHindiPagesConverted: number[];
  legacyHindiLowConfidencePages?: number[];
  puaGlyphsMapped: number;
  puaGlyphsUnmapped: number;
  removedSegments: RemovedSegmentRecord[];
  extraWarnings?: IntegrityWarning[];
}

export function verifyAndRepairBookIntegrity(
  params: VerifyIntegrityParams,
): ExtractionIntegritySummary {
  const warnings: IntegrityWarning[] = [...(params.extraWarnings ?? [])];
  let runsMismatchesRepaired = 0;
  let reconstructedCharCount = 0;
  const pageDevanagari = new Map<number, string[]>();

  let prevComparableKey = "";
  let prevPage = -1;

  for (const block of params.blocks) {
    if (block.type === "paragraph" || block.type === "heading") {
      const normalized = normalizeReaderText(block.text);
      if (normalized && normalized !== block.text) {
        block.text = normalized;
      }
      reconstructedCharCount += countNonWhitespaceChars(block.text);

      if (block.runs) {
        const reconciled = reconcileRunsWithBlockText(block.text, block.runs);
        if (reconciled.repaired) {
          runsMismatchesRepaired += 1;
          block.runs = reconciled.runs;
          warnings.push({
            code: "RUNS_MISMATCH",
            page: block.page,
            message: `Reconciled inline formatting runs with paragraph text on page ${block.page} to prevent hidden text.`,
            severity: "warning",
          });
        } else {
          block.runs = reconciled.runs;
        }
      }

      if (/[\u0900-\u097F]/.test(block.text)) {
        const arr = pageDevanagari.get(block.page) ?? [];
        arr.push(block.text);
        pageDevanagari.set(block.page, arr);
      }

      // Detect unexpected adjacent exact duplicate long blocks on consecutive positions
      const compactKey = block.text.replace(/\s+/g, " ").trim();
      if (
        compactKey.length >= 45 &&
        compactKey === prevComparableKey &&
        Math.abs(block.page - prevPage) <= 1
      ) {
        warnings.push({
          code: "DUPLICATE_BLOCK",
          page: block.page,
          message: `Detected identical repeated paragraph near page ${block.page}.`,
          severity: "info",
        });
      }
      prevComparableKey = compactKey;
      prevPage = block.page;
    } else if (block.type === "list") {
      reconstructedCharCount += countNonWhitespaceChars(block.items.join(""));
    } else if (block.type === "table") {
      reconstructedCharCount += countNonWhitespaceChars(block.rows.flat().join(""));
    }
  }

  for (const [pageNum, texts] of pageDevanagari.entries()) {
    const joined = texts.join(" ");
    if (devanagariLooksBroken(joined)) {
      warnings.push({
        code: "SCRIPT_MATRA_WARNING",
        page: pageNum,
        message: `Devanagari vowel-sign density appears low on page ${pageNum}; original PDF view recommended if characters look incomplete.`,
        severity: "warning",
      });
    }
  }

  if (params.legacyHindiPagesConverted.length > 0) {
    warnings.push({
      code: "LEGACY_HINDI_CONVERTED",
      page: params.legacyHindiPagesConverted[0],
      message: `Converted legacy Hindi font encoding on ${params.legacyHindiPagesConverted.length} page${params.legacyHindiPagesConverted.length === 1 ? "" : "s"}.`,
      severity: "info",
    });
  }

  if (params.legacyHindiLowConfidencePages && params.legacyHindiLowConfidencePages.length > 0) {
    warnings.push({
      code: "LOW_CONFIDENCE_LEGACY_FONT",
      page: params.legacyHindiLowConfidencePages[0],
      message: `Legacy Hindi font could not be reliably verified on page(s) ${params.legacyHindiLowConfidencePages.slice(0, 6).join(", ")}; source text preserved.`,
      severity: "warning",
    });
  }

  if (params.puaGlyphsUnmapped > 0) {
    warnings.push({
      code: "UNRESOLVED_PUA_GLYPHS",
      message: `${params.puaGlyphsUnmapped} unmapped private-use font glyph${params.puaGlyphsUnmapped === 1 ? "" : "s"} encountered.`,
      severity: "warning",
    });
  }

  const rawDenom = Math.max(1, params.rawCharCount);
  const retentionRatio =
    params.rawCharCount > 0
      ? Number(Math.min(1, Math.max(0, reconstructedCharCount / rawDenom)).toFixed(3))
      : 0;

  if (
    params.rawCharCount >= 200 &&
    params.blocks.some((b) => b.type === "paragraph" || b.type === "heading") &&
    retentionRatio < 0.65
  ) {
    warnings.push({
      code: "POTENTIAL_TEXT_OMISSION",
      message: `Reconstructed text retains ${Math.round(retentionRatio * 100)}% of raw character count; inspect Original PDF if any sidebar/caption was filtered.`,
      severity: "warning",
    });
  }

  return {
    algorithmVersion: FLOW_ALGORITHM_VERSION,
    rawCharCount: params.rawCharCount,
    normalizedCharCount: params.normalizedCharCount,
    reconstructedCharCount,
    retentionRatio,
    retentionBasis: params.rawCharCount > 0 ? "exact" : "unavailable",
    runsConsistencyPassed: runsMismatchesRepaired === 0,
    runsMismatchesRepaired,
    legacyHindiPagesConverted: params.legacyHindiPagesConverted,
    puaGlyphsMapped: params.puaGlyphsMapped,
    puaGlyphsUnmapped: params.puaGlyphsUnmapped,
    removedSegments: params.removedSegments.slice(0, 200),
    warnings: warnings.slice(0, 80),
  };
}
