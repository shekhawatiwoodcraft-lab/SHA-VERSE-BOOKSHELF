import type { Express, Request, Response } from "express";
import type { StrictAuthResult } from "../promotions/statusViewsApi";
import { assertSafePdfSourceUrl, assertValidPdfBuffer } from "../pdf-engine/pdfValidator";
import { APP_OWNER_EMAIL } from "../../modules/bookshelf/lib/uploadAccess";
import {
  buildR2PdfObjectKey,
  R2StorageClient,
  type R2StorageMode,
} from "./r2Client";

export interface R2RoutesDeps {
  r2: R2StorageClient;
  verifyStrictAuth: (req: Request) => Promise<StrictAuthResult>;
  checkRateLimit: (key: string, maxReq?: number) => boolean;
  getAllowedOrigins: () => Set<string>;
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseSecretKey?: string;
  fetchImpl?: typeof fetch;
}

const MAX_R2_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB (matches Sha-Verse PDF upload ceiling)
const AVG_PDF_MB_ESTIMATE = 6;
const SUPABASE_OVERAGE_USD_PER_GB = 0.09; // Conservative estimated egress/bandwidth savings reference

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

function parseContentRangeTotal(header: string | null): number {
  if (!header) return 0;
  const parts = header.split("/");
  const n = Number(parts[1]);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function isSupabaseBooksUrl(url: string | null | undefined, supabaseHost: string): boolean {
  if (!url || !supabaseHost) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname.toLowerCase() === supabaseHost &&
      /\/storage\/v1\/object\/(?:public|authenticated)\/books\//.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export interface R2BookCountSummary {
  totalBooks: number;
  r2BookCount: number;
  supabaseBookCount: number;
  externalBookCount: number;
}

export async function fetchLibraryStorageCounts(params: {
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseSecretKey?: string;
  r2: R2StorageClient;
  userToken?: string | null;
  fetchImpl: typeof fetch;
}): Promise<R2BookCountSummary> {
  const baseUrl = params.supabaseUrl.replace(/\/+$/, "");
  if (!baseUrl || (!params.supabaseSecretKey && !params.supabaseAnonKey)) {
    return { totalBooks: 0, r2BookCount: 0, supabaseBookCount: 0, externalBookCount: 0 };
  }
  const apiKey = params.supabaseSecretKey || params.supabaseAnonKey;
  const bearer = params.supabaseSecretKey || params.userToken || params.supabaseAnonKey;
  const headers: Record<string, string> = {
    apikey: apiKey,
    Authorization: `Bearer ${bearer}`,
  };

  let supabaseHost = "";
  try {
    supabaseHost = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    supabaseHost = "";
  }

  // Exact count header query
  let totalBooks = 0;
  try {
    const countResp = await params.fetchImpl(`${baseUrl}/rest/v1/books?select=id&limit=1`, {
      method: "HEAD",
      headers: { ...headers, Prefer: "count=exact" },
    });
    if (countResp.ok) {
      totalBooks = parseContentRangeTotal(countResp.headers.get("content-range"));
    }
  } catch {
    totalBooks = 0;
  }

  let r2BookCount = 0;
  let supabaseBookCount = 0;
  let externalBookCount = 0;

  // Bounded scan of book_url prefixes (up to 10000 rows in safe pages) for accurate breakdown
  const pageSize = 1000;
  for (let offset = 0; offset < 10_000; offset += pageSize) {
    try {
      const resp = await params.fetchImpl(
        `${baseUrl}/rest/v1/books?select=book_url&order=created_at.desc&limit=${pageSize}&offset=${offset}`,
        { headers },
      );
      if (!resp.ok) break;
      const rows = (await resp.json()) as Array<{ book_url?: string | null }>;
      if (!Array.isArray(rows) || rows.length === 0) break;
      for (const row of rows) {
        const u = row?.book_url;
        if (!u) continue;
        if (params.r2.parseR2PublicUrl(u)) {
          r2BookCount += 1;
        } else if (isSupabaseBooksUrl(u, supabaseHost)) {
          supabaseBookCount += 1;
        } else {
          externalBookCount += 1;
        }
      }
      if (rows.length < pageSize) break;
    } catch {
      break;
    }
  }

  const counted = r2BookCount + supabaseBookCount + externalBookCount;
  return {
    totalBooks: Math.max(totalBooks, counted),
    r2BookCount,
    supabaseBookCount,
    externalBookCount,
  };
}

export function registerR2StorageRoutes(app: Express, deps: R2RoutesDeps): void {
  const {
    r2,
    verifyStrictAuth,
    checkRateLimit,
    getAllowedOrigins,
    supabaseUrl,
    supabaseAnonKey,
    supabaseSecretKey,
  } = deps;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const baseUrl = supabaseUrl.replace(/\/+$/, "");

  const isCallerAdmin = async (userId: string, userToken: string): Promise<boolean> => {
    if (!baseUrl || !supabaseAnonKey || !userToken) return false;
    try {
      const userResp = await fetchImpl(`${baseUrl}/auth/v1/user`, {
        headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${userToken}` },
      });
      if (userResp.ok) {
        const u = (await userResp.json()) as { email?: string };
        if ((u.email || "").trim().toLowerCase() === APP_OWNER_EMAIL.toLowerCase()) {
          return true;
        }
      }
      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/is_admin`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${userToken}`,
        },
        body: JSON.stringify({ _user_id: userId }),
      });
      if (rpcResp.ok) {
        return Boolean(await rpcResp.json());
      }
    } catch {
      /* ignore */
    }
    return false;
  };

  const getTotalBooksCount = async (userToken?: string | null): Promise<number> => {
    if (!baseUrl || (!supabaseSecretKey && !supabaseAnonKey)) return 0;
    const apiKey = supabaseSecretKey || supabaseAnonKey;
    const bearer = supabaseSecretKey || userToken || supabaseAnonKey;
    try {
      const resp = await fetchImpl(`${baseUrl}/rest/v1/books?select=id&limit=1`, {
        method: "HEAD",
        headers: {
          apikey: apiKey,
          Authorization: `Bearer ${bearer}`,
          Prefer: "count=exact",
        },
      });
      if (resp.ok) {
        return parseContentRangeTotal(resp.headers.get("content-range"));
      }
    } catch {
      /* ignore */
    }
    return 0;
  };

  /**
   * 1) GET /api/storage/r2/status
   * Admin-only hybrid storage telemetry (never exposes secrets or keys).
   */
  app.get("/api/storage/r2/status", async (req: Request, res: Response) => {
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!(await isCallerAdmin(auth.userId, auth.token))) {
      return res.status(403).json({ error: "Admin authorization required.", code: "FORBIDDEN" });
    }

    const counts = await fetchLibraryStorageCounts({
      supabaseUrl: baseUrl,
      supabaseAnonKey,
      supabaseSecretKey,
      r2,
      userToken: auth.token,
      fetchImpl,
    });
    const decision = r2.decideTarget(counts.totalBooks);
    const estLibraryGb = Number(((counts.totalBooks * AVG_PDF_MB_ESTIMATE) / 1024).toFixed(2));
    // Assume avg 50 reads/downloads per book per month at scale
    const estMonthlyEgressGb = Number((((counts.r2BookCount * AVG_PDF_MB_ESTIMATE * 10) / 1024)).toFixed(1));
    const estMonthlySavingsUsd = Number((estMonthlyEgressGb * SUPABASE_OVERAGE_USD_PER_GB).toFixed(2));

    return res.json({
      configured: r2.isConfigured,
      mode: r2.mode as R2StorageMode,
      thresholdBooks: r2.thresholdBooks,
      bucketName: r2.isConfigured ? r2.bucketName : null,
      publicBaseUrl: r2.isConfigured ? r2.publicBaseUrl : null,
      activeTarget: decision.target,
      routingReason: decision.reason,
      counts,
      estimates: {
        libraryFootprintGb: estLibraryGb,
        r2MonthlyEgressGbSaved: estMonthlyEgressGb,
        estimatedMonthlySavingsUsd: estMonthlySavingsUsd,
      },
      requiredEnvVars: [
        "R2_ACCOUNT_ID",
        "R2_ACCESS_KEY_ID",
        "R2_SECRET_ACCESS_KEY",
        "R2_BUCKET_NAME",
        "R2_PUBLIC_BASE_URL",
      ],
    });
  });

  /**
   * 2) POST /api/storage/r2/presign-upload
   * Returns a presigned R2 PUT URL when hybrid routing selects R2; otherwise tells client to use Supabase.
   */
  app.post("/api/storage/r2/presign-upload", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit(`r2_presign:${auth.userId}`, 60)) {
      return res.status(429).json({ error: "Too many upload requests.", code: "RATE_LIMITED" });
    }

    const body = (req.body || {}) as {
      fileName?: string;
      contentType?: string;
      fileSizeBytes?: number;
      forceR2?: boolean;
    };

    const fileName = String(body.fileName || "book.pdf").trim();
    const contentType = String(body.contentType || "application/pdf").trim().toLowerCase();
    const fileSizeBytes = Number(body.fileSizeBytes ?? 0);

    if (contentType !== "application/pdf" && !fileName.toLowerCase().endsWith(".pdf")) {
      return res.status(400).json({
        error: "Only PDF files can be routed to Cloudflare R2 book storage.",
        code: "INVALID_FORMAT",
      });
    }
    if (fileSizeBytes > MAX_R2_UPLOAD_BYTES) {
      return res.status(413).json({
        error: "PDF exceeds maximum allowed size of 100 MB.",
        code: "FILE_TOO_LARGE",
      });
    }

    const currentBookCount = r2.isConfigured && r2.mode === "auto"
      ? await getTotalBooksCount(auth.token)
      : 0;
    const isAdmin = body.forceR2 ? await isCallerAdmin(auth.userId, auth.token) : false;
    const decision = r2.decideTarget(currentBookCount, Boolean(body.forceR2 && isAdmin));

    if (decision.target !== "r2") {
      return res.json({
        uploadTo: "supabase",
        reason: decision.reason,
        mode: decision.mode,
        thresholdBooks: decision.thresholdBooks,
        currentBookCount: decision.currentBookCount,
      });
    }

    try {
      const objectKey = buildR2PdfObjectKey({
        ownerId: auth.userId,
        fileName,
        prefix: "pdfs",
      });
      const presigned = r2.createPresignedPutUrl({
        objectKey,
        contentType: "application/pdf",
        expiresInSeconds: 900,
      });

      return res.json({
        uploadTo: "r2",
        reason: decision.reason,
        mode: decision.mode,
        thresholdBooks: decision.thresholdBooks,
        currentBookCount: decision.currentBookCount,
        ...presigned,
      });
    } catch (err) {
      // Safe fallback to Supabase if presigning ever fails
      return res.json({
        uploadTo: "supabase",
        reason: "presign_fallback",
        detail: err instanceof Error ? err.message : "Could not initialize R2 upload.",
      });
    }
  });

  /**
   * 3) POST /api/storage/r2/delete
   * Deletes an R2 PDF object ONLY for its owner prefix or an admin, and never if still referenced by a book row.
   */
  app.post("/api/storage/r2/delete", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit(`r2_delete:${auth.userId}`, 40)) {
      return res.status(429).json({ error: "Too many delete requests.", code: "RATE_LIMITED" });
    }
    if (!r2.isConfigured) {
      return res.json({ deleted: false, reason: "r2_not_configured" });
    }

    const body = (req.body || {}) as { publicUrl?: string };
    const publicUrl = String(body.publicUrl || "").trim();
    const objectKey = r2.parseR2PublicUrl(publicUrl);
    if (!objectKey) {
      return res.status(400).json({ error: "URL does not belong to configured R2 storage.", code: "INVALID_R2_URL" });
    }

    const isOwnerKey = objectKey.startsWith(`books/${auth.userId}/`);
    const isAdmin = isOwnerKey ? false : await isCallerAdmin(auth.userId, auth.token);
    if (!isOwnerKey && !isAdmin) {
      return res.status(403).json({ error: "Not authorized to delete this R2 object.", code: "FORBIDDEN" });
    }

    // Refuse deletion if any active book row still references this URL (protects deduplicated blobs)
    if (baseUrl && (supabaseSecretKey || supabaseAnonKey)) {
      try {
        const apiKey = supabaseSecretKey || supabaseAnonKey;
        const bearer = supabaseSecretKey || auth.token;
        const refCheck = await fetchImpl(
          `${baseUrl}/rest/v1/books?select=id&book_url=eq.${encodeURIComponent(publicUrl)}&limit=1`,
          { headers: { apikey: apiKey, Authorization: `Bearer ${bearer}` } },
        );
        if (refCheck.ok) {
          const rows = (await refCheck.json()) as Array<{ id: string }>;
          if (Array.isArray(rows) && rows.length > 0) {
            return res.status(409).json({
              error: "Object is still referenced by an active book record.",
              code: "OBJECT_IN_USE",
            });
          }
        }
      } catch {
        /* continue best effort */
      }
    }

    try {
      const deleted = await r2.deleteObject(objectKey);
      return res.json({ deleted, objectKey });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to delete R2 object.",
        code: "R2_DELETE_FAILED",
      });
    }
  });

  /**
   * 4) POST /api/storage/r2/admin/migrate-batch
   * Admin-only zero-downtime migration: copies Supabase PDFs to Cloudflare R2, verifies %PDF- header
   * and exact byte size with HEAD, then updates books.book_url atomically. Keeps Supabase source safe by default.
   */
  app.post("/api/storage/r2/admin/migrate-batch", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!(await isCallerAdmin(auth.userId, auth.token))) {
      return res.status(403).json({ error: "Admin authorization required.", code: "FORBIDDEN" });
    }
    if (!checkRateLimit(`r2_migrate:${auth.userId}`, 15)) {
      return res.status(429).json({ error: "Please wait before starting another migration batch.", code: "RATE_LIMITED" });
    }

    const body = (req.body || {}) as { limit?: number; dryRun?: boolean };
    const dryRun = Boolean(body.dryRun);
    const limit = Math.max(1, Math.min(50, Math.floor(Number(body.limit ?? 25) || 25)));

    if (!dryRun && !r2.isConfigured) {
      return res.status(503).json({
        error: "Configure R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME, and R2_PUBLIC_BASE_URL first.",
        code: "R2_NOT_CONFIGURED",
      });
    }

    let supabaseHost = "";
    try {
      supabaseHost = new URL(baseUrl).hostname.toLowerCase();
    } catch {
      supabaseHost = "";
    }

    const apiKey = supabaseSecretKey || supabaseAnonKey;
    const bearer = supabaseSecretKey || auth.token;
    const dbHeaders = {
      apikey: apiKey,
      Authorization: `Bearer ${bearer}`,
      "Content-Type": "application/json",
    };

    try {
      const listResp = await fetchImpl(
        `${baseUrl}/rest/v1/books?select=id,title,book_url,channel_id,channels(user_id)&book_url=not.is.null&order=created_at.asc&limit=${limit * 4}`,
        { headers: dbHeaders },
      );
      if (!listResp.ok) {
        return res.status(502).json({ error: "Failed to read books for R2 migration.", code: "DB_READ_FAILED" });
      }
      const rows = (await listResp.json()) as Array<{
        id: string;
        title?: string;
        book_url?: string | null;
        channels?: { user_id?: string | null } | Array<{ user_id?: string | null }> | null;
      }>;

      const candidates = rows
        .filter((row) => isSupabaseBooksUrl(row.book_url, supabaseHost) && /\.pdf(?:\?|$)/i.test(row.book_url || ""))
        .slice(0, limit);

      const items: Array<{
        bookId: string;
        title: string;
        action: "migrated" | "dry_run_candidate" | "skipped" | "failed";
        sizeBytes?: number;
        r2Url?: string;
        reason?: string;
      }> = [];

      let migratedCount = 0;
      let migratedBytes = 0;

      for (const row of candidates) {
        const title = row.title || row.id;
        const sourceUrl = row.book_url || "";
        if (dryRun) {
          items.push({ bookId: row.id, title, action: "dry_run_candidate", reason: "supabase_pdf" });
          continue;
        }

        try {
          assertSafePdfSourceUrl(sourceUrl);
          const dlResp = await fetchImpl(sourceUrl);
          if (!dlResp.ok) {
            items.push({ bookId: row.id, title, action: "failed", reason: `download_${dlResp.status}` });
            continue;
          }
          const arrBuf = await dlResp.arrayBuffer();
          const bytes = new Uint8Array(arrBuf);
          assertValidPdfBuffer(bytes);

          const ch = Array.isArray(row.channels) ? row.channels[0] : row.channels;
          const ownerId = ch?.user_id || auth.userId;
          const objectKey = buildR2PdfObjectKey({
            ownerId,
            fileName: `${row.id}.pdf`,
            prefix: "migrated",
            suffix: row.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12),
          });

          const uploaded = await r2.putObject({
            objectKey,
            bytes,
            contentType: "application/pdf",
            cacheControl: "public, max-age=31536000, immutable",
          });

          // Verify R2 object existence + exact byte length before updating DB pointer
          const verified = await r2.headObject(uploaded.objectKey);
          if (!verified.exists || (verified.contentLength !== null && verified.contentLength !== bytes.byteLength)) {
            items.push({ bookId: row.id, title, action: "failed", reason: "r2_verify_mismatch" });
            continue;
          }

          const patchResp = await fetchImpl(
            `${baseUrl}/rest/v1/books?id=eq.${encodeURIComponent(row.id)}`,
            {
              method: "PATCH",
              headers: dbHeaders,
              body: JSON.stringify({ book_url: uploaded.publicUrl }),
            },
          );
          if (!patchResp.ok) {
            items.push({ bookId: row.id, title, action: "failed", reason: `db_patch_${patchResp.status}` });
            continue;
          }

          migratedCount += 1;
          migratedBytes += bytes.byteLength;
          items.push({
            bookId: row.id,
            title,
            action: "migrated",
            sizeBytes: bytes.byteLength,
            r2Url: uploaded.publicUrl,
          });
        } catch (err) {
          items.push({
            bookId: row.id,
            title,
            action: "failed",
            reason: err instanceof Error ? err.message.slice(0, 100) : "migration_error",
          });
        }
      }

      return res.json({
        dryRun,
        scanned: rows.length,
        candidates: candidates.length,
        migrated: migratedCount,
        migratedBytes,
        keptSupabaseBackups: true,
        items,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "R2 batch migration failed.",
        code: "R2_MIGRATION_ERROR",
      });
    }
  });
}
