import type { Express, Request, Response } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { normalizeApiBaseUrl } from "../ai/apiBase";
import {
  buildPushPayloadWithPrivacy,
  computePushRetryDelayMs,
  isPermanentInvalidTokenError,
  normalizeNotificationPreferences,
  resolveNotificationPriority,
  sanitizeNotificationActionUrl,
  shouldDeliverNotification,
} from "./rules";
import {
  inspectPushChannelReadiness,
  readPushProviderEnv,
  sendFcmPush,
  sendWebPush,
} from "./pushProviders";
import { DEFAULT_NOTIFICATION_PREFERENCES, type NotificationPreferences, type RichNotificationRecord } from "./types";

export interface NotificationRouteDeps {
  verifyStrictAuth: (req: Request) => Promise<{ authenticated: boolean; userId?: string; token?: string; error?: string }>;
  checkRateLimit: (key: string, maxReq?: number) => boolean;
  getAllowedOrigins: () => Set<string>;
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseSecretKey: string;
}

const registerTokenSchema = z.object({
  token: z.string().min(10).max(4096),
  platform: z.enum(["android", "ios", "web", "pwa"]),
  deviceId: z.string().max(160).optional(),
  deviceLabel: z.string().max(160).optional(),
  appVersion: z.string().max(40).optional(),
  endpoint: z.string().url().max(2048).optional(),
  p256dh: z.string().max(512).optional(),
  authSecret: z.string().max(256).optional(),
  permissionState: z.enum(["granted", "denied", "default"]).optional(),
});

const prefPairSchema = z.object({
  push: z.boolean(),
  inApp: z.boolean(),
});

const preferencesSchema = z.object({
  new_user: prefPairSchema.optional(),
  channel_updates: prefPairSchema.optional(),
  new_books: prefPairSchema.optional(),
  new_subscribers: prefPairSchema.optional(),
  verification_ticks: prefPairSchema.optional(),
  admin_announcements: prefPairSchema.optional(),
  admin_statuses: prefPairSchema.optional(),
  comments_replies: prefPairSchema.optional(),
  likes: prefPairSchema.optional(),
  reading_reminders: prefPairSchema.optional(),
  security_alerts: prefPairSchema.optional(),
  marketing: prefPairSchema.optional(),
  hide_preview_on_lock_screen: z.boolean().optional(),
  quiet_hours_enabled: z.boolean().optional(),
  quiet_hours_start: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
  quiet_hours_end: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
  quiet_hours_timezone: z.string().min(1).max(64).optional(),
});

const announcementSchema = z.object({
  title: z.string().min(3).max(160),
  message: z.string().min(5).max(500),
  actionUrl: z.string().max(512).optional(),
  imageUrl: z.string().url().max(1024).optional().or(z.literal("")),
  priority: z.enum(["normal", "high", "critical"]).optional(),
  category: z.enum(["announcement", "admin_status", "policy", "promotion"]).optional(),
});

interface PushTokenRow {
  id: string;
  user_id: string;
  token: string;
  platform: "android" | "ios" | "web" | "pwa";
  device_id: string | null;
  endpoint: string | null;
  p256dh: string | null;
  auth_secret: string | null;
  failure_count?: number;
}

interface QueueRow {
  id: string;
  notification_id: string;
  user_id: string;
  attempts: number;
  max_attempts: number;
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function registerNotificationRoutes(app: Express, deps: NotificationRouteDeps): void {
  const { supabaseUrl, supabaseAnonKey, supabaseSecretKey, verifyStrictAuth, checkRateLimit, getAllowedOrigins } = deps;

  const setCors = (req: Request, res: Response) => {
    const rawOrigin = typeof req.headers.origin === "string" ? req.headers.origin.trim() : "";
    if (!rawOrigin) return;
    const allowed = getAllowedOrigins();
    const normalized = rawOrigin.startsWith("capacitor://") ? rawOrigin : normalizeApiBaseUrl(rawOrigin);
    if (normalized && allowed.has(normalized)) {
      res.setHeader("Access-Control-Allow-Origin", normalized);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization,x-push-webhook-secret");
    }
  };

  app.options(/^\/api\/notifications(?:\/.*)?$/, (req: Request, res: Response) => {
    setCors(req, res);
    res.status(204).end();
  });

  const serviceHeaders = () => ({
    "Content-Type": "application/json",
    apikey: supabaseSecretKey || supabaseAnonKey,
    Authorization: `Bearer ${supabaseSecretKey || supabaseAnonKey}`,
  });

  const userHeaders = (userToken: string) => ({
    "Content-Type": "application/json",
    apikey: supabaseAnonKey,
    Authorization: `Bearer ${userToken}`,
  });

  const isAdminCaller = async (userId: string, userToken: string): Promise<boolean> => {
    if (!supabaseUrl) return false;
    try {
      const resp = await fetch(`${supabaseUrl}/rest/v1/rpc/is_admin`, {
        method: "POST",
        headers: userHeaders(userToken),
        body: JSON.stringify({ _user_id: userId }),
      });
      if (!resp.ok) return false;
      const val = await resp.json();
      return val === true;
    } catch {
      return false;
    }
  };

  const fetchUserPreferences = async (userId: string, token?: string): Promise<NotificationPreferences> => {
    try {
      const headers = supabaseSecretKey ? serviceHeaders() : token ? userHeaders(token) : null;
      if (!headers || !supabaseUrl) return { ...DEFAULT_NOTIFICATION_PREFERENCES };
      const resp = await fetch(
        `${supabaseUrl}/rest/v1/notification_preferences?user_id=eq.${encodeURIComponent(userId)}&select=*&limit=1`,
        { headers },
      );
      if (!resp.ok) return { ...DEFAULT_NOTIFICATION_PREFERENCES };
      const rows = (await resp.json()) as Array<{
        preferences?: Partial<NotificationPreferences>;
        hide_preview_on_lock_screen?: boolean;
        quiet_hours_enabled?: boolean;
        quiet_hours_start?: string;
        quiet_hours_end?: string;
        quiet_hours_timezone?: string;
      }>;
      const row = rows[0];
      if (!row) return { ...DEFAULT_NOTIFICATION_PREFERENCES };
      return normalizeNotificationPreferences({
        ...(row.preferences || {}),
        hide_preview_on_lock_screen: row.hide_preview_on_lock_screen,
        quiet_hours_enabled: row.quiet_hours_enabled,
        quiet_hours_start: row.quiet_hours_start,
        quiet_hours_end: row.quiet_hours_end,
        quiet_hours_timezone: row.quiet_hours_timezone,
      });
    } catch {
      return { ...DEFAULT_NOTIFICATION_PREFERENCES };
    }
  };

  const dispatchToUserTokens = async (params: {
    userId: string;
    notification: RichNotificationRecord;
    tokens: PushTokenRow[];
    prefs: NotificationPreferences;
    badgeCount?: number;
  }) => {
    const env = readPushProviderEnv();
    const payload = buildPushPayloadWithPrivacy({
      notificationId: params.notification.id,
      title: params.notification.title,
      message: params.notification.message,
      category: params.notification.category,
      actionUrl: params.notification.action_url,
      icon: params.notification.sender_avatar_url || "/icons/icon-192x192.png",
      imageUrl: params.notification.image_url,
      groupKey: params.notification.group_key,
      groupCount: params.notification.group_count,
      badgeCount: params.badgeCount,
      createdAt: params.notification.created_at,
      hidePreviewOnLockScreen: params.prefs.hide_preview_on_lock_screen,
    });

    let sent = 0;
    let failed = 0;
    let skippedUnconfigured = 0;
    let deactivated = 0;
    const errors: string[] = [];

    for (const row of params.tokens) {
      let result;
      if (row.platform === "web" || row.platform === "pwa") {
        if (!row.endpoint || !row.p256dh || !row.auth_secret) {
          result = {
            ok: false,
            channel: "webpush" as const,
            httpStatus: 400,
            errorCode: "INCOMPLETE_WEBPUSH_SUB",
            errorDetail: "Missing endpoint, p256dh, or auth secret.",
            permanentInvalidToken: true,
          };
        } else {
          result = await sendWebPush(
            { endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth_secret },
            payload,
            env,
          );
        }
      } else {
        result = await sendFcmPush(row.token, payload, row.platform, env);
      }

      if (result.ok) sent += 1;
      else if (result.skippedUnconfigured) skippedUnconfigured += 1;
      else {
        failed += 1;
        if (result.errorCode) errors.push(result.errorCode);
      }

      // Log exact delivery outcome if service role is configured
      if (supabaseSecretKey && supabaseUrl && !params.notification.id.startsWith("test-")) {
        await fetch(`${supabaseUrl}/rest/v1/push_delivery_log`, {
          method: "POST",
          headers: serviceHeaders(),
          body: JSON.stringify({
            notification_id: params.notification.id,
            user_id: params.userId,
            device_id: row.device_id,
            token: row.token.slice(0, 64),
            channel: result.channel,
            status: result.ok ? "sent" : result.skippedUnconfigured ? "skipped_unconfigured" : "failed",
            http_status: result.httpStatus || null,
            provider_message_id: result.providerMessageId || null,
            error_code: result.errorCode || null,
            error_detail: result.errorDetail ? result.errorDetail.slice(0, 500) : null,
            delivered_at: result.ok ? new Date().toISOString() : null,
          }),
        }).catch(() => {});
      }

      if ((result.permanentInvalidToken || isPermanentInvalidTokenError(result.httpStatus, result.errorCode)) && supabaseSecretKey && supabaseUrl) {
        await fetch(`${supabaseUrl}/rest/v1/push_tokens?id=eq.${encodeURIComponent(row.id)}`, {
          method: "PATCH",
          headers: serviceHeaders(),
          body: JSON.stringify({
            enabled: false,
            invalidated_at: new Date().toISOString(),
            failure_count: (row.failure_count || 0) + 1,
          }),
        }).catch(() => {});
        deactivated += 1;
      }
    }

    return { sent, failed, skippedUnconfigured, deactivated, errors };
  };

  // Public safe push configuration (NO private keys exposed)
  app.get("/api/notifications/config", (req: Request, res: Response) => {
    setCors(req, res);
    const env = readPushProviderEnv();
    const readiness = inspectPushChannelReadiness(env);
    res.json({
      vapidPublicKey: readiness.webpush ? env.vapidPublicKey : null,
      channels: {
        fcm: readiness.fcm,
        apns: readiness.apns,
        webpush: readiness.webpush,
      },
      missingRequirements: readiness.missingRequirements,
    });
  });

  // Register or refresh a device push token (authenticated user only)
  app.post("/api/notifications/tokens", async (req: Request, res: Response) => {
    setCors(req, res);
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Sign in required." });
    }
    if (!checkRateLimit(`notif-token:${auth.userId}`, 30)) {
      return res.status(429).json({ error: "Too many token registration requests." });
    }

    const parsed = registerTokenSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid push token payload." });
    }

    const data = parsed.data;
    if ((data.platform === "web" || data.platform === "pwa") && (!data.endpoint || !data.p256dh || !data.authSecret)) {
      return res.status(400).json({ error: "Web Push subscriptions require endpoint, p256dh, and authSecret." });
    }

    try {
      const resp = await fetch(`${supabaseUrl}/rest/v1/push_tokens?on_conflict=user_id,token`, {
        method: "POST",
        headers: {
          ...userHeaders(auth.token),
          Prefer: "resolution=merge-duplicates,return=representation",
        },
        body: JSON.stringify({
          user_id: auth.userId,
          token: data.token,
          platform: data.platform,
          device_id: data.deviceId || null,
          device_label: data.deviceLabel || null,
          app_version: data.appVersion || null,
          endpoint: data.endpoint || null,
          p256dh: data.p256dh || null,
          auth_secret: data.authSecret || null,
          permission_state: data.permissionState || "granted",
          enabled: true,
          invalidated_at: null,
          failure_count: 0,
          last_seen_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }),
      });
      if (!resp.ok) {
        const text = await resp.text().catch(() => "");
        return res.status(502).json({ error: "Could not save device token.", detail: text.slice(0, 200) });
      }
      const rows = (await resp.json()) as Array<{ id: string }>;
      return res.json({ ok: true, id: rows[0]?.id || null });
    } catch {
      return res.status(500).json({ error: "Failed to register device push token." });
    }
  });

  // Remove/disable caller's own device token (logout / revoke)
  app.delete("/api/notifications/tokens/:tokenOrId", async (req: Request, res: Response) => {
    setCors(req, res);
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: "Sign in required." });
    }
    const target = decodeURIComponent(String(req.params.tokenOrId || "")).trim();
    if (!target || target.length > 4096) {
      return res.status(400).json({ error: "Invalid token identifier." });
    }
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target);
    const filter = isUuid
      ? `id=eq.${encodeURIComponent(target)}&user_id=eq.${encodeURIComponent(auth.userId)}`
      : `token=eq.${encodeURIComponent(target)}&user_id=eq.${encodeURIComponent(auth.userId)}`;

    await fetch(`${supabaseUrl}/rest/v1/push_tokens?${filter}`, {
      method: "DELETE",
      headers: userHeaders(auth.token),
    }).catch(() => {});

    return res.json({ ok: true });
  });

  // Get caller's notification preferences & active device count
  app.get("/api/notifications/preferences", async (req: Request, res: Response) => {
    setCors(req, res);
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: "Sign in required." });
    }
    const preferences = await fetchUserPreferences(auth.userId, auth.token);
    let deviceCount = 0;
    try {
      const resp = await fetch(
        `${supabaseUrl}/rest/v1/push_tokens?user_id=eq.${encodeURIComponent(auth.userId)}&enabled=eq.true&select=id,platform,device_label,last_seen_at`,
        { headers: userHeaders(auth.token) },
      );
      if (resp.ok) {
        const list = (await resp.json()) as Array<Record<string, unknown>>;
        deviceCount = list.length;
      }
    } catch {
      /* ignore */
    }
    res.json({ preferences, deviceCount });
  });

  // Save caller's notification preferences
  app.put("/api/notifications/preferences", async (req: Request, res: Response) => {
    setCors(req, res);
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: "Sign in required." });
    }
    const parsed = preferencesSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid notification preferences." });
    }

    const existing = await fetchUserPreferences(auth.userId, auth.token);
    const merged = normalizeNotificationPreferences({ ...existing, ...parsed.data });

    const resp = await fetch(`${supabaseUrl}/rest/v1/notification_preferences?on_conflict=user_id`, {
      method: "POST",
      headers: {
        ...userHeaders(auth.token),
        Prefer: "resolution=merge-duplicates,return=representation",
      },
      body: JSON.stringify({
        user_id: auth.userId,
        preferences: {
          new_user: merged.new_user,
          channel_updates: merged.channel_updates,
          new_books: merged.new_books,
          new_subscribers: merged.new_subscribers,
          verification_ticks: merged.verification_ticks,
          admin_announcements: merged.admin_announcements,
          admin_statuses: merged.admin_statuses,
          comments_replies: merged.comments_replies,
          likes: merged.likes,
          reading_reminders: merged.reading_reminders,
          security_alerts: merged.security_alerts,
          marketing: merged.marketing,
        },
        hide_preview_on_lock_screen: merged.hide_preview_on_lock_screen,
        quiet_hours_enabled: merged.quiet_hours_enabled,
        quiet_hours_start: merged.quiet_hours_start,
        quiet_hours_end: merged.quiet_hours_end,
        quiet_hours_timezone: merged.quiet_hours_timezone,
        updated_at: new Date().toISOString(),
      }),
    });

    if (!resp.ok) {
      const text = await resp.text().catch(() => "");
      return res.status(502).json({ error: "Could not save preferences.", detail: text.slice(0, 200) });
    }

    return res.json({ ok: true, preferences: merged });
  });

  // Honest test notification to the caller's own registered devices
  app.post("/api/notifications/test", async (req: Request, res: Response) => {
    setCors(req, res);
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: "Sign in required." });
    }
    if (!checkRateLimit(`notif-test:${auth.userId}`, 5)) {
      return res.status(429).json({ error: "Please wait before sending another test notification." });
    }

    const readiness = inspectPushChannelReadiness();
    const tokensResp = await fetch(
      `${supabaseUrl}/rest/v1/push_tokens?user_id=eq.${encodeURIComponent(auth.userId)}&enabled=eq.true&select=*`,
      { headers: userHeaders(auth.token) },
    );
    const tokens = tokensResp.ok ? ((await tokensResp.json()) as PushTokenRow[]) : [];

    if (tokens.length === 0) {
      return res.status(200).json({
        delivered: false,
        status: "no_devices",
        message: "No registered push devices found for this account yet. Enable Push Notifications on this device first.",
        channels: { fcm: readiness.fcm, apns: readiness.apns, webpush: readiness.webpush },
        missingRequirements: readiness.missingRequirements,
      });
    }

    const prefs = await fetchUserPreferences(auth.userId, auth.token);
    const outcome = await dispatchToUserTokens({
      userId: auth.userId,
      tokens,
      prefs,
      notification: {
        id: `test-${Date.now()}`,
        user_id: auth.userId,
        title: "Sha-Verse Test Notification",
        message: "Real-time push notifications are working on this device.",
        category: "announcement",
        priority: "high",
        is_read: false,
        action_url: "/settings?section=notifications",
        created_at: new Date().toISOString(),
      },
    });

    const delivered = outcome.sent > 0;
    return res.json({
      delivered,
      status: delivered
        ? "sent"
        : outcome.skippedUnconfigured > 0
          ? "not_configured"
          : "failed",
      message: delivered
        ? `Sent to ${outcome.sent} device(s).`
        : outcome.skippedUnconfigured > 0
          ? "Push provider credentials are not configured on the server yet. Configure VAPID/FCM/APNs keys to enable real delivery."
          : `Delivery failed (${outcome.errors.join(", ") || "unknown error"}).`,
      ...outcome,
      missingRequirements: readiness.missingRequirements,
    });
  });

  // Queue worker endpoint (Admin OR PUSH_WEBHOOK_SECRET)
  app.post("/api/notifications/dispatch", async (req: Request, res: Response) => {
    setCors(req, res);
    const webhookSecret = (process.env.PUSH_WEBHOOK_SECRET || "").trim();
    const headerSecret = String(req.headers["x-push-webhook-secret"] || "");
    const secretAuthorized = Boolean(webhookSecret && headerSecret && safeEqual(webhookSecret, headerSecret));

    if (!secretAuthorized) {
      const auth = await verifyStrictAuth(req);
      if (!auth.authenticated || !auth.userId || !auth.token) {
        return res.status(401).json({ error: "Unauthorized." });
      }
      const admin = await isAdminCaller(auth.userId, auth.token);
      if (!admin) return res.status(403).json({ error: "Admin access required." });
    }

    if (!supabaseSecretKey || !supabaseUrl) {
      return res.status(503).json({
        ok: false,
        error: "SUPABASE_SECRET_KEY is required on the server to process the push delivery queue.",
      });
    }

    const readiness = inspectPushChannelReadiness();
    const qResp = await fetch(
      `${supabaseUrl}/rest/v1/notification_queue?status=in.(queued,retrying)&next_attempt_at=lte.${encodeURIComponent(new Date().toISOString())}&order=created_at.asc&limit=50`,
      { headers: serviceHeaders() },
    );
    if (!qResp.ok) {
      return res.status(502).json({ error: "Could not read notification queue." });
    }
    const jobs = (await qResp.json()) as QueueRow[];
    let processed = 0;
    let sentTotal = 0;
    let skippedTotal = 0;
    let retriedTotal = 0;

    for (const job of jobs) {
      processed += 1;
      const nResp = await fetch(
        `${supabaseUrl}/rest/v1/notifications?id=eq.${encodeURIComponent(job.notification_id)}&select=*&limit=1`,
        { headers: serviceHeaders() },
      );
      const notif = nResp.ok ? (((await nResp.json()) as RichNotificationRecord[])[0] ?? null) : null;
      if (!notif) {
        await fetch(`${supabaseUrl}/rest/v1/notification_queue?id=eq.${encodeURIComponent(job.id)}`, {
          method: "PATCH",
          headers: serviceHeaders(),
          body: JSON.stringify({ status: "skipped", last_error: "notification_deleted", updated_at: new Date().toISOString() }),
        }).catch(() => {});
        skippedTotal += 1;
        continue;
      }

      const prefs = await fetchUserPreferences(job.user_id);
      const decision = shouldDeliverNotification({
        category: notif.category,
        recipientUserId: job.user_id,
        actorUserId: notif.sender_id,
        allowSelfNotify: true,
        preferences: prefs,
      });

      if (!decision.allowPush) {
        await fetch(`${supabaseUrl}/rest/v1/notification_queue?id=eq.${encodeURIComponent(job.id)}`, {
          method: "PATCH",
          headers: serviceHeaders(),
          body: JSON.stringify({ status: "skipped", last_error: decision.reason || "suppressed", updated_at: new Date().toISOString() }),
        }).catch(() => {});
        skippedTotal += 1;
        continue;
      }

      const tResp = await fetch(
        `${supabaseUrl}/rest/v1/push_tokens?user_id=eq.${encodeURIComponent(job.user_id)}&enabled=eq.true&select=*`,
        { headers: serviceHeaders() },
      );
      const tokens = tResp.ok ? ((await tResp.json()) as PushTokenRow[]) : [];
      if (tokens.length === 0) {
        await fetch(`${supabaseUrl}/rest/v1/notification_queue?id=eq.${encodeURIComponent(job.id)}`, {
          method: "PATCH",
          headers: serviceHeaders(),
          body: JSON.stringify({ status: "skipped", last_error: "no_active_devices", updated_at: new Date().toISOString() }),
        }).catch(() => {});
        skippedTotal += 1;
        continue;
      }

      const outcome = await dispatchToUserTokens({ userId: job.user_id, notification: notif, tokens, prefs });
      const nextAttempts = job.attempts + 1;
      let nextStatus: "sent" | "retrying" | "failed" | "skipped" = "sent";
      let nextAttemptAt: string | undefined;

      if (outcome.sent > 0) {
        nextStatus = "sent";
        sentTotal += 1;
      } else if (outcome.skippedUnconfigured > 0 && outcome.failed === 0) {
        nextStatus = "skipped";
        skippedTotal += 1;
      } else if (nextAttempts < job.max_attempts) {
        nextStatus = "retrying";
        nextAttemptAt = new Date(Date.now() + computePushRetryDelayMs(nextAttempts)).toISOString();
        retriedTotal += 1;
      } else {
        nextStatus = "failed";
      }

      await fetch(`${supabaseUrl}/rest/v1/notification_queue?id=eq.${encodeURIComponent(job.id)}`, {
        method: "PATCH",
        headers: serviceHeaders(),
        body: JSON.stringify({
          status: nextStatus,
          attempts: nextAttempts,
          ...(nextAttemptAt ? { next_attempt_at: nextAttemptAt } : {}),
          last_error: outcome.errors.join(",") || (nextStatus === "skipped" ? "provider_unconfigured" : null),
          updated_at: new Date().toISOString(),
        }),
      }).catch(() => {});
    }

    return res.json({
      ok: true,
      processed,
      sent: sentTotal,
      retried: retriedTotal,
      skipped: skippedTotal,
      channels: { fcm: readiness.fcm, apns: readiness.apns, webpush: readiness.webpush },
    });
  });

  // Admin: diagnostics & readiness (never exposes secrets)
  app.get("/api/notifications/admin/health", async (req: Request, res: Response) => {
    setCors(req, res);
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: "Sign in required." });
    }
    if (!(await isAdminCaller(auth.userId, auth.token))) {
      return res.status(403).json({ error: "Admin access required." });
    }

    const readiness = inspectPushChannelReadiness();
    let queuedCount = 0;
    let failedCount = 0;
    let activeTokensCount = 0;

    if (supabaseSecretKey && supabaseUrl) {
      const countRows = async (path: string) => {
        const r = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
          headers: { ...serviceHeaders(), Prefer: "count=exact", Range: "0-0" },
        }).catch(() => null);
        if (!r || !r.ok) return 0;
        const range = r.headers.get("content-range") || "";
        const total = Number(range.split("/")[1]);
        return Number.isFinite(total) ? total : 0;
      };
      [queuedCount, failedCount, activeTokensCount] = await Promise.all([
        countRows("notification_queue?status=in.(queued,retrying)&select=id"),
        countRows("notification_queue?status=eq.failed&select=id"),
        countRows("push_tokens?enabled=eq.true&select=id"),
      ]);
    }

    res.json({
      channels: { fcm: readiness.fcm, apns: readiness.apns, webpush: readiness.webpush },
      supabaseSecretConfigured: Boolean(supabaseSecretKey),
      missingRequirements: readiness.missingRequirements,
      stats: { queuedCount, failedCount, activeTokensCount },
    });
  });

  // Admin: broadcast official announcement to all users
  app.post("/api/notifications/admin/announcement", async (req: Request, res: Response) => {
    setCors(req, res);
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: "Sign in required." });
    }
    if (!(await isAdminCaller(auth.userId, auth.token))) {
      return res.status(403).json({ error: "Only App Admin can broadcast announcements." });
    }

    const parsed = announcementSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid announcement payload." });
    }

    if (!supabaseSecretKey || !supabaseUrl) {
      return res.status(503).json({
        error: "SUPABASE_SECRET_KEY is required on the server to broadcast announcements safely.",
      });
    }

    const data = parsed.data;
    const safeUrl = sanitizeNotificationActionUrl(data.actionUrl || "/bookshelf");
    const category = data.category || "announcement";
    const priority = data.priority || resolveNotificationPriority(category);
    const eventBase = `admin_bc:${crypto.randomUUID()}`;

    const usersResp = await fetch(`${supabaseUrl}/rest/v1/profiles?select=user_id&limit=5000`, {
      headers: serviceHeaders(),
    });
    if (!usersResp.ok) {
      return res.status(502).json({ error: "Could not load recipient list." });
    }
    const recipients = (await usersResp.json()) as Array<{ user_id: string }>;

    let queued = 0;
    for (const r of recipients) {
      if (!r.user_id) continue;
      const rpcResp = await fetch(`${supabaseUrl}/rest/v1/rpc/enqueue_grouped_notification`, {
        method: "POST",
        headers: serviceHeaders(),
        body: JSON.stringify({
          p_user_id: r.user_id,
          p_title: data.title.trim(),
          p_message: data.message.trim(),
          p_category: category,
          p_action_url: safeUrl,
          p_priority: priority,
          p_sender_id: auth.userId,
          p_sender_name: "Sha-Verse Official",
          p_sender_avatar_url: "/icons/icon-192x192.png",
          p_channel_id: null,
          p_channel_name: "Sha-Verse: The Bookshelf",
          p_image_url: data.imageUrl || null,
          p_group_key: null,
          p_event_key: `${eventBase}:${r.user_id}`,
          p_metadata: { broadcast: true },
          p_group_window_minutes: 0,
          p_allow_self: true,
        }),
      }).catch(() => null);
      if (rpcResp?.ok) queued += 1;
    }

    return res.json({
      ok: true,
      queued,
      note: "Announcements have been queued in-app and in the push queue. Actual push delivery depends on configured FCM/APNs/VAPID credentials.",
    });
  });
}
