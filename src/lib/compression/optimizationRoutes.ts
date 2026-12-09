import type { Express, Request, Response } from "express";
import type { StrictAuthResult } from "../promotions/statusViewsApi";
import {
  assertBookMutationAuthorized,
  assertBookReadAuthorized,
  createSupabaseBookAuthorizer,
  type PdfAccessAuthorizer,
} from "../pdf-engine/authService";
import { PdfValidationError } from "../pdf-engine/pdfValidator";
import type { BookOptimizationManager } from "./optimizationManager";
import type { SupportedBookFormat } from "./types";

export interface CompressionRoutesDeps {
  manager: BookOptimizationManager;
  verifyStrictAuth: (req: Request) => Promise<StrictAuthResult>;
  checkRateLimit: (key: string, maxReq?: number) => boolean;
  getAllowedOrigins: () => Set<string>;
  authorizer?: PdfAccessAuthorizer;
}

const ADMIN_OWNER_EMAIL = "shashaaiteam@gmail.com";

function isSameOriginMutationAllowed(req: Request, allowedOrigins: Set<string>): boolean {
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.trim()) {
    return allowedOrigins.has(origin.trim());
  }
  const hasCustomHeader = req.headers["x-requested-with"] === "XMLHttpRequest";
  const hasBearer =
    typeof req.headers.authorization === "string" && req.headers.authorization.startsWith("Bearer ");
  return hasCustomHeader || hasBearer || req.headers.origin === undefined;
}

function sanitizeBookId(raw: string | string[]): string {
  const val = Array.isArray(raw) ? raw[0] : raw;
  const clean = String(val || "").trim();
  if (!clean || clean.length > 140 || /[/\\]/.test(clean) || clean.includes("..") || /\0/.test(clean)) {
    throw new PdfValidationError("Invalid bookId format.", 400, "INVALID_ID");
  }
  return clean;
}

async function isCallerAdmin(userToken?: string | null): Promise<boolean> {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
  const anonKey =
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    "";
  if (!supabaseUrl || !anonKey || !userToken) return false;

  try {
    const userResp = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${userToken}` },
    });
    if (userResp.ok) {
      const userJson = (await userResp.json()) as { email?: string; id?: string };
      if ((userJson.email || "").trim().toLowerCase() === ADMIN_OWNER_EMAIL) {
        return true;
      }
      if (userJson.id) {
        const rpcResp = await fetch(`${supabaseUrl}/rest/v1/rpc/is_admin`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: anonKey,
            Authorization: `Bearer ${userToken}`,
          },
          body: JSON.stringify({ _user_id: userJson.id }),
        });
        if (rpcResp.ok) {
          const isAdm = (await rpcResp.json()) as boolean;
          if (isAdm) return true;
        }
      }
    }
  } catch {
    /* ignore */
  }
  return false;
}

export function registerCompressionRoutes(app: Express, deps: CompressionRoutesDeps): void {
  const { manager, verifyStrictAuth, checkRateLimit, getAllowedOrigins } = deps;
  const authorizer: PdfAccessAuthorizer =
    deps.authorizer ||
    createSupabaseBookAuthorizer({
      supabaseUrl: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL,
      supabaseAnonKey:
        process.env.SUPABASE_PUBLISHABLE_KEY ||
        process.env.SUPABASE_ANON_KEY ||
        process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      supabaseSecretKey: process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY,
    });

  /**
   * 1) GET /api/compression/health
   * Reports available compression engines (`gs`, `qpdf`, `sharp`, `pillow`, `jszip`, `redisBullMq`).
   */
  app.get("/api/compression/health", async (_req: Request, res: Response) => {
    const capabilities = await manager.getCapabilities();
    res.json({
      ok: true,
      service: "book-compression-pipeline",
      capabilities,
    });
  });

  /**
   * 2) POST /api/compression/books/:bookId/optimize
   * Non-blocking async enqueue: returns 202 immediately while compression runs in background.
   */
  app.post("/api/compression/books/:bookId/optimize", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }

    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit(`book_opt:${auth.userId}`, 60)) {
      return res.status(429).json({ error: "Too many optimization requests.", code: "RATE_LIMITED" });
    }

    try {
      const bookId = sanitizeBookId(req.params.bookId);
      const access = await authorizer.getBookAccess(bookId, auth.token);
      assertBookMutationAuthorized({ access, callerUserId: auth.userId });

      const body = (req.body || {}) as {
        tempObjectPath?: string;
        sourceUrl?: string;
        coverUrl?: string;
        fileName?: string;
        format?: SupportedBookFormat;
        wait?: boolean;
      };

      const sourceUrl =
        (typeof body.sourceUrl === "string" && body.sourceUrl.trim()) ||
        access.bookUrl ||
        undefined;
      const tempObjectPath =
        typeof body.tempObjectPath === "string" && body.tempObjectPath.trim()
          ? body.tempObjectPath.trim()
          : undefined;

      if (!tempObjectPath && !sourceUrl && !body.coverUrl) {
        return res.status(400).json({
          error: "tempObjectPath, sourceUrl, or coverUrl is required.",
          code: "MISSING_SOURCE",
        });
      }

      const job = await manager.enqueueOptimization({
        bookId,
        userId: auth.userId,
        userToken: auth.token,
        tempObjectPath,
        sourceUrl,
        coverUrl: typeof body.coverUrl === "string" ? body.coverUrl.trim() : undefined,
        fileName: typeof body.fileName === "string" ? body.fileName.trim() : undefined,
        formatHint: body.format,
        waitForCompletion: Boolean(body.wait),
      });

      const status = job.status === "COMPLETED" ? 200 : 202;
      return res.status(status).json({ job });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to queue book optimization.",
        code: "COMPRESSION_ENQUEUE_FAILED",
      });
    }
  });

  /**
   * 3) GET /api/compression/books/:bookId/status
   */
  app.get("/api/compression/books/:bookId/status", async (req: Request, res: Response) => {
    const auth = req.headers.authorization?.trim() ? await verifyStrictAuth(req) : { authenticated: false };
    if (req.headers.authorization?.trim() && !auth.authenticated) {
      return res.status(401).json({ error: "Unauthorized", code: "UNAUTHORIZED" });
    }

    try {
      const bookId = sanitizeBookId(req.params.bookId);
      const access = await authorizer.getBookAccess(bookId, auth.token);
      assertBookReadAuthorized({ access, callerUserId: auth.userId });
      const job = manager.getLatestJobForBook(bookId);
      return res.json({ bookId, job });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Failed to check optimization status." });
    }
  });

  /**
   * 4) GET /api/compression/admin/summary
   * Admin-only storage optimization telemetry & recent job table.
   */
  app.get("/api/compression/admin/summary", async (req: Request, res: Response) => {
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId) {
      return res.status(401).json({ error: "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!(await isCallerAdmin(auth.token))) {
      return res.status(403).json({ error: "Admin authorization required.", code: "FORBIDDEN" });
    }

    const [capabilities, stats] = await Promise.all([
      manager.getCapabilities(),
      manager.fetchSummaryStats(auth.token),
    ]);
    return res.json({ capabilities, stats });
  });

  /**
   * 5) POST /api/compression/admin/batch
   * Admin-only zero-downtime batch migration endpoint for legacy books/covers in storage.
   */
  app.post("/api/compression/admin/batch", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId) {
      return res.status(401).json({ error: "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!(await isCallerAdmin(auth.token))) {
      return res.status(403).json({ error: "Admin authorization required.", code: "FORBIDDEN" });
    }

    try {
      const body = (req.body || {}) as {
        limit?: number;
        dryRun?: boolean;
        booksOnly?: boolean;
        coversOnly?: boolean;
      };
      const report = await manager.triggerBatchOptimization(
        {
          limit: typeof body.limit === "number" ? body.limit : 25,
          dryRun: Boolean(body.dryRun),
          booksOnly: Boolean(body.booksOnly),
          coversOnly: Boolean(body.coversOnly),
        },
        auth.userId,
        auth.token,
      );
      return res.status(body.dryRun ? 200 : 202).json({ report });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Batch compression failed.",
        code: "BATCH_FAILED",
      });
    }
  });
}
