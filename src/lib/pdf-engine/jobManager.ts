import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import type { SemanticChapterPayload, SemanticDocumentManifest } from "../reader/types";
import {
  searchSemanticChapters,
  validateSemanticDocument,
  type DocumentSearchHit,
  type SemanticChapterInternal,
  type SemanticDocumentBundle,
} from "./schema";
import {
  assertNotCancelled,
  assertValidPdfBuffer,
  DEFAULT_MAX_PDF_PAGES,
  fetchValidatedPdfBytes,
  PdfValidationError,
  resolveSafeCachePath,
  sanitizeLocalTempDir,
  sha256Hex,
  type UrlValidationOptions,
} from "./pdfValidator";
import {
  ORIGINAL_BOOKS_BUCKET,
  PdfStorageService,
} from "./storageService";
import {
  runPdfToFlowingTextPipeline,
  type ProcessingStage,
  type RunPdfPipelineOptions,
} from "./workerPipeline";

export interface PdfJobState {
  jobId: string;
  bookId: string;
  documentVersionId: string | null;
  requestedBy?: string | null;
  sourceUrl: string;
  sourceHash: string;
  status: "queued" | "processing" | "completed" | "failed" | "cancelled";
  stage: ProcessingStage;
  progress: number;
  processedPages: number;
  totalPages: number;
  retryCount: number;
  maxRetries: number;
  lastCheckpointPage: number;
  storageArtifactPrefix?: string | null;
  ocrLanguage?: string;
  forceReprocess: boolean;
  errorCode?: string;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  cancelledAt?: string;
}

export interface PdfEnginePersistenceConfig {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  supabaseSecretKey?: string;
  cacheDir?: string;
  maxCachedDocs?: number;
  maxConcurrentJobs?: number;
  maxRetries?: number;
  maxPages?: number;
  retryBaseDelayMs?: number;
  allowLoopbackOrigins?: string[];
  storageService?: PdfStorageService;
  pipelineRunner?: (options: RunPdfPipelineOptions) => Promise<SemanticDocumentBundle>;
}

interface CachedBundleEntry {
  bundle: SemanticDocumentBundle;
  lastAccessed: number;
}

const NON_RETRYABLE_ERROR_CODES = new Set([
  "PDF_EMPTY",
  "PDF_TOO_LARGE",
  "UNSUPPORTED_MIME",
  "INVALID_PDF_HEADER",
  "PDF_PASSWORD_PROTECTED",
  "PDF_CORRUPT",
  "PDF_TOO_MANY_PAGES",
  "SSRF_BLOCKED",
  "INVALID_URL",
  "UNSAFE_URL_SCHEME",
  "UNSAFE_URL_AUTH",
  "JOB_CANCELLED",
  "SCHEMA_VALIDATION_FAILED",
  "MISSING_SOURCE",
  "PATH_TRAVERSAL",
]);

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new PdfValidationError("PDF processing job was cancelled.", 499, "JOB_CANCELLED"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new PdfValidationError("PDF processing job was cancelled.", 499, "JOB_CANCELLED"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export class PdfEngineManager {
  private cacheDir: string;
  private maxCachedDocs: number;
  private maxConcurrentJobs: number;
  private defaultMaxRetries: number;
  private defaultMaxPages: number;
  private retryBaseDelayMs: number;
  private allowLoopbackOrigins?: string[];
  private supabaseUrl: string;
  private supabaseAnonKey: string;
  private supabaseSecretKey: string;
  private storage: PdfStorageService;
  private pipelineRunner: (options: RunPdfPipelineOptions) => Promise<SemanticDocumentBundle>;

  private jobs = new Map<string, PdfJobState>();
  private jobControllers = new Map<string, AbortController>();
  private docsByBook = new Map<string, CachedBundleEntry[]>();
  private docsByVersionId = new Map<string, SemanticDocumentBundle>();
  private inflightKeyToJob = new Map<string, string>();
  private jobEmitter = new EventEmitter();

  private activeWorkers = 0;
  private waitQueue: Array<() => void> = [];

  constructor(config?: PdfEnginePersistenceConfig) {
    this.cacheDir = config?.cacheDir || "/tmp/shaverse-pdf-cache";
    this.maxCachedDocs = config?.maxCachedDocs ?? 24;
    const envConcurrency = Number(process.env.PDF_MAX_CONCURRENT_JOBS || 2);
    this.maxConcurrentJobs = Math.max(
      1,
      Math.min(8, config?.maxConcurrentJobs ?? (Number.isFinite(envConcurrency) ? envConcurrency : 2)),
    );
    this.defaultMaxRetries = Math.max(0, Math.min(5, config?.maxRetries ?? 2));
    this.defaultMaxPages = config?.maxPages ?? DEFAULT_MAX_PDF_PAGES;
    this.retryBaseDelayMs = config?.retryBaseDelayMs ?? 350;
    this.allowLoopbackOrigins = config?.allowLoopbackOrigins;
    this.supabaseUrl = (config?.supabaseUrl || "").replace(/\/+$/, "");
    this.supabaseAnonKey = config?.supabaseAnonKey || "";
    this.supabaseSecretKey = config?.supabaseSecretKey || "";
    this.storage =
      config?.storageService ||
      new PdfStorageService({
        supabaseUrl: this.supabaseUrl,
        supabaseAnonKey: this.supabaseAnonKey,
        supabaseSecretKey: this.supabaseSecretKey,
      });
    this.pipelineRunner = config?.pipelineRunner || runPdfToFlowingTextPipeline;
    this.jobEmitter.setMaxListeners(200);

    try {
      sanitizeLocalTempDir(this.cacheDir);
    } catch {
      /* continue with in-memory cache if /tmp unavailable */
    }
  }

  private get hasSupabaseService(): boolean {
    return Boolean(this.supabaseUrl && (this.supabaseSecretKey || this.supabaseAnonKey));
  }

  private supabaseHeaders(userToken?: string | null): Record<string, string> {
    const key = this.supabaseSecretKey || this.supabaseAnonKey;
    const bearer = this.supabaseSecretKey || userToken || this.supabaseAnonKey;
    return {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: `Bearer ${bearer}`,
    };
  }

  private emitJobUpdate(job: PdfJobState): void {
    const snapshot: PdfJobState = { ...job };
    this.jobEmitter.emit(`job:${job.jobId}`, snapshot);
  }

  public subscribeJobEvents(
    jobId: string,
    listener: (job: PdfJobState) => void,
  ): () => void {
    const channel = `job:${jobId}`;
    this.jobEmitter.on(channel, listener);
    return () => {
      this.jobEmitter.off(channel, listener);
    };
  }

  private async acquireWorkerSlot(signal?: AbortSignal): Promise<void> {
    assertNotCancelled(signal);
    if (this.activeWorkers < this.maxConcurrentJobs) {
      this.activeWorkers += 1;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const grant = () => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        this.activeWorkers += 1;
        resolve();
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        const idx = this.waitQueue.indexOf(grant);
        if (idx >= 0) this.waitQueue.splice(idx, 1);
        reject(new PdfValidationError("PDF processing job was cancelled while queued.", 499, "JOB_CANCELLED"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.waitQueue.push(grant);
    });
  }

  private releaseWorkerSlot(): void {
    this.activeWorkers = Math.max(0, this.activeWorkers - 1);
    const next = this.waitQueue.shift();
    if (next) {
      next();
    }
  }

  private persistBundleToDisk(bundle: SemanticDocumentBundle): void {
    try {
      sanitizeLocalTempDir(this.cacheDir);
      const filePath = resolveSafeCachePath(
        this.cacheDir,
        `doc_${bundle.manifest.bookId}_v${bundle.manifest.versionNumber}.json`,
      );
      const payload = JSON.stringify({
        manifest: bundle.manifest,
        chapters: bundle.chapters,
        qualityReport: bundle.qualityReport,
        sourceHash: bundle.sourceHash,
        sourceType: bundle.sourceType,
        ocrUsed: bundle.ocrUsed,
        title: bundle.title,
        author: bundle.author,
        createdAt: bundle.createdAt,
      });
      fs.writeFileSync(filePath, payload, { mode: 0o600 });

      const files = fs
        .readdirSync(this.cacheDir)
        .filter((f) => f.startsWith("doc_") && f.endsWith(".json"))
        .map((f) => {
          const fp = resolveSafeCachePath(this.cacheDir, f);
          return { fp, mtimeMs: fs.statSync(fp).mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (let i = this.maxCachedDocs; i < files.length; i++) {
        try {
          fs.unlinkSync(files[i].fp);
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* disk cache optional */
    }
  }

  private loadLatestBundleFromDisk(bookId: string): SemanticDocumentBundle | null {
    try {
      if (!fs.existsSync(this.cacheDir)) return null;
      const safePrefix = `doc_${bookId.replace(/[^a-zA-Z0-9._-]/g, "_")}_v`;
      const candidates = fs
        .readdirSync(this.cacheDir)
        .filter((f) => f.startsWith(safePrefix) && f.endsWith(".json"))
        .sort((a, b) => {
          const va = Number(/_v(\d+)\.json$/.exec(a)?.[1] || 0);
          const vb = Number(/_v(\d+)\.json$/.exec(b)?.[1] || 0);
          return vb - va;
        });
      if (candidates.length === 0) return null;
      const fp = resolveSafeCachePath(this.cacheDir, candidates[0]);
      const parsed = JSON.parse(fs.readFileSync(fp, "utf8")) as {
        manifest: SemanticDocumentManifest;
        chapters: SemanticChapterInternal[];
        qualityReport: SemanticDocumentBundle["qualityReport"];
        sourceHash: string;
        sourceType: SemanticDocumentBundle["sourceType"];
        ocrUsed: boolean;
        title: string;
        author?: string;
        createdAt: string;
      };
      if (!parsed?.manifest || !Array.isArray(parsed.chapters)) return null;
      const allBlocks = parsed.chapters.flatMap((c) => c.blocks);
      return {
        manifest: parsed.manifest,
        chapters: parsed.chapters,
        allBlocks,
        qualityReport: parsed.qualityReport,
        pageClassifications: parsed.qualityReport?.pageClassifications ?? [],
        sourceHash: parsed.sourceHash,
        sourceType: parsed.sourceType,
        ocrUsed: parsed.ocrUsed,
        title: parsed.title,
        author: parsed.author,
        createdAt: parsed.createdAt,
      };
    } catch {
      return null;
    }
  }

  private async persistJobToSupabase(job: PdfJobState, userToken?: string | null): Promise<void> {
    if (!this.hasSupabaseService) return;
    try {
      const payload: Record<string, unknown> = {
        id: job.jobId,
        book_id: job.bookId,
        document_version_id: job.documentVersionId,
        requested_by: job.requestedBy ?? null,
        source_url: job.sourceUrl,
        source_hash: job.sourceHash,
        status: job.status,
        stage: job.stage,
        progress: job.progress,
        processed_pages: job.processedPages,
        total_pages: job.totalPages,
        retry_count: job.retryCount,
        max_retries: job.maxRetries,
        last_checkpoint_page: job.lastCheckpointPage,
        storage_artifact_prefix: job.storageArtifactPrefix ?? null,
        ocr_language: job.ocrLanguage ?? null,
        force_reprocess: job.forceReprocess,
        error_code: job.errorCode ?? null,
        error_message: job.errorMessage ?? null,
        cancelled_at: job.cancelledAt ?? null,
        completed_at: job.completedAt ?? null,
      };

      const resp = await fetch(`${this.supabaseUrl}/rest/v1/pdf_processing_jobs`, {
        method: "POST",
        headers: {
          ...this.supabaseHeaders(userToken),
          Prefer: "resolution=merge-duplicates",
        },
        body: JSON.stringify(payload),
      });

      // Backward compatibility if Part 3 extra columns migration hasn't run yet on target project
      if (!resp.ok && resp.status === 400) {
        const legacyPayload = {
          id: job.jobId,
          book_id: job.bookId,
          document_version_id: job.documentVersionId,
          requested_by: job.requestedBy ?? null,
          source_url: job.sourceUrl,
          source_hash: job.sourceHash,
          status: job.status,
          stage:
            job.stage === "uploading" || job.stage === "validating_pdf"
              ? "analyzing"
              : job.stage === "cancelled"
                ? "failed"
                : job.stage,
          progress: job.progress,
          processed_pages: job.processedPages,
          total_pages: job.totalPages,
          ocr_language: job.ocrLanguage ?? null,
          force_reprocess: job.forceReprocess,
          error_message: job.errorMessage ?? null,
          completed_at: job.completedAt ?? null,
        };
        await fetch(`${this.supabaseUrl}/rest/v1/pdf_processing_jobs`, {
          method: "POST",
          headers: {
            ...this.supabaseHeaders(userToken),
            Prefer: "resolution=merge-duplicates",
          },
          body: JSON.stringify(legacyPayload),
        });
      }
    } catch {
      /* graceful fallback when migration pending or offline */
    }
  }

  private async persistStorageArtifacts(
    bundle: SemanticDocumentBundle,
    userToken?: string | null,
  ): Promise<{ artifactPrefix: string | null; manifestStoragePath: string | null }> {
    if (!this.storage.isConfigured) {
      return { artifactPrefix: null, manifestStoragePath: null };
    }
    const m = bundle.manifest;
    const prefix = this.storage.buildArtifactPrefix(m.bookId, m.versionNumber);
    const manifestPath = await this.storage.uploadJsonArtifact(
      `${prefix}/manifest.json`,
      {
        manifest: m,
        qualityReport: bundle.qualityReport,
        sourceHash: bundle.sourceHash,
        sourceType: bundle.sourceType,
        ocrUsed: bundle.ocrUsed,
        title: bundle.title,
        author: bundle.author,
        createdAt: bundle.createdAt,
      },
      userToken,
    );

    await Promise.all(
      bundle.chapters.map((ch) =>
        this.storage.uploadJsonArtifact(
          `${prefix}/chapters/${ch.chapterId}.json`,
          {
            documentId: ch.documentId,
            versionNumber: ch.versionNumber,
            chapterId: ch.chapterId,
            chapterOrder: ch.chapterOrder,
            title: ch.title,
            level: ch.level,
            startPage: ch.startPage,
            endPage: ch.endPage,
            blocks: ch.blocks,
          },
          userToken,
        ),
      ),
    );

    return {
      artifactPrefix: prefix,
      manifestStoragePath: manifestPath,
    };
  }

  /**
   * Two-phase atomic persistence:
   * 1) Inserts document version in 'processing' / is_active=false.
   * 2) Writes all chapters & extraction report.
   * 3) Atomically promotes version via RPC (or verified PATCH) ONLY after all chapters succeed.
   *    If any step fails, existing active valid version remains untouched.
   */
  private async persistBundleToSupabase(
    bundle: SemanticDocumentBundle,
    sourceUrl: string,
    artifactMeta: { artifactPrefix: string | null; manifestStoragePath: string | null },
    userId?: string | null,
    userToken?: string | null,
  ): Promise<void> {
    if (!this.hasSupabaseService) return;
    const m = bundle.manifest;
    const sourceRef = this.storage.parseStorageObjectRef(sourceUrl);
    const sourceStoragePath =
      sourceRef && sourceRef.bucket === ORIGINAL_BOOKS_BUCKET ? sourceRef.objectPath : null;

    // Step 1: Insert pending/staging version row with is_active = false
    const stagedPayload = {
      id: m.documentId,
      book_id: m.bookId,
      version: m.versionNumber,
      schema_version: m.schemaVersion,
      source_url: sourceUrl.slice(0, 1024),
      source_hash: bundle.sourceHash,
      source_type: bundle.sourceType,
      language: m.primaryLanguage,
      dir: m.direction,
      total_pages: m.totalPages,
      total_blocks: m.totalBlocks,
      chapter_count: bundle.chapters.length,
      ocr_used: bundle.ocrUsed,
      is_active: false,
      status: "processing",
      manifest_json: m,
      source_storage_path: sourceStoragePath,
      artifact_prefix: artifactMeta.artifactPrefix,
      manifest_storage_path: artifactMeta.manifestStoragePath,
      created_by: userId ?? null,
    };

    let verResp = await fetch(`${this.supabaseUrl}/rest/v1/pdf_document_versions`, {
      method: "POST",
      headers: {
        ...this.supabaseHeaders(userToken),
        Prefer: "resolution=merge-duplicates",
      },
      body: JSON.stringify(stagedPayload),
    });

    if (!verResp.ok && verResp.status === 400) {
      // Fallback for pre-Part-3 schema without storage columns
      const {
        source_storage_path: _ssp,
        artifact_prefix: _ap,
        manifest_storage_path: _msp,
        ...legacyPayload
      } = stagedPayload;
      verResp = await fetch(`${this.supabaseUrl}/rest/v1/pdf_document_versions`, {
        method: "POST",
        headers: {
          ...this.supabaseHeaders(userToken),
          Prefer: "resolution=merge-duplicates",
        },
        body: JSON.stringify(legacyPayload),
      });
    }

    if (!verResp.ok) {
      return;
    }

    // Step 2: Persist every chapter BEFORE activating version
    for (let i = 0; i < bundle.chapters.length; i += 25) {
      const chunk = bundle.chapters.slice(i, i + 25).map((ch) => ({
        document_version_id: m.documentId,
        book_id: m.bookId,
        chapter_id: ch.chapterId,
        chapter_index: ch.chapterOrder,
        title: ch.title,
        level: ch.level,
        start_page: ch.startPage,
        end_page: ch.endPage,
        block_count: ch.blocks.length,
        char_count: ch.charCount,
        blocks_json: ch.blocks,
        search_text: ch.searchText,
      }));
      const chResp = await fetch(`${this.supabaseUrl}/rest/v1/pdf_document_chapters`, {
        method: "POST",
        headers: {
          ...this.supabaseHeaders(userToken),
          Prefer: "resolution=merge-duplicates",
        },
        body: JSON.stringify(chunk),
      });
      if (!chResp.ok) {
        // Leave old version active and mark staged version failed
        await fetch(
          `${this.supabaseUrl}/rest/v1/pdf_document_versions?id=eq.${encodeURIComponent(m.documentId)}`,
          {
            method: "PATCH",
            headers: this.supabaseHeaders(userToken),
            body: JSON.stringify({ status: "failed", is_active: false, error_message: "Chapter persistence failed." }),
          },
        );
        return;
      }
    }

    // Step 3: Insert extraction quality report
    const q = bundle.qualityReport;
    await fetch(`${this.supabaseUrl}/rest/v1/pdf_extraction_reports`, {
      method: "POST",
      headers: this.supabaseHeaders(userToken),
      body: JSON.stringify({
        document_version_id: m.documentId,
        book_id: m.bookId,
        total_pages: m.totalPages,
        digital_pages: q.digitalPages,
        scanned_pages: q.ocrPages,
        mixed_pages: bundle.pageClassifications.filter((p) => p.classification === "mixed").length,
        unreadable_pages: bundle.pageClassifications.filter((p) => p.classification === "unreadable").length,
        header_removed_count: q.removedHeadersCount,
        footer_removed_count: q.removedFootersCount,
        dehyphenated_count: q.dehyphenatedWordsCount,
        low_confidence_blocks: q.lowConfidencePages.length,
        average_ocr_confidence: q.avgConfidence,
        duplicate_ratio: 0,
        processing_ms: q.processingDurationMs ?? 0,
        warnings_json: q.warnings,
        page_classifications_json: q.pageClassifications ?? [],
      }),
    });

    // Step 4: Atomically promote version via transactional RPC
    const rpcResp = await fetch(`${this.supabaseUrl}/rest/v1/rpc/publish_pdf_document_version`, {
      method: "POST",
      headers: this.supabaseHeaders(userToken),
      body: JSON.stringify({
        p_document_version_id: m.documentId,
        p_book_id: m.bookId,
      }),
    });

    if (!rpcResp.ok) {
      // Fallback when Part 3 RPC migration is not yet deployed
      await fetch(
        `${this.supabaseUrl}/rest/v1/pdf_document_versions?book_id=eq.${encodeURIComponent(m.bookId)}&is_active=eq.true&id=neq.${encodeURIComponent(m.documentId)}`,
        {
          method: "PATCH",
          headers: this.supabaseHeaders(userToken),
          body: JSON.stringify({ is_active: false, status: "superseded" }),
        },
      );
      await fetch(
        `${this.supabaseUrl}/rest/v1/pdf_document_versions?id=eq.${encodeURIComponent(m.documentId)}`,
        {
          method: "PATCH",
          headers: this.supabaseHeaders(userToken),
          body: JSON.stringify({ is_active: true, status: "completed" }),
        },
      );
    }
  }

  private storeBundleInMemory(bundle: SemanticDocumentBundle): void {
    const { bookId, documentId } = bundle.manifest;
    const list = this.docsByBook.get(bookId) ?? [];
    const filtered = list.filter((e) => e.bundle.manifest.documentId !== documentId);
    filtered.unshift({ bundle, lastAccessed: Date.now() });
    this.docsByBook.set(bookId, filtered);
    this.docsByVersionId.set(documentId, bundle);

    if (this.docsByBook.size > this.maxCachedDocs) {
      let oldestBook = "";
      let oldestTime = Infinity;
      for (const [bId, entries] of this.docsByBook.entries()) {
        const t = entries[0]?.lastAccessed ?? 0;
        if (t < oldestTime) {
          oldestTime = t;
          oldestBook = bId;
        }
      }
      if (oldestBook && oldestBook !== bookId) {
        const evicted = this.docsByBook.get(oldestBook) ?? [];
        for (const e of evicted) {
          this.docsByVersionId.delete(e.bundle.manifest.documentId);
        }
        this.docsByBook.delete(oldestBook);
      }
    }
  }

  public getActiveBundle(documentOrBookId: string): SemanticDocumentBundle | null {
    const byVer = this.docsByVersionId.get(documentOrBookId);
    if (byVer) return byVer;

    const entries = this.docsByBook.get(documentOrBookId);
    if (entries && entries.length > 0) {
      entries[0].lastAccessed = Date.now();
      return entries[0].bundle;
    }

    const fromDisk = this.loadLatestBundleFromDisk(documentOrBookId);
    if (fromDisk) {
      this.storeBundleInMemory(fromDisk);
      return fromDisk;
    }
    return null;
  }

  public async fetchActiveManifest(
    documentOrBookId: string,
    userToken?: string | null,
  ): Promise<SemanticDocumentManifest | null> {
    const local = this.getActiveBundle(documentOrBookId);
    if (local) return local.manifest;

    if (this.hasSupabaseService) {
      try {
        const resp = await fetch(
          `${this.supabaseUrl}/rest/v1/pdf_document_versions?book_id=eq.${encodeURIComponent(documentOrBookId)}&is_active=eq.true&limit=1`,
          { headers: this.supabaseHeaders(userToken) },
        );
        if (resp.ok) {
          const rows = (await resp.json()) as Array<{
            manifest_json?: SemanticDocumentManifest;
            manifest_storage_path?: string | null;
          }>;
          const row = rows[0];
          if (row?.manifest_json && Object.keys(row.manifest_json).length > 0) {
            return row.manifest_json;
          }
          if (row?.manifest_storage_path) {
            const stored = await this.storage.downloadJsonArtifact<{ manifest?: SemanticDocumentManifest }>(
              row.manifest_storage_path,
              userToken,
            );
            if (stored?.manifest) return stored.manifest;
          }
        }
      } catch {
        /* ignore */
      }
    }
    return null;
  }

  public async fetchChapter(
    documentOrBookId: string,
    chapterId: string,
    userToken?: string | null,
  ): Promise<SemanticChapterPayload | null> {
    const local = this.getActiveBundle(documentOrBookId);
    if (local) {
      const ch = local.chapters.find((c) => c.chapterId === chapterId);
      if (ch) {
        const { charCount: _cc, searchText: _st, ...payload } = ch;
        return payload;
      }
    }

    if (this.hasSupabaseService) {
      try {
        const manifest = await this.fetchActiveManifest(documentOrBookId, userToken);
        const versionFilter = manifest?.documentId
          ? `document_version_id=eq.${encodeURIComponent(manifest.documentId)}`
          : `book_id=eq.${encodeURIComponent(documentOrBookId)}`;
        const resp = await fetch(
          `${this.supabaseUrl}/rest/v1/pdf_document_chapters?${versionFilter}&chapter_id=eq.${encodeURIComponent(chapterId)}&order=created_at.desc&limit=1`,
          { headers: this.supabaseHeaders(userToken) },
        );
        if (resp.ok) {
          const rows = (await resp.json()) as Array<{
            document_version_id: string;
            chapter_id: string;
            chapter_index: number;
            title: string;
            level: 0 | 1 | 2;
            start_page: number;
            end_page: number;
            blocks_json: SemanticChapterPayload["blocks"];
          }>;
          const r = rows[0];
          if (r) {
            return {
              documentId: r.document_version_id,
              versionNumber: manifest?.versionNumber ?? 1,
              chapterId: r.chapter_id,
              chapterOrder: r.chapter_index,
              title: r.title,
              level: r.level,
              startPage: r.start_page,
              endPage: r.end_page,
              blocks: r.blocks_json,
            };
          }
        }

        if (manifest && this.storage.isConfigured) {
          const prefix = this.storage.buildArtifactPrefix(manifest.bookId, manifest.versionNumber);
          const storedCh = await this.storage.downloadJsonArtifact<SemanticChapterPayload>(
            `${prefix}/chapters/${chapterId}.json`,
            userToken,
          );
          if (storedCh) return storedCh;
        }
      } catch {
        /* ignore */
      }
    }
    return null;
  }

  public async searchDocument(
    documentOrBookId: string,
    query: string,
    limit = 60,
    userToken?: string | null,
  ): Promise<DocumentSearchHit[]> {
    const local = this.getActiveBundle(documentOrBookId);
    if (local) {
      return searchSemanticChapters(local.chapters, query, limit);
    }

    if (this.hasSupabaseService) {
      try {
        const manifest = await this.fetchActiveManifest(documentOrBookId, userToken);
        if (!manifest) return [];
        const resp = await fetch(
          `${this.supabaseUrl}/rest/v1/pdf_document_chapters?document_version_id=eq.${encodeURIComponent(manifest.documentId)}&order=chapter_index.asc`,
          { headers: this.supabaseHeaders(userToken) },
        );
        if (resp.ok) {
          const rows = (await resp.json()) as Array<{
            document_version_id: string;
            chapter_id: string;
            chapter_index: number;
            title: string;
            level: 0 | 1 | 2;
            start_page: number;
            end_page: number;
            blocks_json: SemanticChapterPayload["blocks"];
          }>;
          const chs: SemanticChapterPayload[] = rows.map((r) => ({
            documentId: r.document_version_id,
            versionNumber: manifest.versionNumber,
            chapterId: r.chapter_id,
            chapterOrder: r.chapter_index,
            title: r.title,
            level: r.level,
            startPage: r.start_page,
            endPage: r.end_page,
            blocks: r.blocks_json,
          }));
          return searchSemanticChapters(chs, query, limit);
        }
      } catch {
        /* ignore */
      }
    }
    return [];
  }

  public getJob(jobId: string): PdfJobState | null {
    return this.jobs.get(jobId) ?? null;
  }

  public async fetchJob(jobId: string, userToken?: string | null): Promise<PdfJobState | null> {
    const local = this.jobs.get(jobId);
    if (local) return local;
    if (!this.hasSupabaseService) return null;

    try {
      const resp = await fetch(
        `${this.supabaseUrl}/rest/v1/pdf_processing_jobs?id=eq.${encodeURIComponent(jobId)}&limit=1`,
        { headers: this.supabaseHeaders(userToken) },
      );
      if (!resp.ok) return null;
      const rows = (await resp.json()) as Array<Record<string, unknown>>;
      const r = rows[0];
      if (!r) return null;
      return {
        jobId: String(r.id),
        bookId: String(r.book_id),
        documentVersionId: r.document_version_id ? String(r.document_version_id) : null,
        requestedBy: r.requested_by ? String(r.requested_by) : null,
        sourceUrl: String(r.source_url || ""),
        sourceHash: String(r.source_hash || ""),
        status: (r.status as PdfJobState["status"]) || "queued",
        stage: (r.stage as ProcessingStage) || "queued",
        progress: Number(r.progress || 0),
        processedPages: Number(r.processed_pages || 0),
        totalPages: Number(r.total_pages || 1),
        retryCount: Number(r.retry_count || 0),
        maxRetries: Number(r.max_retries ?? 2),
        lastCheckpointPage: Number(r.last_checkpoint_page || 0),
        storageArtifactPrefix: r.storage_artifact_prefix ? String(r.storage_artifact_prefix) : null,
        ocrLanguage: r.ocr_language ? String(r.ocr_language) : undefined,
        forceReprocess: Boolean(r.force_reprocess),
        errorCode: r.error_code ? String(r.error_code) : undefined,
        errorMessage: r.error_message ? String(r.error_message) : undefined,
        createdAt: String(r.created_at || new Date().toISOString()),
        updatedAt: String(r.updated_at || new Date().toISOString()),
        completedAt: r.completed_at ? String(r.completed_at) : undefined,
        cancelledAt: r.cancelled_at ? String(r.cancelled_at) : undefined,
      };
    } catch {
      return null;
    }
  }

  public getLatestJobForBook(bookId: string): PdfJobState | null {
    let latest: PdfJobState | null = null;
    for (const j of this.jobs.values()) {
      if (j.bookId === bookId) {
        if (!latest || j.updatedAt > latest.updatedAt) {
          latest = j;
        }
      }
    }
    return latest;
  }

  public async fetchLatestJobForBook(
    bookId: string,
    userToken?: string | null,
  ): Promise<PdfJobState | null> {
    const local = this.getLatestJobForBook(bookId);
    if (local) return local;
    if (!this.hasSupabaseService) return null;
    try {
      const resp = await fetch(
        `${this.supabaseUrl}/rest/v1/pdf_processing_jobs?book_id=eq.${encodeURIComponent(bookId)}&order=updated_at.desc&limit=1`,
        { headers: this.supabaseHeaders(userToken) },
      );
      if (!resp.ok) return null;
      const rows = (await resp.json()) as Array<Record<string, unknown>>;
      const r = rows[0];
      if (!r?.id) return null;
      return this.fetchJob(String(r.id), userToken);
    } catch {
      return null;
    }
  }

  public async resolveAuthorizedSourceUrl(params: {
    sourceUrl: string;
    expiresInSeconds?: number;
    userToken?: string | null;
  }): Promise<{ url: string; signed: boolean }> {
    const ref = this.storage.parseStorageObjectRef(params.sourceUrl);
    if (ref && this.storage.hasServiceSigning) {
      const signed = await this.storage.createSignedUrl({
        bucket: ref.bucket,
        objectPath: ref.objectPath,
        expiresInSeconds: params.expiresInSeconds ?? 900,
        userToken: params.userToken,
      });
      if (signed) {
        return { url: signed, signed: true };
      }
    }
    return { url: params.sourceUrl, signed: false };
  }

  public async cancelJob(params: {
    jobId: string;
    userToken?: string | null;
  }): Promise<PdfJobState | null> {
    const job = this.jobs.get(params.jobId) ?? (await this.fetchJob(params.jobId, params.userToken));
    if (!job) return null;

    if (job.status === "completed" || job.status === "failed" || job.status === "cancelled") {
      return job;
    }

    const controller = this.jobControllers.get(job.jobId);
    if (controller && !controller.signal.aborted) {
      controller.abort();
    }

    const nowIso = new Date().toISOString();
    job.status = "cancelled";
    job.stage = "cancelled";
    job.cancelledAt = nowIso;
    job.updatedAt = nowIso;
    job.errorCode = "JOB_CANCELLED";
    job.errorMessage = "Processing job cancelled by user.";
    this.jobs.set(job.jobId, job);

    const inflightKey = `${job.bookId}:${job.sourceHash}`;
    if (this.inflightKeyToJob.get(inflightKey) === job.jobId) {
      this.inflightKeyToJob.delete(inflightKey);
    }

    this.emitJobUpdate(job);
    void this.storage.deleteArtifacts(
      [this.storage.buildCheckpointPath(job.bookId, job.jobId)],
      params.userToken,
    );
    await this.persistJobToSupabase(job, params.userToken);
    return job;
  }

  public async enqueueProcess(params: {
    bookId: string;
    sourceUrl?: string;
    pdfBytes?: Uint8Array;
    title?: string;
    author?: string;
    ocrLanguage?: string;
    forceReprocess?: boolean;
    maxRetries?: number;
    maxPages?: number;
    userId?: string | null;
    userToken?: string | null;
    urlOptions?: UrlValidationOptions;
    waitForCompletion?: boolean;
  }): Promise<{ job: PdfJobState; reused: boolean; manifest?: SemanticDocumentManifest }> {
    const {
      bookId,
      sourceUrl = "",
      title,
      author,
      ocrLanguage,
      forceReprocess = false,
      maxRetries = this.defaultMaxRetries,
      maxPages = this.defaultMaxPages,
      userId,
      userToken,
      urlOptions,
      waitForCompletion = false,
    } = params;

    let pdfBytes = params.pdfBytes;
    let sourceHash: string;
    if (pdfBytes) {
      assertValidPdfBuffer(pdfBytes);
      sourceHash = sha256Hex(pdfBytes);
    } else {
      if (!sourceUrl) {
        throw new PdfValidationError("Either sourceUrl or pdfBytes is required.", 400, "MISSING_SOURCE");
      }
      // If sourceUrl belongs to a private Supabase Storage bucket object, resolve a signed download URL without duplicating
      const storageRef = this.storage.parseStorageObjectRef(sourceUrl);
      let fetchTargetUrl = sourceUrl;
      if (storageRef && this.storage.hasServiceSigning) {
        const signed = await this.storage.createSignedUrl({
          bucket: storageRef.bucket,
          objectPath: storageRef.objectPath,
          expiresInSeconds: 300,
          userToken,
        });
        if (signed) fetchTargetUrl = signed;
      }

      const fetched = await fetchValidatedPdfBytes(fetchTargetUrl, {
        allowLoopbackOrigins: urlOptions?.allowLoopbackOrigins ?? this.allowLoopbackOrigins,
      });
      pdfBytes = fetched.bytes;
      sourceHash = fetched.sourceHash;
    }

    const existingActive = this.getActiveBundle(bookId);
    if (
      !forceReprocess &&
      existingActive &&
      existingActive.sourceHash === sourceHash &&
      existingActive.manifest.status === "completed"
    ) {
      const hitJob: PdfJobState = {
        jobId: crypto.randomUUID(),
        bookId,
        documentVersionId: existingActive.manifest.documentId,
        requestedBy: userId ?? null,
        sourceUrl,
        sourceHash,
        status: "completed",
        stage: "completed",
        progress: 1,
        processedPages: existingActive.manifest.totalPages,
        totalPages: existingActive.manifest.totalPages,
        retryCount: 0,
        maxRetries,
        lastCheckpointPage: existingActive.manifest.totalPages,
        storageArtifactPrefix: this.storage.isConfigured
          ? this.storage.buildArtifactPrefix(bookId, existingActive.manifest.versionNumber)
          : null,
        ocrLanguage,
        forceReprocess: false,
        createdAt: existingActive.createdAt,
        updatedAt: new Date().toISOString(),
        completedAt: existingActive.createdAt,
      };
      this.jobs.set(hitJob.jobId, hitJob);
      return { job: hitJob, reused: true, manifest: existingActive.manifest };
    }

    const inflightKey = `${bookId}:${sourceHash}`;
    if (!forceReprocess) {
      const activeJobId = this.inflightKeyToJob.get(inflightKey);
      const activeJob = activeJobId ? this.jobs.get(activeJobId) : null;
      if (activeJob && (activeJob.status === "queued" || activeJob.status === "processing")) {
        return { job: activeJob, reused: true };
      }
    }

    // Also inspect persisted manifest version if memory/disk cold
    const persistedManifest = existingActive?.manifest ?? (await this.fetchActiveManifest(bookId, userToken));
    const nextVersion = persistedManifest ? persistedManifest.versionNumber + 1 : 1;
    const jobId = crypto.randomUUID();
    const documentVersionId = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const abortController = new AbortController();
    const artifactPrefix = this.storage.isConfigured
      ? this.storage.buildArtifactPrefix(bookId, nextVersion)
      : null;

    const job: PdfJobState = {
      jobId,
      bookId,
      documentVersionId,
      requestedBy: userId ?? null,
      sourceUrl,
      sourceHash,
      status: "queued",
      stage: "queued",
      progress: 0,
      processedPages: 0,
      totalPages: 1,
      retryCount: 0,
      maxRetries,
      lastCheckpointPage: 0,
      storageArtifactPrefix: artifactPrefix,
      ocrLanguage,
      forceReprocess,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.jobs.set(jobId, job);
    this.jobControllers.set(jobId, abortController);
    this.inflightKeyToJob.set(inflightKey, jobId);
    this.emitJobUpdate(job);
    void this.persistJobToSupabase(job, userToken);

    const checkpointPath = this.storage.buildCheckpointPath(bookId, jobId);

    const runPromise = (async () => {
      let acquiredSlot = false;
      try {
        await this.acquireWorkerSlot(abortController.signal);
        acquiredSlot = true;

        if (abortController.signal.aborted || job.status === "cancelled") {
          throw new PdfValidationError("PDF processing job was cancelled.", 499, "JOB_CANCELLED");
        }

        job.status = "processing";
        job.stage = "validating_pdf";
        job.updatedAt = new Date().toISOString();
        this.emitJobUpdate(job);
        void this.persistJobToSupabase(job, userToken);

        let bundle: SemanticDocumentBundle | null = null;
        let lastErr: unknown;

        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          assertNotCancelled(abortController.signal);
          try {
            bundle = await this.pipelineRunner({
              bookId,
              documentVersionId,
              version: nextVersion,
              sourceUrl,
              sourceHash,
              pdfBytes: pdfBytes!,
              title,
              author,
              ocrLanguage,
              maxPages,
              signal: abortController.signal,
              onProgress: (ev) => {
                if (job.status === "cancelled") return;
                job.stage = ev.stage;
                job.processedPages = ev.processedPages;
                job.totalPages = ev.totalPages;
                job.progress = Number(ev.progress.toFixed(3));
                job.updatedAt = new Date().toISOString();
                this.emitJobUpdate(job);
              },
              onCheckpoint: (cp) => {
                if (job.status === "cancelled") return;
                job.lastCheckpointPage = cp.lastCompletedPage;
                job.totalPages = cp.totalPages;
                job.updatedAt = new Date().toISOString();
                this.emitJobUpdate(job);
                void this.persistJobToSupabase(job, userToken);
                if (this.storage.isConfigured) {
                  void this.storage.uploadJsonArtifact(
                    checkpointPath,
                    {
                      jobId,
                      bookId,
                      documentVersionId,
                      lastCompletedPage: cp.lastCompletedPage,
                      totalPages: cp.totalPages,
                      updatedAt: job.updatedAt,
                    },
                    userToken,
                  );
                }
              },
            });
            break;
          } catch (attemptErr) {
            lastErr = attemptErr;
            const errCode = attemptErr instanceof PdfValidationError ? attemptErr.code : "PIPELINE_ERROR";
            if (
              abortController.signal.aborted ||
              NON_RETRYABLE_ERROR_CODES.has(errCode) ||
              attempt >= maxRetries
            ) {
              throw attemptErr;
            }
            job.retryCount = attempt + 1;
            job.stage = "queued";
            job.errorCode = errCode;
            job.errorMessage = `Transient error; retrying (${job.retryCount}/${maxRetries})...`;
            job.updatedAt = new Date().toISOString();
            this.emitJobUpdate(job);
            void this.persistJobToSupabase(job, userToken);
            await sleepWithSignal(this.retryBaseDelayMs * 2 ** attempt, abortController.signal);
          }
        }

        if (!bundle) {
          throw lastErr || new PdfValidationError("PDF processing failed.", 500, "PIPELINE_FAILED");
        }

        assertNotCancelled(abortController.signal);

        const validation = validateSemanticDocument(bundle);
        if (!validation.valid) {
          throw new PdfValidationError(
            `Semantic output validation failed: ${validation.errors.slice(0, 3).join("; ")}`,
            500,
            "SCHEMA_VALIDATION_FAILED",
          );
        }

        // Persist Storage + DB atomically BEFORE promoting active version in memory/disk
        const artifactMeta = await this.persistStorageArtifacts(bundle, userToken);
        await this.persistBundleToSupabase(bundle, sourceUrl, artifactMeta, userId, userToken);

        assertNotCancelled(abortController.signal);

        this.storeBundleInMemory(bundle);
        this.persistBundleToDisk(bundle);

        job.status = "completed";
        job.stage = "completed";
        job.progress = 1;
        job.processedPages = bundle.manifest.totalPages;
        job.totalPages = bundle.manifest.totalPages;
        job.lastCheckpointPage = bundle.manifest.totalPages;
        job.errorCode = undefined;
        job.errorMessage = undefined;
        job.completedAt = new Date().toISOString();
        job.updatedAt = job.completedAt;
        this.emitJobUpdate(job);
        await this.persistJobToSupabase(job, userToken);

        void this.storage.deleteArtifacts([checkpointPath], userToken);
      } catch (err) {
        const isCancelled =
          abortController.signal.aborted ||
          (err instanceof PdfValidationError && err.code === "JOB_CANCELLED") ||
          job.status === "cancelled";

        if (isCancelled) {
          const nowCancelled = new Date().toISOString();
          job.status = "cancelled";
          job.stage = "cancelled";
          job.errorCode = "JOB_CANCELLED";
          job.errorMessage = "PDF processing job cancelled.";
          job.cancelledAt = job.cancelledAt || nowCancelled;
          job.updatedAt = nowCancelled;
        } else {
          job.status = "failed";
          job.stage = "failed";
          job.errorCode = err instanceof PdfValidationError ? err.code : "PDF_PROCESSING_FAILED";
          job.errorMessage = err instanceof Error ? err.message : "PDF conversion failed.";
          job.updatedAt = new Date().toISOString();
        }
        this.emitJobUpdate(job);
        await this.persistJobToSupabase(job, userToken);
        void this.storage.deleteArtifacts([checkpointPath], userToken);
      } finally {
        if (acquiredSlot) {
          this.releaseWorkerSlot();
        }
        this.jobControllers.delete(jobId);
        if (this.inflightKeyToJob.get(inflightKey) === jobId) {
          this.inflightKeyToJob.delete(inflightKey);
        }
      }
    })();

    if (waitForCompletion) {
      await runPromise;
      const doneBundle =
        job.status === "completed" ? this.getActiveBundle(bookId) : null;
      return {
        job,
        reused: false,
        manifest: doneBundle?.manifest,
      };
    }

    return { job, reused: false };
  }
}
