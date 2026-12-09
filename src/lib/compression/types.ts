export type OptimizationStatus = "PENDING" | "OPTIMIZING" | "COMPLETED" | "FAILED";

export type OptimizationStage =
  | "queued"
  | "hashing"
  | "deduplicating"
  | "downloading"
  | "optimizing"
  | "verifying"
  | "committing"
  | "cleaning_temp"
  | "completed"
  | "failed";

export type SupportedBookFormat = "pdf" | "epub" | "cbz" | "cbr" | "cover";

export interface CompressionDecision {
  shouldReplace: boolean;
  reason:
    | "SAVINGS_THRESHOLD_MET"
    | "INVALID_OUTPUT_EMPTY"
    | "INVALID_OUTPUT_STRUCTURE"
    | "NO_SIZE_REDUCTION"
    | "BELOW_MIN_SAVINGS_THRESHOLD";
  originalSizeBytes: number;
  optimizedSizeBytes: number;
  savingsBytes: number;
  savingsPercent: number;
}

export interface PdfOptimizationOptions {
  colorDpi?: number;
  grayDpi?: number;
  monoDpi?: number;
  jpegQuality?: number;
  linearize?: boolean;
  timeoutMs?: number;
  minSavingsRatio?: number;
}

export interface EpubOptimizationOptions {
  maxImageWidth?: number;
  imageQuality?: number;
  convertOpaquePng?: boolean;
  minifyMarkup?: boolean;
  timeoutMs?: number;
  minSavingsRatio?: number;
}

export interface ComicOptimizationOptions {
  maxImageWidth?: number;
  imageQuality?: number;
  timeoutMs?: number;
  minSavingsRatio?: number;
}

export interface CoverOptimizationOptions {
  maxWidth?: number;
  thumbnailWidth?: number;
  quality?: number;
  timeoutMs?: number;
}

export interface FormatOptimizationResult {
  format: SupportedBookFormat;
  success: boolean;
  outputPath: string | null;
  outputBuffer?: Buffer;
  originalSizeBytes: number;
  optimizedSizeBytes: number;
  savingsBytes: number;
  savingsPercent: number;
  pageOrChapterCount: number;
  keptOriginal: boolean;
  linearized: boolean;
  mimeType: string;
  targetExtension: string;
  notes: string[];
  errorCode?: string;
  errorMessage?: string;
}

export interface CoverOptimizationResult {
  success: boolean;
  coverBuffer: Buffer;
  coverMimeType: string;
  coverExtension: string;
  thumbnailBuffer: Buffer | null;
  thumbnailMimeType: string;
  originalSizeBytes: number;
  optimizedSizeBytes: number;
  thumbnailSizeBytes: number;
  keptOriginal: boolean;
  notes: string[];
}

export interface BookOptimizationJobRecord {
  jobId: string;
  bookId: string;
  requestedBy: string | null;
  format: SupportedBookFormat;
  status: OptimizationStatus;
  stage: OptimizationStage;
  sourceSha256: string | null;
  optimizedSha256: string | null;
  tempObjectPath: string | null;
  targetObjectPath: string | null;
  coverObjectPath: string | null;
  thumbnailObjectPath: string | null;
  thumbnailUrl: string | null;
  originalSizeBytes: number;
  optimizedSizeBytes: number;
  savingsBytes: number;
  savingsPercent: number;
  keptOriginal: boolean;
  deduplicated: boolean;
  pageOrChapterCount: number;
  linearized: boolean;
  durationMs: number;
  errorCode?: string;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface OptimizationEnqueueInput {
  bookId: string;
  userId: string;
  userToken?: string | null;
  tempObjectPath?: string | null;
  sourceUrl?: string | null;
  coverUrl?: string | null;
  formatHint?: SupportedBookFormat;
  fileName?: string;
  minSavingsRatio?: number;
  timeoutMs?: number;
  waitForCompletion?: boolean;
}

export interface CompressionCapabilities {
  ghostscript: boolean;
  ghostscriptVersion: string | null;
  qpdf: boolean;
  sharp: boolean;
  pillow: boolean;
  jszip: boolean;
  redisBullMq: boolean;
  sevenZipOrUnrar: boolean;
}
