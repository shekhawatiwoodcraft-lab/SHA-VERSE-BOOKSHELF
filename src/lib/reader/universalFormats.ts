/**
 * Universal multi-format book parser & versioned cache -> ReflowBook semantic model.
 *
 * Converts structured digital book formats (DOCX, TXT, Markdown, HTML) into the
 * exact same ReflowBook model used by PDF and EPUB readers — preserving original
 * words strictly without AI rewriting, keeping Indic matras & ZWNJ/ZWJ intact,
 * preserving headings, paragraphs, ordered/unordered lists, tables, and inline
 * bold/italic/underline formatting, and caching results in memory + IndexedDB.
 */
import JSZip from "jszip";
import { del, get, keys, set } from "idb-keyval";
import {
  FLOW_ALGORITHM_VERSION,
  REFLOW_MODEL_VERSION,
  type Block,
  type Chapter,
  type InlineRun,
  type ReflowBook,
} from "./types";
import { normalizeReaderText, normalizeReaderTextCore } from "./sanitize";
import { inferDocumentDirection, isPredominantlyRtl } from "./layoutEngine";
import { countNonWhitespaceChars, reconcileRunsWithBlockText } from "./integrity";

export type UniversalBookFormat =
  | "pdf"
  | "epub"
  | "docx"
  | "txt"
  | "md"
  | "html"
  | "unknown";

const UNIVERSAL_CACHE_PREFIX = "shaverse:universal-reflow:";
const MAX_CACHED_UNIVERSAL_BOOKS = 20;
const MAX_MEMORY_UNIVERSAL_BOOKS = 4;

interface UniversalCacheEntry {
  book: ReflowBook;
  url?: string;
  sourceHash: string;
  algorithmVersion: string;
  savedAt: number;
}

const memoryUniversalCache = new Map<string, UniversalCacheEntry>();

function universalCacheKey(bookId: string): string {
  return `${UNIVERSAL_CACHE_PREFIX}${REFLOW_MODEL_VERSION}:${FLOW_ALGORITHM_VERSION}:${bookId}`;
}

/** Deterministic fast content fingerprint (byte-length + dual 32-bit FNV-1a hashes). */
export function computeFastSourceHash(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  const step = Math.max(1, Math.floor(bytes.length / 65536));
  for (let i = 0; i < bytes.length; i += step) {
    const b = bytes[i];
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= b ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${bytes.length}:${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

function touchMemoryUniversalCache(key: string, entry: UniversalCacheEntry): void {
  if (memoryUniversalCache.has(key)) memoryUniversalCache.delete(key);
  memoryUniversalCache.set(key, entry);
  while (memoryUniversalCache.size > MAX_MEMORY_UNIVERSAL_BOOKS) {
    const oldest = memoryUniversalCache.keys().next().value;
    if (oldest === undefined) break;
    memoryUniversalCache.delete(oldest);
  }
}

function isValidUniversalCacheEntry(
  entry: UniversalCacheEntry | undefined | null,
  params: { url?: string; sourceHash?: string },
): boolean {
  if (!entry?.book) return false;
  if (entry.book.version !== REFLOW_MODEL_VERSION) return false;
  if (entry.algorithmVersion !== FLOW_ALGORITHM_VERSION) return false;
  if (params.sourceHash && entry.sourceHash !== params.sourceHash) return false;
  if (!params.sourceHash && params.url && entry.url !== params.url) return false;
  return entry.book.blocks.length > 0;
}

export function peekCachedUniversalBook(
  bookId: string,
  params?: { url?: string; sourceHash?: string },
): ReflowBook | null {
  const key = universalCacheKey(bookId);
  const entry = memoryUniversalCache.get(key);
  if (!isValidUniversalCacheEntry(entry, params ?? {})) return null;
  touchMemoryUniversalCache(key, entry!);
  return entry!.book;
}

export async function loadCachedUniversalBook(params: {
  bookId: string;
  url?: string;
  sourceHash?: string;
}): Promise<ReflowBook | null> {
  const memHit = peekCachedUniversalBook(params.bookId, params);
  if (memHit) return memHit;
  const key = universalCacheKey(params.bookId);
  try {
    const entry = await get<UniversalCacheEntry>(key);
    if (!isValidUniversalCacheEntry(entry, params)) return null;
    touchMemoryUniversalCache(key, entry!);
    return entry!.book;
  } catch {
    return null;
  }
}

async function trimUniversalCache(): Promise<void> {
  try {
    const allKeys = (await keys()) as string[];
    const matchKeys = allKeys.filter(
      (k) => typeof k === "string" && k.startsWith(UNIVERSAL_CACHE_PREFIX),
    );
    if (matchKeys.length <= MAX_CACHED_UNIVERSAL_BOOKS) return;
    const rows = await Promise.all(
      matchKeys.map(async (k) => ({ key: k, savedAt: (await get<UniversalCacheEntry>(k))?.savedAt ?? 0 })),
    );
    rows
      .sort((a, b) => a.savedAt - b.savedAt)
      .slice(0, rows.length - MAX_CACHED_UNIVERSAL_BOOKS)
      .forEach((row) => void del(row.key));
  } catch {
    /* ignore */
  }
}

export async function saveCachedUniversalBook(params: {
  book: ReflowBook;
  url?: string;
  sourceHash: string;
}): Promise<void> {
  if (params.book.blocks.length === 0) return;
  const key = universalCacheKey(params.book.bookId);
  const entry: UniversalCacheEntry = {
    book: params.book,
    url: params.url,
    sourceHash: params.sourceHash,
    algorithmVersion: FLOW_ALGORITHM_VERSION,
    savedAt: Date.now(),
  };
  touchMemoryUniversalCache(key, entry);
  try {
    await set(key, entry);
    await trimUniversalCache();
  } catch {
    /* storage quota / private mode */
  }
}

export async function clearCachedUniversalBook(bookId: string): Promise<void> {
  const key = universalCacheKey(bookId);
  memoryUniversalCache.delete(key);
  try {
    await del(key);
  } catch {
    /* ignore */
  }
}

/** Detect a book format safely from URL or filename (ignoring query strings/hashes). */
export function detectBookFormat(urlOrName: string | null | undefined): UniversalBookFormat {
  if (!urlOrName) return "unknown";
  const lower = urlOrName.toLowerCase();
  const pathOnly = lower.split(/[?#]/)[0];

  const checkExt = (target: string): UniversalBookFormat | null => {
    if (target.endsWith(".pdf")) return "pdf";
    if (target.endsWith(".epub")) return "epub";
    if (target.endsWith(".docx")) return "docx";
    if (target.endsWith(".txt")) return "txt";
    if (target.endsWith(".md") || target.endsWith(".markdown")) return "md";
    if (target.endsWith(".html") || target.endsWith(".htm") || target.endsWith(".xhtml")) {
      return "html";
    }
    return null;
  };

  const direct = checkExt(pathOnly);
  if (direct) return direct;

  if (lower.includes(".epub")) return "epub";
  if (lower.includes(".docx")) return "docx";
  if (lower.includes(".pdf")) return "pdf";
  if (lower.includes("/storage/v1/object/")) return "pdf";
  return "unknown";
}

export function isFlowOnlyFormat(fmt: UniversalBookFormat): boolean {
  return fmt === "docx" || fmt === "txt" || fmt === "md" || fmt === "html";
}

/** Decode raw bytes cleanly respecting UTF-8 BOM, UTF-16LE BOM, and UTF-16BE BOM. */
export function decodeBookTextBuffer(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length === 0) return "";

  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function finalizeUniversalBook(params: {
  bookId: string;
  title?: string;
  author?: string;
  language?: string;
  blocks: Block[];
  chapters: Chapter[];
  totalPages?: number;
  rawCharCount: number;
  retentionBasis: "exact" | "unavailable";
  formatLabel: string;
}): ReflowBook {
  const { bookId, title, author, language, blocks, rawCharCount, retentionBasis } = params;
  let runsMismatchesRepaired = 0;

  for (const block of blocks) {
    if ((block.type === "paragraph" || block.type === "heading") && block.runs) {
      const reconciled = reconcileRunsWithBlockText(block.text, block.runs);
      if (reconciled.repaired) runsMismatchesRepaired += 1;
      block.runs = reconciled.runs;
    }
  }

  const chapters = params.chapters.length
    ? params.chapters
    : blocks.reduce<Chapter[]>((acc, b, idx) => {
        if (b.type === "heading" && b.level <= 2) {
          acc.push({
            id: `uc_${acc.length}`,
            title: b.text.slice(0, 80),
            blockIndex: idx,
            page: b.page,
            level: b.level - 1,
          });
        }
        return acc;
      }, []);

  const reconstructedCharCount = blocks.reduce((sum, b) => {
    if (b.type === "paragraph" || b.type === "heading") {
      return sum + countNonWhitespaceChars(b.text);
    }
    if (b.type === "list") return sum + countNonWhitespaceChars(b.items.join(""));
    if (b.type === "table") return sum + countNonWhitespaceChars(b.rows.flat().join(""));
    return sum;
  }, 0);

  const dir = inferDocumentDirection(blocks);
  const totalPages = Math.max(
    1,
    params.totalPages ?? (blocks.reduce((m, b) => Math.max(m, b.page), 1) || 1),
  );
  const hasRawBaseline = retentionBasis === "exact" && rawCharCount > 0;
  const retentionRatio = hasRawBaseline
    ? Number(Math.min(1, Math.max(0, reconstructedCharCount / rawCharCount)).toFixed(3))
    : 0;

  return {
    version: REFLOW_MODEL_VERSION,
    bookId,
    meta: {
      title: title || "Document",
      author,
      language: language || (dir === "rtl" ? "ur" : "en"),
      totalPages,
      scanned: false,
      ocrPages: 0,
      rasterizedPages: 0,
      extractionWarnings: [],
      dir,
      qualityReport: {
        algorithmVersion: FLOW_ALGORITHM_VERSION,
        digitalPages: totalPages,
        ocrPages: 0,
        rasterizedPages: 0,
        removedHeadersCount: 0,
        removedFootersCount: 0,
        dehyphenatedWordsCount: 0,
        avgConfidence: 1,
        lowConfidencePages: [],
        warnings: [],
        pageClassifications: Array.from({ length: totalPages }, (_, i) => ({
          page: i + 1,
          classification: "digital",
          decision: "digital_text",
          columns: 1,
          hasImages: false,
          hasTables: blocks.some((b) => b.page === i + 1 && b.type === "table"),
          scriptProfile: dir === "rtl" ? "rtl" : "digital",
          confidence: 1,
        })),
        integrity: {
          algorithmVersion: FLOW_ALGORITHM_VERSION,
          rawCharCount: hasRawBaseline ? rawCharCount : 0,
          normalizedCharCount: reconstructedCharCount,
          reconstructedCharCount,
          retentionRatio,
          retentionBasis: hasRawBaseline ? "exact" : "unavailable",
          runsConsistencyPassed: runsMismatchesRepaired === 0,
          runsMismatchesRepaired,
          legacyHindiPagesConverted: [],
          puaGlyphsMapped: 0,
          puaGlyphsUnmapped: 0,
          removedSegments: [],
          warnings: [],
        },
      },
    },
    blocks,
    chapters,
  };
}

function estimateLogicalPage(charCursor: number, charsPerPage = 1800): number {
  return Math.max(1, Math.floor(charCursor / charsPerPage) + 1);
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    });
}

/** Parse inline HTML bold/italic/underline tags cleanly into InlineRun[]. */
function parseHtmlInlineRuns(innerHtml: string): { text: string; runs?: InlineRun[] } {
  const runs: InlineRun[] = [];
  let boldDepth = 0;
  let italicDepth = 0;
  let underlineDepth = 0;

  const tokenRe = /<(\/?)(strong|b|em|i|u|br)\b[^>]*>|([^<]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(innerHtml)) !== null) {
    if (match[2]) {
      const isClose = match[1] === "/";
      const tag = match[2].toLowerCase();
      if (tag === "br") {
        runs.push({ text: " " });
      } else if (tag === "strong" || tag === "b") {
        boldDepth = Math.max(0, boldDepth + (isClose ? -1 : 1));
      } else if (tag === "em" || tag === "i") {
        italicDepth = Math.max(0, italicDepth + (isClose ? -1 : 1));
      } else if (tag === "u") {
        underlineDepth = Math.max(0, underlineDepth + (isClose ? -1 : 1));
      }
    } else if (match[3]) {
      const decoded = decodeHtmlEntities(match[3]).replace(/\s+/g, " ");
      if (!decoded) continue;
      runs.push({
        text: decoded,
        ...(boldDepth > 0 ? { bold: true } : {}),
        ...(italicDepth > 0 ? { italic: true } : {}),
        ...(underlineDepth > 0 ? { underline: true } : {}),
      });
    }
  }

  const rawJoined = runs.map((r) => r.text).join("");
  const text = normalizeReaderText(rawJoined).replace(/\s+/g, " ").trim();
  const hasStyled = runs.some((r) => Boolean(r.bold || r.italic || r.underline));
  if (!hasStyled) return { text };

  // Preserve inter-run spaces while normalizing Unicode/Indic/Arabic safely
  const normalizedRuns: InlineRun[] = runs
    .map((r) => ({ ...r, text: normalizeReaderTextCore(r.text, { trimEdges: false }).text }))
    .filter((r) => r.text.length > 0);
  if (normalizedRuns.length > 0) {
    normalizedRuns[0] = { ...normalizedRuns[0], text: normalizedRuns[0].text.trimStart() };
    const lastIdx = normalizedRuns.length - 1;
    normalizedRuns[lastIdx] = {
      ...normalizedRuns[lastIdx],
      text: normalizedRuns[lastIdx].text.trimEnd(),
    };
  }
  return {
    text,
    runs: normalizedRuns.filter((r) => r.text.length > 0),
  };
}

/** Parse inline Markdown bold/italic syntax (`**bold**`, `__bold__`, `*italic*`, `_italic_`) into InlineRun[]. */
function parseMarkdownInlineRuns(raw: string): { text: string; runs?: InlineRun[] } {
  const runs: InlineRun[] = [];
  const tokenRe = /(\*\*|__)(.+?)\1|(\*|_)(.+?)\3/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let hasStyled = false;

  while ((match = tokenRe.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      runs.push({ text: raw.slice(lastIndex, match.index) });
    }
    if (match[2] !== undefined) {
      runs.push({ text: match[2], bold: true });
      hasStyled = true;
    } else if (match[4] !== undefined) {
      runs.push({ text: match[4], italic: true });
      hasStyled = true;
    }
    lastIndex = tokenRe.lastIndex;
  }
  if (lastIndex < raw.length) {
    runs.push({ text: raw.slice(lastIndex) });
  }

  const text = normalizeReaderText(runs.map((r) => r.text).join(""))
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  return hasStyled ? { text, runs } : { text };
}

/**
 * Safely convert plain UTF-8 text into structured ReflowBook blocks without breaking
 * words across line wraps or altering original wording.
 */
export function extractTxtReflow(params: {
  bookId: string;
  text: string;
  title?: string;
  author?: string;
  language?: string;
}): ReflowBook {
  const normalizedInput = params.text.replace(/\r\n?/g, "\n");
  const rawChunks = normalizedInput.split(/\n{2,}/);
  const blocks: Block[] = [];
  let counter = 0;
  let charCursor = 0;

  for (const chunk of rawChunks) {
    const lines = chunk
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) continue;

    // Join wrapped lines gently without splitting words; strip soft hyphen line breaks only
    const joinedRaw = lines.join(" ").replace(/([A-Za-zÀ-ÿ])-\s+([a-zà-ÿ])/g, "$1$2");
    const text = normalizeReaderText(joinedRaw).replace(/[ \t]{2,}/g, " ").trim();
    if (!text) continue;

    const page = estimateLogicalPage(charCursor);
    charCursor += countNonWhitespaceChars(text);
    const isHeading =
      lines.length === 1 &&
      text.length <= 90 &&
      (/^(?:chapter|part|book|section|अध्याय|باب|فصل|الفصل)\b/i.test(text) ||
        (/^[A-Z0-9\s:.'"-]{4,70}$/.test(text) && /[A-Z]{2,}/.test(text)));

    if (isHeading) {
      blocks.push({
        id: `txt_${counter++}`,
        page,
        type: "heading",
        level: 2,
        text,
        dir: isPredominantlyRtl(text) ? "rtl" : "ltr",
        confidence: 1,
        sourceType: "digital",
      });
    } else {
      blocks.push({
        id: `txt_${counter++}`,
        page,
        type: "paragraph",
        text,
        dir: isPredominantlyRtl(text) ? "rtl" : "ltr",
        confidence: 1,
        sourceType: "digital",
      });
    }
  }

  return finalizeUniversalBook({
    ...params,
    blocks,
    chapters: [],
    rawCharCount: countNonWhitespaceChars(normalizedInput),
    retentionBasis: "exact",
    formatLabel: "TXT",
  });
}

function isMarkdownTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  return /^\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(trimmed);
}

function splitMarkdownTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed
    .split("|")
    .map((cell) => normalizeReaderText(cell.replace(/\*\*|__/g, "").trim()));
}

/**
 * Convert Markdown into clean semantic ReflowBook blocks (headings, paragraphs,
 * blockquotes, ordered/unordered lists, tables, and inline bold/italic runs)
 * without emitting raw HTML.
 */
export function extractMarkdownReflow(params: {
  bookId: string;
  text: string;
  title?: string;
  author?: string;
  language?: string;
}): ReflowBook {
  const normalizedInput = params.text.replace(/\r\n?/g, "\n");
  const lines = normalizedInput.split("\n");
  const blocks: Block[] = [];
  let counter = 0;
  let charCursor = 0;
  let paraLines: string[] = [];
  let listItems: string[] = [];
  let listOrdered = false;
  let tableRows: string[][] = [];

  const flushPara = () => {
    if (!paraLines.length) return;
    const rawJoined = paraLines.join(" ").replace(/[ \t]{2,}/g, " ").trim();
    paraLines = [];
    const { text, runs } = parseMarkdownInlineRuns(rawJoined);
    if (!text) return;
    blocks.push({
      id: `md_${counter++}`,
      page: estimateLogicalPage(charCursor),
      type: "paragraph",
      text,
      dir: isPredominantlyRtl(text) ? "rtl" : "ltr",
      confidence: 1,
      sourceType: "digital",
      ...(runs ? { runs } : {}),
    });
    charCursor += countNonWhitespaceChars(text);
  };

  const flushList = () => {
    if (!listItems.length) return;
    const items = listItems.map((i) => normalizeReaderText(i)).filter(Boolean);
    listItems = [];
    if (!items.length) return;
    const joined = items.join(" ");
    blocks.push({
      id: `md_${counter++}`,
      page: estimateLogicalPage(charCursor),
      type: "list",
      ordered: listOrdered,
      items,
      dir: isPredominantlyRtl(joined) ? "rtl" : "ltr",
      confidence: 1,
      sourceType: "digital",
    });
    charCursor += countNonWhitespaceChars(joined);
  };

  const flushTable = () => {
    if (!tableRows.length) return;
    const rows = tableRows.filter((r) => r.some(Boolean));
    tableRows = [];
    if (!rows.length) return;
    blocks.push({
      id: `md_${counter++}`,
      page: estimateLogicalPage(charCursor),
      type: "table",
      rows,
      confidence: 1,
      sourceType: "digital",
    });
    charCursor += countNonWhitespaceChars(rows.flat().join(""));
  };

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      flushPara();
      flushList();
      flushTable();
      continue;
    }

    // Markdown table detection (header row + separator row or continuing table rows)
    if (trimmed.includes("|")) {
      if (isMarkdownTableSeparator(trimmed)) {
        continue;
      }
      const nextLine = lines[i + 1]?.trim() ?? "";
      if (tableRows.length > 0 || isMarkdownTableSeparator(nextLine)) {
        flushPara();
        flushList();
        const cells = splitMarkdownTableRow(trimmed);
        if (cells.length >= 2) {
          tableRows.push(cells);
          continue;
        }
      }
    }
    flushTable();

    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
    if (headingMatch) {
      flushPara();
      flushList();
      const level = Math.min(3, headingMatch[1].length) as 1 | 2 | 3;
      const { text, runs } = parseMarkdownInlineRuns(headingMatch[2].trim());
      if (text) {
        blocks.push({
          id: `md_${counter++}`,
          page: estimateLogicalPage(charCursor),
          type: "heading",
          level,
          text,
          dir: isPredominantlyRtl(text) ? "rtl" : "ltr",
          confidence: 1,
          sourceType: "digital",
          ...(runs ? { runs } : {}),
        });
        charCursor += countNonWhitespaceChars(text);
      }
      continue;
    }

    const quoteMatch = /^>\s?(.*)$/.exec(trimmed);
    if (quoteMatch) {
      flushPara();
      flushList();
      const { text, runs } = parseMarkdownInlineRuns(quoteMatch[1].trim());
      if (text) {
        blocks.push({
          id: `md_${counter++}`,
          page: estimateLogicalPage(charCursor),
          type: "paragraph",
          text,
          quote: true,
          subtype: "blockquote",
          dir: isPredominantlyRtl(text) ? "rtl" : "ltr",
          confidence: 1,
          sourceType: "digital",
          ...(runs ? { runs } : {}),
        });
        charCursor += countNonWhitespaceChars(text);
      }
      continue;
    }

    const ulMatch = /^[-*+]\s+(.+)$/.exec(trimmed);
    const olMatch = /^\d+[.)]\s+(.+)$/.exec(trimmed);
    if (ulMatch || olMatch) {
      flushPara();
      const ordered = Boolean(olMatch);
      if (listItems.length > 0 && listOrdered !== ordered) flushList();
      listOrdered = ordered;
      listItems.push(parseMarkdownInlineRuns((olMatch ? olMatch[1] : ulMatch![1]).trim()).text);
      continue;
    }

    flushList();
    paraLines.push(trimmed);
  }

  flushPara();
  flushList();
  flushTable();

  const rawMarkdownContentChars = countNonWhitespaceChars(
    normalizedInput.replace(/[#>*_`|:\-\s]+/g, ""),
  );

  return finalizeUniversalBook({
    ...params,
    blocks,
    chapters: [],
    rawCharCount: rawMarkdownContentChars,
    retentionBasis: "exact",
    formatLabel: "Markdown",
  });
}

/**
 * Safely extract clean semantic ReflowBook blocks from HTML/XHTML.
 * Strips `<script>`, `<style>`, `<noscript>`, `<svg>`, `<head>`, and comments;
 * preserves headings, paragraphs, blockquotes, ordered/unordered lists, tables,
 * and bold/italic/underline inline runs without ever injecting raw HTML.
 */
export function extractHtmlReflow(params: {
  bookId: string;
  html: string;
  title?: string;
  author?: string;
  language?: string;
}): ReflowBook {
  const sanitized = params.html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|head)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");

  const blocks: Block[] = [];
  let counter = 0;
  let charCursor = 0;

  const blockRegex =
    /<(table|ul|ol|h[1-6]|p|blockquote|pre)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;

  while ((match = blockRegex.exec(sanitized)) !== null) {
    const tag = match[1].toLowerCase();
    const inner = match[2];

    if (tag === "table") {
      const rows: string[][] = [];
      const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
      let trMatch: RegExpExecArray | null;
      while ((trMatch = trRe.exec(inner)) !== null) {
        const cells: string[] = [];
        const cellRe = /<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi;
        let cellMatch: RegExpExecArray | null;
        while ((cellMatch = cellRe.exec(trMatch[1])) !== null) {
          cells.push(parseHtmlInlineRuns(cellMatch[1]).text);
        }
        if (cells.some(Boolean)) rows.push(cells);
      }
      if (rows.length > 0) {
        const page = estimateLogicalPage(charCursor);
        charCursor += countNonWhitespaceChars(rows.flat().join(""));
        blocks.push({
          id: `ht_${counter++}`,
          page,
          type: "table",
          rows,
          confidence: 1,
          sourceType: "digital",
        });
      }
      continue;
    }

    if (tag === "ul" || tag === "ol") {
      const items: string[] = [];
      const liRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
      let liMatch: RegExpExecArray | null;
      while ((liMatch = liRe.exec(inner)) !== null) {
        const parsed = parseHtmlInlineRuns(liMatch[1]);
        if (parsed.text) items.push(parsed.text);
      }
      if (items.length > 0) {
        const joined = items.join(" ");
        const page = estimateLogicalPage(charCursor);
        charCursor += countNonWhitespaceChars(joined);
        blocks.push({
          id: `ht_${counter++}`,
          page,
          type: "list",
          ordered: tag === "ol",
          items,
          dir: isPredominantlyRtl(joined) ? "rtl" : "ltr",
          confidence: 1,
          sourceType: "digital",
        });
      }
      continue;
    }

    const { text, runs } = parseHtmlInlineRuns(inner);
    if (!text) continue;
    const page = estimateLogicalPage(charCursor);
    charCursor += countNonWhitespaceChars(text);

    if (tag.startsWith("h")) {
      const level = Math.min(3, Number(tag[1]) || 2) as 1 | 2 | 3;
      blocks.push({
        id: `ht_${counter++}`,
        page,
        type: "heading",
        level,
        text,
        dir: isPredominantlyRtl(text) ? "rtl" : "ltr",
        confidence: 1,
        sourceType: "digital",
        ...(runs ? { runs } : {}),
      });
    } else {
      blocks.push({
        id: `ht_${counter++}`,
        page,
        type: "paragraph",
        text,
        quote: tag === "blockquote",
        subtype: tag === "blockquote" ? "blockquote" : undefined,
        dir: isPredominantlyRtl(text) ? "rtl" : "ltr",
        confidence: 1,
        sourceType: "digital",
        ...(runs ? { runs } : {}),
      });
    }
  }

  if (blocks.length === 0) {
    const stripped = decodeHtmlEntities(sanitized.replace(/<[^>]+>/g, "\n"));
    return extractTxtReflow({
      bookId: params.bookId,
      text: stripped,
      title: params.title,
      author: params.author,
      language: params.language,
    });
  }

  // HTML markup lacks an exact plain-text raw baseline; report retentionBasis honestly as "unavailable".
  return finalizeUniversalBook({
    ...params,
    blocks,
    chapters: [],
    rawCharCount: 0,
    retentionBasis: "unavailable",
    formatLabel: "HTML",
  });
}

function unescapeXmlEntities(input: string): string {
  return decodeHtmlEntities(input);
}

/** Parse optional `word/numbering.xml` so DOCX `w:numId` references resolve to ordered vs bulleted lists. */
function parseDocxNumberingFormats(numberingXml: string | null): Map<string, boolean> {
  const result = new Map<string, boolean>();
  if (!numberingXml) return result;

  const abstractOrdered = new Map<string, boolean>();
  const absRe = /<w:abstractNum\b[^>]*w:abstractNumId="([^"]+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g;
  let absMatch: RegExpExecArray | null;
  while ((absMatch = absRe.exec(numberingXml)) !== null) {
    const id = absMatch[1];
    const body = absMatch[2];
    const fmtMatch = /<w:numFmt\b[^>]*w:val="([^"]+)"/i.exec(body);
    const fmt = (fmtMatch?.[1] || "").toLowerCase();
    abstractOrdered.set(id, fmt !== "" && fmt !== "bullet" && fmt !== "none");
  }

  const numRe = /<w:num\b[^>]*w:numId="([^"]+)"[^>]*>([\s\S]*?)<\/w:num>/g;
  let numMatch: RegExpExecArray | null;
  while ((numMatch = numRe.exec(numberingXml)) !== null) {
    const numId = numMatch[1];
    const absRef = /<w:abstractNumId\b[^>]*w:val="([^"]+)"/i.exec(numMatch[2])?.[1];
    if (absRef && abstractOrdered.has(absRef)) {
      result.set(numId, abstractOrdered.get(absRef)!);
    }
  }
  return result;
}

/**
 * Pure TypeScript DOCX parser powered by already-installed JSZip.
 * Reads `word/document.xml` (plus optional `word/numbering.xml`) preserving
 * headings, paragraphs, ordered/unordered lists, bold/italic/underline runs,
 * tables, RTL/LTR direction, and all Unicode scripts (Hindi, Urdu, Arabic, English).
 */
export async function extractDocxReflow(params: {
  bookId: string;
  data: ArrayBuffer | Uint8Array;
  title?: string;
  author?: string;
  language?: string;
}): Promise<ReflowBook> {
  const zip = await JSZip.loadAsync(params.data);
  const docFile = zip.file("word/document.xml");
  if (!docFile) {
    throw new Error("Invalid DOCX file: missing word/document.xml");
  }
  const xml = await docFile.async("string");
  const numberingFile = zip.file("word/numbering.xml");
  const numberingXml = numberingFile ? await numberingFile.async("string") : null;
  const numIdToOrdered = parseDocxNumberingFormats(numberingXml);

  const blocks: Block[] = [];
  let counter = 0;
  let charCursor = 0;
  let pendingList: { ordered: boolean; numId: string; items: string[]; page: number } | null = null;

  const flushPendingList = () => {
    if (!pendingList || pendingList.items.length === 0) {
      pendingList = null;
      return;
    }
    const joined = pendingList.items.join(" ");
    blocks.push({
      id: `dx_${counter++}`,
      page: pendingList.page,
      type: "list",
      ordered: pendingList.ordered,
      items: pendingList.items,
      dir: isPredominantlyRtl(joined) ? "rtl" : "ltr",
      confidence: 1,
      sourceType: "digital",
    });
    pendingList = null;
  };

  const bodyMatch = /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i.exec(xml);
  const bodyXml = bodyMatch ? bodyMatch[1] : xml;

  const parseParagraph = (pXml: string): {
    text: string;
    runs: InlineRun[];
    styleVal: string;
    isRtl: boolean;
    numId: string | null;
  } | null => {
    const styleMatch = /<w:pStyle\b[^>]*w:val="([^"]+)"/i.exec(pXml);
    const styleVal = styleMatch?.[1] || "";
    const bidiFlag = /<w:bidi\b(?![^>]*w:val="(?:0|false)")/i.test(pXml);
    const numIdMatch = /<w:numPr\b[^>]*>[\s\S]*?<w:numId\b[^>]*w:val="([^"]+)"[\s\S]*?<\/w:numPr>/i.exec(
      pXml,
    );
    const numId = numIdMatch?.[1] && numIdMatch[1] !== "0" ? numIdMatch[1] : null;

    const runs: InlineRun[] = [];
    const runRe = /<w:r\b[^>]*>([\s\S]*?)<\/w:r>/g;
    let rMatch: RegExpExecArray | null;
    while ((rMatch = runRe.exec(pXml)) !== null) {
      const rXml = rMatch[1];
      const rPr = /<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/.exec(rXml)?.[1] || "";
      const bold = /<w:b\b(?![^>]*w:val="(?:0|false)")/i.test(rPr);
      const italic = /<w:i\b(?![^>]*w:val="(?:0|false)")/i.test(rPr);
      const underline = /<w:u\b(?![^>]*w:val="none")/i.test(rPr);

      let piece = "";
      const tokRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g;
      let tMatch: RegExpExecArray | null;
      while ((tMatch = tokRe.exec(rXml)) !== null) {
        if (tMatch[1] !== undefined) {
          piece += unescapeXmlEntities(tMatch[1]);
        } else {
          piece += " ";
        }
      }
      if (!piece) continue;
      runs.push({
        text: piece,
        ...(bold ? { bold: true } : {}),
        ...(italic ? { italic: true } : {}),
        ...(underline ? { underline: true } : {}),
      });
    }

    const joined = normalizeReaderText(runs.map((r) => r.text).join(""))
      .replace(/[ \t]{2,}/g, " ")
      .trim();
    if (!joined) return null;

    const hasStyledRun = runs.some((r) => r.bold || r.italic || r.underline);
    return {
      text: joined,
      runs: hasStyledRun ? runs : [],
      styleVal,
      isRtl: bidiFlag || isPredominantlyRtl(joined),
      numId,
    };
  };

  const nodeRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>|<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  let nMatch: RegExpExecArray | null;
  while ((nMatch = nodeRe.exec(bodyXml)) !== null) {
    const chunk = nMatch[0];
    if (chunk.startsWith("<w:tbl")) {
      flushPendingList();
      const rows: string[][] = [];
      const rowRe = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g;
      let rowMatch: RegExpExecArray | null;
      while ((rowMatch = rowRe.exec(chunk)) !== null) {
        const cells: string[] = [];
        const cellRe = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g;
        let cellMatch: RegExpExecArray | null;
        while ((cellMatch = cellRe.exec(rowMatch[1])) !== null) {
          const pTexts: string[] = [];
          const innerPRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
          let ipMatch: RegExpExecArray | null;
          while ((ipMatch = innerPRe.exec(cellMatch[1])) !== null) {
            const parsed = parseParagraph(ipMatch[0]);
            if (parsed?.text) pTexts.push(parsed.text);
          }
          cells.push(pTexts.join(" ").trim());
        }
        if (cells.some(Boolean)) rows.push(cells);
      }
      if (rows.length > 0) {
        blocks.push({
          id: `dx_${counter++}`,
          page: estimateLogicalPage(charCursor),
          type: "table",
          rows,
          confidence: 1,
          sourceType: "digital",
        });
        charCursor += countNonWhitespaceChars(rows.flat().join(""));
      }
      continue;
    }

    const parsed = parseParagraph(chunk);
    if (!parsed) {
      flushPendingList();
      continue;
    }
    const page = estimateLogicalPage(charCursor);
    charCursor += countNonWhitespaceChars(parsed.text);

    if (parsed.numId) {
      const ordered = numIdToOrdered.get(parsed.numId) ?? false;
      if (
        pendingList &&
        pendingList.ordered === ordered &&
        pendingList.numId === parsed.numId
      ) {
        pendingList.items.push(parsed.text);
      } else {
        flushPendingList();
        pendingList = {
          ordered,
          numId: parsed.numId,
          items: [parsed.text],
          page,
        };
      }
      continue;
    }

    flushPendingList();

    const headingMatch = /^(?:heading|title)\s*([1-6])?/i.exec(parsed.styleVal);
    if (headingMatch) {
      const level = Math.min(3, Number(headingMatch[1] || 1)) as 1 | 2 | 3;
      blocks.push({
        id: `dx_${counter++}`,
        page,
        type: "heading",
        level,
        text: parsed.text,
        dir: parsed.isRtl ? "rtl" : "ltr",
        confidence: 1,
        sourceType: "digital",
        ...(parsed.runs.length > 0 ? { runs: parsed.runs } : {}),
      });
    } else {
      blocks.push({
        id: `dx_${counter++}`,
        page,
        type: "paragraph",
        text: parsed.text,
        dir: parsed.isRtl ? "rtl" : "ltr",
        confidence: 1,
        sourceType: "digital",
        ...(parsed.runs.length > 0 ? { runs: parsed.runs } : {}),
      });
    }
  }

  flushPendingList();

  // DOCX XML lacks a separate raw plain-text baseline; report retentionBasis honestly as "unavailable".
  return finalizeUniversalBook({
    ...params,
    blocks,
    chapters: [],
    rawCharCount: 0,
    retentionBasis: "unavailable",
    formatLabel: "DOCX",
  });
}

/**
 * Fetches, caches (versioned memory + IndexedDB keyed by content hash), and converts
 * any supported non-PDF/non-EPUB digital book URL (DOCX, TXT, MD, HTML) into a ReflowBook.
 */
export async function extractUniversalReflow(params: {
  bookId: string;
  url: string;
  format: UniversalBookFormat;
  title?: string;
  author?: string;
  language?: string;
  signal?: AbortSignal;
  forceRefresh?: boolean;
}): Promise<ReflowBook> {
  if (!params.forceRefresh) {
    const urlHit = await loadCachedUniversalBook({
      bookId: params.bookId,
      url: params.url,
    });
    if (urlHit) return urlHit;
  }

  const res = await fetch(params.url, { signal: params.signal });
  if (!res.ok) {
    throw new Error(`Could not load book file (HTTP ${res.status})`);
  }
  const buffer = await res.arrayBuffer();
  const sourceHash = computeFastSourceHash(buffer);

  if (!params.forceRefresh) {
    const hashHit = await loadCachedUniversalBook({
      bookId: params.bookId,
      sourceHash,
    });
    if (hashHit) return hashHit;
  }

  let parsed: ReflowBook;
  switch (params.format) {
    case "docx":
      parsed = await extractDocxReflow({
        bookId: params.bookId,
        data: buffer,
        title: params.title,
        author: params.author,
        language: params.language,
      });
      break;
    case "md":
      parsed = extractMarkdownReflow({
        bookId: params.bookId,
        text: decodeBookTextBuffer(buffer),
        title: params.title,
        author: params.author,
        language: params.language,
      });
      break;
    case "html":
      parsed = extractHtmlReflow({
        bookId: params.bookId,
        html: decodeBookTextBuffer(buffer),
        title: params.title,
        author: params.author,
        language: params.language,
      });
      break;
    case "txt":
    default:
      parsed = extractTxtReflow({
        bookId: params.bookId,
        text: decodeBookTextBuffer(buffer),
        title: params.title,
        author: params.author,
        language: params.language,
      });
      break;
  }

  await saveCachedUniversalBook({
    book: parsed,
    url: params.url,
    sourceHash,
  });

  return parsed;
}
