import { z } from "zod";
import {
  SEMANTIC_SCHEMA_VERSION,
  type Block,
  type Chapter,
  type ExtractionQualityReport,
  type PageClassificationSummary,
  type SemanticChapterPayload,
  type SemanticDocumentManifest,
} from "../reader/types";

export const InlineRunSchema = z.object({
  text: z.string(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
});

export const BBoxSchema = z.tuple([z.number(), z.number(), z.number(), z.number()]);

const BaseBlockFields = {
  id: z.string().min(1),
  page: z.number().int().min(1),
  bbox: BBoxSchema.optional(),
  confidence: z.number().min(0).max(1).optional(),
  lowConfidence: z.boolean().optional(),
  ocrEngine: z.string().optional(),
  sourceType: z.enum(["digital", "ocr", "hybrid"]).optional(),
};

export const BlockSchema = z.discriminatedUnion("type", [
  z.object({
    ...BaseBlockFields,
    type: z.literal("heading"),
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    text: z.string().min(1),
    dir: z.enum(["ltr", "rtl"]),
    runs: z.array(InlineRunSchema).optional(),
  }),
  z.object({
    ...BaseBlockFields,
    type: z.literal("paragraph"),
    text: z.string().min(1),
    dir: z.enum(["ltr", "rtl"]),
    indent: z.boolean().optional(),
    quote: z.boolean().optional(),
    small: z.boolean().optional(),
    subtype: z.enum(["body", "blockquote", "footnote", "caption", "equation"]).optional(),
    runs: z.array(InlineRunSchema).optional(),
  }),
  z.object({
    ...BaseBlockFields,
    type: z.literal("list"),
    ordered: z.boolean(),
    items: z.array(z.string().min(1)).min(1),
    dir: z.enum(["ltr", "rtl"]),
  }),
  z.object({
    ...BaseBlockFields,
    type: z.literal("image"),
    imageUrl: z.string().optional(),
    width: z.number().positive(),
    height: z.number().positive(),
    alt: z.string(),
    caption: z.string().optional(),
    fullPage: z.boolean().optional(),
  }),
  z.object({
    ...BaseBlockFields,
    type: z.literal("table"),
    rows: z.array(z.array(z.string())).min(1),
    caption: z.string().optional(),
  }),
  z.object({
    ...BaseBlockFields,
    type: z.literal("pagebreak"),
  }),
]);

export const ChapterIndexEntrySchema = z.object({
  chapterId: z.string().min(1),
  chapterOrder: z.number().int().min(0),
  title: z.string().min(1),
  level: z.number().int().min(0),
  startPage: z.number().int().min(1),
  endPage: z.number().int().min(1),
  blockIndex: z.number().int().min(0),
  blockCount: z.number().int().min(0),
});

export const PageClassificationSchema = z.object({
  page: z.number().int().min(1),
  classification: z.enum(["digital", "scanned", "mixed", "unreadable"]),
  decision: z.enum(["digital_text", "ocr", "hybrid", "raster_fallback"]),
  columns: z.number().int().min(1).max(3),
  hasImages: z.boolean(),
  hasTables: z.boolean(),
  scriptProfile: z.string(),
  confidence: z.number().min(0).max(1),
});

export const RemovedSegmentSchema = z.object({
  page: z.number().int().min(1),
  kind: z.enum(["header", "footer", "folio", "boilerplate", "noise", "duplicate_scan"]),
  text: z.string(),
  reason: z.string(),
  confidence: z.number().min(0).max(1),
});

export const IntegrityWarningSchema = z.object({
  code: z.enum([
    "RUNS_MISMATCH",
    "POTENTIAL_TEXT_OMISSION",
    "LEGACY_HINDI_CONVERTED",
    "LOW_CONFIDENCE_LEGACY_FONT",
    "UNRESOLVED_PUA_GLYPHS",
    "DUPLICATE_BLOCK",
    "SCRIPT_MATRA_WARNING",
  ]),
  page: z.number().int().min(1).optional(),
  message: z.string(),
  severity: z.enum(["info", "warning", "error"]),
});

export const ExtractionIntegritySchema = z.object({
  algorithmVersion: z.string(),
  rawCharCount: z.number().int().min(0),
  normalizedCharCount: z.number().int().min(0),
  reconstructedCharCount: z.number().int().min(0),
  retentionRatio: z.number().min(0),
  runsConsistencyPassed: z.boolean(),
  runsMismatchesRepaired: z.number().int().min(0),
  legacyHindiPagesConverted: z.array(z.number().int().min(1)),
  puaGlyphsMapped: z.number().int().min(0),
  puaGlyphsUnmapped: z.number().int().min(0),
  removedSegments: z.array(RemovedSegmentSchema),
  warnings: z.array(IntegrityWarningSchema),
});

export const QualityReportSchema = z.object({
  algorithmVersion: z.string().optional(),
  digitalPages: z.number().int().min(0),
  ocrPages: z.number().int().min(0),
  rasterizedPages: z.number().int().min(0),
  removedHeadersCount: z.number().int().min(0),
  removedFootersCount: z.number().int().min(0),
  dehyphenatedWordsCount: z.number().int().min(0),
  avgConfidence: z.number().min(0).max(1),
  lowConfidencePages: z.array(z.number().int().min(1)),
  warnings: z.array(z.string()),
  processingDurationMs: z.number().min(0).optional(),
  pageClassifications: z.array(PageClassificationSchema).optional(),
  legacyHindiPages: z.array(z.number().int().min(1)).optional(),
  integrity: ExtractionIntegritySchema.optional(),
});

export const SemanticDocumentManifestSchema = z.object({
  documentId: z.string().min(1),
  bookId: z.string().min(1),
  versionNumber: z.number().int().min(1),
  schemaVersion: z.number().int().min(1),
  status: z.enum(["pending", "processing", "completed", "partial", "failed", "superseded"]),
  primaryLanguage: z.string().min(1),
  direction: z.enum(["ltr", "rtl"]),
  totalPages: z.number().int().min(1),
  totalChapters: z.number().int().min(0),
  totalBlocks: z.number().int().min(0),
  qualityReport: QualityReportSchema,
  chapters: z.array(ChapterIndexEntrySchema).min(1),
  pageToBlockMap: z.record(z.string(), z.string()),
});

export interface SemanticChapterInternal extends SemanticChapterPayload {
  charCount: number;
  searchText: string;
}

export interface SemanticDocumentBundle {
  manifest: SemanticDocumentManifest;
  chapters: SemanticChapterInternal[];
  allBlocks: Block[];
  qualityReport: ExtractionQualityReport;
  pageClassifications: PageClassificationSummary[];
  sourceHash: string;
  sourceType: "digital" | "scanned" | "mixed";
  ocrUsed: boolean;
  title: string;
  author?: string;
  createdAt: string;
}

export function extractBlockSearchableText(block: Block): string {
  if (block.type === "heading" || block.type === "paragraph") {
    return block.text;
  }
  if (block.type === "list") {
    return block.items.join(" ");
  }
  if (block.type === "table") {
    return block.rows.map((r) => r.join(" ")).join(" ");
  }
  if (block.type === "image" && block.alt) {
    return block.alt;
  }
  return "";
}

export function validateSemanticDocument(bundle: SemanticDocumentBundle): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  const manifestRes = SemanticDocumentManifestSchema.safeParse(bundle.manifest);
  if (!manifestRes.success) {
    for (const issue of manifestRes.error.issues.slice(0, 8)) {
      errors.push(`manifest.${issue.path.join(".")}: ${issue.message}`);
    }
  }

  if (!Array.isArray(bundle.chapters) || bundle.chapters.length === 0) {
    errors.push("Document must contain at least one chapter.");
  }

  let totalChapterBlocks = 0;
  for (let i = 0; i < bundle.chapters.length; i++) {
    const ch = bundle.chapters[i];
    if (!ch.chapterId || !ch.title) {
      errors.push(`Chapter[${i}] missing chapterId or title.`);
    }
    totalChapterBlocks += ch.blocks.length;
    for (let j = 0; j < ch.blocks.length; j++) {
      const b = ch.blocks[j];
      const check = BlockSchema.safeParse(b);
      if (!check.success) {
        errors.push(`chapter[${i}].blocks[${j}]: ${check.error.issues[0]?.message ?? "invalid"}`);
        if (errors.length >= 12) break;
      }
    }
    if (errors.length >= 12) break;
  }

  if (totalChapterBlocks !== bundle.manifest.totalBlocks) {
    errors.push(
      `Manifest totalBlocks (${bundle.manifest.totalBlocks}) does not match chapter block sum (${totalChapterBlocks}).`,
    );
  }

  if (bundle.manifest.schemaVersion < SEMANTIC_SCHEMA_VERSION) {
    errors.push(`Unsupported schemaVersion ${bundle.manifest.schemaVersion}`);
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export interface DocumentSearchHit {
  chapterId: string;
  chapterTitle: string;
  chapterIndex: number;
  page: number;
  blockId: string;
  snippet: string;
  matchIndex: number;
}

export function searchSemanticChapters(
  chapters: SemanticChapterPayload[],
  rawQuery: string,
  limit = 60,
): DocumentSearchHit[] {
  const needle = rawQuery.trim().normalize("NFC");
  if (!needle) return [];
  const lowerNeedle = needle.toLocaleLowerCase();
  const hits: DocumentSearchHit[] = [];

  for (const ch of chapters) {
    for (const block of ch.blocks) {
      const text = extractBlockSearchableText(block).normalize("NFC");
      if (!text) continue;
      const lower = text.toLocaleLowerCase();
      let from = 0;
      while (from < lower.length) {
        const idx = lower.indexOf(lowerNeedle, from);
        if (idx < 0) break;
        const start = Math.max(0, idx - 48);
        const end = Math.min(text.length, idx + needle.length + 72);
        const prefix = start > 0 ? "…" : "";
        const suffix = end < text.length ? "…" : "";
        hits.push({
          chapterId: ch.chapterId,
          chapterTitle: ch.title,
          chapterIndex: ch.chapterOrder,
          page: block.page,
          blockId: block.id,
          snippet: `${prefix}${text.slice(start, end)}${suffix}`,
          matchIndex: idx,
        });
        if (hits.length >= limit) return hits;
        from = idx + Math.max(1, needle.length);
      }
    }
  }
  return hits;
}

export function buildChaptersFromBlocks(params: {
  documentId: string;
  versionNumber: number;
  blocks: Block[];
  rawChapters: Chapter[];
  totalPages: number;
  maxBlocksPerFallbackChapter?: number;
}): {
  chapters: SemanticChapterInternal[];
  manifestChapters: SemanticDocumentManifest["chapters"];
} {
  const {
    documentId,
    versionNumber,
    blocks,
    rawChapters,
    totalPages,
    maxBlocksPerFallbackChapter = 140,
  } = params;

  let anchors: Chapter[] = rawChapters.length > 0 ? [...rawChapters] : [];
  if (anchors.length === 0) {
    if (blocks.length <= maxBlocksPerFallbackChapter) {
      anchors = [
        {
          id: "ch_1",
          title: "Document",
          blockIndex: 0,
          page: blocks[0]?.page || 1,
          level: 0,
        },
      ];
    } else {
      for (let i = 0; i < blocks.length; i += maxBlocksPerFallbackChapter) {
        const b = blocks[i];
        anchors.push({
          id: `ch_${anchors.length + 1}`,
          title: `Section ${anchors.length + 1} (Page ${b?.page ?? 1})`,
          blockIndex: i,
          page: b?.page ?? 1,
          level: 0,
        });
      }
    }
  }

  anchors.sort((a, b) => a.blockIndex - b.blockIndex);
  if (anchors[0].blockIndex > 0) {
    anchors.unshift({
      id: "ch_front",
      title: "Opening Pages",
      blockIndex: 0,
      page: blocks[0]?.page ?? 1,
      level: 0,
    });
  }

  const chapters: SemanticChapterInternal[] = [];
  const manifestChapters: SemanticDocumentManifest["chapters"] = [];

  for (let ci = 0; ci < anchors.length; ci++) {
    const cur = anchors[ci];
    const startIdx = Math.max(0, Math.min(cur.blockIndex, blocks.length));
    const next = anchors[ci + 1];
    const endIdx = next
      ? Math.max(startIdx, Math.min(next.blockIndex, blocks.length))
      : blocks.length;
    const chBlocks = blocks.slice(startIdx, endIdx);

    const startPage = chBlocks[0]?.page ?? cur.page ?? 1;
    const endPage = chBlocks[chBlocks.length - 1]?.page ?? (next ? Math.max(startPage, next.page) : totalPages);
    const searchParts: string[] = [cur.title];
    let charCount = 0;
    for (const b of chBlocks) {
      const t = extractBlockSearchableText(b);
      if (t) {
        charCount += t.length;
        searchParts.push(t);
      }
    }

    const chapterId = cur.id || `ch_${ci + 1}`;
    const title = cur.title || `Chapter ${ci + 1}`;

    chapters.push({
      documentId,
      versionNumber,
      chapterId,
      chapterOrder: ci,
      title,
      level: cur.level,
      startPage,
      endPage,
      blocks: chBlocks,
      charCount,
      searchText: searchParts.join("\n"),
    });

    manifestChapters.push({
      chapterId,
      chapterOrder: ci,
      title,
      level: cur.level,
      startPage,
      endPage,
      blockIndex: startIdx,
      blockCount: chBlocks.length,
    });
  }

  return { chapters, manifestChapters };
}
