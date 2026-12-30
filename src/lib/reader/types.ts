/**
 * Internal reflowable book model & versioned semantic schema for SHA-VERSE: BOOKSHELF.
 *
 * Original PDF Mode renders exact source pages via PDFViewer.
 * Flowing Text Mode parses PDF pages into this structured semantic model and
 * renders responsive HTML reflow with block-level progress synchronization.
 */

export type Direction = "ltr" | "rtl";

export type BlockSourceType = "digital" | "ocr" | "hybrid";

export interface InlineRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

export interface BlockBase {
  /** Stable id: `b{globalIndex}` or deterministic semantic id — used for anchoring reading position. */
  id: string;
  /** 1-based source page in the original PDF (for mode switching / bookmarks). */
  page: number;
  /** Optional bounding box [x, y, width, height] in source PDF points or normalized image coords. */
  bbox?: [number, number, number, number];
  /** Extraction confidence in [0, 1]. Digital text defaults to 1.0. */
  confidence?: number;
  /** True when OCR confidence fell below threshold and user may inspect original page. */
  lowConfidence?: boolean;
  /** OCR or extraction engine attribution (e.g. 'pdfjs-layout', 'tesseract-lstm', 'google-document-ai'). */
  ocrEngine?: string;
  /** Source classification for this block. */
  sourceType?: BlockSourceType;
}

export interface HeadingBlock extends BlockBase {
  type: "heading";
  level: 1 | 2 | 3;
  text: string;
  dir: Direction;
  runs?: InlineRun[];
}

export type ParagraphSubtype = "body" | "blockquote" | "footnote" | "caption" | "equation";

export interface ParagraphBlock extends BlockBase {
  type: "paragraph";
  text: string;
  dir: Direction;
  /** First-line indent detected in the source. */
  indent?: boolean;
  /** Rendered as a blockquote-style pull quote. */
  quote?: boolean;
  /** Small print (footnotes / captions). */
  small?: boolean;
  /** Fine-grained semantic role while keeping `quote`/`small` backwards-compatible. */
  subtype?: ParagraphSubtype;
  /** Optional inline formatting runs (bold / italic) within this block. */
  runs?: InlineRun[];
}

export interface ListBlock extends BlockBase {
  type: "list";
  ordered: boolean;
  items: string[];
  dir: Direction;
}

export type ImageVisualKind =
  | "image"
  | "figure"
  | "diagram"
  | "chart"
  | "table-image"
  | "formula"
  | "scanned-page"
  | "annotation";

export type ImageRenderMode = "extracted-xobject" | "rendered-region" | "rendered-page";

export interface ImageBlock extends BlockBase {
  type: "image";
  blob?: Blob;
  /** Optional serialized URL or data URI when loaded from backend JSON. */
  imageUrl?: string;
  width: number;
  height: number;
  alt: string;
  caption?: string;
  /** Semantic classification of this visual element (photo, diagram, chart, scanned page, etc.). */
  visualKind?: ImageVisualKind;
  /** Detected figure/chart/table label (e.g. "Figure 1", "Diagram 2", "चित्र 1"). */
  figureLabel?: string;
  /** Distinct OCR text recognized inside this image/diagram (deduplicated against page text). */
  ocrText?: string;
  /** Reading direction of `ocrText`. */
  ocrDir?: Direction;
  /** OCR confidence in [0, 1] for `ocrText`. */
  ocrConfidence?: number;
  /** Content fingerprint / resource key used to reuse repeated images without duplication. */
  resourceKey?: string;
  /** Whether the visual was extracted as a raw XObject, cropped PDF region, or full page fallback. */
  renderMode?: ImageRenderMode;
  /** Optional explanation when a visual region or full page fallback was used. */
  fallbackReason?: string;
  /**
   * True for a rasterised original page (scanned book, broken font mapping,
   * unreadable scan). Rendered fitted to viewport without distortion.
   */
  fullPage?: boolean;
}

export interface TableBlock extends BlockBase {
  type: "table";
  rows: string[][];
  caption?: string;
  dir?: Direction;
  headerRows?: number;
}

export interface PageBreakBlock extends BlockBase {
  type: "pagebreak";
}

export type Block =
  | HeadingBlock
  | ParagraphBlock
  | ListBlock
  | ImageBlock
  | TableBlock
  | PageBreakBlock;

export interface Chapter {
  id: string;
  title: string;
  /** Index into `ReflowBook.blocks`. */
  blockIndex: number;
  page: number;
  endPage?: number;
  level: number;
  blockCount?: number;
}

export type PageClassificationKind = "digital" | "scanned" | "mixed" | "unreadable";

export interface PageClassificationSummary {
  page: number;
  classification: PageClassificationKind;
  decision: "digital_text" | "ocr" | "hybrid" | "raster_fallback";
  columns: number;
  hasImages: boolean;
  hasTables: boolean;
  scriptProfile: string;
  confidence: number;
}

export interface RemovedSegmentRecord {
  page: number;
  kind: "header" | "footer" | "folio" | "boilerplate" | "noise" | "duplicate_scan";
  text: string;
  reason: string;
  confidence: number;
}

export interface IntegrityWarning {
  code:
    | "RUNS_MISMATCH"
    | "POTENTIAL_TEXT_OMISSION"
    | "LEGACY_HINDI_CONVERTED"
    | "LOW_CONFIDENCE_LEGACY_FONT"
    | "UNRESOLVED_PUA_GLYPHS"
    | "DUPLICATE_BLOCK"
    | "SCRIPT_MATRA_WARNING";
  page?: number;
  message: string;
  severity: "info" | "warning" | "error";
}

export interface ExtractionIntegritySummary {
  algorithmVersion: string;
  rawCharCount: number;
  normalizedCharCount: number;
  reconstructedCharCount: number;
  retentionRatio: number;
  /** How retentionRatio was derived: exact non-whitespace comparison, OCR/fallback estimate, or unavailable when source lacks a raw plain-text baseline. */
  retentionBasis?: "exact" | "estimated" | "unavailable";
  runsConsistencyPassed: boolean;
  runsMismatchesRepaired: number;
  legacyHindiPagesConverted: number[];
  puaGlyphsMapped: number;
  puaGlyphsUnmapped: number;
  removedSegments: RemovedSegmentRecord[];
  warnings: IntegrityWarning[];
}

export interface ExtractionQualityReport {
  algorithmVersion?: string;
  digitalPages: number;
  ocrPages: number;
  rasterizedPages: number;
  removedHeadersCount: number;
  removedFootersCount: number;
  dehyphenatedWordsCount: number;
  avgConfidence: number;
  lowConfidencePages: number[];
  warnings: string[];
  processingDurationMs?: number;
  pageClassifications?: PageClassificationSummary[];
  legacyHindiPages?: number[];
  integrity?: ExtractionIntegritySummary;
}

export interface ReflowBookMeta {
  title?: string;
  author?: string;
  language?: string;
  totalPages: number;
  /** True when at least one page had to be OCR'd or rasterised. */
  scanned: boolean;
  /** Count of pages where OCR supplied text for scanned image pages. */
  ocrPages?: number;
  /** Count of pages rendered as page images due to damaged/non-Unicode PDF fonts or unreadable scans. */
  rasterizedPages?: number;
  /** Human-readable notes about OCR or font fallbacks used during extraction. */
  extractionWarnings?: string[];
  dir: Direction;
  /** Version number of the semantic flowing document when backed by API/DB. */
  documentVersion?: number;
  documentVersionId?: string;
  qualityReport?: ExtractionQualityReport;
}

export interface ReflowBook {
  version: number;
  bookId: string;
  meta: ReflowBookMeta;
  blocks: Block[];
  chapters: Chapter[];
}

/** Backend lazy-chapter payload returned by `/api/pdf/documents/:documentId/chapters/:chapterId`. */
export interface SemanticChapterPayload {
  documentId: string;
  versionNumber: number;
  chapterId: string;
  chapterOrder: number;
  title: string;
  level: number;
  startPage: number;
  endPage: number;
  blocks: Block[];
}

/** Versioned semantic manifest returned by `/api/pdf/documents/:documentId`. */
export interface SemanticDocumentManifest {
  documentId: string;
  bookId: string;
  versionNumber: number;
  schemaVersion: number;
  status: "pending" | "processing" | "completed" | "partial" | "failed" | "superseded";
  primaryLanguage: string;
  direction: Direction;
  totalPages: number;
  totalChapters: number;
  totalBlocks: number;
  qualityReport: ExtractionQualityReport;
  chapters: Array<{
    chapterId: string;
    chapterOrder: number;
    title: string;
    level: number;
    startPage: number;
    endPage: number;
    blockIndex: number;
    blockCount: number;
  }>;
  pageToBlockMap: Record<string, string>;
}

/** Saved reading location — resilient to font/layout changes by design. */
export interface ReadingAnchor {
  blockId: string;
  blockIndex: number;
  charOffset: number;
  /** Short text snippet used to re-find the position if block ids shift. */
  snippet: string;
  page: number;
  chapterId?: string;
  scrollPosition?: number;
  updatedAt: number;
}

export interface Highlight {
  id: string;
  bookId: string;
  blockId: string;
  start: number;
  end: number;
  text: string;
  color: string;
  note?: string;
  createdAt: number;
}

export const REFLOW_MODEL_VERSION = 12;
export const SEMANTIC_SCHEMA_VERSION = 1;
export const FLOW_ALGORITHM_VERSION = "flow-v2.3.0";
