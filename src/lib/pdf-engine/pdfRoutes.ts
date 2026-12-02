import type { Express, Request, Response } from "express";
import type { StrictAuthResult } from "../promotions/statusViewsApi";
import {
  assertBookMutationAuthorized,
  assertBookReadAuthorized,
  createSupabaseBookAuthorizer,
  type PdfAccessAuthorizer,
} from "./authService";
import type { PdfEngineManager, PdfJobState } from "./jobManager";
import { PdfValidationError } from "./pdfValidator";

export interface PdfRoutesDeps {
  manager: PdfEngineManager;
  verifyStrictAuth: (req: Request) => Promise<StrictAuthResult>;
  checkRateLimit: (key: string, maxReq?: number) => boolean;
  getAllowedOrigins: () => Set<string>;
  authorizer?: PdfAccessAuthorizer;
}

function isSameOriginMutationAllowed(req: Request, allowedOrigins: Set<string>): boolean {
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.trim()) {
    return allowedOrigins.has(origin.trim());
  }
  const hasCustomHeader = req.headers["x-requested-with"] === "XMLHttpRequest";
  const hasBearer = typeof req.headers.authorization === "string" && req.headers.authorization.startsWith("Bearer ");
  return hasCustomHeader || hasBearer || req.headers.origin === undefined;
}

function sanitizeId(raw: string | string[], label = "identifier"): string {
  const val = Array.isArray(raw) ? raw[0] : raw;
  const clean = String(val || "").trim();
  if (!clean || clean.length > 140 || /[/\\]/.test(clean) || clean.includes("..") || /\0/.test(clean)) {
    throw new PdfValidationError(`Invalid ${label} format.`, 400, "INVALID_ID");
  }
  return clean;
}

function parseOptionalAuthToken(req: Request): string | null {
  const raw = req.headers.authorization;
  if (typeof raw === "string" && raw.startsWith("Bearer ")) {
    const t = raw.slice(7).trim();
    return t || null;
  }
  return null;
}

function validateProcessPayload(rawBody: unknown): {
  bookId: string;
  sourceUrl: string;
  title?: string;
  author?: string;
  ocrLanguage?: string;
  forceReprocess: boolean;
  wait: boolean;
  maxPages?: number;
} {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    throw new PdfValidationError("Request body must be a JSON object.", 400, "INVALID_BODY");
  }
  const body = rawBody as Record<string, unknown>;
  const bookId = sanitizeId(typeof body.bookId === "string" ? body.bookId : "", "bookId");
  const sourceUrl = typeof body.sourceUrl === "string" ? body.sourceUrl.trim() : "";
  if (!sourceUrl || sourceUrl.length > 2048) {
    throw new PdfValidationError("A valid sourceUrl is required.", 400, "MISSING_SOURCE_URL");
  }
  const maxPagesRaw = body.maxPages;
  let maxPages: number | undefined;
  if (maxPagesRaw !== undefined) {
    const num = Number(maxPagesRaw);
    if (!Number.isFinite(num) || num < 1 || num > 5000) {
      throw new PdfValidationError("maxPages must be between 1 and 5000.", 400, "INVALID_MAX_PAGES");
    }
    maxPages = Math.floor(num);
  }

  return {
    bookId,
    sourceUrl,
    title: typeof body.title === "string" ? body.title.trim().slice(0, 220) : undefined,
    author: typeof body.author === "string" ? body.author.trim().slice(0, 180) : undefined,
    ocrLanguage: typeof body.ocrLanguage === "string" ? body.ocrLanguage.trim().slice(0, 32) : undefined,
    forceReprocess: Boolean(body.forceReprocess),
    wait: Boolean(body.wait),
    maxPages,
  };
}

function logPdfRequest(
  req: Request,
  statusCode: number,
  startedAt: number,
  meta?: { bookId?: string; jobId?: string; code?: string },
): void {
  const durationMs = Date.now() - startedAt;
  console.info(
    JSON.stringify({
      event: "pdf_engine_api",
      method: req.method,
      path: req.path,
      statusCode,
      durationMs,
      ...(meta?.bookId ? { bookId: meta.bookId } : {}),
      ...(meta?.jobId ? { jobId: meta.jobId } : {}),
      ...(meta?.code ? { code: meta.code } : {}),
    }),
  );
}

export function registerPdfEngineRoutes(app: Express, deps: PdfRoutesDeps): void {
  const { manager, verifyStrictAuth, checkRateLimit, getAllowedOrigins } = deps;
  const authorizer: PdfAccessAuthorizer =
    deps.authorizer ||
    createSupabaseBookAuthorizer({
      supabaseUrl: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL,
      supabaseAnonKey:
        process.env.SUPABASE_PUBLISHABLE_KEY ||
        process.env.SUPABASE_ANON_KEY ||
        process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      supabaseSecretKey:
        process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY,
    });

  async function resolveOptionalAuth(req: Request): Promise<StrictAuthResult> {
    const hasAuthHeader = Boolean(req.headers.authorization?.trim());
    if (!hasAuthHeader) return { authenticated: false };
    return verifyStrictAuth(req);
  }

  /**
   * 1) POST /api/pdf/process
   * Auth + book ownership gated PDF-to-Flowing-Text extraction queue endpoint.
   */
  app.post("/api/pdf/process", async (req: Request, res: Response) => {
    const startedAt = Date.now();
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      logPdfRequest(req, 403, startedAt, { code: "CSRF_REJECTED" });
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }

    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId) {
      logPdfRequest(req, 401, startedAt, { code: "UNAUTHORIZED" });
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }

    if (!checkRateLimit(`pdf_proc:${auth.userId}`, 60)) {
      logPdfRequest(req, 429, startedAt, { code: "RATE_LIMITED" });
      return res.status(429).json({ error: "Too many PDF processing requests.", code: "RATE_LIMITED" });
    }

    let parsedBookId: string | undefined;
    try {
      const payload = validateProcessPayload(req.body);
      parsedBookId = payload.bookId;

      const access = await authorizer.getBookAccess(payload.bookId, auth.token);
      assertBookMutationAuthorized({ access, callerUserId: auth.userId });

      const result = await manager.enqueueProcess({
        bookId: payload.bookId,
        sourceUrl: payload.sourceUrl,
        title: payload.title,
        author: payload.author,
        ocrLanguage: payload.ocrLanguage,
        forceReprocess: payload.forceReprocess,
        maxPages: payload.maxPages,
        userId: auth.userId,
        userToken: auth.token,
        waitForCompletion: payload.wait,
      });

      const statusCode = result.job.status === "completed" ? 200 : 202;
      logPdfRequest(req, statusCode, startedAt, { bookId: payload.bookId, jobId: result.job.jobId });
      return res.status(statusCode).json({
        job: result.job,
        reused: result.reused,
        manifest: result.manifest ?? null,
      });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        logPdfRequest(req, err.status, startedAt, { bookId: parsedBookId, code: err.code });
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      logPdfRequest(req, 500, startedAt, { bookId: parsedBookId, code: "PDF_ENGINE_ERROR" });
      return res.status(500).json({ error: "Unable to queue PDF processing job.", code: "PDF_ENGINE_ERROR" });
    }
  });

  /**
   * 2) GET /api/pdf/process/:jobId
   * Polls persistent job stage progress, retries, checkpoints & errors.
   */
  app.get("/api/pdf/process/:jobId", async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const auth = await resolveOptionalAuth(req);
    if (req.headers.authorization?.trim() && !auth.authenticated) {
      return res.status(401).json({ error: auth.error || "Unauthorized", code: "UNAUTHORIZED" });
    }

    if (!checkRateLimit(`pdf_job_poll:${auth.userId || req.ip || "local"}`, 240)) {
      return res.status(429).json({ error: "Too many job status requests.", code: "RATE_LIMITED" });
    }

    try {
      const jobId = sanitizeId(req.params.jobId, "jobId");
      const job = await manager.fetchJob(jobId, auth.token);
      if (!job) {
        logPdfRequest(req, 404, startedAt, { jobId, code: "JOB_NOT_FOUND" });
        return res.status(404).json({ error: "Processing job not found.", code: "JOB_NOT_FOUND" });
      }

      const access = await authorizer.getBookAccess(job.bookId, auth.token);
      assertBookReadAuthorized({ access, callerUserId: auth.userId });

      logPdfRequest(req, 200, startedAt, { bookId: job.bookId, jobId });
      return res.json({ job });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Failed to fetch job status.", code: "PDF_ENGINE_ERROR" });
    }
  });

  /**
   * 2b) GET /api/pdf/process/:jobId/events
   * Real-time Server-Sent Events (SSE) progress stream for active PDF conversion jobs.
   */
  app.get("/api/pdf/process/:jobId/events", async (req: Request, res: Response) => {
    const auth = await resolveOptionalAuth(req);
    if (req.headers.authorization?.trim() && !auth.authenticated) {
      return res.status(401).json({ error: auth.error || "Unauthorized", code: "UNAUTHORIZED" });
    }

    try {
      const jobId = sanitizeId(req.params.jobId, "jobId");
      const job = await manager.fetchJob(jobId, auth.token);
      if (!job) {
        return res.status(404).json({ error: "Processing job not found.", code: "JOB_NOT_FOUND" });
      }

      const access = await authorizer.getBookAccess(job.bookId, auth.token);
      assertBookReadAuthorized({ access, callerUserId: auth.userId });

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      if (typeof res.flushHeaders === "function") {
        res.flushHeaders();
      }

      const writeEvent = (eventName: string, data: PdfJobState) => {
        if (res.writableEnded) return;
        res.write(`event: ${eventName}\ndata: ${JSON.stringify({ job: data })}\n\n`);
      };

      writeEvent("progress", job);
      if (job.status === "completed" || job.status === "failed" || job.status === "cancelled") {
        writeEvent("done", job);
        res.end();
        return;
      }

      let closed = false;
      let unsubscribe: (() => void) | null = null;
      let heartbeat: ReturnType<typeof setInterval> | null = null;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = null;
        }
        if (!res.writableEnded) {
          res.end();
        }
      };

      unsubscribe = manager.subscribeJobEvents(jobId, (updated) => {
        writeEvent("progress", updated);
        if (
          updated.status === "completed" ||
          updated.status === "failed" ||
          updated.status === "cancelled"
        ) {
          writeEvent("done", updated);
          cleanup();
        }
      });

      heartbeat = setInterval(() => {
        if (!res.writableEnded) {
          res.write(": keep-alive\n\n");
        }
      }, 15_000);

      req.on("close", cleanup);
      res.on("close", cleanup);
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Failed to open progress stream.", code: "PDF_ENGINE_ERROR" });
    }
  });

  /**
   * 2c) POST /api/pdf/process/:jobId/cancel
   * Auth + ownership gated cancellation endpoint. Leaves any previous active version intact.
   */
  app.post("/api/pdf/process/:jobId/cancel", async (req: Request, res: Response) => {
    const startedAt = Date.now();
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }

    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }

    if (!checkRateLimit(`pdf_cancel:${auth.userId}`, 40)) {
      return res.status(429).json({ error: "Too many cancel requests.", code: "RATE_LIMITED" });
    }

    try {
      const jobId = sanitizeId(req.params.jobId, "jobId");
      const existing = await manager.fetchJob(jobId, auth.token);
      if (!existing) {
        return res.status(404).json({ error: "Processing job not found.", code: "JOB_NOT_FOUND" });
      }

      const access = await authorizer.getBookAccess(existing.bookId, auth.token);
      assertBookMutationAuthorized({ access, callerUserId: auth.userId });

      const updated = await manager.cancelJob({ jobId, userToken: auth.token });
      logPdfRequest(req, 200, startedAt, { bookId: existing.bookId, jobId });
      return res.json({ job: updated });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Failed to cancel processing job.", code: "PDF_ENGINE_ERROR" });
    }
  });

  /**
   * 3) GET /api/pdf/documents/:documentId
   * Fetches structured semantic flowing text manifest (chapters index, pageToBlockMap, quality report).
   */
  app.get("/api/pdf/documents/:documentId", async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const auth = await resolveOptionalAuth(req);
    if (req.headers.authorization?.trim() && !auth.authenticated) {
      return res.status(401).json({ error: auth.error || "Unauthorized", code: "UNAUTHORIZED" });
    }

    if (!checkRateLimit(`pdf_doc:${auth.userId || req.ip || "local"}`, 180)) {
      return res.status(429).json({ error: "Too many document requests.", code: "RATE_LIMITED" });
    }

    try {
      const documentId = sanitizeId(req.params.documentId, "documentId");
      const bundle = manager.getActiveBundle(documentId);
      const bookId = bundle?.manifest.bookId || documentId;
      const access = await authorizer.getBookAccess(bookId, auth.token);
      assertBookReadAuthorized({ access, callerUserId: auth.userId });

      const manifest = await manager.fetchActiveManifest(documentId, auth.token);
      if (!manifest) {
        return res.status(404).json({ error: "Processed flowing document not found.", code: "DOCUMENT_NOT_FOUND" });
      }

      const includeBlocks = req.query.includeBlocks === "1" || req.query.includeBlocks === "true";
      const activeBundle = includeBlocks ? manager.getActiveBundle(documentId) : null;
      logPdfRequest(req, 200, startedAt, { bookId: manifest.bookId });
      return res.json({
        manifest,
        blocks: includeBlocks && activeBundle ? activeBundle.allBlocks : undefined,
      });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Failed to load flowing document.", code: "PDF_ENGINE_ERROR" });
    }
  });

  /**
   * 4) GET /api/pdf/documents/:documentId/chapters/:chapterId
   * Lazy-loads semantic blocks for a single chapter (Postgres + Storage + cache fallback).
   */
  app.get("/api/pdf/documents/:documentId/chapters/:chapterId", async (req: Request, res: Response) => {
    const auth = await resolveOptionalAuth(req);
    if (req.headers.authorization?.trim() && !auth.authenticated) {
      return res.status(401).json({ error: auth.error || "Unauthorized", code: "UNAUTHORIZED" });
    }

    if (!checkRateLimit(`pdf_ch:${auth.userId || req.ip || "local"}`, 300)) {
      return res.status(429).json({ error: "Too many chapter requests.", code: "RATE_LIMITED" });
    }

    try {
      const documentId = sanitizeId(req.params.documentId, "documentId");
      const chapterId = sanitizeId(req.params.chapterId, "chapterId");
      const bundle = manager.getActiveBundle(documentId);
      const bookId = bundle?.manifest.bookId || documentId;
      const access = await authorizer.getBookAccess(bookId, auth.token);
      assertBookReadAuthorized({ access, callerUserId: auth.userId });

      const chapter = await manager.fetchChapter(documentId, chapterId, auth.token);
      if (!chapter) {
        return res.status(404).json({ error: "Chapter not found.", code: "CHAPTER_NOT_FOUND" });
      }
      return res.json({ chapter });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Failed to load chapter.", code: "PDF_ENGINE_ERROR" });
    }
  });

  /**
   * 5) GET /api/pdf/documents/:documentId/search?q=...
   * Server-side Unicode full-text search across all processed chapters.
   */
  app.get("/api/pdf/documents/:documentId/search", async (req: Request, res: Response) => {
    const auth = await resolveOptionalAuth(req);
    if (req.headers.authorization?.trim() && !auth.authenticated) {
      return res.status(401).json({ error: auth.error || "Unauthorized", code: "UNAUTHORIZED" });
    }

    if (!checkRateLimit(`pdf_search:${auth.userId || req.ip || "local"}`, 120)) {
      return res.status(429).json({ error: "Too many search requests.", code: "RATE_LIMITED" });
    }

    try {
      const documentId = sanitizeId(req.params.documentId, "documentId");
      const bundle = manager.getActiveBundle(documentId);
      const bookId = bundle?.manifest.bookId || documentId;
      const access = await authorizer.getBookAccess(bookId, auth.token);
      assertBookReadAuthorized({ access, callerUserId: auth.userId });

      const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
      if (!q || q.length > 200) {
        return res.status(400).json({ error: "Search query 'q' (1-200 chars) is required.", code: "MISSING_QUERY" });
      }
      const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 60));
      const hits = await manager.searchDocument(documentId, q, limit, auth.token);
      return res.json({ query: q, total: hits.length, hits });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Search failed.", code: "PDF_ENGINE_ERROR" });
    }
  });

  /**
   * 6) POST /api/pdf/documents/:documentId/reprocess
   * Triggers a safe versioned reprocessing job (previous active version stays valid if failed/cancelled).
   */
  app.post("/api/pdf/documents/:documentId/reprocess", async (req: Request, res: Response) => {
    const startedAt = Date.now();
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }

    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId) {
      return res.status(401).json({
        error: auth.error || "Authentication required to reprocess document.",
        code: "UNAUTHORIZED",
      });
    }

    if (!checkRateLimit(`pdf_reprocess:${auth.userId}`, 15)) {
      return res.status(429).json({ error: "Too many reprocess requests.", code: "RATE_LIMITED" });
    }

    try {
      const documentId = sanitizeId(req.params.documentId, "documentId");
      const body = (req.body || {}) as {
        sourceUrl?: string;
        title?: string;
        author?: string;
        ocrLanguage?: string;
        wait?: boolean;
        maxPages?: number;
      };
      const existing = manager.getActiveBundle(documentId);
      const bookId = existing?.manifest.bookId || documentId;

      const access = await authorizer.getBookAccess(bookId, auth.token);
      assertBookMutationAuthorized({ access, callerUserId: auth.userId });

      const latestJob = await manager.fetchLatestJobForBook(bookId, auth.token);
      const sourceUrl =
        (typeof body.sourceUrl === "string" && body.sourceUrl.trim()) ||
        latestJob?.sourceUrl ||
        access.bookUrl ||
        "";

      if (!sourceUrl) {
        return res.status(400).json({
          error: "sourceUrl is required to reprocess this document.",
          code: "MISSING_SOURCE_URL",
        });
      }

      const result = await manager.enqueueProcess({
        bookId,
        sourceUrl,
        title: typeof body.title === "string" ? body.title.trim().slice(0, 220) : existing?.title,
        author: typeof body.author === "string" ? body.author.trim().slice(0, 180) : existing?.author,
        ocrLanguage:
          typeof body.ocrLanguage === "string"
            ? body.ocrLanguage.trim().slice(0, 32)
            : existing?.manifest.primaryLanguage,
        forceReprocess: true,
        maxPages: typeof body.maxPages === "number" ? body.maxPages : undefined,
        userId: auth.userId,
        userToken: auth.token,
        waitForCompletion: Boolean(body.wait),
      });

      const statusCode = result.job.status === "completed" ? 200 : 202;
      logPdfRequest(req, statusCode, startedAt, { bookId, jobId: result.job.jobId });
      return res.status(statusCode).json({
        job: result.job,
        manifest: result.manifest ?? null,
      });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        logPdfRequest(req, err.status, startedAt, { code: err.code });
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      logPdfRequest(req, 500, startedAt, { code: "PDF_ENGINE_ERROR" });
      return res.status(500).json({ error: "Failed to start reprocessing.", code: "PDF_ENGINE_ERROR" });
    }
  });

  /**
   * 7) GET /api/pdf/documents/:documentId/status
   * Lightweight readiness & quality summary endpoint used by BookReader on load.
   */
  app.get("/api/pdf/documents/:documentId/status", async (req: Request, res: Response) => {
    const auth = await resolveOptionalAuth(req);
    if (req.headers.authorization?.trim() && !auth.authenticated) {
      return res.status(401).json({ error: auth.error || "Unauthorized", code: "UNAUTHORIZED" });
    }

    if (!checkRateLimit(`pdf_status:${auth.userId || req.ip || "local"}`, 240)) {
      return res.status(429).json({ error: "Too many status requests.", code: "RATE_LIMITED" });
    }

    try {
      const documentId = sanitizeId(req.params.documentId, "documentId");
      const bundle = manager.getActiveBundle(documentId);
      const bookId = bundle?.manifest.bookId || documentId;
      const access = await authorizer.getBookAccess(bookId, auth.token);
      assertBookReadAuthorized({ access, callerUserId: auth.userId });

      const manifest = await manager.fetchActiveManifest(documentId, auth.token);
      const latestJob = await manager.fetchLatestJobForBook(manifest?.bookId || documentId, auth.token);

      if (!manifest && !latestJob) {
        return res.json({
          documentId,
          ready: false,
          status: "not_processed",
          version: 0,
          job: null,
        });
      }

      return res.json({
        documentId,
        ready: Boolean(manifest && manifest.status === "completed"),
        status: latestJob && latestJob.status !== "completed" ? latestJob.status : manifest?.status ?? "not_processed",
        version: manifest?.versionNumber ?? 0,
        sourceType: bundle?.sourceType ?? null,
        language: manifest?.primaryLanguage ?? null,
        totalPages: manifest?.totalPages ?? latestJob?.totalPages ?? 0,
        totalBlocks: manifest?.totalBlocks ?? 0,
        chapterCount: manifest?.chapters.length ?? 0,
        ocrUsed: bundle?.ocrUsed ?? false,
        qualityReport: manifest?.qualityReport ?? null,
        job: latestJob ?? null,
      });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Failed to load document status.", code: "PDF_ENGINE_ERROR" });
    }
  });

  /**
   * 8) GET /api/pdf/documents/:documentId/source-url
   * Generates short-lived signed URL for private Storage PDFs without duplicating original files.
   */
  app.get("/api/pdf/documents/:documentId/source-url", async (req: Request, res: Response) => {
    const auth = await resolveOptionalAuth(req);
    if (req.headers.authorization?.trim() && !auth.authenticated) {
      return res.status(401).json({ error: auth.error || "Unauthorized", code: "UNAUTHORIZED" });
    }

    if (!checkRateLimit(`pdf_src_url:${auth.userId || req.ip || "local"}`, 120)) {
      return res.status(429).json({ error: "Too many source URL requests.", code: "RATE_LIMITED" });
    }

    try {
      const documentId = sanitizeId(req.params.documentId, "documentId");
      const bundle = manager.getActiveBundle(documentId);
      const bookId = bundle?.manifest.bookId || documentId;
      const access = await authorizer.getBookAccess(bookId, auth.token);
      assertBookReadAuthorized({ access, callerUserId: auth.userId });

      const latestJob = await manager.fetchLatestJobForBook(bookId, auth.token);
      const rawUrl = access.bookUrl || latestJob?.sourceUrl || "";
      if (!rawUrl) {
        return res.status(404).json({ error: "Original PDF source not found.", code: "SOURCE_NOT_FOUND" });
      }

      const resolved = await manager.resolveAuthorizedSourceUrl({
        sourceUrl: rawUrl,
        expiresInSeconds: 900,
        userToken: parseOptionalAuthToken(req),
      });

      return res.json({
        bookId,
        url: resolved.url,
        signed: resolved.signed,
        expiresInSeconds: resolved.signed ? 900 : null,
      });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Failed to resolve PDF source URL.", code: "PDF_ENGINE_ERROR" });
    }
  });
}
