import type { Block, Direction, InlineRun, ParagraphSubtype } from "./types";
import { hasMathEquationSyntax, normalizeReaderText, repairSmallCaps } from "./sanitize";

const RTL_RE = /[\u0590-\u05FF\u0600-\u06FF\u0700-\u074F\u0750-\u077F\u08A0-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const CJK_RE = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF]/;
const COMBINING_NO_SPACE_RE = /^[\p{M}\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962\u0963\u064B-\u065F\u0670]/u;
const PUNCT_NO_LEAD_SPACE_RE = /^[,.;:!?\)\]\}%'"”’।॥۔؟]/;
const SENTENCE_END_RE = /[.!?"'”’)\]]\s*$|[۔।؟]\s*$/;
export const BULLET_RE =
  /^\s*([•▪◦●○■□◆◇▸▹‣⁃·–—*]|\(?\d{1,3}[.)]|[a-zA-Z]\)|[ivxlcdm]+\)|[०-९]+[.)]|[٠-٩]+[.)])\s+/u;
const ORDERED_BULLET_RE = /^\s*(\(?\d{1,3}[.)]|[a-zA-Z]\)|[ivxlcdm]+\)|[०-९]+[.)]|[٠-٩]+[.)])\s+/u;
const CAPTION_RE = /^(?:Figure|Fig\.?|Table|Chart|Plate|Diagram|Illustration|चित्र|तालिका)\s+\d+(?:[.:]\s|\b)/i;
const FOOTNOTE_RE =
  /^(?:\[\d{1,3}\]|\(\d{1,3}\)|[*†‡§]\s|\d{1,2}\s+(?:See|Cf\.|Ibid|Op\.|Note|http|Source|देखें)|\d{1,2}\s+[A-Z][A-Za-z0-9\s,;:'"()./-]{14,}$)/;

/** Common real compound-word prefixes/suffixes where hyphens MUST be preserved across line wraps. */
const COMPOUND_PREFIX_RE =
  /^(?:well|self|all|high|low|long|short|full|half|non|pre|post|sub|anti|multi|semi|inter|over|under|cross|open|real|up|out|ex|vice|co|re|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|mother|father|brother|sister|step|right|left|up-to|state-of-the)$/i;
const COMPOUND_SUFFIX_RE =
  /^(?:known|made|built|respect|based|term|time|scale|level|rate|end|side|line|date|art|free|oriented|driven|friendly|ready|tested|world|wide|class|grade|looking|like|law|born|owned)$/i;

export interface RawTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  size: number;
  bold: boolean;
  italic: boolean;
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
  const ltrCount = countMatches(s, /[A-Za-zÀ-ÿ\u0900-\u097F]/);
  return rtlCount >= ltrCount;
};

const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/**
 * Determine whether a trailing hyphen at a line break is a soft line-wrap break
 * (`com-` + `puter` -> join without hyphen) vs a true compound hyphen (`well-` + `known` -> keep `-`).
 */
export function shouldKeepHyphenOnJoin(prevText: string, nextChunk: string): boolean {
  const leftMatch = /([A-Za-zÀ-ÿ\u0900-\u097F-]+)[-\u2010\u00AD]$/.exec(prevText.trim());
  const rightMatch = /^([A-Za-zÀ-ÿ\u0900-\u097F]+)/.exec(nextChunk.trim());
  if (!leftMatch || !rightMatch) return false;

  const leftWord = leftMatch[1];
  const rightWord = rightMatch[1];

  // Explicit soft hyphen U+00AD is ALWAYS a soft wrap break -> drop hyphen
  if (/\u00AD$/.test(prevText.trim())) return false;

  // In Devanagari/Hindi, hyphens between two whole words (माता-पिता, जीवन-मरण) are compounds -> keep hyphen
  if (/[\u0900-\u097F]/.test(leftWord) && /[\u0900-\u097F]/.test(rightWord)) {
    return leftWord.length >= 2 && rightWord.length >= 2;
  }

  // Capitalized hyphenated second segment or known compound prefix/suffix -> preserve compound hyphen
  if (/^[A-Z]/.test(rightWord)) return true;
  if (leftWord.includes("-")) return true; // e.g., state-of-the- + art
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
    return t.length > 0 && /[A-Za-zÀ-ÿ]/.test(t) && !RTL_RE.test(t);
  };

  const flushLtr = () => {
    if (!ltrRun.length) return;
    ltrRun.sort((a, b) => a.x - b.x);
    out.push(...ltrRun);
    ltrRun = [];
  };

  for (const item of rtlSorted) {
    if (isPureLtrToken(item.str)) {
      ltrRun.push(item);
    } else {
      flushLtr();
      out.push(item);
    }
  }
  flushLtr();
  return out;
}

function mergeInlineRuns(runs: InlineRun[]): InlineRun[] {
  const merged: InlineRun[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && Boolean(prev.bold) === Boolean(r.bold) && Boolean(prev.italic) === Boolean(r.italic)) {
      prev.text += r.text;
    } else {
      merged.push({ ...r });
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

  return buckets
    .map((bucket) => {
      const combinedRaw = bucket.map((b) => b.str).join("");
      const rtlLine = isPredominantlyRtl(combinedRaw);
      const ltrSorted = [...bucket].sort((a, b) => a.x - b.x);
      const ordered = rtlLine ? orderRtlLineItems(bucket) : ltrSorted;

      let text = "";
      const runs: InlineRun[] = [];
      const cells: LineCell[] = [];
      const nonWsXs: number[] = [];
      let curCellText = "";
      let curCellX = ordered[0]?.x ?? 0;
      let curCellRight = ordered[0] ? ordered[0].x + ordered[0].width : 0;
      let prev: RawTextItem | null = null;
      let sawExplicitSpace = false;

      for (const item of ordered) {
        const s = item.str;
        // pdf.js synthesizes wide space items across column/table gaps; preserve space hint without masking X-gaps
        if (s.trim().length === 0) {
          if (text && !/\s$/.test(text)) {
            sawExplicitSpace = true;
          }
          continue;
        }
        if (
          !rtlLine &&
          prev &&
          s.trim().length > 1 &&
          prev.str.trim() === s.trim() &&
          item.x < prev.x + prev.width * 0.4
        ) {
          continue;
        }

        let prependSpace = false;
        let startsNewCell = false;
        if (prev && text) {
          const isSmallCapGlue =
            !rtlLine &&
            /^[A-Z]$/.test(prev.str.trim()) &&
            /^[A-Z]{2,}/.test(s.trim()) &&
            prev.size > item.size * 1.12;

          const gapRight = item.x - (prev.x + prev.width);
          const gapLeft = prev.x - (item.x + item.width);
          const horizontalGap = rtlLine
            ? item.x > prev.x + prev.width * 0.5
              ? gapRight
              : gapLeft
            : gapRight;

          const prevEndsWithHalant = /[\u094D\u09CD\u0A4D\u0ACD\u0B4D\u0C4D\u0D4D\u200D]$/.test(prev.str);
          const noSpaceBefore =
            COMBINING_NO_SPACE_RE.test(s) ||
            PUNCT_NO_LEAD_SPACE_RE.test(s) ||
            prevEndsWithHalant ||
            isCjk(s) ||
            isSmallCapGlue;

          const refSize = Math.max(prev.size, item.size);
          if (!noSpaceBefore && horizontalGap > Math.max(refSize * 1.85, 22)) {
            startsNewCell = true;
          }

          if (
            !noSpaceBefore &&
            (sawExplicitSpace || horizontalGap > refSize * 0.18) &&
            !/\s$/.test(text) &&
            !/^\s/.test(s)
          ) {
            prependSpace = true;
          } else if (isSmallCapGlue && /\s$/.test(text)) {
            text = text.replace(/\s+$/, "");
            curCellText = curCellText.replace(/\s+$/, "");
          }
        }
        sawExplicitSpace = false;

        if (startsNewCell) {
          const cleanedCell = repairSmallCaps(normalizeReaderText(curCellText));
          if (cleanedCell) {
            cells.push({ text: cleanedCell, x: curCellX, right: curCellRight });
          }
          curCellText = s;
          curCellX = item.x;
          curCellRight = item.x + item.width;
        } else {
          if (prependSpace) {
            curCellText += " ";
          }
          curCellText += s;
          curCellRight = Math.max(curCellRight, item.x + item.width);
          if (!curCellText.trim()) curCellX = item.x;
        }

        if (prependSpace) {
          text += " ";
          runs.push({ text: " ", bold: item.bold || undefined, italic: item.italic || undefined });
        }

        text += s;
        runs.push({ text: s, bold: item.bold || undefined, italic: item.italic || undefined });
        nonWsXs.push(item.x);
        prev = item;
      }

      const lastCellClean = repairSmallCaps(normalizeReaderText(curCellText));
      if (lastCellClean) {
        cells.push({ text: lastCellClean, x: curCellX, right: curCellRight });
      }

      const cleanText = repairSmallCaps(normalizeReaderText(text));
      const mergedRuns = mergeInlineRuns(runs);
      const hasMixedStyles =
        mergedRuns.length > 1 &&
        mergedRuns.some((r) => r.bold || r.italic) &&
        mergedRuns.some((r) => !r.bold || !r.italic);

      const nonWsLtr = ltrSorted.filter((i) => i.str.trim().length > 0);
      const sizes = nonWsLtr.map((i) => i.size);
      const first = nonWsLtr[0] ?? ltrSorted[0];
      const last = nonWsLtr[nonWsLtr.length - 1] ?? ltrSorted[ltrSorted.length - 1];
      return {
        text: cleanText,
        x: first.x,
        right: Math.max(...nonWsLtr.map((i) => i.x + i.width), last.x),
        y: first.y,
        size: median(sizes),
        bold: nonWsLtr.filter((i) => i.bold).length > nonWsLtr.length / 2,
        italic: nonWsLtr.filter((i) => i.italic).length > nonWsLtr.length / 2,
        itemXs: nonWsXs.length ? nonWsXs : ltrSorted.map((i) => i.x),
        ...(cells.length >= 2 ? { cells } : {}),
        ...(hasMixedStyles ? { runs: mergedRuns } : {}),
      };
    })
    .filter((l) => l.text.length > 0);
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
}

export interface EdgeFilterOptions {
  /** When true, `edgeTextCounts` already contains full-document occurrence tallies from pass 1. */
  precounted?: boolean;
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
      const isWrappedProse = /[A-Za-z\u0900-\u097F]-$/.test(trimmed);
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

/**
 * Strip ONLY genuine running headers, footers, and page folios near top/bottom edges.
 * Never deletes genuine opening headings, chapter titles, footnotes, or first lines.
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
    const isWrappedProse = /[A-Za-z\u0900-\u097F]-$/.test(trimmed);
    if (isLargeHeading || matchesOutline || isGenuineFootnote || isWrappedProse) return true;

    const looksLikeFolio =
      (/^[ivxlcdm\d\s\-—–.()\[\]]+$/i.test(trimmed) && trimmed.length <= 14) ||
      /^page\s+\d+(\s+of\s+\d+)?$/i.test(trimmed) ||
      /^पृष्ठ\s*\d+$/i.test(trimmed);

    const key = normalizeEdgePattern(trimmed);
    const seen = edgeTextCounts.get(key) ?? 0;
    if (!precounted && trimmed.length <= 90) {
      edgeTextCounts.set(key, seen + 1);
    }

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
      ? part.runs
      : [{ text: chunk, bold: part.bold || undefined, italic: part.italic || undefined }];

    if (!text) {
      text = chunk;
      joinedRuns.push(...partRuns);
      continue;
    }

    if (/[-\u2010\u00AD]$/.test(text) && /^[a-zà-öø-ÿ\u0900-\u097F]/i.test(chunk)) {
      if (shouldKeepHyphenOnJoin(text, chunk)) {
        // Real hyphenated compound word split across line break: keep "-" cleanly
        text = text.replace(/[\u2010\u00AD]$/, "-") + chunk;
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
    mergedRuns.some((r) => r.bold || r.italic) &&
    mergedRuns.some((r) => !r.bold && !r.italic);

  return {
    text: normalized,
    ...(diverseRuns ? { runs: mergedRuns } : {}),
  };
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

  ctx.bodySamples.push(...lines.map((l) => l.size));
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
      blocks.push({
        id: nextId(),
        page,
        type: "table",
        rows: table.rows,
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
