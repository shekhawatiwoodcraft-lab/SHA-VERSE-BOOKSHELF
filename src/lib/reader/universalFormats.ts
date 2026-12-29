/**
 * Universal multi-format book parser -> ReflowBook semantic model.
 *
 * Converts EPUB-like / structured digital book formats (DOCX, TXT, Markdown, HTML)
 * into the exact same ReflowBook model used by PDF and EPUB readers — preserving
 * original words strictly without AI rewriting, keeping Indic matras & ZWNJ/ZWJ
 * intact, and detecting RTL/LTR reading direction per block and per document.
 */
import JSZip from "jszip";
import {
  FLOW_ALGORITHM_VERSION,
  REFLOW_MODEL_VERSION,
  type Block,
  type Chapter,
  type InlineRun,
  type ReflowBook,
} from "./types";
import { normalizeReaderText } from "./sanitize";
import { inferDocumentDirection, isPredominantlyRtl } from "./layoutEngine";

export type UniversalBookFormat =
  | "pdf"
  | "epub"
  | "docx"
  | "txt"
  | "md"
  | "html"
  | "unknown";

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
  formatLabel: string;
}): ReflowBook {
  const { bookId, title, author, language, blocks, rawCharCount } = params;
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
    if (b.type === "paragraph" || b.type === "heading") return sum + b.text.length;
    if (b.type === "list") return sum + b.items.join(" ").length;
    if (b.type === "table") return sum + b.rows.flat().join(" ").length;
    return sum;
  }, 0);

  const dir = inferDocumentDirection(blocks);
  const totalPages = Math.max(
    1,
    params.totalPages ?? (blocks.reduce((m, b) => Math.max(m, b.page), 1) || 1),
  );
  const retentionRatio =
    rawCharCount > 0 ? Number(Math.min(1.5, reconstructedCharCount / rawCharCount).toFixed(3)) : 1;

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
          rawCharCount,
          normalizedCharCount: reconstructedCharCount,
          reconstructedCharCount,
          retentionRatio,
          runsConsistencyPassed: true,
          runsMismatchesRepaired: 0,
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
    charCursor += text.length;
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
    rawCharCount: normalizedInput.replace(/\s+/g, "").length,
    formatLabel: "TXT",
  });
}

/**
 * Convert Markdown into clean semantic ReflowBook blocks without emitting raw HTML.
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

  const flushPara = () => {
    if (!paraLines.length) return;
    const text = normalizeReaderText(paraLines.join(" ").replace(/[ \t]{2,}/g, " ").trim());
    paraLines = [];
    if (!text) return;
    blocks.push({
      id: `md_${counter++}`,
      page: estimateLogicalPage(charCursor),
      type: "paragraph",
      text,
      dir: isPredominantlyRtl(text) ? "rtl" : "ltr",
      confidence: 1,
      sourceType: "digital",
    });
    charCursor += text.length;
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
    charCursor += joined.length;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushPara();
      flushList();
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
    if (headingMatch) {
      flushPara();
      flushList();
      const level = Math.min(3, headingMatch[1].length) as 1 | 2 | 3;
      const text = normalizeReaderText(headingMatch[2].replace(/[*_`]/g, "").trim());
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
        });
        charCursor += text.length;
      }
      continue;
    }

    const quoteMatch = /^>\s?(.*)$/.exec(trimmed);
    if (quoteMatch) {
      flushPara();
      flushList();
      const text = normalizeReaderText(quoteMatch[1].trim());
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
        });
        charCursor += text.length;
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
      listItems.push((olMatch ? olMatch[1] : ulMatch![1]).replace(/\*\*/g, "").trim());
      continue;
    }

    flushList();
    paraLines.push(trimmed.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/__([^_]+)__/g, "$1"));
  }

  flushPara();
  flushList();

  return finalizeUniversalBook({
    ...params,
    blocks,
    chapters: [],
    rawCharCount: normalizedInput.replace(/[#>*_`\-\s]+/g, "").length,
    formatLabel: "Markdown",
  });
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

/**
 * Safely extract clean semantic ReflowBook blocks from HTML/XHTML.
 * Strips `<script>`, `<style>`, `<noscript>`, `<svg>`, and comments — never
 * injects raw HTML into the DOM.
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

  const blockRegex = /<(h[1-6]|p|blockquote|li|pre)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(sanitized)) !== null) {
    const tag = match[1].toLowerCase();
    const inner = match[2]
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]+>/g, " ");
    const decoded = decodeHtmlEntities(inner);
    const text = normalizeReaderText(decoded).replace(/\s+/g, " ").trim();
    if (!text) continue;

    const page = estimateLogicalPage(charCursor);
    charCursor += text.length;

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

  return finalizeUniversalBook({
    ...params,
    blocks,
    chapters: [],
    rawCharCount: charCursor,
    formatLabel: "HTML",
  });
}

function unescapeXmlEntities(input: string): string {
  return decodeHtmlEntities(input);
}

/**
 * Pure TypeScript DOCX parser powered by already-installed JSZip.
 * Reads `word/document.xml` preserving headings, paragraphs, bold/italic/underline
 * runs, tables, RTL/LTR direction, and all Unicode scripts (Hindi, Urdu, Arabic, English).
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
  const blocks: Block[] = [];
  let counter = 0;
  let charCursor = 0;

  // Match top-level paragraphs and tables in document order
  const bodyMatch = /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i.exec(xml);
  const bodyXml = bodyMatch ? bodyMatch[1] : xml;

  const parseParagraph = (pXml: string): {
    text: string;
    runs: InlineRun[];
    styleVal: string;
    isRtl: boolean;
  } | null => {
    const styleMatch = /<w:pStyle\b[^>]*w:val="([^"]+)"/i.exec(pXml);
    const styleVal = styleMatch?.[1] || "";
    const bidiFlag = /<w:bidi\b(?![^>]*w:val="(?:0|false)")/i.test(pXml);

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
        } else if (tMatch[0].startsWith("<w:tab")) {
          piece += " ";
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
    };
  };

  const nodeRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>|<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  let nMatch: RegExpExecArray | null;
  while ((nMatch = nodeRe.exec(bodyXml)) !== null) {
    const chunk = nMatch[0];
    if (chunk.startsWith("<w:tbl")) {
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
        const tableLen = rows.flat().join(" ").length;
        blocks.push({
          id: `dx_${counter++}`,
          page: estimateLogicalPage(charCursor),
          type: "table",
          rows,
          confidence: 1,
          sourceType: "digital",
        });
        charCursor += tableLen;
      }
      continue;
    }

    const parsed = parseParagraph(chunk);
    if (!parsed) continue;
    const page = estimateLogicalPage(charCursor);
    charCursor += parsed.text.length;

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

  return finalizeUniversalBook({
    ...params,
    blocks,
    chapters: [],
    rawCharCount: charCursor,
    formatLabel: "DOCX",
  });
}

/**
 * Fetches and converts any supported non-PDF/non-EPUB digital book URL
 * (DOCX, TXT, MD, HTML) into a ReflowBook.
 */
export async function extractUniversalReflow(params: {
  bookId: string;
  url: string;
  format: UniversalBookFormat;
  title?: string;
  author?: string;
  language?: string;
  signal?: AbortSignal;
}): Promise<ReflowBook> {
  const res = await fetch(params.url, { signal: params.signal });
  if (!res.ok) {
    throw new Error(`Could not load book file (HTTP ${res.status})`);
  }
  const buffer = await res.arrayBuffer();

  switch (params.format) {
    case "docx":
      return extractDocxReflow({
        bookId: params.bookId,
        data: buffer,
        title: params.title,
        author: params.author,
        language: params.language,
      });
    case "md":
      return extractMarkdownReflow({
        bookId: params.bookId,
        text: decodeBookTextBuffer(buffer),
        title: params.title,
        author: params.author,
        language: params.language,
      });
    case "html":
      return extractHtmlReflow({
        bookId: params.bookId,
        html: decodeBookTextBuffer(buffer),
        title: params.title,
        author: params.author,
        language: params.language,
      });
    case "txt":
    default:
      return extractTxtReflow({
        bookId: params.bookId,
        text: decodeBookTextBuffer(buffer),
        title: params.title,
        author: params.author,
        language: params.language,
      });
  }
}
