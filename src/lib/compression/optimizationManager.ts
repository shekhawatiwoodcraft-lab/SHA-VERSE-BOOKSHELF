import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ORIGINAL_BOOKS_BUCKET, PdfStorageService, sanitizeStorageObjectPath } from "../pdf-engine/storageService";
import { assertSafePdfSourceUrl } from "../pdf-engine/pdfValidator";
import { optimizeComicArchiveFile, probeSevenZip } from "./comicOptimizer";
import { optimizeBookCover } from "./coverOptimizer";
import { optimizeEpubFile } from "./epubOptimizer";
import { detectImageCapabilities } from "./imageProcessor";
import { optimizePdfFile, probeGhostscript, probeQpdf } from "./pdfOptimizer";
import { createCompressionQueueAdapter, type CompressionQueueAdapter } from "./queueAdapter";
import {
  buildCoverStoragePaths,
  buildOptimizedStoragePath,
  DEFAULT_MIN_SAVINGS_RATIO,
  DEFAULT_OPTIMIZATION_TIMEOUT_MS,
  detectBookFormat,
  MAX_OPTIMIZABLE_FILE_BYTES,
  resolveConstrainedPath,
  sha256Buffer,
  sha256File,
} from "./safety";
import type {
  BookOptimizationJobRecord,
  CompressionCapabilities,
  FormatOptimizationResult,
  OptimizationEnqueueInput,
  SupportedBookFormat,
} from "./types";

import type { R2StorageClient } from "../storage/r2Client";

export interface BookCompressionConfig {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  supabaseSecretKey?: string;
  concurrency?: number;
  allowLoopbackOrigins?: string[];
  storageService?: PdfStorageService;
  r2Client?: R2StorageClient;
}

export interface BatchOptimizationOptions {
  limit?: number;
  dryRun?: boolean;
  booksOnly?: boolean;
  coversOnly?: boolean;
  userIdFilter?: string;
}

export interface BatchOptimizationReport {
  dryRun: boolean;
  scanned: number;
  queued: number;
  skipped: number;
  estimatedOrSavedBytes: number;
  items: Array<{
    bookId: string;
    title: string;
    action: "queued" | "skipped" | "dry_run_candidate";
    reason?: string;
    jobId?: string;
  }>;
}

interface InternalQueuePayload {
  jobId: string;
  input: OptimizationEnqueueInput;
}

export class BookOptimizationManager {
  private supabaseUrl: string;
  private supabaseAnonKey: string;
  private supabaseSecretKey: string;
  private allowLoopbackOrigins?: string[];
  private storage: PdfStorageService;
  private r2Client?: R2StorageClient;
  private cachedBookCount: { count: number; expiresAt: number } | null = null;
  private jobs = new Map<string, BookOptimizationJobRecord>();
  private jobsByBook = new Map<string, string>();
  private queuePromise: Promise<CompressionQueueAdapter<InternalQueuePayload>> | null = null;
  private concurrency: number;

  constructor(config?: BookCompressionConfig) {
    this.supabaseUrl = (config?.supabaseUrl || "").replace(/\/+$/, "");
    this.supabaseAnonKey = config?.supabaseAnonKey || "";
    this.supabaseSecretKey = config?.supabaseSecretKey || "";
    this.allowLoopbackOrigins = config?.allowLoopbackOrigins;
    this.r2Client = config?.r2Client;
    const envConcurrency = Number(process.env.BOOK_OPT_CONCURRENCY || 2);
    this.concurrency = Number.isFinite(envConcurrency)
      ? Math.max(1, Math.min(8, config?.concurrency ?? envConcurrency))
      : 2;
    this.storage =
      config?.storageService ||
      new PdfStorageService({
        supabaseUrl: this.supabaseUrl,
        supabaseAnonKey: this.supabaseAnonKey,
        supabaseSecretKey: this.supabaseSecretKey,
      });
  }

  private async getCachedBookCount(userToken?: string | null): Promise<number> {
    const now = Date.now();
    if (this.cachedBookCount && this.cachedBookCount.expiresAt > now) {
      return this.cachedBookCount.count;
    }
    if (!this.hasSupabase) return 0;
    try {
      const resp = await fetch(`${this.supabaseUrl}/rest/v1/books?select=id&limit=1`, {
        method: "HEAD",
        headers: { ...this.headers(userToken), Prefer: "count=exact" },
      });
      if (resp.ok) {
        const range = resp.headers.get("content-range") || "";
        const total = Number(range.split("/")[1]);
        if (Number.isFinite(total) && total >= 0) {
          this.cachedBookCount = { count: total, expiresAt: now + 60_000 };
          return total;
        }
      }
    } catch {
      /* fall back to 0 */
    }
    return 0;
  }

  private async shouldStorePdfInR2(sourceUrl?: string | null, userToken?: string | null): Promise<boolean> {
    if (!this.r2Client?.isConfigured) return false;
    if (sourceUrl && this.r2Client.parseR2PublicUrl(sourceUrl)) return true;
    const bookCount =
      this.r2Client.mode === "auto" ? await this.getCachedBookCount(userToken) : 0;
    return this.r2Client.decideTarget(bookCount).target === "r2";
  }

  private get hasSupabase(): boolean {
    return Boolean(this.supabaseUrl && (this.supabaseSecretKey || this.supabaseAnonKey));
  }

  private headers(userToken?: string | null, contentType = "application/json"): Record<string, string> {
    const apiKey = this.supabaseSecretKey || this.supabaseAnonKey;
    const bearer = this.supabaseSecretKey || userToken || this.supabaseAnonKey;
    return {
      "Content-Type": contentType,
      apikey: apiKey,
      Authorization: `Bearer ${bearer}`,
    };
  }

  private async getQueue(): Promise<CompressionQueueAdapter<InternalQueuePayload>> {
    if (!this.queuePromise) {
      this.queuePromise = createCompressionQueueAdapter<InternalQueuePayload>({
        concurrency: this.concurrency,
        processor: async (payload) => {
          await this.executeJob(payload.jobId, payload.input);
        },
      });
    }
    return this.queuePromise;
  }

  public async getCapabilities(): Promise<CompressionCapabilities> {
    const [gs, qpdf, imgs, sevenZip, queue] = await Promise.all([
      probeGhostscript(),
      probeQpdf(),
      detectImageCapabilities(),
      probeSevenZip(),
      this.getQueue(),
    ]);
    return {
      ghostscript: gs.available,
      ghostscriptVersion: gs.version,
      qpdf: qpdf.available,
      sharp: imgs.sharp,
      pillow: imgs.pillow,
      jszip: true,
      redisBullMq: queue.isRedisBacked(),
      sevenZipOrUnrar: Boolean(sevenZip),
    };
  }

  public getJob(jobId: string): BookOptimizationJobRecord | null {
    return this.jobs.get(jobId) ?? null;
  }

  public getLatestJobForBook(bookId: string): BookOptimizationJobRecord | null {
    const id = this.jobsByBook.get(bookId);
    return id ? this.jobs.get(id) ?? null : null;
  }

  private async persistJob(job: BookOptimizationJobRecord, userToken?: string | null): Promise<void> {
    if (!this.hasSupabase) return;
    try {
      await fetch(`${this.supabaseUrl}/rest/v1/book_optimization_jobs`, {
        method: "POST",
        headers: {
          ...this.headers(userToken),
          Prefer: "resolution=merge-duplicates",
        },
        body: JSON.stringify({
          id: job.jobId,
          book_id: job.bookId,
          requested_by: job.requestedBy,
          format: job.format,
          status: job.status,
          stage: job.stage,
          source_sha256: job.sourceSha256,
          optimized_sha256: job.optimizedSha256,
          temp_object_path: job.tempObjectPath,
          target_object_path: job.targetObjectPath,
          cover_object_path: job.coverObjectPath,
          thumbnail_object_path: job.thumbnailObjectPath,
          thumbnail_url: job.thumbnailUrl,
          original_size_bytes: job.originalSizeBytes || null,
          optimized_size_bytes: job.optimizedSizeBytes || null,
          savings_bytes: job.savingsBytes,
          savings_percent: job.savingsPercent,
          kept_original: job.keptOriginal,
          deduplicated: job.deduplicated,
          page_or_chapter_count: job.pageOrChapterCount || null,
          linearized: job.linearized,
          duration_ms: job.durationMs || null,
          error_code: job.errorCode ?? null,
          error_message: job.errorMessage ?? null,
          completed_at: job.completedAt ?? null,
        }),
      });
    } catch {
      /* non-fatal if migration hasn't run yet */
    }
  }

  private async updateBookOptimizationColumns(
    bookId: string,
    patch: Record<string, unknown>,
    userToken?: string | null,
  ): Promise<boolean> {
    if (!this.hasSupabase) return false;
    try {
      const resp = await fetch(
        `${this.supabaseUrl}/rest/v1/books?id=eq.${encodeURIComponent(bookId)}`,
        {
          method: "PATCH",
          headers: this.headers(userToken),
          body: JSON.stringify(patch),
        },
      );
      if (resp.ok) return true;

      // Fallback: if optimization_status columns haven't been migrated yet, still update core URLs atomically
      const safeFallback: Record<string, unknown> = {};
      if (typeof patch.book_url === "string") safeFallback.book_url = patch.book_url;
      if (typeof patch.cover_url === "string") safeFallback.cover_url = patch.cover_url;
      if (typeof patch.pages === "number" && patch.pages > 0) safeFallback.pages = patch.pages;
      if (Object.keys(safeFallback).length > 0) {
        const fbResp = await fetch(
          `${this.supabaseUrl}/rest/v1/books?id=eq.${encodeURIComponent(bookId)}`,
          {
            method: "PATCH",
            headers: this.headers(userToken),
            body: JSON.stringify(safeFallback),
          },
        );
        return fbResp.ok;
      }
      return false;
    } catch {
      return false;
    }
  }

  private async uploadObjectToBooksBucket(params: {
    objectPath: string;
    bytes: Uint8Array;
    contentType: string;
    userToken?: string | null;
  }): Promise<string> {
    const cleanPath = sanitizeStorageObjectPath(params.objectPath);
    const encoded = cleanPath
      .split("/")
      .map((s) => encodeURIComponent(s))
      .join("/");
    const apiKey = this.supabaseSecretKey || this.supabaseAnonKey;
    const bearer = this.supabaseSecretKey || params.userToken || this.supabaseAnonKey;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90_000);
    try {
      const resp = await fetch(
        `${this.supabaseUrl}/storage/v1/object/${ORIGINAL_BOOKS_BUCKET}/${encoded}`,
        {
          method: "POST",
          headers: {
            apikey: apiKey,
            Authorization: `Bearer ${bearer}`,
            "Content-Type": params.contentType,
            "x-upsert": "true",
          },
          body: Buffer.from(params.bytes),
          signal: controller.signal,
        },
      );
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => "");
        throw new Error(`Storage upload failed (${resp.status}): ${errBody.slice(0, 160)}`);
      }
      return `${this.supabaseUrl}/storage/v1/object/public/${ORIGINAL_BOOKS_BUCKET}/${encoded}`;
    } finally {
      clearTimeout(timer);
    }
  }

  private async downloadStorageOrSourceBytes(params: {
    objectPath?: string | null;
    sourceUrl?: string | null;
    userToken?: string | null;
  }): Promise<{ buffer: Buffer; resolvedObjectPath: string | null }> {
    const { objectPath, sourceUrl, userToken } = params;
    let targetUrl: string | null = null;
    let resolvedObjectPath: string | null = objectPath ? sanitizeStorageObjectPath(objectPath) : null;

    if (!resolvedObjectPath && sourceUrl) {
      const parsed = this.storage.parseStorageObjectRef(sourceUrl);
      if (parsed && parsed.bucket === ORIGINAL_BOOKS_BUCKET) {
        resolvedObjectPath = parsed.objectPath;
      }
    }

    if (resolvedObjectPath && this.hasSupabase) {
      const signed = await this.storage.createSignedUrl({
        bucket: ORIGINAL_BOOKS_BUCKET,
        objectPath: resolvedObjectPath,
        expiresInSeconds: 600,
        userToken,
      });
      if (signed) {
        targetUrl = signed;
      } else {
        const encoded = resolvedObjectPath
          .split("/")
          .map((s) => encodeURIComponent(s))
          .join("/");
        targetUrl = `${this.supabaseUrl}/storage/v1/object/public/${ORIGINAL_BOOKS_BUCKET}/${encoded}`;
      }
    } else if (sourceUrl) {
      assertSafePdfSourceUrl(sourceUrl, { allowLoopbackOrigins: this.allowLoopbackOrigins });
      targetUrl = sourceUrl;
    }

    if (!targetUrl) {
      throw new Error("Missing source file reference for optimization.");
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90_000);
    try {
      const resp = await fetch(targetUrl, { signal: controller.signal });
      if (!resp.ok) {
        throw new Error(`Failed to fetch source asset (${resp.status}).`);
      }
      const arrBuf = await resp.arrayBuffer();
      if (arrBuf.byteLength > MAX_OPTIMIZABLE_FILE_BYTES) {
        throw new Error("Source file exceeds 200MB optimization ceiling.");
      }
      return { buffer: Buffer.from(arrBuf), resolvedObjectPath };
    } finally {
      clearTimeout(timer);
    }
  }

  private async lookupExistingBlobBySha256(
    sha256: string,
    userToken?: string | null,
  ): Promise<{ sha256: string; object_path: string; public_url: string; size_bytes: number } | null> {
    if (!this.hasSupabase || !sha256) return null;
    try {
      const resp = await fetch(
        `${this.supabaseUrl}/rest/v1/book_storage_blobs?sha256=eq.${encodeURIComponent(sha256)}&limit=1`,
        { headers: this.headers(userToken) },
      );
      if (!resp.ok) return null;
      const rows = (await resp.json()) as Array<{
        sha256: string;
        object_path: string;
        public_url: string;
        size_bytes: number;
      }>;
      return rows[0] ?? null;
    } catch {
      return null;
    }
  }

  private async registerOrClaimBlob(params: {
    sha256: string;
    objectPath: string;
    publicUrl: string;
    mimeType: string;
    format: string;
    sizeBytes: number;
    userToken?: string | null;
  }): Promise<{ publicUrl: string; objectPath: string; reused: boolean }> {
    if (!this.hasSupabase) {
      return { publicUrl: params.publicUrl, objectPath: params.objectPath, reused: false };
    }
    try {
      const resp = await fetch(`${this.supabaseUrl}/rest/v1/rpc/claim_or_register_book_blob`, {
        method: "POST",
        headers: this.headers(params.userToken),
        body: JSON.stringify({
          p_sha256: params.sha256,
          p_bucket: ORIGINAL_BOOKS_BUCKET,
          p_object_path: params.objectPath,
          p_public_url: params.publicUrl,
          p_mime_type: params.mimeType,
          p_format: params.format,
          p_size_bytes: params.sizeBytes,
        }),
      });
      if (resp.ok) {
        const rows = (await resp.json()) as Array<{
          object_path: string;
          public_url: string;
          reused: boolean;
        }>;
        if (rows[0]) {
          return {
            publicUrl: rows[0].public_url,
            objectPath: rows[0].object_path,
            reused: Boolean(rows[0].reused),
          };
        }
      }
    } catch {
      /* non-fatal fallback */
    }
    return { publicUrl: params.publicUrl, objectPath: params.objectPath, reused: false };
  }

  private async countBlobReferencesOnBooks(
    objectPath: string,
    excludeBookId: string,
    userToken?: string | null,
  ): Promise<number> {
    if (!this.hasSupabase || !objectPath) return 0;
    try {
      const resp = await fetch(
        `${this.supabaseUrl}/rest/v1/books?id=neq.${encodeURIComponent(excludeBookId)}&book_url=ilike.*${encodeURIComponent(objectPath)}*&select=id`,
        { headers: this.headers(userToken) },
      );
      if (!resp.ok) return 0;
      const rows = (await resp.json()) as Array<{ id: string }>;
      return Array.isArray(rows) ? rows.length : 0;
    } catch {
      return 1; // Conservative: assume referenced on network uncertainty so we never delete in-use files
    }
  }

  public async enqueueOptimization(input: OptimizationEnqueueInput): Promise<BookOptimizationJobRecord> {
    const jobId = crypto.randomUUID();
    const now = new Date().toISOString();
    const guessedFormat: SupportedBookFormat =
      input.formatHint ||
      detectBookFormat({ fileName: input.fileName || input.tempObjectPath || input.sourceUrl }) ||
      "pdf";

    const job: BookOptimizationJobRecord = {
      jobId,
      bookId: input.bookId,
      requestedBy: input.userId,
      format: guessedFormat,
      status: "PENDING",
      stage: "queued",
      sourceSha256: null,
      optimizedSha256: null,
      tempObjectPath: input.tempObjectPath ?? null,
      targetObjectPath: null,
      coverObjectPath: null,
      thumbnailObjectPath: null,
      thumbnailUrl: null,
      originalSizeBytes: 0,
      optimizedSizeBytes: 0,
      savingsBytes: 0,
      savingsPercent: 0,
      keptOriginal: false,
      deduplicated: false,
      pageOrChapterCount: 0,
      linearized: false,
      durationMs: 0,
      createdAt: now,
      updatedAt: now,
    };

    this.jobs.set(jobId, job);
    this.jobsByBook.set(input.bookId, jobId);
    void this.persistJob(job, input.userToken);
    void this.updateBookOptimizationColumns(
      input.bookId,
      { optimization_status: "PENDING", optimization_error: null },
      input.userToken,
    );

    if (input.waitForCompletion) {
      await this.executeJob(jobId, input);
      return this.jobs.get(jobId) || job;
    }

    const queue = await this.getQueue();
    await queue.enqueue(
      { jobId, input },
      {
        jobId,
        timeoutMs: input.timeoutMs ?? DEFAULT_OPTIMIZATION_TIMEOUT_MS,
        maxRetries: 2,
      },
    );

    return job;
  }

  private async executeJob(jobId: string, input: OptimizationEnqueueInput): Promise<void> {
    const startedAt = Date.now();
    const job = this.jobs.get(jobId);
    if (!job) return;

    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `sv-opt-${jobId.slice(0, 8)}-`));
    const saveProgress = async () => {
      job.updatedAt = new Date().toISOString();
      job.durationMs = Date.now() - startedAt;
      await this.persistJob(job, input.userToken);
    };

    try {
      job.status = "OPTIMIZING";
      job.stage = "downloading";
      await saveProgress();
      await this.updateBookOptimizationColumns(
        input.bookId,
        { optimization_status: "OPTIMIZING" },
        input.userToken,
      );

      // 1. Cover optimization + 300px WebP thumbnail (runs independently whenever coverUrl exists)
      const coverUpdatePatch: Record<string, unknown> = {};
      if (input.coverUrl) {
        try {
          const coverFetched = await this.downloadStorageOrSourceBytes({
            sourceUrl: input.coverUrl,
            userToken: input.userToken,
          });
          const coverExt = path.extname(input.coverUrl.split("?")[0]).replace(/^\./, "") || "jpg";
          const coverResult = await optimizeBookCover(coverFetched.buffer, coverExt);
          if (coverResult.success) {
            const paths = buildCoverStoragePaths(input.userId, `${input.bookId.slice(0, 8)}_${Date.now()}`);
            if (!coverResult.keptOriginal) {
              const newCoverUrl = await this.uploadObjectToBooksBucket({
                objectPath: paths.coverObjectPath,
                bytes: coverResult.coverBuffer,
                contentType: coverResult.coverMimeType,
                userToken: input.userToken,
              });
              coverUpdatePatch.cover_url = newCoverUrl;
              job.coverObjectPath = paths.coverObjectPath;
            }
            if (coverResult.thumbnailBuffer) {
              const thumbUrl = await this.uploadObjectToBooksBucket({
                objectPath: paths.thumbnailObjectPath,
                bytes: coverResult.thumbnailBuffer,
                contentType: coverResult.thumbnailMimeType,
                userToken: input.userToken,
              });
              coverUpdatePatch.cover_thumbnail_url = thumbUrl;
              job.thumbnailObjectPath = paths.thumbnailObjectPath;
              job.thumbnailUrl = thumbUrl;
            }
          }
        } catch {
          /* Cover optimization failure never blocks main book optimization */
        }
      }

      // If cover-only job, commit cover patch & return early cleanly
      if (input.formatHint === "cover" && !input.tempObjectPath && !input.sourceUrl) {
        if (Object.keys(coverUpdatePatch).length > 0) {
          await this.updateBookOptimizationColumns(
            input.bookId,
            { ...coverUpdatePatch, optimization_status: "COMPLETED", optimized_at: new Date().toISOString() },
            input.userToken,
          );
        }
        job.status = "COMPLETED";
        job.stage = "completed";
        job.completedAt = new Date().toISOString();
        await saveProgress();
        return;
      }

      // 2. Download source book file from temp_uploads/ or sourceUrl
      const downloaded = await this.downloadStorageOrSourceBytes({
        objectPath: input.tempObjectPath,
        sourceUrl: input.sourceUrl,
        userToken: input.userToken,
      });

      const originalName =
        input.fileName ||
        path.basename((downloaded.resolvedObjectPath || input.sourceUrl || "book.pdf").split("?")[0]);
      const format =
        input.formatHint ||
        detectBookFormat({
          fileName: originalName,
          magicBytes: downloaded.buffer.subarray(0, 1024),
        });

      if (!format || format === "cover") {
        throw new Error(`Unsupported book file format for "${originalName}".`);
      }
      job.format = format;
      job.originalSizeBytes = downloaded.buffer.byteLength;

      const rawInputPath = resolveConstrainedPath(workDir, originalName);
      fs.writeFileSync(rawInputPath, downloaded.buffer, { mode: 0o600 });

      // 3. Calculate SHA-256 hash BEFORE processing for instant deduplication
      job.stage = "hashing";
      await saveProgress();
      const sourceSha = await sha256File(rawInputPath);
      job.sourceSha256 = sourceSha;

      job.stage = "deduplicating";
      await saveProgress();
      const existingRawBlob = await this.lookupExistingBlobBySha256(sourceSha, input.userToken);
      if (existingRawBlob) {
        await this.registerOrClaimBlob({
          sha256: sourceSha,
          objectPath: existingRawBlob.object_path,
          publicUrl: existingRawBlob.public_url,
          mimeType: "application/octet-stream",
          format,
          sizeBytes: existingRawBlob.size_bytes,
          userToken: input.userToken,
        });

        const committed = await this.updateBookOptimizationColumns(
          input.bookId,
          {
            ...coverUpdatePatch,
            book_url: existingRawBlob.public_url,
            storage_blob_sha256: sourceSha,
            original_size_bytes: job.originalSizeBytes,
            optimized_size_bytes: existingRawBlob.size_bytes,
            storage_saved_bytes: job.originalSizeBytes,
            optimization_status: "COMPLETED",
            optimized_at: new Date().toISOString(),
            optimization_error: null,
          },
          input.userToken,
        );

        // Delete temp_uploads raw file ONLY after DB commit succeeded
        if (committed && downloaded.resolvedObjectPath && downloaded.resolvedObjectPath.includes("temp_uploads/")) {
          await this.storage.deleteArtifacts([downloaded.resolvedObjectPath], input.userToken, ORIGINAL_BOOKS_BUCKET);
        }

        job.deduplicated = true;
        job.targetObjectPath = existingRawBlob.object_path;
        job.optimizedSha256 = sourceSha;
        job.optimizedSizeBytes = existingRawBlob.size_bytes;
        job.savingsBytes = job.originalSizeBytes;
        job.savingsPercent = 100;
        job.status = "COMPLETED";
        job.stage = "completed";
        job.completedAt = new Date().toISOString();
        await saveProgress();
        return;
      }

      // 4. Format-specific optimization into new file (`optimized_<filename>`)
      job.stage = "optimizing";
      await saveProgress();

      let optResult: FormatOptimizationResult;
      const optOpts = {
        minSavingsRatio: input.minSavingsRatio ?? DEFAULT_MIN_SAVINGS_RATIO,
        timeoutMs: input.timeoutMs ?? DEFAULT_OPTIMIZATION_TIMEOUT_MS,
      };

      if (format === "pdf") {
        optResult = await optimizePdfFile({
          inputPath: rawInputPath,
          workDir,
          originalFileName: originalName,
          options: optOpts,
        });
      } else if (format === "epub") {
        optResult = await optimizeEpubFile({
          inputPath: rawInputPath,
          workDir,
          originalFileName: originalName,
          options: optOpts,
        });
      } else {
        optResult = await optimizeComicArchiveFile({
          inputPath: rawInputPath,
          workDir,
          originalFileName: originalName,
          format,
          options: optOpts,
        });
      }

      job.stage = "verifying";
      job.pageOrChapterCount = optResult.pageOrChapterCount;
      job.linearized = optResult.linearized;
      job.keptOriginal = optResult.keptOriginal;
      await saveProgress();

      if (!optResult.success) {
        const failure = new Error(optResult.errorMessage || "Format optimization verification failed.");
        (failure as Error & { code?: string }).code = optResult.errorCode || "OPTIMIZATION_FAILED";
        throw failure;
      }

      // 5. Commit safely to permanent Storage & update DB BEFORE deleting temp_uploads/
      job.stage = "committing";
      await saveProgress();

      let finalBytes: Buffer;
      let finalTargetPath: string;
      let finalSha: string;
      const finalMime = optResult.mimeType;

      if (!optResult.keptOriginal && optResult.outputPath && fs.existsSync(optResult.outputPath)) {
        finalBytes = fs.readFileSync(optResult.outputPath);
        finalSha = sha256Buffer(finalBytes);
        finalTargetPath = buildOptimizedStoragePath(
          input.userId,
          originalName,
          optResult.targetExtension,
        );
      } else {
        // Fallback/Zero-Data-Loss: keep intact original bytes
        finalBytes = downloaded.buffer;
        finalSha = sourceSha;
        // If already stored permanently outside temp_uploads, keep existing durable path!
        if (
          downloaded.resolvedObjectPath &&
          !downloaded.resolvedObjectPath.includes("temp_uploads/")
        ) {
          finalTargetPath = downloaded.resolvedObjectPath;
        } else {
          finalTargetPath = `${input.userId}/files/${Date.now()}_${path.basename(rawInputPath).replace(/[^a-zA-Z0-9._-]/g, "_")}`;
        }
      }

      // Check post-compression SHA-256 deduplication too
      const existingOptimizedBlob = await this.lookupExistingBlobBySha256(finalSha, input.userToken);
      let finalPublicUrl: string;
      if (existingOptimizedBlob) {
        finalPublicUrl = existingOptimizedBlob.public_url;
        finalTargetPath = existingOptimizedBlob.object_path;
        job.deduplicated = true;
      } else {
        const shouldUploadNewObject =
          !downloaded.resolvedObjectPath ||
          finalTargetPath !== downloaded.resolvedObjectPath;
        const useR2ForPdf =
          format === "pdf" &&
          (await this.shouldStorePdfInR2(input.sourceUrl, input.userToken));

        if (useR2ForPdf && this.r2Client) {
          const r2Key = `books/${input.userId}/optimized/${finalTargetPath.split("/").pop() || `${finalSha}.pdf`}`;
          const uploadedR2 = await this.r2Client.putObject({
            objectKey: r2Key,
            bytes: finalBytes,
            contentType: finalMime,
            cacheControl: "public, max-age=31536000, immutable",
          });
          finalPublicUrl = uploadedR2.publicUrl;
          finalTargetPath = uploadedR2.objectKey;
        } else if (shouldUploadNewObject) {
          finalPublicUrl = await this.uploadObjectToBooksBucket({
            objectPath: finalTargetPath,
            bytes: finalBytes,
            contentType: finalMime,
            userToken: input.userToken,
          });
        } else {
          const encoded = finalTargetPath
            .split("/")
            .map((s) => encodeURIComponent(s))
            .join("/");
          finalPublicUrl = `${this.supabaseUrl}/storage/v1/object/public/${ORIGINAL_BOOKS_BUCKET}/${encoded}`;
        }
      }

      await this.registerOrClaimBlob({
        sha256: finalSha,
        objectPath: finalTargetPath,
        publicUrl: finalPublicUrl,
        mimeType: finalMime,
        format,
        sizeBytes: finalBytes.byteLength,
        userToken: input.userToken,
      });

      const savedBytes = Math.max(0, job.originalSizeBytes - finalBytes.byteLength);
      const savedPct =
        job.originalSizeBytes > 0
          ? Number(((savedBytes / job.originalSizeBytes) * 100).toFixed(2))
          : 0;

      const committed = await this.updateBookOptimizationColumns(
        input.bookId,
        {
          ...coverUpdatePatch,
          book_url: finalPublicUrl,
          pages: optResult.pageOrChapterCount > 0 ? optResult.pageOrChapterCount : undefined,
          storage_blob_sha256: finalSha,
          original_size_bytes: job.originalSizeBytes,
          optimized_size_bytes: finalBytes.byteLength,
          storage_saved_bytes: savedBytes,
          optimization_status: "COMPLETED",
          optimized_at: new Date().toISOString(),
          optimization_error: null,
        },
        input.userToken,
      );

      // Delete temporary/superseded source object ONLY AFTER target upload + DB commit succeed!
      job.stage = "cleaning_temp";
      await saveProgress();

      if (
        committed &&
        downloaded.resolvedObjectPath &&
        downloaded.resolvedObjectPath !== finalTargetPath
      ) {
        const externalRefs = await this.countBlobReferencesOnBooks(
          downloaded.resolvedObjectPath,
          input.bookId,
          input.userToken,
        );
        if (externalRefs === 0) {
          await this.storage.deleteArtifacts(
            [downloaded.resolvedObjectPath],
            input.userToken,
            ORIGINAL_BOOKS_BUCKET,
          );
        }
      }

      job.targetObjectPath = finalTargetPath;
      job.optimizedSha256 = finalSha;
      job.optimizedSizeBytes = finalBytes.byteLength;
      job.savingsBytes = savedBytes;
      job.savingsPercent = savedPct;
      job.status = "COMPLETED";
      job.stage = "completed";
      job.completedAt = new Date().toISOString();
      await saveProgress();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      job.status = "FAILED";
      job.stage = "failed";
      job.keptOriginal = true;
      job.errorCode = "OPTIMIZATION_FAILED";
      job.errorMessage = msg;
      await saveProgress();
      await this.updateBookOptimizationColumns(
        input.bookId,
        {
          optimization_status: "FAILED",
          optimization_error: msg.slice(0, 400),
        },
        input.userToken,
      );
    } finally {
      try {
        fs.rmSync(workDir, { recursive: true, force: true });
      } catch {
        /* ignore local temp cleanup error */
      }
    }
  }

  public async triggerBatchOptimization(
    options: BatchOptimizationOptions = {},
    callerUserId?: string,
    userToken?: string | null,
  ): Promise<BatchOptimizationReport> {
    if (!this.hasSupabase) {
      throw new Error("Supabase configuration required for batch storage optimization.");
    }

    const limit = Math.max(1, Math.min(200, options.limit ?? 25));
    const dryRun = Boolean(options.dryRun);

    let url = `${this.supabaseUrl}/rest/v1/books?select=id,title,book_url,cover_url,optimization_status,channels!books_channel_id_fkey(user_id)&order=created_at.desc&limit=${limit}`;
    if (!options.coversOnly) {
      url += `&book_url=not.is.null`;
    }

    const resp = await fetch(url, { headers: this.headers(userToken) });
    if (!resp.ok) {
      throw new Error(`Failed to list existing books (${resp.status}).`);
    }

    const rows = (await resp.json()) as Array<{
      id: string;
      title: string;
      book_url: string | null;
      cover_url: string | null;
      optimization_status?: string | null;
      channels?: { user_id?: string | null } | Array<{ user_id?: string | null }> | null;
    }>;

    const report: BatchOptimizationReport = {
      dryRun,
      scanned: rows.length,
      queued: 0,
      skipped: 0,
      estimatedOrSavedBytes: 0,
      items: [],
    };

    for (const row of rows) {
      const ch = Array.isArray(row.channels) ? row.channels[0] : row.channels;
      const ownerId = ch?.user_id || callerUserId || "";
      if (options.userIdFilter && ownerId !== options.userIdFilter) {
        report.skipped += 1;
        report.items.push({ bookId: row.id, title: row.title, action: "skipped", reason: "user_filter" });
        continue;
      }
      if (row.optimization_status === "COMPLETED" && row.book_url?.includes("/optimized_")) {
        report.skipped += 1;
        report.items.push({ bookId: row.id, title: row.title, action: "skipped", reason: "already_optimized" });
        continue;
      }
      if (row.book_url?.includes("gutenberg.org")) {
        report.skipped += 1;
        report.items.push({ bookId: row.id, title: row.title, action: "skipped", reason: "seed_placeholder" });
        continue;
      }

      if (dryRun) {
        report.items.push({ bookId: row.id, title: row.title, action: "dry_run_candidate" });
        continue;
      }

      const job = await this.enqueueOptimization({
        bookId: row.id,
        userId: ownerId,
        userToken,
        sourceUrl: options.coversOnly ? null : row.book_url,
        coverUrl: options.booksOnly ? null : row.cover_url,
        formatHint: options.coversOnly ? "cover" : undefined,
      });

      report.queued += 1;
      report.items.push({
        bookId: row.id,
        title: row.title,
        action: "queued",
        jobId: job.jobId,
      });
    }

    return report;
  }

  public async fetchSummaryStats(userToken?: string | null): Promise<{
    totalJobs: number;
    completedJobs: number;
    pendingOrOptimizing: number;
    failedJobs: number;
    deduplicatedCount: number;
    totalOriginalBytes: number;
    totalOptimizedBytes: number;
    totalSavedBytes: number;
    recentJobs: Array<Record<string, unknown>>;
  }> {
    const empty = {
      totalJobs: 0,
      completedJobs: 0,
      pendingOrOptimizing: 0,
      failedJobs: 0,
      deduplicatedCount: 0,
      totalOriginalBytes: 0,
      totalOptimizedBytes: 0,
      totalSavedBytes: 0,
      recentJobs: Array.from(this.jobs.values()).slice(0, 20) as unknown as Array<Record<string, unknown>>,
    };
    if (!this.hasSupabase) return empty;
    try {
      const resp = await fetch(
        `${this.supabaseUrl}/rest/v1/book_optimization_jobs?order=updated_at.desc&limit=100`,
        { headers: this.headers(userToken) },
      );
      if (!resp.ok) return empty;
      const rows = (await resp.json()) as Array<{
        status?: string;
        deduplicated?: boolean;
        original_size_bytes?: number | null;
        optimized_size_bytes?: number | null;
        savings_bytes?: number | null;
      }>;
      let totalOriginalBytes = 0;
      let totalOptimizedBytes = 0;
      let totalSavedBytes = 0;
      let completedJobs = 0;
      let pendingOrOptimizing = 0;
      let failedJobs = 0;
      let deduplicatedCount = 0;

      for (const r of rows) {
        if (r.status === "COMPLETED") completedJobs += 1;
        else if (r.status === "FAILED") failedJobs += 1;
        else pendingOrOptimizing += 1;
        if (r.deduplicated) deduplicatedCount += 1;
        totalOriginalBytes += Number(r.original_size_bytes || 0);
        totalOptimizedBytes += Number(r.optimized_size_bytes || 0);
        totalSavedBytes += Number(r.savings_bytes || 0);
      }

      return {
        totalJobs: rows.length,
        completedJobs,
        pendingOrOptimizing,
        failedJobs,
        deduplicatedCount,
        totalOriginalBytes,
        totalOptimizedBytes,
        totalSavedBytes,
        recentJobs: rows.slice(0, 20) as Array<Record<string, unknown>>,
      };
    } catch {
      return empty;
    }
  }

  public async close(): Promise<void> {
    if (this.queuePromise) {
      const q = await this.queuePromise;
      await q.close();
      this.queuePromise = null;
    }
  }
}
