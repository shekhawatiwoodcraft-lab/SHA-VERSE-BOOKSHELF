import ePub from "epubjs";
import { get, set } from "idb-keyval";
import type { Block, Chapter, ReflowBook } from "@/lib/reader/types";
import { FLOW_ALGORITHM_VERSION, REFLOW_MODEL_VERSION } from "@/lib/reader/types";
import { normalizeReaderText } from "@/lib/reader/sanitize";
import { inferDocumentDirection, isPredominantlyRtl } from "@/lib/reader/layoutEngine";
import { countNonWhitespaceChars } from "@/lib/reader/integrity";

const EPUB_REFLOW_PREFIX = `shaverse:epub-reflow:${REFLOW_MODEL_VERSION}:${FLOW_ALGORITHM_VERSION}:`;

/**
 * Extracts a structured ReflowBook from an EPUB file on demand so EPUB titles
 * support AI translation (all 4 reading modes) and synchronized TTS narration
 * without disrupting EPUBViewer's native rendition.
 */
export async function extractEpubReflow(params: {
  bookId: string;
  url: string;
  title?: string;
  author?: string;
}): Promise<ReflowBook> {
  const { bookId, url, title, author } = params;
  const cacheKey = `${EPUB_REFLOW_PREFIX}${bookId}`;

  try {
    const cached = await get<{ url: string; book: ReflowBook }>(cacheKey);
    if (
      cached?.url === url &&
      cached.book?.version === REFLOW_MODEL_VERSION &&
      cached.book?.blocks?.length > 0
    ) {
      return cached.book;
    }
  } catch {
    /* ignore cache read error */
  }

  const book = ePub(url);
  try {
    await book.ready;
    const spine = await book.loaded.spine;
    const nav = await book.loaded.navigation;
    const metadata = await book.loaded.metadata;

    const spineItems: Array<{ href: string; index?: number; load: (r: unknown) => Promise<Document> }> =
      (spine as unknown as { spineItems?: Array<{ href: string; index?: number; load: (r: unknown) => Promise<Document> }> })
        ?.spineItems ?? [];

    const tocLabels = new Map<string, string>();
    const collectToc = (items: Array<{ label?: string; href?: string; subitems?: unknown[] }>) => {
      for (const item of items) {
        if (item.href && item.label) {
          const cleanHref = item.href.split("#")[0];
          tocLabels.set(cleanHref, item.label.trim());
        }
        if (Array.isArray(item.subitems)) {
          collectToc(item.subitems as Array<{ label?: string; href?: string; subitems?: unknown[] }>);
        }
      }
    };
    if (Array.isArray(nav?.toc)) {
      collectToc(nav.toc as Array<{ label?: string; href?: string; subitems?: unknown[] }>);
    }

    const blocks: Block[] = [];
    const chapters: Chapter[] = [];
    let blockCounter = 0;
    let sectionNumber = 0;

    for (const item of spineItems) {
      sectionNumber += 1;
      const cleanHref = (item.href || "").split("#")[0];
      let chapterTitle = tocLabels.get(cleanHref) || "";

      try {
        const doc = await item.load(book.load.bind(book));
        if (!doc) continue;

        const root = (doc as Document).body || (doc as Document).documentElement;
        if (!root) continue;

        const startBlockIdx = blocks.length;
        const elements = root.querySelectorAll("h1, h2, h3, h4, h5, h6, p, blockquote, li, pre");

        if (elements.length > 0) {
          elements.forEach((el) => {
            const tag = el.tagName.toLowerCase();
            // Skip nested containers that wrap `<p>` so children aren't emitted twice
            if ((tag === "li" || tag === "blockquote") && el.querySelector("p")) return;
            const rawText = normalizeReaderText((el.textContent || "").replace(/\s+/g, " ").trim());
            if (!rawText || rawText.length < 2) return;

            if (/^h[1-6]$/.test(tag)) {
              const level = tag === "h1" ? 1 : tag === "h2" ? 2 : 3;
              if (!chapterTitle) chapterTitle = rawText.slice(0, 80);
              blocks.push({
                id: `ep_${sectionNumber}_${blockCounter++}`,
                page: sectionNumber,
                type: "heading",
                level,
                text: rawText,
                dir: isPredominantlyRtl(rawText) ? "rtl" : "ltr",
              });
            } else {
              blocks.push({
                id: `ep_${sectionNumber}_${blockCounter++}`,
                page: sectionNumber,
                type: "paragraph",
                text: rawText,
                dir: isPredominantlyRtl(rawText) ? "rtl" : "ltr",
                quote: tag === "blockquote",
              });
            }
          });
        } else {
          const fallbackText = normalizeReaderText((root.textContent || "").replace(/\s+/g, " ").trim());
          if (fallbackText) {
            blocks.push({
              id: `ep_${sectionNumber}_${blockCounter++}`,
              page: sectionNumber,
              type: "paragraph",
              text: fallbackText,
              dir: isPredominantlyRtl(fallbackText) ? "rtl" : "ltr",
            });
          }
        }

        if (blocks.length > startBlockIdx) {
          chapters.push({
            id: `ep_ch_${sectionNumber}`,
            title: chapterTitle || `Chapter ${chapters.length + 1}`,
            blockIndex: startBlockIdx,
            page: sectionNumber,
            level: 0,
          });
        }
      } catch {
        // Continue past malformed spine item without aborting extraction
      }
    }

    const langCode = (metadata as { language?: string })?.language?.split(/[-_]/)[0] || "en";
    const metaRtl = langCode === "ar" || langCode === "ur" || langCode === "he" || langCode === "fa";
    const inferredDir = blocks.length > 0 ? inferDocumentDirection(blocks) : metaRtl ? "rtl" : "ltr";
    const totalSections = Math.max(1, chapters.length || spineItems.length || 1);
    const charCount = blocks.reduce(
      (sum, b) =>
        sum +
        (b.type === "paragraph" || b.type === "heading" ? countNonWhitespaceChars(b.text) : 0),
      0,
    );

    const result: ReflowBook = {
      version: REFLOW_MODEL_VERSION,
      bookId,
      meta: {
        title: title || (metadata as { title?: string })?.title || "Untitled",
        author: author || (metadata as { creator?: string })?.creator || undefined,
        language: langCode,
        totalPages: totalSections,
        scanned: false,
        ocrPages: 0,
        rasterizedPages: 0,
        extractionWarnings: [],
        dir: metaRtl || inferredDir === "rtl" ? "rtl" : "ltr",
        qualityReport: {
          algorithmVersion: FLOW_ALGORITHM_VERSION,
          digitalPages: totalSections,
          ocrPages: 0,
          rasterizedPages: 0,
          removedHeadersCount: 0,
          removedFootersCount: 0,
          dehyphenatedWordsCount: 0,
          avgConfidence: 1,
          lowConfidencePages: [],
          warnings: [],
          integrity: {
            algorithmVersion: FLOW_ALGORITHM_VERSION,
            rawCharCount: 0,
            normalizedCharCount: charCount,
            reconstructedCharCount: charCount,
            retentionRatio: 0,
            retentionBasis: "unavailable",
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

    if (blocks.length > 0) {
      try {
        await set(cacheKey, { url, book: result });
      } catch {
        /* ignore cache write failure */
      }
    }

    return result;
  } finally {
    try {
      book.destroy();
    } catch {
      /* ignore */
    }
  }
}
