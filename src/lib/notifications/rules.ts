import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  type NotificationCategory,
  type NotificationPrefGroup,
  type NotificationPreferences,
  type NotificationPriority,
  type PushDispatchPayload,
} from "./types";

const DANGEROUS_SCHEME_RE = /^(?:javascript|data|vbscript|file|blob):/i;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Strictly validates an internal notification deep-link path.
 * Blocks open redirects (//evil.com, https://...), dangerous schemes, and control chars.
 */
export function sanitizeNotificationActionUrl(raw?: string | null): string {
  if (typeof raw !== "string") return "/bookshelf";
  const trimmed = raw.trim();
  if (!trimmed || hasControlChar(trimmed)) return "/bookshelf";
  if (DANGEROUS_SCHEME_RE.test(trimmed)) return "/bookshelf";
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return "/bookshelf";
  // Reject backslashes that some browsers normalize to protocol-relative URLs
  if (trimmed.includes("\\")) return "/bookshelf";
  if (trimmed.length > 512) return "/bookshelf";
  return trimmed;
}

/**
 * Maps a notification category to its user preference group.
 */
export function mapCategoryToPrefGroup(category?: string | null): NotificationPrefGroup {
  const normalized = String(category || "system").trim().toLowerCase();
  switch (normalized) {
    case "new_user":
      return "new_user";
    case "new_channel":
    case "subscribed_status":
      return "channel_updates";
    case "new_book":
    case "publication":
      return "new_books";
    case "new_subscriber":
    case "subscriber":
    case "milestone":
      return "new_subscribers";
    case "blue_tick":
    case "gold_tick":
    case "verification":
    case "admin_verification":
    case "subscription":
      return "verification_ticks";
    case "admin_status":
    case "logo_status":
      return "admin_statuses";
    case "announcement":
    case "admin_overdue":
    case "policy":
      return "admin_announcements";
    case "comment":
    case "reply":
      return "comments_replies";
    case "like":
      return "likes";
    case "goal":
    case "reading_reminder":
    case "reading":
    case "loan":
      return "reading_reminders";
    case "security":
    case "account":
    case "payment":
    case "refund":
      return "security_alerts";
    case "promotion":
      return "marketing";
    default:
      return "admin_announcements";
  }
}

/**
 * Resolves default delivery priority for a notification category.
 */
export function resolveNotificationPriority(category?: string | null): NotificationPriority {
  const normalized = String(category || "system").trim().toLowerCase();
  switch (normalized) {
    case "security":
    case "account":
    case "payment":
    case "refund":
      return "critical";
    case "admin_status":
    case "logo_status":
    case "announcement":
    case "policy":
    case "admin_verification":
    case "admin_overdue":
    case "blue_tick":
    case "gold_tick":
      return "high";
    case "like":
    case "goal":
    case "reading_reminder":
    case "reading":
    case "loan":
    case "promotion":
    case "new_user":
      return "low";
    default:
      return "normal";
  }
}

/**
 * Resolves the Android Notification Channel ID matching a notification category.
 */
export function resolveAndroidChannelId(category?: string | null): string {
  const normalized = String(category || "system").trim().toLowerCase();
  switch (normalized) {
    case "security":
    case "account":
    case "payment":
    case "refund":
    case "policy":
      return "security_alerts";
    case "admin_status":
    case "logo_status":
    case "announcement":
    case "admin_verification":
    case "admin_overdue":
      return "admin_statuses";
    case "new_book":
    case "publication":
    case "new_channel":
    case "subscribed_status":
    case "blue_tick":
    case "gold_tick":
    case "verification":
    case "subscription":
      return "books_and_channels";
    case "comment":
    case "reply":
    case "new_subscriber":
    case "subscriber":
    case "milestone":
    case "new_user":
      return "community_activity";
    case "goal":
    case "reading_reminder":
    case "reading":
    case "loan":
      return "reading_reminders";
    default:
      return "likes_routine";
  }
}

/**
 * Normalizes stored notification preferences JSON with safe defaults.
 */
export function normalizeNotificationPreferences(
  raw?: Partial<NotificationPreferences> | null,
): NotificationPreferences {
  const base = DEFAULT_NOTIFICATION_PREFERENCES;
  if (!raw || typeof raw !== "object") return { ...base };

  const normalizePair = (
    input: unknown,
    fallback: { push: boolean; inApp: boolean },
  ): { push: boolean; inApp: boolean } => {
    if (!input || typeof input !== "object") return { ...fallback };
    const rec = input as { push?: unknown; inApp?: unknown };
    return {
      push: typeof rec.push === "boolean" ? rec.push : fallback.push,
      inApp: typeof rec.inApp === "boolean" ? rec.inApp : fallback.inApp,
    };
  };

  const timeRe = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const start = typeof raw.quiet_hours_start === "string" && timeRe.test(raw.quiet_hours_start)
    ? raw.quiet_hours_start
    : base.quiet_hours_start;
  const end = typeof raw.quiet_hours_end === "string" && timeRe.test(raw.quiet_hours_end)
    ? raw.quiet_hours_end
    : base.quiet_hours_end;
  const tz = typeof raw.quiet_hours_timezone === "string" && raw.quiet_hours_timezone.trim()
    ? raw.quiet_hours_timezone.trim().slice(0, 64)
    : base.quiet_hours_timezone;

  return {
    new_user: normalizePair(raw.new_user, base.new_user),
    channel_updates: normalizePair(raw.channel_updates, base.channel_updates),
    new_books: normalizePair(raw.new_books, base.new_books),
    new_subscribers: normalizePair(raw.new_subscribers, base.new_subscribers),
    verification_ticks: normalizePair(raw.verification_ticks, base.verification_ticks),
    admin_announcements: normalizePair(raw.admin_announcements, base.admin_announcements),
    admin_statuses: normalizePair(raw.admin_statuses, base.admin_statuses),
    comments_replies: normalizePair(raw.comments_replies, base.comments_replies),
    likes: normalizePair(raw.likes, base.likes),
    reading_reminders: normalizePair(raw.reading_reminders, base.reading_reminders),
    security_alerts: normalizePair(raw.security_alerts, base.security_alerts),
    marketing: normalizePair(raw.marketing, base.marketing),
    hide_preview_on_lock_screen:
      typeof raw.hide_preview_on_lock_screen === "boolean"
        ? raw.hide_preview_on_lock_screen
        : base.hide_preview_on_lock_screen,
    quiet_hours_enabled:
      typeof raw.quiet_hours_enabled === "boolean"
        ? raw.quiet_hours_enabled
        : base.quiet_hours_enabled,
    quiet_hours_start: start,
    quiet_hours_end: end,
    quiet_hours_timezone: tz,
  };
}

/**
 * Checks whether a timestamp falls inside a user's quiet hours window.
 * Supports overnight windows (e.g., 22:30 -> 07:00).
 */
export function isWithinQuietHours(
  prefs: Pick<
    NotificationPreferences,
    "quiet_hours_enabled" | "quiet_hours_start" | "quiet_hours_end" | "quiet_hours_timezone"
  >,
  now: Date = new Date(),
): boolean {
  if (!prefs.quiet_hours_enabled) return false;
  const parseMinutes = (hhmm: string): number | null => {
    const m = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) return null;
    return h * 60 + min;
  };
  const startMin = parseMinutes(prefs.quiet_hours_start);
  const endMin = parseMinutes(prefs.quiet_hours_end);
  if (startMin === null || endMin === null || startMin === endMin) return false;

  let currentMin: number;
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: prefs.quiet_hours_timezone || "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(now);
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
    const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    currentMin = hour * 60 + minute;
  } catch {
    // Fallback to IST offset (+05:30)
    const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
    currentMin = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  }

  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  return currentMin >= startMin || currentMin < endMin;
}

/**
 * Decides whether a notification should be dispatched via push and/or in-app.
 * Critical security/payment alerts always bypass quiet hours.
 */
export function shouldDeliverNotification(params: {
  category: NotificationCategory | string;
  recipientUserId: string;
  actorUserId?: string | null;
  allowSelfNotify?: boolean;
  preferences?: NotificationPreferences | null;
  now?: Date;
}): {
  allowInApp: boolean;
  allowPush: boolean;
  reason?: string;
} {
  const { category, recipientUserId, actorUserId, allowSelfNotify = false, now = new Date() } = params;
  if (!allowSelfNotify && actorUserId && actorUserId === recipientUserId) {
    return { allowInApp: false, allowPush: false, reason: "self_action_suppressed" };
  }

  const prefs = normalizeNotificationPreferences(params.preferences);
  const group = mapCategoryToPrefGroup(category);
  const pair = prefs[group];
  const priority = resolveNotificationPriority(category);

  const allowInApp = Boolean(pair.inApp);
  if (!pair.push) {
    return { allowInApp, allowPush: false, reason: "push_disabled_by_preference" };
  }

  if (priority !== "critical" && isWithinQuietHours(prefs, now)) {
    return { allowInApp, allowPush: false, reason: "quiet_hours_active" };
  }

  return { allowInApp, allowPush: true };
}

/**
 * Builds deterministic smart-grouped notification titles & bodies to prevent spam
 * (e.g., 20 books uploaded to a channel -> 1 grouped notification).
 */
export function formatGroupedNotificationMessage(params: {
  category: NotificationCategory | string;
  count: number;
  channelName?: string | null;
  senderName?: string | null;
  fallbackTitle: string;
  fallbackMessage: string;
}): { title: string; message: string } {
  const count = Math.max(1, Math.floor(params.count || 1));
  if (count <= 1) {
    return {
      title: params.fallbackTitle,
      message: params.fallbackMessage,
    };
  }
  const channel = (params.channelName || "your channel").trim();
  const normalized = String(params.category || "").toLowerCase();

  switch (normalized) {
    case "new_subscriber":
    case "subscriber":
      return {
        title: `${count} new subscribers`,
        message: `${count} new subscribers subscribed to ${channel}.`,
      };
    case "new_book":
    case "publication":
      return {
        title: `${count} new books in ${channel}`,
        message: `${channel} uploaded ${count} new books. Tap to explore the latest titles.`,
      };
    case "like":
      return {
        title: `${count} new likes`,
        message: `${count} readers liked your book on ${channel}.`,
      };
    case "comment":
      return {
        title: `${count} new comments`,
        message: `${count} new comments were posted on your book.`,
      };
    case "reply":
      return {
        title: `${count} new replies`,
        message: `${count} new replies to your comment.`,
      };
    case "subscribed_status":
      return {
        title: `${count} new channel statuses`,
        message: `${channel} posted ${count} new status updates.`,
      };
    default:
      return {
        title: `${params.fallbackTitle} (${count})`,
        message: params.fallbackMessage,
      };
  }
}

/**
 * Builds a deterministic idempotency key for deduplicating notifications.
 */
export function buildNotificationEventKey(parts: {
  category: string;
  entityId: string;
  recipientId: string;
  suffix?: string;
}): string {
  const clean = (v: string) => v.trim().toLowerCase().replace(/[^a-z0-9:_-]/g, "_");
  const base = `${clean(parts.category)}:${clean(parts.entityId)}:${clean(parts.recipientId)}`;
  return parts.suffix ? `${base}:${clean(parts.suffix)}` : base;
}

/**
 * Builds a privacy-safe push payload for lock screens.
 * When `hidePreviewOnLockScreen` is enabled (or for critical private categories),
 * sensitive details are masked on the lock screen while full info stays inside the app.
 */
export function buildPushPayloadWithPrivacy(input: {
  notificationId: string;
  title: string;
  message: string;
  category: string;
  actionUrl?: string | null;
  icon?: string | null;
  imageUrl?: string | null;
  groupKey?: string | null;
  groupCount?: number;
  badgeCount?: number;
  createdAt?: string;
  hidePreviewOnLockScreen?: boolean;
}): PushDispatchPayload {
  const priority = resolveNotificationPriority(input.category);
  const safeUrl = sanitizeNotificationActionUrl(input.actionUrl);
  const isSensitive =
    priority === "critical" ||
    input.category === "comment" ||
    input.category === "reply" ||
    input.category === "new_subscriber";
  const shouldRedact = Boolean(input.hidePreviewOnLockScreen && isSensitive);

  const visibleTitle = shouldRedact ? "Sha-Verse: Bookshelf" : input.title.slice(0, 120);
  const visibleBody = shouldRedact
    ? "You have a new notification. Open the app to view it."
    : input.message.slice(0, 240);

  return {
    notificationId: input.notificationId,
    title: visibleTitle,
    body: visibleBody,
    category: input.category,
    priority,
    androidChannelId: resolveAndroidChannelId(input.category),
    actionUrl: safeUrl,
    icon: shouldRedact ? "/icons/icon-192x192.png" : input.icon || "/icons/icon-192x192.png",
    image: shouldRedact ? null : input.imageUrl || null,
    tag: input.groupKey || input.notificationId,
    renotify: Boolean(input.groupCount && input.groupCount > 1),
    badgeCount: typeof input.badgeCount === "number" ? Math.max(0, Math.min(999, input.badgeCount)) : undefined,
    privacyHidden: shouldRedact,
    createdAt: input.createdAt || new Date().toISOString(),
    data: {
      notificationId: input.notificationId,
      category: input.category,
      priority,
      actionUrl: safeUrl,
      androidChannelId: resolveAndroidChannelId(input.category),
    },
  };
}

/**
 * Exponential retry delay for transient push delivery failures (1m -> 5m -> 15m -> 1h -> 3h).
 */
export function computePushRetryDelayMs(attempt: number): number {
  const scheduleMs = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 3 * 60 * 60_000];
  const idx = Math.max(0, Math.min(scheduleMs.length - 1, Math.floor(attempt) - 1));
  return scheduleMs[idx];
}

/**
 * Detects whether a push provider error means the device token is permanently dead
 * and should be marked disabled/invalidated immediately.
 */
export function isPermanentInvalidTokenError(httpStatus: number, errorCode?: string | null): boolean {
  const code = String(errorCode || "").toUpperCase();
  if (httpStatus === 404 || httpStatus === 410) return true;
  return (
    code.includes("UNREGISTERED") ||
    code.includes("BADDEVICETOKEN") ||
    code.includes("DEVICETOKENNOTFORTOPIC") ||
    code.includes("INVALID_REGISTRATION") ||
    code.includes("NOTREGISTERED")
  );
}

/**
 * Human-readable relative time formatter for notification items.
 */
export function formatNotificationRelativeTime(iso: string, nowMs: number = Date.now()): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  try {
    return new Date(ts).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  } catch {
    return iso.slice(0, 10);
  }
}

/**
 * Resolves a safe post-login redirect target from query params (`?next=/bookshelf/book/...`).
 */
export function resolveSafePostLoginRedirect(search: string, fallback = "/"): string {
  try {
    const params = new URLSearchParams(search);
    const next = params.get("next");
    if (!next) return fallback;
    const safe = sanitizeNotificationActionUrl(next);
    if (safe === "/auth" || safe.startsWith("/auth?")) return fallback;
    return safe;
  } catch {
    return fallback;
  }
}

/**
 * Builds the login URL preserving an intended deep-link destination.
 */
export function buildAuthRedirectWithNext(pathname: string, search = "", hash = ""): string {
  const candidate = `${pathname}${search}${hash}`;
  const safe = sanitizeNotificationActionUrl(candidate);
  if (safe === "/bookshelf" || safe === "/" || safe.startsWith("/auth")) {
    return "/auth";
  }
  return `/auth?next=${encodeURIComponent(safe)}`;
}
