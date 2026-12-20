export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
export const SECONDS_PER_DAY = 24 * 60 * 60;

export const BLUE_DAILY_STATUS_SECONDS = 6 * 60 * 60; // 21,600 seconds (6 hours / IST day)
export const GOLD_DAILY_STATUS_SECONDS = 12 * 60 * 60; // 43,200 seconds (12 hours / IST day)

export const DAILY_STATUS_ALLOWANCE_SECONDS = {
  blue: BLUE_DAILY_STATUS_SECONDS,
  gold: GOLD_DAILY_STATUS_SECONDS,
} as const;

export const APP_LOGO_EXCLUSIVE_NOTICE =
  "Paid verification allows you to manage status only on your own Profile Icon and Channel Profile Icon. App Logo Status is exclusively controlled by the official App Admin.";

export type ProfileStatusMediaType = "image" | "video" | "text";

export type ProfileStatusLifecycleState = "active" | "expired" | "removed" | "moderated";

export const PROFILE_STATUS_BG_PRESETS = [
  { label: "Royal", value: "linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)" },
  { label: "Gold", value: "linear-gradient(135deg, #d97706 0%, #b45309 100%)" },
  { label: "Emerald", value: "linear-gradient(135deg, #059669 0%, #0d9488 100%)" },
  { label: "Sunset", value: "linear-gradient(135deg, #e11d48 0%, #f97316 100%)" },
  { label: "Slate", value: "linear-gradient(135deg, #1e293b 0%, #334155 100%)" },
] as const;

const ALLOWED_BG_VALUES = new Set<string>(PROFILE_STATUS_BG_PRESETS.map((p) => p.value));
const HEX_COLOR_RE = /^#[0-9a-f]{3,8}$/i;

/**
 * Returns the India Standard Time (Asia/Kolkata, UTC+05:30) calendar date string `YYYY-MM-DD`.
 * Never uses the device's local timezone.
 */
export function getIstDateKey(nowMs: number = Date.now()): string {
  const safeMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const ist = new Date(safeMs + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const day = String(ist.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Returns exact UTC epoch millisecond bounds `[startMs, endMs)` for an IST calendar day `YYYY-MM-DD`.
 */
export function getIstDayBoundsMs(dateKey: string): { startMs: number; endMs: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!match) {
    throw new Error(`Invalid IST date key: ${dateKey}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const istMidnightUtcMs = Date.UTC(year, month, day, 0, 0, 0, 0);
  const startMs = istMidnightUtcMs - IST_OFFSET_MS;
  return {
    startMs,
    endMs: startMs + SECONDS_PER_DAY * 1000,
  };
}

/**
 * Returns the ISO UTC timestamp of the next midnight in Asia/Kolkata (IST).
 */
export function getNextIstMidnightIso(nowMs: number = Date.now()): string {
  const dateKey = getIstDateKey(nowMs);
  const { endMs } = getIstDayBoundsMs(dateKey);
  return new Date(endMs).toISOString();
}

/**
 * Adds exactly 1 calendar month to an ISO UTC timestamp with month-end clamping.
 * Example:
 * - 2026-12-18 -> 2027-01-18
 * - 2027-01-31 -> 2027-02-28 (non-leap year)
 * - 2028-01-31 -> 2028-02-29 (leap year)
 */
export function addOneCalendarMonth(isoStart: string): string {
  const parsedMs = Date.parse(isoStart);
  if (!Number.isFinite(parsedMs)) {
    throw new Error("Invalid subscription start timestamp.");
  }
  const start = new Date(parsedMs);
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth();
  const day = start.getUTCDate();
  const hours = start.getUTCHours();
  const minutes = start.getUTCMinutes();
  const seconds = start.getUTCSeconds();
  const ms = start.getUTCMilliseconds();

  const targetMonthIndex = month + 1;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const targetMonth = targetMonthIndex % 12;

  // Last day of targetMonth in targetYear
  const maxDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDay);

  return new Date(
    Date.UTC(targetYear, targetMonth, clampedDay, hours, minutes, seconds, ms),
  ).toISOString();
}

/**
 * Returns daily status allowance in seconds for a plan tier.
 */
export function getDailyStatusAllowanceSeconds(
  tier?: string | null,
  isPermanentAdmin?: boolean,
): number {
  if (isPermanentAdmin) return GOLD_DAILY_STATUS_SECONDS;
  const normalized = String(tier || "").toLowerCase();
  if (normalized === "gold") return GOLD_DAILY_STATUS_SECONDS;
  if (normalized === "blue") return BLUE_DAILY_STATUS_SECONDS;
  return 0;
}

export interface CumulativeDailyUsageInput {
  usageDateIst: string;
  allowanceSeconds: number;
  usedSecondsBefore: number;
  activeStartedAtIso?: string | null;
  subscriptionExpiresAtIso?: string | null;
  isPermanentAdmin?: boolean;
  nowMs?: number;
}

export interface CumulativeDailyUsageResult {
  usageDateIst: string;
  allowanceSeconds: number;
  usedSeconds: number;
  remainingSeconds: number;
  elapsedSessionSeconds: number;
  isQuotaExhausted: boolean;
  isSubscriptionExpired: boolean;
  crossedMidnightIst: boolean;
  shouldCloseActiveStatus: boolean;
  closeReason: "quota_exhausted" | "midnight_reset" | "subscription_expired" | null;
  nextResetIso: string;
}

/**
 * Pure server-equivalent cumulative IST daily status usage accounting.
 * - Never resets when a user replaces, deletes, refreshes, logs out, or switches devices.
 * - Splits across midnight IST so previous day's accrual stops at 23:59:59.999 IST.
 * - Cuts off immediately when the monthly subscription expires.
 */
export function computeCumulativeDailyUsage(
  input: CumulativeDailyUsageInput,
): CumulativeDailyUsageResult {
  const nowMs = typeof input.nowMs === "number" ? input.nowMs : Date.now();
  const allowanceSeconds = Math.max(0, Math.floor(input.allowanceSeconds || 0));
  const usedBefore = Math.max(0, Math.min(allowanceSeconds, Math.floor(input.usedSecondsBefore || 0)));
  const todayIst = getIstDateKey(nowMs);
  const nextResetIso = getNextIstMidnightIso(nowMs);

  const subExpiryMs =
    !input.isPermanentAdmin && input.subscriptionExpiresAtIso
      ? Date.parse(input.subscriptionExpiresAtIso)
      : Number.POSITIVE_INFINITY;
  const isSubscriptionExpired =
    !input.isPermanentAdmin &&
    input.subscriptionExpiresAtIso != null &&
    (!Number.isFinite(subExpiryMs) || subExpiryMs <= nowMs);

  // If the stored usage row is from an older IST day, today's allowance is fresh (unless sub expired).
  if (input.usageDateIst < todayIst) {
    const activeStartMs = input.activeStartedAtIso ? Date.parse(input.activeStartedAtIso) : Number.NaN;
    const oldDayBounds = getIstDayBoundsMs(input.usageDateIst);
    let oldDayElapsed = 0;
    if (Number.isFinite(activeStartMs)) {
      const capEnd = Math.min(oldDayBounds.endMs, subExpiryMs, nowMs);
      if (capEnd > activeStartMs) {
        oldDayElapsed = Math.floor((capEnd - activeStartMs) / 1000);
      }
    }
    const prevDayUsed = Math.min(allowanceSeconds, usedBefore + Math.max(0, oldDayElapsed));
    return {
      usageDateIst: input.usageDateIst,
      allowanceSeconds,
      usedSeconds: prevDayUsed,
      remainingSeconds: isSubscriptionExpired ? 0 : allowanceSeconds,
      elapsedSessionSeconds: Math.max(0, oldDayElapsed),
      isQuotaExhausted: false,
      isSubscriptionExpired,
      crossedMidnightIst: true,
      shouldCloseActiveStatus: Boolean(input.activeStartedAtIso),
      closeReason: isSubscriptionExpired ? "subscription_expired" : input.activeStartedAtIso ? "midnight_reset" : null,
      nextResetIso,
    };
  }

  const dayBounds = getIstDayBoundsMs(input.usageDateIst);
  let elapsedSessionSeconds = 0;
  if (input.activeStartedAtIso) {
    const startMs = Date.parse(input.activeStartedAtIso);
    if (Number.isFinite(startMs)) {
      const effectiveStartMs = Math.max(startMs, dayBounds.startMs);
      const effectiveEndMs = Math.min(nowMs, dayBounds.endMs, subExpiryMs);
      if (effectiveEndMs > effectiveStartMs) {
        elapsedSessionSeconds = Math.floor((effectiveEndMs - effectiveStartMs) / 1000);
      }
    }
  }

  const usedSeconds = Math.min(allowanceSeconds, usedBefore + elapsedSessionSeconds);
  const remainingSeconds = Math.max(0, allowanceSeconds - usedSeconds);
  const isQuotaExhausted = allowanceSeconds > 0 && remainingSeconds <= 0;

  let shouldCloseActiveStatus = false;
  let closeReason: CumulativeDailyUsageResult["closeReason"] = null;
  if (input.activeStartedAtIso) {
    if (isSubscriptionExpired) {
      shouldCloseActiveStatus = true;
      closeReason = "subscription_expired";
    } else if (isQuotaExhausted) {
      shouldCloseActiveStatus = true;
      closeReason = "quota_exhausted";
    }
  }

  return {
    usageDateIst: input.usageDateIst,
    allowanceSeconds,
    usedSeconds,
    remainingSeconds,
    elapsedSessionSeconds,
    isQuotaExhausted,
    isSubscriptionExpired,
    crossedMidnightIst: false,
    shouldCloseActiveStatus,
    closeReason,
    nextResetIso,
  };
}

/**
 * Formats remaining daily status seconds into a clear human-readable label.
 */
export function formatRemainingQuota(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  if (safe <= 0) return "0m left (resets midnight IST)";
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${hours}h ${minutes}m left`;
  }
  if (minutes > 0) {
    return `${minutes}m ${secs}s left`;
  }
  return `${secs}s left`;
}

export function formatUsedQuota(usedSeconds: number, allowanceSeconds: number): string {
  const used = Math.max(0, Math.floor(usedSeconds || 0));
  const total = Math.max(0, Math.floor(allowanceSeconds || 0));
  const usedH = Math.floor(used / 3600);
  const usedM = Math.floor((used % 3600) / 60);
  const totalH = Math.round(total / 3600);
  if (usedH > 0) {
    return `${usedH}h ${usedM}m / ${totalH}h used today`;
  }
  return `${usedM}m / ${totalH}h used today`;
}

export function formatCountdownToIstMidnight(nowMs: number = Date.now()): string {
  const nextIso = getNextIstMidnightIso(nowMs);
  const diffMs = Math.max(0, Date.parse(nextIso) - nowMs);
  const hours = Math.floor(diffMs / 3_600_000);
  const minutes = Math.floor((diffMs % 3_600_000) / 60_000);
  if (hours > 0) return `Resets in ${hours}h ${minutes}m (midnight IST)`;
  return `Resets in ${Math.max(1, minutes)}m (midnight IST)`;
}

export function sanitizeSafeHttpUrl(raw?: string | null): string | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export interface ProfileStatusInput {
  mediaType: string;
  mediaUrl?: string | null;
  textContent?: string | null;
  backgroundColor?: string | null;
  caption?: string | null;
  linkUrl?: string | null;
}

export interface ValidatedProfileStatusInput {
  mediaType: ProfileStatusMediaType;
  mediaUrl: string | null;
  textContent: string | null;
  backgroundColor: string;
  caption: string | null;
  linkUrl: string | null;
}

export function validateProfileStatusInput(
  input: ProfileStatusInput,
): { ok: true; data: ValidatedProfileStatusInput } | { ok: false; error: string } {
  const mediaTypeRaw = String(input.mediaType || "text").trim().toLowerCase();
  if (mediaTypeRaw !== "image" && mediaTypeRaw !== "video" && mediaTypeRaw !== "text") {
    return { ok: false, error: "Status type must be image, video, or text." };
  }
  const mediaType = mediaTypeRaw as ProfileStatusMediaType;

  const captionRaw = String(input.caption || "").trim();
  if (captionRaw.length > 220) {
    return { ok: false, error: "Caption must be 220 characters or fewer." };
  }

  const textRaw = String(input.textContent || "").trim();
  if (mediaType === "text") {
    if (textRaw.length < 2) {
      return { ok: false, error: "Text status must be at least 2 characters." };
    }
    if (textRaw.length > 350) {
      return { ok: false, error: "Text status must be 350 characters or fewer." };
    }
  } else if (textRaw.length > 350) {
    return { ok: false, error: "Status text must be 350 characters or fewer." };
  }

  const mediaUrlRaw = String(input.mediaUrl || "").trim();
  let mediaUrl: string | null = null;
  if (mediaType === "image" || mediaType === "video") {
    const safeMedia = sanitizeSafeHttpUrl(mediaUrlRaw);
    if (!safeMedia) {
      return {
        ok: false,
        error: `Please provide a valid http(s) ${mediaType} URL for this status.`,
      };
    }
    mediaUrl = safeMedia;
  } else if (mediaUrlRaw) {
    const safeMedia = sanitizeSafeHttpUrl(mediaUrlRaw);
    if (!safeMedia) {
      return { ok: false, error: "Media URL must start with http:// or https://." };
    }
    mediaUrl = safeMedia;
  }

  const linkRaw = String(input.linkUrl || "").trim();
  let linkUrl: string | null = null;
  if (linkRaw) {
    const safeLink = sanitizeSafeHttpUrl(linkRaw);
    if (!safeLink) {
      return { ok: false, error: "Optional link URL must start with http:// or https://." };
    }
    linkUrl = safeLink;
  }

  const bgRaw = String(input.backgroundColor || "").trim();
  const backgroundColor =
    ALLOWED_BG_VALUES.has(bgRaw) || HEX_COLOR_RE.test(bgRaw)
      ? bgRaw
      : PROFILE_STATUS_BG_PRESETS[0].value;

  return {
    ok: true,
    data: {
      mediaType,
      mediaUrl,
      textContent: textRaw || null,
      backgroundColor,
      caption: captionRaw || null,
      linkUrl,
    },
  };
}

export const MAX_STATUS_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB pre-compression
export const MAX_STATUS_VIDEO_BYTES = 50 * 1024 * 1024; // 50 MB max video upload

export function validateStatusMediaFile(file: {
  type: string;
  size: number;
  name?: string;
}): { ok: true; mediaType: "image" | "video" } | { ok: false; error: string } {
  const mime = String(file.type || "").toLowerCase();
  const size = Number(file.size || 0);

  if (size <= 0) {
    return { ok: false, error: "Selected file appears to be empty." };
  }

  if (mime.startsWith("image/")) {
    if (size > MAX_STATUS_IMAGE_BYTES) {
      return { ok: false, error: "Image must be 15 MB or smaller." };
    }
    return { ok: true, mediaType: "image" };
  }

  if (mime.startsWith("video/")) {
    if (size > MAX_STATUS_VIDEO_BYTES) {
      return { ok: false, error: "Video must be 50 MB or smaller." };
    }
    return { ok: true, mediaType: "video" };
  }

  return { ok: false, error: "Please select a valid image or video file from your gallery." };
}

