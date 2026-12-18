import type { Express, Request, Response } from "express";
import type { StrictAuthResult } from "../promotions/statusViewsApi";
import { resolveCorsOrigin } from "../ai/apiBase";

export interface AccountDeletionRouteDeps {
  verifyStrictAuth: (req: Request) => Promise<StrictAuthResult>;
  checkRateLimit: (key: string, maxReq?: number) => boolean;
  getAllowedOrigins: () => Set<string>;
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseSecretKey: string;
  fetchImpl?: typeof fetch;
}

const STORAGE_BUCKETS = ["avatars", "books"] as const;

export async function cleanupUserStorageWithAdminKey(params: {
  supabaseUrl: string;
  serviceKey: string;
  userId: string;
  fetchImpl: typeof fetch;
}): Promise<void> {
  const { supabaseUrl, serviceKey, userId, fetchImpl } = params;
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json",
  };

  for (const bucket of STORAGE_BUCKETS) {
    try {
      const listRes = await fetchImpl(`${supabaseUrl}/storage/v1/object/list/${bucket}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ prefix: userId, limit: 1000 }),
      });
      if (!listRes.ok) continue;
      const top = (await listRes.json()) as Array<{ name?: string; id?: string | null }>;
      const paths: string[] = [];

      for (const entry of top || []) {
        if (!entry?.name) continue;
        if (entry.id === null) {
          const nestedRes = await fetchImpl(`${supabaseUrl}/storage/v1/object/list/${bucket}`, {
            method: "POST",
            headers,
            body: JSON.stringify({ prefix: `${userId}/${entry.name}`, limit: 1000 }),
          });
          if (nestedRes.ok) {
            const nested = (await nestedRes.json()) as Array<{ name?: string; id?: string | null }>;
            for (const f of nested || []) {
              if (f?.name && f.id !== null) {
                paths.push(`${userId}/${entry.name}/${f.name}`);
              }
            }
          }
        } else {
          paths.push(`${userId}/${entry.name}`);
        }
      }

      if (paths.length > 0) {
        await fetchImpl(`${supabaseUrl}/storage/v1/object/${bucket}`, {
          method: "DELETE",
          headers,
          body: JSON.stringify({ prefixes: paths }),
        });
      }
    } catch {
      // Best-effort storage cleanup
    }
  }
}

export async function cleanupUserTablesWithAdminKey(params: {
  supabaseUrl: string;
  serviceKey: string;
  userId: string;
  fetchImpl: typeof fetch;
}): Promise<void> {
  const { supabaseUrl, serviceKey, userId, fetchImpl } = params;
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json",
  };

  const rpcRes = await fetchImpl(`${supabaseUrl}/rest/v1/rpc/delete_user_account`, {
    method: "POST",
    headers,
    body: JSON.stringify({ p_user_id: userId }),
  });

  if (rpcRes.ok) {
    return;
  }

  // Fallback admin table-by-table cleanup when remote SQL RPC fails (e.g., stale FK or missing community table).
  const safeDelete = async (pathAndQuery: string) => {
    try {
      await fetchImpl(`${supabaseUrl}/rest/v1/${pathAndQuery}`, {
        method: "DELETE",
        headers,
      });
    } catch {
      // Continue deleting remaining records
    }
  };

  const safeNullify = async (pathAndQuery: string, patch: Record<string, null>) => {
    try {
      await fetchImpl(`${supabaseUrl}/rest/v1/${pathAndQuery}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify(patch),
      });
    } catch {
      // Ignore missing optional tables
    }
  };

  const eqUid = encodeURIComponent(userId);
  await Promise.all([
    safeNullify(`book_deletion_requests?reviewed_by=eq.${eqUid}`, { reviewed_by: null }),
    safeNullify(`book_reports?reviewed_by=eq.${eqUid}`, { reviewed_by: null }),
    safeNullify(`channels?approved_by=eq.${eqUid}`, { approved_by: null }),
  ]);

  // Fetch user's channels first so their books and analytics are cleared cleanly
  try {
    const chRes = await fetchImpl(
      `${supabaseUrl}/rest/v1/channels?user_id=eq.${eqUid}&select=id`,
      { headers },
    );
    if (chRes.ok) {
      const channels = (await chRes.json()) as Array<{ id?: string }>;
      for (const ch of channels || []) {
        if (!ch?.id) continue;
        const eqCh = encodeURIComponent(ch.id);
        await safeDelete(`book_analytics_events?channel_id=eq.${eqCh}`);
        await safeDelete(`book_reading_sessions?channel_id=eq.${eqCh}`);
        await safeDelete(`channel_subscription_events?channel_id=eq.${eqCh}`);
        await safeDelete(`channel_analytics?channel_id=eq.${eqCh}`);
        await safeDelete(`books?channel_id=eq.${eqCh}`);
      }
    }
  } catch {
    // Ignore
  }

  await Promise.all([
    safeDelete(`user_sessions?user_id=eq.${eqUid}`),
    safeDelete(`saved_books?user_id=eq.${eqUid}`),
    safeDelete(`likes?user_id=eq.${eqUid}`),
    safeDelete(`comment_likes?user_id=eq.${eqUid}`),
    safeDelete(`book_comments?user_id=eq.${eqUid}`),
    safeDelete(`subscriptions?user_id=eq.${eqUid}`),
    safeDelete(`book_reading_progress?user_id=eq.${eqUid}`),
    safeDelete(`reader_bookmarks?user_id=eq.${eqUid}`),
    safeDelete(`book_notes?user_id=eq.${eqUid}`),
    safeDelete(`book_loans?user_id=eq.${eqUid}`),
    safeDelete(`reading_goals?user_id=eq.${eqUid}`),
    safeDelete(`shelves?user_id=eq.${eqUid}`),
    safeDelete(`notifications?user_id=eq.${eqUid}`),
    safeDelete(`bookshelf_header_ads?owner_id=eq.${eqUid}`),
    safeDelete(`book_translations?user_id=eq.${eqUid}`),
    safeDelete(`audiobook_jobs?user_id=eq.${eqUid}`),
    safeDelete(`audiobook_segments?user_id=eq.${eqUid}`),
    safeDelete(`listening_progress?user_id=eq.${eqUid}`),
    safeDelete(`user_voice_preferences?user_id=eq.${eqUid}`),
    safeDelete(`user_ad_preferences?user_id=eq.${eqUid}`),
    safeDelete(`app_promotion_views?viewer_id=eq.${eqUid}`),
    safeDelete(`user_roles?user_id=eq.${eqUid}`),
  ]);

  await safeDelete(`channels?user_id=eq.${eqUid}`);
  await safeDelete(`profiles?id=eq.${eqUid}`);
}

export function registerAccountDeletionRoutes(app: Express, deps: AccountDeletionRouteDeps) {
  const fetchImpl = deps.fetchImpl ?? fetch;

  app.post("/api/account/delete", async (req: Request, res: Response) => {
    const requestOrigin = req.headers.origin;
    if (requestOrigin) {
      const allowedSet = deps.getAllowedOrigins();
      const allowed = resolveCorsOrigin(
        requestOrigin,
        process.env.APP_URL,
        Array.from(allowedSet).join(","),
      );
      if (!allowed) {
        return res.status(403).json({ ok: false, error: "Forbidden origin" });
      }
    }

    const auth = await deps.verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId) {
      return res.status(401).json({
        ok: false,
        error: auth.error || "Authentication is required to delete your account.",
      });
    }

    if (!deps.checkRateLimit(`account-delete:${auth.userId}`, 10)) {
      return res.status(429).json({
        ok: false,
        error: "Too many account deletion attempts. Please wait a moment.",
      });
    }

    const confirmation = String(req.body?.confirmation || "").trim().toUpperCase();
    if (confirmation !== "DELETE") {
      return res.status(400).json({
        ok: false,
        error: "Confirmation text 'DELETE' is required.",
      });
    }

    if (!deps.supabaseUrl || !deps.supabaseSecretKey) {
      return res.status(501).json({
        ok: false,
        code: "ADMIN_KEY_NOT_CONFIGURED",
        error: "Server-side admin deletion is not configured on this instance.",
      });
    }

    try {
      await cleanupUserStorageWithAdminKey({
        supabaseUrl: deps.supabaseUrl,
        serviceKey: deps.supabaseSecretKey,
        userId: auth.userId,
        fetchImpl,
      });

      await cleanupUserTablesWithAdminKey({
        supabaseUrl: deps.supabaseUrl,
        serviceKey: deps.supabaseSecretKey,
        userId: auth.userId,
        fetchImpl,
      });

      const authDeleteRes = await fetchImpl(
        `${deps.supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(auth.userId)}`,
        {
          method: "DELETE",
          headers: {
            apikey: deps.supabaseSecretKey,
            Authorization: `Bearer ${deps.supabaseSecretKey}`,
          },
        },
      );

      if (!authDeleteRes.ok && authDeleteRes.status !== 404) {
        const bodyText = await authDeleteRes.text();
        return res.status(500).json({
          ok: false,
          error: `Unable to delete auth user (${authDeleteRes.status}): ${bodyText.slice(0, 180)}`,
        });
      }

      return res.json({ ok: true, method: "server_admin" });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "Failed to delete account.",
      });
    }
  });
}
