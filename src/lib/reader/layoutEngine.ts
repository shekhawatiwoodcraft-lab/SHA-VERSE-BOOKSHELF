import type { Block, Direction, InlineRun, ParagraphBlock, ParagraphSubtype, RemovedSegmentRecord } from "./types";
import { hasMathEquationSyntax, normalizeReaderText, normalizeReaderTextCore, repairSmallCaps } from "./sanitize";
import { detectLegacyHindiFontScheme, maybeConvertLegacyHindi, type LegacyHindiScheme } from "./legacyHindi";
import { reconcileRunsWithBlockText } from "./integrity";

const RTL_RE = /[\u0590-\u05FF\u0600-\u06FF\u0700-\u074F\u0750-\u077F\u08A0-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const CJK_RE = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF]/;
const COMBINING_NO_SPACE_RE =
  /^(?:\u200C|\u200D|[\p{M}\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962\u0963\u0981-\u0983\u09BC-\u09CD\u09BE-\u09C4\u09C7-\u09C8\u09CB-\u09CD\u09D7\u0A01-\u0A03\u0A3C-\u0A4D\u0A70-\u0A71\u0A81-\u0A83\u0ABC-\u0ACD\u0ABE-\u0AC5\u0AC7-\u0AC9\u0ACB-\u0ACD\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED])/u;
const PUNCT_NO_LEAD_SPACE_RE = /^[,.;:!?)\]}%'"”’।॥۔؟]/;
const SENTENCE_END_RE = /[.!?"'”’)\]]\s*$|[۔।؟]\s*$/;
export const BULLET_RE =
  /^\s*([•▪◦●○■□◆◇▸▹‣⁃·–—*]|\(?\d{1,3}[.)]|[a-zA-Z]\)|[ivxlcdm]+\)|[०-९]+[.)]|[٠-٩]+[.)])\s+/u;
const ORDERED_BULLET_RE = /^\s*(\(?\d{1,3}[.)]|[a-zA-Z]\)|[ivxlcdm]+\)|[०-९]+[.)]|[٠-٩]+[.)])\s+/u;
const CAPTION_RE = /^(?:Figure|Fig\.?|Table|Chart|Plate|Diagram|Illustration|चित्र|तालिका)\s+\d+(?:[.:]\s|\b)/i;
const FOOTNOTE_RE =
  /^(?:\[\d{1,3}\]|\(\d{1,3}\)|[*†‡§]\s|\d{1,2}\s+(?:See|Cf\.|Ibid|Op\.|Note|http|Source|देखें)|\d{1,2}\s+[A-Z][A-Za-z0-9\s,;:'"()./-]{14,}$)/;

/** Common real compound-word prefixes/suffixes where hyphens MUST be preserved across line wraps. */
const COMPOUND_PREFIX_RE =
  /^(?:well|self|all|high|low|long|short|full|half|part|non|pre|post|sub|anti|multi|semi|inter|over|under|cross|open|real|up|out|ex|vice|co|re|user|problem|decision|face|day|step|first|second|third|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|mother|father|brother|sister|step|right|left|up-to|day-to|face-to|step-by|state-of-the|end-to)$/i;
const COMPOUND_SUFFIX_RE =
  /^(?:known|made|built|respect|based|term|time|scale|level|rate|end|side|line|date|art|free|oriented|driven|friendly|ready|tested|world|wide|class|hand|party|grade|looking|like|law|born|owned|being|making|solving|source|platform|page)$/i;

export interface RawTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  size: number;
  bold: boolean;
  italic: boolean;
  underline?: boolean;
  fontName?: string;
}

export interface LineCell {
  text: string;
  x: number;
  right: number;
}

export interface Line {
  text: string;
  x: number;
  right: number;
  y: number;
  size: number;
  bold: boolean;
  italic: boolean;
  itemXs: number[];
  cells?: LineCell[];
  runs?: InlineRun[];
  puaMapped?: number;
  puaUnmapped?: number;
  legacyHindiConverted?: boolean;
  legacyHindiLowConfidence?: boolean;
}

export interface GroupContext {
  bodySize: number;
  bodySamples: number[];
  dehyphenatedCount?: number;
  removedHeaderCount?: number;
  removedFooterCount?: number;
}

export interface PageBlocksResult {
  blocks: Block[];
  lastLineFull: boolean;
  firstLineIndent: boolean;
}

const isCjk = (s: string) => CJK_RE.test(s);

const countMatches = (s: string, re: RegExp) => {
  let count = 0;
  for (const ch of s) {
    if (re.test(ch)) count++;
  }
  return count;
};

export const isPredominantlyRtl = (s: string) => {
  const rtlCount = countMatches(s, RTL_RE);
  if (rtlCount === 0) return false;
  const ltrCount = countMatches(s, /[\u0900-\u0AFFA-Za-zÀ-ÿ]/);
  return rtlCount >= ltrCount;
};

const LTR_DIR_RE = /[\u0900-\u0AFFA-Za-zÀ-ÿ]/;

/**
 * Count RTL and LTR directional characters for a batch of blocks (used incrementally
 * during page-by-page extraction to avoid O(N²) full-book rescanning).
 */
export function countDirectionalChars(
  blocks: ReadonlyArray<{ type?: string; dir?: Direction; text?: string; items?: string[] }>,
): { rtlChars: number; ltrChars: number } {
  let rtlChars = 0;
  let ltrChars = 0;
  for (const b of blocks) {
    if (b.type === "pagebreak" || b.type === "image") continue;
    const sample =
      typeof b.text === "string"
        ? b.text
        : Array.isArray(b.items)
          ? b.items.join(" ")
          : "";
    if (!sample) continue;
    rtlChars += countMatches(sample, RTL_RE);
    ltrChars += countMatches(sample, LTR_DIR_RE);
  }
  return { rtlChars, ltrChars };
}

export function resolveDirectionFromCounts(rtlChars: number, ltrChars: number): Direction {
  const total = rtlChars + ltrChars;
  if (total === 0) return "ltr";
  return rtlChars / total > 0.4 ? "rtl" : "ltr";
}

/**
 * Infer document-wide reading direction from directional character majority across blocks
 * so a single Arabic/Urdu quote or paragraph never flips an English/Hindi book to RTL.
 */
export function inferDocumentDirection(
  blocks: ReadonlyArray<{ type?: string; dir?: Direction; text?: string; items?: string[] }>,
): Direction {
  const { rtlChars, ltrChars } = countDirectionalChars(blocks);
  return resolveDirectionFromCounts(rtlChars, ltrChars);
}

const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/**
 * Determine whether a trailing hyphen at a line break is a soft line-wrap break
 * (`com-` + `puter` -> join without hyphen) vs a true compound/alphanumeric hyphen
 * (`well-known`, `COVID-19`, `20-year`, `1990-1995`, `माता-पिता`).
 */
export function shouldKeepHyphenOnJoin(prevText: string, nextChunk: string): boolean {
  const cleanPrev = prevText.trim();
  const cleanNext = nextChunk.trim();
  if (!cleanPrev || !cleanNext) return true;

  // Explicit soft hyphen U+00AD is ALWAYS a soft wrap break -> drop hyphen
  if (/\u00AD$/.test(cleanPrev)) return false;

  const leftMatch = /([\u0900-\u0AFFA-Za-zÀ-ÿ0-9_-]+)[-\u2010]$/.exec(cleanPrev);
  const rightMatch = /^([\u0900-\u0AFFA-Za-zÀ-ÿ0-9_-]+)/.exec(cleanNext);
  if (!leftMatch || !rightMatch) return true; // Ambiguous punctuation/symbol boundary -> preserve hyphen

  const leftWord = leftMatch[1];
  const rightWord = rightMatch[1];

  // Alphanumeric / numeric tokens / ranges (`COVID-19`, `20-year`, `1990-1995`, `U-2`) -> ALWAYS keep hyphen
  if (/\d/.test(leftWord) || /\d/.test(rightWord)) {
    return true;
  }

  // Single-letter chemical/model/compound prefix (`U-boot`, `X-ray`, `E-commerce`) -> keep hyphen
  if (/^[A-Za-z]$/.test(leftWord) && /^[A-Za-z0-9]{2,}$/.test(rightWord)) {
    return true;
  }

  // In Devanagari/Bengali/Gurmukhi/Gujarati, hyphens between two whole words (माता-पिता) are compounds -> keep hyphen
  if (/[\u0900-\u0AFF]/.test(leftWord) && /[\u0900-\u0AFF]/.test(rightWord)) {
    return leftWord.length >= 2 && rightWord.length >= 2;
  }

  // Capitalized hyphenated second segment in mixed-case prose (`mid-April`, `non-European`) -> keep hyphen
  const leftAllCaps = /^[A-ZÀ-Ý-]+$/.test(leftWord);
  if (!leftAllCaps && /^[A-Z]/.test(rightWord)) return true;

  if (leftWord.includes("-")) return true; // e.g., state-of-the- + art, step-by- + step
  if (COMPOUND_PREFIX_RE.test(leftWord) || COMPOUND_SUFFIX_RE.test(rightWord)) {
    return true;
  }
  return false;
}

/**
 * Remove duplicate overlapping / faux-bold / shadow text items drawn at near-identical
 * PDF coordinates (preventing "RReeaaddiinngg" or "Reading Reading").
 */
export function dedupeRawItems(items: RawTextItem[]): RawTextItem[] {
  if (items.length <= 1) return items;
  const out: RawTextItem[] = [];
  for (const item of items) {
    const trimmed = item.str.trim();
    if (!trimmed) {
      out.push(item);
      continue;
    }
    const tolY = Math.max(item.size * 0.22, 1.8);
    const tolX = Math.max(item.size * 0.25, 2.2);
    let duplicateOf: RawTextItem | null = null;

    for (let i = out.length - 1; i >= 0; i--) {
      const existing = out[i];
      if (Math.abs(existing.y - item.y) > tolY) {
        if (out.length - i > 60) break;
        continue;
      }
      if (
        existing.str.trim() === trimmed &&
        Math.abs(existing.x - item.x) <= tolX &&
        Math.abs(existing.size - item.size) <= Math.max(2, existing.size * 0.25)
      ) {
        duplicateOf = existing;
        break;
      }
    }

    if (duplicateOf) {
      if (Math.abs(duplicateOf.x - item.x) > 0.05) {
        duplicateOf.bold = true;
      }
      continue;
    }
    out.push({ ...item });
  }
  return out;
}

/**
 * Order items inside an RTL-dominant line so RTL words read logically right-to-left
 * while contiguous embedded LTR runs (English words/multi-token phrases) stay left-to-right.
 */
function orderRtlLineItems(bucket: RawTextItem[]): RawTextItem[] {
  const rtlSorted = [...bucket].sort((a, b) => b.x - a.x);
  const out: RawTextItem[] = [];
  let ltrRun: RawTextItem[] = [];

  const isPureLtrToken = (s: string) => {
    const t = s.trim();
    if (!t || RTL_RE.test(t)) return false;
    // Latin, Indic base letters/digits, Western/Arabic-Indic/Extended digits, dates, ranges, ratios
    return /[A-Za-zÀ-ÿ0-9\u0660-\u0669\u06F0-\u06F9\u0904-\u0939\u0950-\u0961\u0966-\u097F\u0985-\u09B9\u09DC-\u09DF\u09E6-\u09F1\u0A05-\u0A39\u0A59-\u0A5E\u0A66-\u0A74\u0A85-\u0AB9\u0AE0-\u0AE1\u0AE6-\u0AEF]/.test(t);
  };

  const isLtrBridgePunct = (s: string) => {
    const t = s.trim();
    return t.length > 0 && /^[-–—./:,()[\]]+$/.test(t);
  };

  const flushLtr = () => {
    if (!ltrRun.length) return;
    ltrRun.sort((a, b) => a.x - b.x);
    out.push(...ltrRun);
    ltrRun = [];
  };

  for (let i = 0; i < rtlSorted.length; i++) {
    const item = rtlSorted[i];
    if (isPureLtrToken(item.str)) {
      ltrRun.push(item);
    } else if (
      ltrRun.length > 0 &&
      isLtrBridgePunct(item.str) &&
      i + 1 < rtlSorted.length &&
      isPureLtrToken(rtlSorted[i + 1].str)
    ) {
      // Keep punctuation between adjacent LTR tokens (e.g., "1990" "-" "1995", "CPU" "-" "1", "New" "," "NY")
      ltrRun.push(item);
    } else {
      flushLtr();
      out.push(item);
    }
  }
  flushLtr();
  return out;
}

export function mergeInlineRuns(runs: InlineRun[]): InlineRun[] {
  const merged: InlineRun[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Boolean(prev.bold) === Boolean(r.bold) &&
      Boolean(prev.italic) === Boolean(r.italic) &&
      Boolean(prev.underline) === Boolean(r.underline)
    ) {
      prev.text += r.text;
    } else {
      merged.push({
        text: r.text,
        ...(r.bold ? { bold: true } : {}),
        ...(r.italic ? { italic: true } : {}),
        ...(r.underline ? { underline: true } : {}),
      });
    }
  }
  return merged;
}

/** Group raw pdf.js text items into accurate visual lines. */
export function buildLines(
  items: Array<{ str?: unknown; transform?: number[]; width?: number; fontName?: string }>,
): Line[] {
  const mapped: RawTextItem[] = items
    .filter((it) => typeof it.str === "string" && it.str.length > 0)
    .map((it) => {
      const t = it.transform || [10, 0, 0, 10, 0, 0];
      const size = Math.hypot(t[0], t[1]) || Math.hypot(t[2], t[3]) || 10;
      const font = String(it.fontName || "");
      return {
        str: it.str as string,
        x: Number(t[4]) || 0,
        y: Number(t[5]) || 0,
        width: Math.max(0, Number(it.width) || 0),
        size,
        bold: /bold|black|heavy|semibold|demi/i.test(font),
        italic: /italic|oblique|slanted/i.test(font),
        fontName: font || undefined,
      };
    });

  if (!mapped.length) return [];

  const raw = dedupeRawItems(mapped);
  const buckets: RawTextItem[][] = [];
  const sorted = [...raw].sort((a, b) => b.y - a.y);
  let current: RawTextItem[] = [];
  let currentY = sorted[0].y;

  for (const item of sorted) {
    const tolerance = Math.max(item.size * 0.48, 2);
    if (Math.abs(item.y - currentY) <= tolerance) {
      current.push(item);
    } else {
      if (current.length) buckets.push(current);
      current = [item];
      currentY = item.y;
    }
  }
  if (current.length) buckets.push(current);

  const builtLines: Line[] = [];
  for (const bucket of buckets) {
    const combinedRaw = bucket.map((b) => b.str).join("");
    const rtlLine = isPredominantlyRtl(combinedRaw);
    const ltrSorted = [...bucket].sort((a, b) => a.x - b.x);
    const ordered = rtlLine ? orderRtlLineItems(bucket) : ltrSorted;

    // Estimate median single-character advance width on this line for adaptive word spacing
    const charAdvances: number[] = [];
    for (const it of ordered) {
      const tLen = it.str.trim().length;
      if (tLen >= 2 && it.width > 0) {
        charAdvances.push(it.width / tLen);
      }
    }
    const lineSizeMed = median(ordered.map((i) => i.size)) || 12;
    const rawCharAdv = median(charAdvances) || lineSizeMed * 0.48;
    const estCharAdv = Math.max(lineSizeMed * 0.34, Math.min(lineSizeMed * 0.68, rawCharAdv));

    let text = "";
    const runs: InlineRun[] = [];
    const cells: LineCell[] = [];
    const nonWsXs: number[] = [];
    let curCellText = "";
    let curCellX = ordered[0]?.x ?? 0;
    let curCellRight = ordered[0] ? ordered[0].x + ordered[0].width : 0;
    let prev: RawTextItem | null = null;
    let sawExplicitSpace = false;
    let puaMapped = 0;
    let puaUnmapped = 0;

    for (let itemIdx = 0; itemIdx < ordered.length; itemIdx++) {
      const item = ordered[itemIdx];
      const s = item.str;
      // pdf.js synthesizes wide space items across column/table gaps; preserve space hint without masking X-gaps
      if (s.trim().length === 0) {
        if (text && !/\s$/.test(text)) {
          sawExplicitSpace = true;
        }
        continue;
      }
      // Strict coordinate-overlap duplicate guard (preserves genuine adjacent repeats like "no no")
      if (
        !rtlLine &&
        prev &&
        s.trim().length > 1 &&
        prev.str.trim() === s.trim() &&
        Math.abs(item.x - prev.x) <= Math.max(2.2, prev.size * 0.25) &&
        Math.abs(item.y - prev.y) <= Math.max(2.0, prev.size * 0.22)
      ) {
        continue;
      }

      const normItem = normalizeReaderTextCore(s, { trimEdges: false });
      const cleanItemStr = normItem.text;
      puaMapped += normItem.puaMapped;
      puaUnmapped += normItem.puaUnmapped;
      if (!cleanItemStr) continue;

      let prependSpace = false;
      let startsNewCell = false;
      if (prev && text) {
        const gapRight = item.x - (prev.x + prev.width);
        const gapLeft = prev.x - (item.x + item.width);
        // True physical horizontal gap between any two boxes regardless of LTR/RTL run direction
        const horizontalGap = rtlLine ? Math.max(gapRight, gapLeft) : gapRight;

        const refSize = Math.max(prev.size, item.size);
        const prevTrim = prev.str.trim();
        const curTrim = cleanItemStr.trim();

        const minItemSize = Math.min(prev.size, item.size);
        const spaceScaleSize = prev.size > item.size * 1.15 ? minItemSize : refSize;

        const isSmallCapGlue =
          !rtlLine &&
          horizontalGap <= minItemSize * 0.22 &&
          prev.size > item.size * 1.12 &&
          ((/^[B-HJ-Z]$/.test(prevTrim) && /^[A-Z]{2,}/.test(curTrim)) ||
            (/^[AI]$/.test(prevTrim) && /^[A-Z]{3,}/.test(curTrim) && horizontalGap <= minItemSize * 0.16));

        // Preserve split English ligatures (`fi nd` -> `find`, `di ffi cult` -> `difficult`, `ef fl ort` -> `effort`)
        const sameScale = Math.abs(prev.size - item.size) <= minItemSize * 0.22;
        const isLigatureGlue =
          !rtlLine &&
          !sawExplicitSpace &&
          sameScale &&
          ((/^(?:fi|fl|ff|ffi|ffl)$/.test(prevTrim) && /^[a-z]/.test(curTrim) && horizontalGap <= spaceScaleSize * 0.30) ||
            (/(?:fi|fl|ff|ffi|ffl)$/.test(prevTrim) && prevTrim.length > 2 && /^[a-z]/.test(curTrim) && horizontalGap <= spaceScaleSize * 0.16) ||
            (/^[A-Za-z]+$/.test(prevTrim) && /^(?:fi|fl|ff|ffi|ffl)[a-z]*$/.test(curTrim) && horizontalGap <= spaceScaleSize * 0.18));

        // Tracked uppercase runs (3+ consecutive single uppercase ASCII letters separated by tight kerning)
        let isTrackedUpperGlue = false;
        if (
          !rtlLine &&
          sameScale &&
          /^[A-Z]$/.test(prevTrim) &&
          /^[A-Z]$/.test(curTrim) &&
          horizontalGap <= minItemSize * 0.28
        ) {
          const prevNonWs = (() => {
            for (let k = itemIdx - 2; k >= 0; k--) {
              const t = ordered[k].str.trim();
              if (t) return t;
            }
            return "";
          })();
          const nextNonWs = (() => {
            for (let k = itemIdx + 1; k < ordered.length; k++) {
              const t = ordered[k].str.trim();
              if (t) return t;
            }
            return "";
          })();
          if (/^[A-Z]$/.test(prevNonWs) || /^[A-Z]$/.test(nextNonWs)) {
            isTrackedUpperGlue = true;
          }
        }

        const prevEndsWithHalant = /[\u094D\u09CD\u0A4D\u0ACD\u0B4D\u0C4D\u0D4D\u200C\u200D]$/.test(prev.str);
        const prevIsStandaloneCombining =
          /^[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u200C\u200D]+$/.test(prevTrim) &&
          horizontalGap <= spaceScaleSize * 0.65;
        const prevEndsWithPreBaseIndic =
          (/\u093F$/.test(prev.str) && /^[\u0915-\u0939\u0958-\u095F]/.test(cleanItemStr)) ||
          (/[\u09BF\u09C7\u09C8]$/.test(prev.str) && /^[\u0995-\u09B9\u09DC-\u09DF]/.test(cleanItemStr)) ||
          (/\u0A3F$/.test(prev.str) && /^[\u0A15-\u0A39\u0A59-\u0A5E]/.test(cleanItemStr)) ||
          (/\u0ABF$/.test(prev.str) && /^[\u0A95-\u0AB9]/.test(cleanItemStr));
        const noSpaceBefore =
          COMBINING_NO_SPACE_RE.test(cleanItemStr) ||
          PUNCT_NO_LEAD_SPACE_RE.test(cleanItemStr) ||
          prevEndsWithHalant ||
          prevIsStandaloneCombining ||
          prevEndsWithPreBaseIndic ||
          isCjk(cleanItemStr) ||
          isSmallCapGlue ||
          isLigatureGlue ||
          isTrackedUpperGlue;

        if (!noSpaceBefore && horizontalGap > Math.max(refSize * 1.85, 22)) {
          startsNewCell = true;
        }

        const adaptiveSpaceThreshold = Math.max(
          spaceScaleSize * 0.24,
          Math.min(spaceScaleSize * 0.34, estCharAdv * (spaceScaleSize / Math.max(lineSizeMed, 1)) * 0.46),
        );
        const punctSpaceBreak = /[.,;:!?]$/.test(prevTrim) && horizontalGap > spaceScaleSize * 0.14;

        if (
          !noSpaceBefore &&
          (sawExplicitSpace || horizontalGap > adaptiveSpaceThreshold || punctSpaceBreak) &&
          !/\s$/.test(text) &&
          !/^\s/.test(cleanItemStr)
        ) {
          prependSpace = true;
        } else if ((isSmallCapGlue || isLigatureGlue || isTrackedUpperGlue) && /\s$/.test(text)) {
          text = text.replace(/\s+$/, "");
          curCellText = curCellText.replace(/\s+$/, "");
          if (runs.length > 0 && runs[runs.length - 1].text === " ") {
            runs.pop();
          }
        }
      }
      sawExplicitSpace = false;

      if (startsNewCell) {
        const cleanedCell = repairSmallCaps(normalizeReaderText(curCellText));
        if (cleanedCell) {
          cells.push({ text: cleanedCell, x: curCellX, right: curCellRight });
        }
        curCellText = cleanItemStr;
        curCellX = item.x;
        curCellRight = item.x + item.width;
      } else {
        if (prependSpace) {
          curCellText += " ";
        }
        curCellText += cleanItemStr;
        curCellRight = Math.max(curCellRight, item.x + item.width);
        if (!curCellText.trim()) curCellX = item.x;
      }

      if (prependSpace) {
        text += " ";
        runs.push({ text: " ", bold: item.bold || undefined, italic: item.italic || undefined });
      }

      text += cleanItemStr;
      runs.push({
        text: cleanItemStr,
        bold: item.bold || undefined,
        italic: item.italic || undefined,
      });
      nonWsXs.push(item.x);
      prev = item;
    }

    const lastCellClean = repairSmallCaps(normalizeReaderText(curCellText));
    if (lastCellClean) {
      cells.push({ text: lastCellClean, x: curCellX, right: curCellRight });
    }

    let cleanText = repairSmallCaps(normalizeReaderText(text));
    const mergedRuns = mergeInlineRuns(runs);
    if (mergedRuns.length > 0 && mergedRuns[0].text) {
      mergedRuns[0].text = mergedRuns[0].text.replace(/^\s+/, "");
    }
    if (mergedRuns.length > 0 && mergedRuns[mergedRuns.length - 1].text) {
      mergedRuns[mergedRuns.length - 1].text = mergedRuns[mergedRuns.length - 1].text.replace(/\s+$/, "");
    }

    // Legacy Hindi detection & safe Unicode conversion (only when font indicates legacy Hindi OR high-confidence heuristic matches)
    let legacyHindiConverted = false;
    let legacyHindiLowConfidence = false;
    const fontCounts = new Map<LegacyHindiScheme, number>();
    for (const it of ordered) {
      const scheme = detectLegacyHindiFontScheme(it.fontName);
      if (scheme) fontCounts.set(scheme, (fontCounts.get(scheme) ?? 0) + it.str.length);
    }
    const dominantLegacyFont = Array.from(fontCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
    const legacyRes = maybeConvertLegacyHindi(
      cleanText,
      dominantLegacyFont === "chanakya" ? "Chanakya" : dominantLegacyFont === "krutidev" ? "KrutiDev" : undefined,
    );
    if (legacyRes.converted) {
      cleanText = normalizeReaderText(legacyRes.text);
      legacyHindiConverted = true;
    } else if (legacyRes.scheme && legacyRes.reason) {
      legacyHindiLowConfidence = true;
    }

    if (!cleanText) continue;

    // Reconcile inline runs so `runs` NEVER carries un-normalized or divergent text vs `cleanText`
    const hasMixedStyles =
      !legacyHindiConverted &&
      mergedRuns.length > 1 &&
      mergedRuns.some((r) => r.bold || r.italic || r.underline) &&
      mergedRuns.some((r) => !r.bold || !r.italic);
    const verifiedRuns = hasMixedStyles
      ? reconcileRunsWithBlockText(cleanText, mergedRuns).runs
      : undefined;

    const nonWsLtr = ltrSorted.filter((i) => i.str.trim().length > 0);
    const sizes = nonWsLtr.map((i) => i.size);
    const first = nonWsLtr[0] ?? ltrSorted[0];
    const last = nonWsLtr[nonWsLtr.length - 1] ?? ltrSorted[ltrSorted.length - 1];
    builtLines.push({
      text: cleanText,
      x: first.x,
      right: Math.max(...nonWsLtr.map((i) => i.x + i.width), last.x),
      y: first.y,
      size: median(sizes),
      bold: nonWsLtr.filter((i) => i.bold).length > nonWsLtr.length / 2,
      italic: nonWsLtr.filter((i) => i.italic).length > nonWsLtr.length / 2,
      itemXs: nonWsXs.length ? nonWsXs : ltrSorted.map((i) => i.x),
      ...(cells.length >= 2 ? { cells } : {}),
      ...(verifiedRuns ? { runs: verifiedRuns } : {}),
      ...(puaMapped > 0 ? { puaMapped } : {}),
      ...(puaUnmapped > 0 ? { puaUnmapped } : {}),
      ...(legacyHindiConverted ? { legacyHindiConverted } : {}),
      ...(legacyHindiLowConfidence ? { legacyHindiLowConfidence } : {}),
    });
  }
  return builtLines;
}

function looksLikeTabularBand(rows: Line[]): boolean {
  const multiCellRows = rows.filter((r) => r.cells && r.cells.length >= 2);
  if (multiCellRows.length < 2) return false;
  const maxCols = Math.max(...multiCellRows.map((r) => r.cells?.length ?? 1));
  const allCells = multiCellRows.flatMap((r) => r.cells ?? []);
  const avgLen =
    allCells.reduce((sum, c) => sum + c.text.length, 0) / Math.max(1, allCells.length);
  const numericOrUnitCells = allCells.filter((c) =>
    /^(?:[-+]?\$?\d[\d,.]*(?:%|ms|s|kg|mb|gb|km)?|n\/a)$/i.test(c.text.trim()),
  ).length;
  const singleWordCells = allCells.filter((c) => c.text.trim().split(/\s+/).length <= 2).length;

  // Compact multi-column numeric/label grids are tables, not prose columns
  if (numericOrUnitCells >= 2 && avgLen < 22) return true;
  if (maxCols >= 3 && avgLen < 16 && singleWordCells >= allCells.length * 0.7) return true;
  if (avgLen < 13 && singleWordCells >= allCells.length * 0.8) return true;
  return false;
}

/**
 * Splits lines that were merged horizontally across a clear vertical column gutter
 * (e.g., left column + right column sharing the same Y coordinate) into column-scoped Lines,
 * while preserving genuine tables intact for `detectTable`.
 */
function splitMergedColumnLines(lines: Line[], pageWidth: number): Line[] {
  if (lines.length < 2 || pageWidth <= 0) return lines;
  const mid = pageWidth / 2;
  const third1 = pageWidth / 3;
  const third2 = (pageWidth * 2) / 3;

  const out: Line[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.cells || line.cells.length < 2) {
      out.push(line);
      i += 1;
      continue;
    }

    let j = i;
    while (j < lines.length && lines[j].cells && (lines[j].cells?.length ?? 0) >= 2) {
      j += 1;
    }
    const band = lines.slice(i, j);

    if (band.length >= 2 && !looksLikeTabularBand(band)) {
      const canSplit3 =
        band.length >= 3 &&
        band.every(
          (row) =>
            (row.cells?.length ?? 0) === 3 &&
            row.cells![0].right <= third1 + pageWidth * 0.04 &&
            row.cells![1].x >= third1 - pageWidth * 0.04 &&
            row.cells![1].right <= third2 + pageWidth * 0.04 &&
            row.cells![2].x >= third2 - pageWidth * 0.04,
        );

      if (canSplit3) {
        for (const row of band) {
          for (const cell of row.cells!) {
            out.push({
              text: cell.text,
              x: cell.x,
              right: cell.right,
              y: row.y,
              size: row.size,
              bold: row.bold,
              italic: row.italic,
              itemXs: [cell.x],
            });
          }
        }
        i = j;
        continue;
      }

      const canSplit2 = band.every((row) => {
        const leftCells = (row.cells ?? []).filter((c) => c.right <= mid + pageWidth * 0.04);
        const rightCells = (row.cells ?? []).filter((c) => c.x >= mid - pageWidth * 0.04);
        return (
          leftCells.length >= 1 &&
          rightCells.length >= 1 &&
          leftCells.length + rightCells.length === (row.cells?.length ?? 0)
        );
      });

      if (canSplit2) {
        for (const row of band) {
          const leftCells = row.cells!.filter((c) => c.right <= mid + pageWidth * 0.04);
          const rightCells = row.cells!.filter((c) => c.x >= mid - pageWidth * 0.04);
          out.push({
            text: leftCells.map((c) => c.text).join(" "),
            x: leftCells[0].x,
            right: leftCells[leftCells.length - 1].right,
            y: row.y,
            size: row.size,
            bold: row.bold,
            italic: row.italic,
            itemXs: leftCells.map((c) => c.x),
          });
          out.push({
            text: rightCells.map((c) => c.text).join(" "),
            x: rightCells[0].x,
            right: rightCells[rightCells.length - 1].right,
            y: row.y,
            size: row.size,
            bold: row.bold,
            italic: row.italic,
            itemXs: rightCells.map((c) => c.x),
          });
        }
        i = j;
        continue;
      }
    }

    out.push(...band);
    i = j;
  }

  return out;
}

/**
 * Detect two-column or three-column bands (even when preceded/followed by full-width titles or footnotes)
 * and return lines in true reading order (LTR: left -> right, RTL: right -> left).
 */
export function orderColumns(lines: Line[], pageWidth: number): Line[] {
  if (lines.length < 2 || pageWidth <= 0) return lines;
  const prepared = splitMergedColumnLines(lines, pageWidth);
  if (prepared.length < 4) return prepared;

  const mid = pageWidth / 2;
  const third1 = pageWidth / 3;
  const third2 = (pageWidth * 2) / 3;

  const spansWide = (l: Line) => {
    const widthRatio = (l.right - l.x) / pageWidth;
    if (widthRatio >= 0.56) return true;
    // Also detect centered or spanning headers crossing center and outside left/right column bounds
    return l.x < mid - pageWidth * 0.08 && l.right > mid + pageWidth * 0.08;
  };

  const out: Line[] = [];
  let band: Line[] = [];

  const flushBand = () => {
    if (!band.length) return;
    const sortY = (arr: Line[]) => [...arr].sort((a, b) => b.y - a.y);

    // 1) Try 3-column academic/magazine layout first when >= 6 lines fit cleanly into 3 X-thirds
    if (band.length >= 6) {
      const c1 = band.filter((l) => l.right <= third1 + pageWidth * 0.04);
      const c2 = band.filter(
        (l) => l.x >= third1 - pageWidth * 0.04 && l.right <= third2 + pageWidth * 0.04,
      );
      const c3 = band.filter((l) => l.x >= third2 - pageWidth * 0.04);
      const cSet = new Set<Line>([...c1, ...c2, ...c3]);
      const covered3 = cSet.size;
      if (
        covered3 >= band.length * 0.85 &&
        c1.length >= 2 &&
        c2.length >= 2 &&
        c3.length >= 2
      ) {
        const uncovered = band.filter((l) => !cSet.has(l));
        const colMaxY = Math.max(...Array.from(cSet).map((l) => l.y));
        const topUncovered = sortY(uncovered.filter((l) => l.y >= colMaxY));
        const botUncovered = sortY(uncovered.filter((l) => l.y < colMaxY));

        const bandText = Array.from(cSet).map((l) => l.text).join(" ");
        out.push(...topUncovered);
        if (isPredominantlyRtl(bandText)) {
          out.push(...sortY(c3), ...sortY(c2), ...sortY(c1));
        } else {
          out.push(...sortY(c1), ...sortY(c2), ...sortY(c3));
        }
        out.push(...botUncovered);
        band = [];
        return;
      }
    }

    // 2) Two-column detection (supports compact 2+2 rows as well as full pages)
    if (band.length >= 4) {
      const left = band.filter((l) => l.right <= mid + pageWidth * 0.04);
      const right = band.filter((l) => l.x >= mid - pageWidth * 0.04);
      const coveredSet = new Set<Line>([...left, ...right]);
      const covered = coveredSet.size;
      if (
        covered >= band.length * 0.85 &&
        left.length >= 2 &&
        right.length >= 2 &&
        left.length >= band.length * 0.25 &&
        right.length >= band.length * 0.25
      ) {
        const uncovered = band.filter((l) => !coveredSet.has(l));
        const colMaxY = Math.max(...Array.from(coveredSet).map((l) => l.y));
        const topUncovered = sortY(uncovered.filter((l) => l.y >= colMaxY));
        const botUncovered = sortY(uncovered.filter((l) => l.y < colMaxY));

        const bandText = Array.from(coveredSet).map((l) => l.text).join(" ");
        out.push(...topUncovered);
        if (isPredominantlyRtl(bandText)) {
          out.push(...sortY(right), ...sortY(left));
        } else {
          out.push(...sortY(left), ...sortY(right));
        }
        out.push(...botUncovered);
        band = [];
        return;
      }
    }
    out.push(...band);
    band = [];
  };

  for (const line of prepared) {
    if (spansWide(line)) {
      flushBand();
      out.push(line);
    } else {
      band.push(line);
    }
  }
  flushBand();
  return out;
}

/** Normalize edge text for running header/footer repetition detection. */
export function normalizeEdgePattern(text: string): string {
  return text
    .replace(/\d+/g, "#")
    .replace(/\b[ivxlcdm]+\b/gi, (m) => (m.length <= 5 ? "#" : m))
    .replace(/\s+/g, " ")
    .toLowerCase()
    .trim();
}

export interface EdgeFilterStats {
  removedHeaders: number;
  removedFooters: number;
  removedRecords?: RemovedSegmentRecord[];
}

export interface EdgeFilterOptions {
  /** When true, `edgeTextCounts` already contains full-document occurrence tallies from pass 1. */
  precounted?: boolean;
  pageNumber?: number;
}

/**
 * Pass 1 across multi-page extracted lines: builds document-wide edge text frequencies
 * so pass 2 (`filterRunningEdges(..., { precounted: true })`) strips repeating running
 * headers/footers on page 1 as cleanly as on pages 2..N without harming genuine titles.
 */
export function collectEdgePatternCounts(
  pages: Array<{ pageNumber: number; pageHeight: number; lines: Line[] }>,
  bodySize: number,
  outlineTitleByPage?: Map<number, string>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of pages) {
    const normOutline = (outlineTitleByPage?.get(p.pageNumber) || "").toLowerCase().trim();
    const seenOnPage = new Set<string>();
    for (const line of p.lines) {
      const isTopEdge = line.y > p.pageHeight * 0.915;
      const isBottomEdge = line.y < p.pageHeight * 0.11;
      if (!isTopEdge && !isBottomEdge) continue;

      const trimmed = line.text.trim();
      const isLargeHeading = bodySize > 0 && line.size >= bodySize * 1.28;
      const matchesOutline = normOutline.length > 2 && trimmed.toLowerCase().includes(normOutline);
      const isGenuineFootnote = isBottomEdge && FOOTNOTE_RE.test(trimmed) && trimmed.length > 16;
      const isWrappedProse = /[\u0900-\u097FA-Za-z]-$/.test(trimmed);
      if (isLargeHeading || matchesOutline || isGenuineFootnote || isWrappedProse) continue;
      if (trimmed.length > 90) continue;

      const key = normalizeEdgePattern(trimmed);
      if (!key || seenOnPage.has(key)) continue;
      seenOnPage.add(key);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

function isPureStandaloneYear(trimmed: string): boolean {
  if (!/^\d{4}$/.test(trimmed)) return false;
  const n = Number(trimmed);
  return n >= 1400 && n <= 2099;
}

/**
 * Strip ONLY genuine running headers, footers, and unmistakable page folios near top/bottom edges.
 * Never silently deletes 4-digit years (`1984`), standalone Roman chapter numerals (`IV`),
 * genuine opening headings, footnotes, or prose lines, and records every removed item for audit.
 */
export function filterRunningEdges(
  lines: Line[],
  pageHeight: number,
  bodySize: number,
  edgeTextCounts: Map<string, number>,
  outlineTitle?: string,
  stats?: EdgeFilterStats,
  options?: EdgeFilterOptions,
): Line[] {
  const normOutline = outlineTitle ? outlineTitle.toLowerCase().trim() : "";
  const precounted = Boolean(options?.precounted);
  const pageNum = options?.pageNumber ?? 1;

  return lines.filter((line) => {
    const isTopEdge = line.y > pageHeight * 0.915;
    const isBottomEdge = line.y < pageHeight * 0.11;
    const nearEdge = isTopEdge || isBottomEdge;
    if (!nearEdge) return true;

    const trimmed = line.text.trim();
    const isLargeHeading = bodySize > 0 && line.size >= bodySize * 1.28;
    const matchesOutline = normOutline.length > 2 && trimmed.toLowerCase().includes(normOutline);
    // Keep genuine numbered/bracketed footnotes at bottom
    const isGenuineFootnote = isBottomEdge && FOOTNOTE_RE.test(trimmed) && trimmed.length > 16;
    const isWrappedProse = /[\u0900-\u097FA-Za-z]-$/.test(trimmed);
    if (isLargeHeading || matchesOutline || isGenuineFootnote || isWrappedProse) return true;

    const key = normalizeEdgePattern(trimmed);
    const seen = edgeTextCounts.get(key) ?? 0;
    if (!precounted && trimmed.length <= 90) {
      edgeTextCounts.set(key, seen + 1);
    }

    const explicitFolio =
      /^page\s+\d+(\s+of\s+\d+)?$/i.test(trimmed) ||
      /^p\.\s*\d+$/i.test(trimmed) ||
      /^पृष्ठ\s*\d+$/i.test(trimmed);

    const numericPageNumber =
      /^(?:[–—([-])?\s*\d{1,4}\s*(?:[–—)\].-])?$/.test(trimmed) &&
      !isPureStandaloneYear(trimmed.replace(/[^\d]/g, ""));

    const pureRomanFolio =
      /^[ivxlcdm]{1,6}$/i.test(trimmed) &&
      (seen >= 2 || line.y < pageHeight * 0.075);

    const looksLikeFolio = explicitFolio || numericPageNumber || pureRomanFolio;

    const looksLikeNumberedRunningHeader =
      trimmed.length <= 65 &&
      (/(^\d{1,4}\s+[A-Z])|([a-zA-Z]\s+\d{1,4}$)/.test(trimmed) ||
        /(^[ivxlcdm]{1,5}\s+[A-Z])|([a-zA-Z]\s+[ivxlcdm]{1,5}$)/i.test(trimmed));

    const repeated = precounted
      ? trimmed.length <= 90 && (seen >= 3 || (seen >= 2 && looksLikeNumberedRunningHeader) || (seen >= 2 && !isLargeHeading))
      : trimmed.length <= 90 && (seen >= 2 || (seen >= 1 && looksLikeNumberedRunningHeader));

    const shouldRemove = looksLikeFolio || repeated;
    if (shouldRemove && stats) {
      if (isTopEdge) stats.removedHeaders += 1;
      else stats.removedFooters += 1;
      if (stats.removedRecords && stats.removedRecords.length < 300) {
        stats.removedRecords.push({
          page: pageNum,
          kind: looksLikeFolio && !repeated ? "folio" : isTopEdge ? "header" : "footer",
          text: trimmed,
          reason: looksLikeFolio && !repeated
            ? "Edge folio / page number"
            : `Repeated running ${isTopEdge ? "header" : "footer"} (seen ${seen}x)`,
          confidence: repeated ? Math.min(0.99, 0.75 + seen * 0.08) : 0.9,
        });
      }
    }
    return !shouldRemove;
  });
}

function getLineTableCells(line: Line): LineCell[] {
  if (line.cells && line.cells.length >= 2) {
    return line.cells;
  }
  const splitParts = line.text.split(/\s{2,}/).map((c) => c.trim()).filter(Boolean);
  if (splitParts.length >= 2) {
    const anchors = line.itemXs.filter(
      (x, idx, arr) => idx === 0 || x - arr[idx - 1] > line.size * 2.0,
    );
    return splitParts.map((text, idx) => ({
      text,
      x: anchors[idx] ?? line.x + idx * 80,
      right: (anchors[idx] ?? line.x + idx * 80) + text.length * line.size * 0.5,
    }));
  }
  return [];
}

function detectTable(lines: Line[], startIndex: number): { rows: string[][]; consumed: number } | null {
  const candidate: Array<{ line: Line; cells: LineCell[] }> = [];
  for (let i = startIndex; i < lines.length; i++) {
    const line = lines[i];
    const cells = getLineTableCells(line);
    const hasWideItemGaps =
      line.itemXs.length >= 2 &&
      line.itemXs.some((x, idx) => idx > 0 && x - line.itemXs[idx - 1] > line.size * 2.2);

    if (
      cells.length >= 2 &&
      hasWideItemGaps &&
      line.text.length < 220 &&
      !hasMathEquationSyntax(line.text)
    ) {
      candidate.push({ line, cells });
    } else {
      break;
    }
  }
  if (candidate.length < 3) return null;

  // Cluster column X starts across candidate rows so sparse middle cells stay column-aligned
  const allXs = candidate.flatMap((c) => c.cells.map((cell) => cell.x)).sort((a, b) => a - b);
  const medianSize = median(candidate.map((c) => c.line.size)) || 11;
  const colTol = Math.max(medianSize * 2.2, 24);
  const columnAnchors: number[] = [];
  for (const x of allXs) {
    const last = columnAnchors[columnAnchors.length - 1];
    if (last === undefined || x - last > colTol) {
      columnAnchors.push(x);
    }
  }
  if (columnAnchors.length < 2) return null;

  const width = columnAnchors.length;
  const rows = candidate.map(({ cells }) => {
    const row = Array<string>(width).fill("");
    for (const cell of cells) {
      let bestCol = 0;
      let bestDist = Infinity;
      for (let c = 0; c < columnAnchors.length; c++) {
        const d = Math.abs(cell.x - columnAnchors[c]);
        if (d < bestDist) {
          bestDist = d;
          bestCol = c;
        }
      }
      row[bestCol] = row[bestCol] ? `${row[bestCol]} ${cell.text}` : cell.text;
    }
    return row;
  });

  const nonEmptyCols = new Set<number>();
  for (const r of rows) {
    r.forEach((val, idx) => {
      if (val) nonEmptyCols.add(idx);
    });
  }
  if (nonEmptyCols.size < 2) return null;

  return {
    rows,
    consumed: candidate.length,
  };
}

function joinLines(parts: Line[], ctx?: GroupContext): { text: string; runs?: InlineRun[] } {
  let text = "";
  const joinedRuns: InlineRun[] = [];
  let hasAnyInlineRun = false;

  for (const part of parts) {
    const chunk = part.text;
    if (part.runs?.length) hasAnyInlineRun = true;
    const partRuns: InlineRun[] = part.runs?.length
      ? part.runs.map((r) => ({ ...r }))
      : [{ text: chunk, bold: part.bold || undefined, italic: part.italic || undefined }];

    if (!text) {
      text = chunk;
      joinedRuns.push(...partRuns);
      continue;
    }

    if (/[-\u2010\u00AD]$/.test(text) && /^[\u0900-\u097FA-Za-zÀ-ÿ0-9]/i.test(chunk)) {
      if (shouldKeepHyphenOnJoin(text, chunk)) {
        // Real hyphenated compound / alphanumeric token split across line break: keep "-" cleanly
        text = text.replace(/[\u2010\u00AD]$/, "-") + chunk;
        if (joinedRuns.length > 0) {
          const lastRun = joinedRuns[joinedRuns.length - 1];
          lastRun.text = lastRun.text.replace(/[\u2010\u00AD]$/, "-");
        }
        joinedRuns.push(...partRuns);
      } else {
        text = text.replace(/[-\u2010\u00AD]$/, "") + chunk;
        if (ctx) ctx.dehyphenatedCount = (ctx.dehyphenatedCount ?? 0) + 1;
        if (joinedRuns.length > 0) {
          const lastRun = joinedRuns[joinedRuns.length - 1];
          lastRun.text = lastRun.text.replace(/[-\u2010\u00AD]$/, "");
        }
        joinedRuns.push(...partRuns);
      }
    } else if (isCjk(text.slice(-1)) && isCjk(chunk.slice(0, 1))) {
      text += chunk;
      joinedRuns.push(...partRuns);
    } else {
      text += " " + chunk;
      joinedRuns.push({ text: " " }, ...partRuns);
    }
  }

  const normalized = text.replace(/\s+/g, " ").trim();
  const mergedRuns = mergeInlineRuns(joinedRuns);
  const diverseRuns =
    hasAnyInlineRun &&
    mergedRuns.some((r) => r.bold || r.italic || r.underline) &&
    mergedRuns.some((r) => !r.bold && !r.italic && !r.underline);
  const verifiedRuns = diverseRuns
    ? reconcileRunsWithBlockText(normalized, mergedRuns).runs
    : undefined;

  return {
    text: normalized,
    ...(verifiedRuns ? { runs: verifiedRuns } : {}),
  };
}

/**
 * Check whether two consecutive paragraph blocks across a page boundary belong
 * to the same interrupted paragraph.
 */
export function isCrossPageContinuation(prev: ParagraphBlock, next: ParagraphBlock): boolean {
  if (prev.quote || next.quote || prev.small || next.small) return false;
  if (prev.subtype && prev.subtype !== "body") return false;
  if (next.subtype && next.subtype !== "body") return false;
  if (prev.dir !== next.dir) return false;
  if (BULLET_RE.test(next.text)) return false;

  const a = prev.text.trimEnd();
  const b = next.text.trimStart();
  if (!a || !b) return false;
  if (SENTENCE_END_RE.test(a)) return false;
  if (/[-\u2010\u00AD]$/.test(a) && a.length >= 3) return true;
  if (/^[\u0900-\u097Fa-zà-öø-ÿ]/.test(b)) return true;
  // Urdu/Arabic continuation when previous line had no terminal punctuation
  if (prev.dir === "rtl" && !SENTENCE_END_RE.test(a) && RTL_RE.test(b[0] ?? "")) return true;
  return false;
}

/**
 * Safely merge `next` paragraph onto `prev` paragraph across a page boundary,
 * reconciling `text` AND `runs` identically so bold/italic inline runs NEVER
 * hide continuation text!
 */
export function mergeParagraphContinuation(
  prev: ParagraphBlock,
  next: ParagraphBlock,
  ctx?: GroupContext,
): void {
  const a = prev.text.trimEnd();
  const b = next.text.trimStart();
  if (!a) {
    prev.text = b;
    prev.runs = next.runs ? reconcileRunsWithBlockText(b, next.runs).runs : undefined;
    return;
  }
  if (!b) return;

  const hadPrevRuns = Boolean(prev.runs && prev.runs.length > 0);
  const hadNextRuns = Boolean(next.runs && next.runs.length > 0);
  const prevBaseRuns: InlineRun[] = hadPrevRuns
    ? prev.runs!.map((r) => ({ ...r }))
    : [{ text: a }];
  const nextBaseRuns: InlineRun[] = hadNextRuns
    ? next.runs!.map((r) => ({ ...r }))
    : [{ text: b }];

  const trailingHyphen = /[-\u2010\u00AD]$/.test(a) && /^[\u0900-\u097FA-Za-zÀ-ÿ0-9]/i.test(b);
  let mergedText = "";
  let combinedRuns: InlineRun[] = [];

  if (trailingHyphen) {
    if (shouldKeepHyphenOnJoin(a, b)) {
      mergedText = `${a.replace(/[\u2010\u00AD]$/, "-")}${b}`;
      if (prevBaseRuns.length > 0) {
        prevBaseRuns[prevBaseRuns.length - 1].text = prevBaseRuns[prevBaseRuns.length - 1].text.replace(
          /[\u2010\u00AD]$/,
          "-",
        );
      }
      combinedRuns = [...prevBaseRuns, ...nextBaseRuns];
    } else {
      mergedText = `${a.replace(/[-\u2010\u00AD]$/, "")}${b}`;
      if (ctx) ctx.dehyphenatedCount = (ctx.dehyphenatedCount ?? 0) + 1;
      if (prevBaseRuns.length > 0) {
        prevBaseRuns[prevBaseRuns.length - 1].text = prevBaseRuns[prevBaseRuns.length - 1].text.replace(
          /[-\u2010\u00AD]$/,
          "",
        );
      }
      combinedRuns = [...prevBaseRuns, ...nextBaseRuns];
    }
  } else if (isCjk(a.slice(-1)) && isCjk(b.slice(0, 1))) {
    mergedText = `${a}${b}`;
    combinedRuns = [...prevBaseRuns, ...nextBaseRuns];
  } else {
    mergedText = `${a} ${b}`.replace(/\s+/g, " ").trim();
    combinedRuns = [...prevBaseRuns, { text: " " }, ...nextBaseRuns];
  }

  prev.text = mergedText.replace(/\s+/g, " ").trim();
  if (hadPrevRuns || hadNextRuns) {
    const mergedRuns = mergeInlineRuns(combinedRuns);
    const reconciled = reconcileRunsWithBlockText(prev.text, mergedRuns);
    prev.runs = reconciled.runs;
  } else {
    prev.runs = undefined;
  }
}

function computeGroupBbox(group: Line[]): [number, number, number, number] | undefined {
  if (!group.length) return undefined;
  const x = Math.round(Math.min(...group.map((l) => l.x)));
  const right = Math.round(Math.max(...group.map((l) => l.right)));
  const top = Math.round(Math.max(...group.map((l) => l.y)));
  const bottom = Math.round(Math.min(...group.map((l) => l.y - l.size)));
  return [x, bottom, Math.max(1, right - x), Math.max(1, top - bottom)];
}

/** Merge visual lines into semantic blocks (headings, paragraphs, lists, blockquotes, captions, footnotes, tables, equations). */
export function linesToBlocks(
  lines: Line[],
  page: number,
  ctx: GroupContext,
  nextId: () => string,
): PageBlocksResult {
  const blocks: Block[] = [];
  if (!lines.length) return { blocks, lastLineFull: false, firstLineIndent: false };

  for (const l of lines) {
    const weight = Math.max(1, Math.min(8, Math.round(l.text.length / 18)));
    for (let w = 0; w < weight; w++) {
      ctx.bodySamples.push(l.size);
    }
  }
  if (ctx.bodySamples.length > 4000) ctx.bodySamples.splice(0, ctx.bodySamples.length - 4000);
  ctx.bodySize = median(ctx.bodySamples) || lines[0].size;

  const lineGaps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const gap = lines[i - 1].y - lines[i].y;
    if (gap > 0) lineGaps.push(gap);
  }
  const baseGap = median(lineGaps) || ctx.bodySize * 1.2;
  const columnRight = Math.max(...lines.map((l) => l.right));
  const columnLeft = Math.min(...lines.map((l) => l.x));
  const columnWidth = Math.max(columnRight - columnLeft, 1);

  const reachesEdge = (line: Line) => line.right >= columnRight - columnWidth * 0.12;

  const pendingListItems: { ordered: boolean; items: string[]; dir: Direction; bbox?: [number, number, number, number] }[] = [];
  const flushList = () => {
    if (!pendingListItems.length) return;
    const first = pendingListItems[0];
    blocks.push({
      id: nextId(),
      page,
      type: "list",
      ordered: first.ordered,
      items: first.items,
      dir: first.dir,
      bbox: first.bbox,
      confidence: 1,
      sourceType: "digital",
      ocrEngine: "pdfjs-layout",
    });
    pendingListItems.length = 0;
  };

  const flush = (group: Line[]) => {
    if (!group.length) return;
    const { text, runs } = joinLines(group, ctx);
    if (!text) return;
    const dir: Direction = isPredominantlyRtl(text) ? "rtl" : "ltr";
    const size = median(group.map((l) => l.size));
    const bold = group.filter((l) => l.bold).length > group.length / 2;
    const ratio = ctx.bodySize > 0 ? size / ctx.bodySize : 1;
    const short = text.length <= 140 && group.length <= 3;
    const bbox = computeGroupBbox(group);

    // Consecutive list item grouping (bullet or numbered list)
    if (BULLET_RE.test(text)) {
      const ordered = ORDERED_BULLET_RE.test(text);
      const itemText = text.replace(BULLET_RE, "").trim();
      if (itemText) {
        const currentList = pendingListItems[0];
        if (currentList && currentList.ordered === ordered) {
          currentList.items.push(itemText);
        } else {
          flushList();
          pendingListItems.push({ ordered, items: [itemText], dir, bbox });
        }
        return;
      }
    } else {
      flushList();
    }

    const isMathLine = group.length === 1 && hasMathEquationSyntax(text);
    const isCaption = CAPTION_RE.test(text) && group.length <= 3;
    const isHeading =
      !isMathLine &&
      !isCaption &&
      !BULLET_RE.test(text) &&
      short &&
      (ratio >= 1.18 || (bold && ratio >= 1.02)) &&
      !/[.,;:]$/.test(text);

    if (isHeading) {
      const level: 1 | 2 | 3 = ratio >= 1.7 ? 1 : ratio >= 1.32 ? 2 : 3;
      blocks.push({
        id: nextId(),
        page,
        type: "heading",
        level,
        text,
        dir,
        bbox,
        confidence: 1,
        sourceType: "digital",
        ocrEngine: "pdfjs-layout",
        ...(runs ? { runs } : {}),
      });
      return;
    }

    const small = ratio <= 0.85 || isCaption;
    const isFootnote = small && FOOTNOTE_RE.test(text);
    const quote =
      !small &&
      !isMathLine &&
      !BULLET_RE.test(text) &&
      group.every((l) => l.x > columnLeft + columnWidth * 0.08) &&
      group.every((l) => l.right < columnRight - columnWidth * 0.05) &&
      group.length >= 2;

    const subtype: ParagraphSubtype = isMathLine
      ? "equation"
      : isCaption
        ? "caption"
        : isFootnote
          ? "footnote"
          : quote
            ? "blockquote"
            : "body";

    blocks.push({
      id: nextId(),
      page,
      type: "paragraph",
      text,
      dir,
      indent: group[0].x > columnLeft + ctx.bodySize * 0.8,
      quote: quote || undefined,
      small: small || undefined,
      subtype,
      bbox,
      confidence: 1,
      sourceType: "digital",
      ocrEngine: "pdfjs-layout",
      ...(runs ? { runs } : {}),
    });
  };

  let firstTextLine: Line | null = null;
  let lastTextLine: Line | null = null;

  let group: Line[] = [];
  for (let i = 0; i < lines.length; i++) {
    const table = detectTable(lines, i);
    if (table) {
      flush(group);
      flushList();
      group = [];
      const tableLines = lines.slice(i, i + table.consumed);
      const tableText = table.rows.flat().join(" ");
      blocks.push({
        id: nextId(),
        page,
        type: "table",
        rows: table.rows,
        dir: isPredominantlyRtl(tableText) ? "rtl" : "ltr",
        headerRows: table.rows.length > 1 ? 1 : 0,
        bbox: computeGroupBbox(tableLines),
        confidence: 1,
        sourceType: "digital",
        ocrEngine: "pdfjs-layout",
      });
      i += table.consumed - 1;
      continue;
    }

    const line = lines[i];
    if (!firstTextLine) firstTextLine = line;
    lastTextLine = line;

    const prev = lines[i - 1];
    if (!prev) {
      group = [line];
      continue;
    }

    const gap = prev.y - line.y;
    const columnJump = gap < 0 || gap > baseGap * 2.2;
    const hardGap = gap > baseGap * 1.55;
    const bulletStart = BULLET_RE.test(line.text);
    const mathBreak =
      (hasMathEquationSyntax(line.text) && line.x > columnLeft + ctx.bodySize * 1.4) ||
      (hasMathEquationSyntax(prev.text) && prev.x > columnLeft + ctx.bodySize * 1.4);

    const sizeShift =
      Math.abs(line.size - prev.size) > Math.max(prev.size * 0.28, 1.6) &&
      Math.abs(line.size - prev.size) > 1;

    const prevContinues = reachesEdge(prev);
    const indentStart = line.x > prev.x + Math.max(line.size * 0.7, 4);
    const sentenceBreak = SENTENCE_END_RE.test(prev.text);

    const softBreak =
      !prevContinues && (indentStart || (sentenceBreak && hardGap) || (sentenceBreak && indentStart));

    if (columnJump || bulletStart || mathBreak || sizeShift || (hardGap && !prevContinues) || softBreak) {
      flush(group);
      group = [line];
    } else {
      group.push(line);
    }
  }
  flush(group);
  flushList();

  return {
    blocks,
    lastLineFull: lastTextLine ? reachesEdge(lastTextLine) : false,
    firstLineIndent: firstTextLine ? firstTextLine.x > columnLeft + ctx.bodySize * 0.8 : false,
  };
}
