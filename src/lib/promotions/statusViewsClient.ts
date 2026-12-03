import { Capacitor } from "@capacitor/core";
import { buildAiApiUrl } from "@/lib/ai/apiBase";
import { ANON_DEVICE_HEADER_NAME, isValidUuid } from "./deviceIdentity";

const DEVICE_TOKEN_STORAGE_KEY = "sv_anon_device_token";
const LEGACY_NATIVE_DEVICE_TOKEN_STORAGE_KEY = "sv_native_anon_device_token";
const FALLBACK_DEVICE_UUID_STORAGE_KEY = "sv_anon_fallback_uuid";
const DEFAULT_NATIVE_API_BASE_URL = "https://sha-verse-thebookshelf.ai.studio";

let inMemoryDeviceToken: string | null = null;
let inMemoryFallbackUuid: string | null = null;

function isNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getStatusApiBaseUrl(): string | undefined {
  let configured: string | undefined;
  try {
    configured = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env
      ?.VITE_API_BASE_URL;
  } catch {
    configured = undefined;
  }
  const trimmed = (configured ?? "").trim();
  if (trimmed) return trimmed;
  if (isNativePlatform()) return DEFAULT_NATIVE_API_BASE_URL;
  return undefined;
}

export function getStoredDeviceToken(): string | null {
  if (inMemoryDeviceToken) return inMemoryDeviceToken;
  if (typeof window === "undefined") return null;
  try {
    const stored =
      window.localStorage.getItem(DEVICE_TOKEN_STORAGE_KEY) ||
      window.localStorage.getItem(LEGACY_NATIVE_DEVICE_TOKEN_STORAGE_KEY);
    if (stored) {
      inMemoryDeviceToken = stored;
      window.localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, stored);
    }
    return stored;
  } catch {
    return null;
  }
}

export function saveStoredDeviceToken(token?: string | null) {
  if (!token || typeof token !== "string") return;
  const trimmed = token.trim();
  if (!trimmed) return;
  inMemoryDeviceToken = trimmed;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, trimmed);
    window.localStorage.setItem(LEGACY_NATIVE_DEVICE_TOKEN_STORAGE_KEY, trimmed);
  } catch {
    // Ignore storage quota/privacy-mode errors
  }
}

export function clearStoredDeviceToken() {
  inMemoryDeviceToken = null;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(DEVICE_TOKEN_STORAGE_KEY);
    window.localStorage.removeItem(LEGACY_NATIVE_DEVICE_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Resolves the plain anonymous device UUID for direct Supabase RPC fallback paths
 * when the Express API route is unreachable (e.g. Capacitor native build offline/unconfigured).
 * Prefers the UUID prefix of the server-signed device token so server and fallback stay aligned.
 */
export function getOrCreateClientDeviceUuid(): string | null {
  const signed = getStoredDeviceToken();
  if (signed) {
    const dotIdx = signed.indexOf(".");
    const candidate = dotIdx > 0 ? signed.slice(0, dotIdx) : "";
    if (isValidUuid(candidate)) {
      inMemoryFallbackUuid = candidate.toLowerCase();
      return inMemoryFallbackUuid;
    }
  }

  if (inMemoryFallbackUuid && isValidUuid(inMemoryFallbackUuid)) {
    return inMemoryFallbackUuid;
  }

  if (typeof window !== "undefined") {
    try {
      const existing = window.localStorage.getItem(FALLBACK_DEVICE_UUID_STORAGE_KEY);
      if (isValidUuid(existing)) {
        inMemoryFallbackUuid = existing.toLowerCase();
        return inMemoryFallbackUuid;
      }
      if (typeof window.crypto?.randomUUID === "function") {
        const created = window.crypto.randomUUID().toLowerCase();
        inMemoryFallbackUuid = created;
        window.localStorage.setItem(FALLBACK_DEVICE_UUID_STORAGE_KEY, created);
        return created;
      }
    } catch {
      // Ignore storage errors
    }
  }
  return null;
}

function buildRequestHeaders(options?: {
  accessToken?: string | null;
  isMutation?: boolean;
}): Record<string, string> {
  const headers: Record<string, string> = {};
  if (options?.isMutation) {
    headers["Content-Type"] = "application/json";
    headers["X-Requested-With"] = "XMLHttpRequest";
  }
  if (options?.accessToken) {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }
  const deviceToken = getStoredDeviceToken();
  if (deviceToken) {
    headers[ANON_DEVICE_HEADER_NAME] = deviceToken;
  }
  return headers;
}

export interface RecordStatusViewResponse {
  ok: boolean;
  counted: boolean;
  totalViews?: number;
  statusCode: number;
  unavailable?: boolean;
  migrationPending?: boolean;
}

export interface ViewedStatusesResponse {
  ok: boolean;
  viewedIds: string[];
  unavailable?: boolean;
}

export async function fetchViewedStatusIds(
  accessToken?: string | null,
  allowRetryAfterReset = true,
): Promise<ViewedStatusesResponse> {
  try {
    const url = buildAiApiUrl("/api/statuses/viewed", getStatusApiBaseUrl());
    const resp = await fetch(url, {
      method: "GET",
      credentials: "include",
      headers: buildRequestHeaders({ accessToken }),
    });

    const tokenHeader = resp.headers.get("X-SV-Device-Token");
    if (tokenHeader) saveStoredDeviceToken(tokenHeader);

    if (resp.status === 400 && allowRetryAfterReset) {
      clearStoredDeviceToken();
      return fetchViewedStatusIds(accessToken, false);
    }

    if (!resp.ok) {
      return { ok: false, viewedIds: [], unavailable: resp.status >= 500 };
    }

    const body = (await resp.json()) as {
      success?: boolean;
      viewedIds?: unknown;
      deviceToken?: string | null;
    };
    if (body.deviceToken) saveStoredDeviceToken(body.deviceToken);

    const viewedIds = Array.isArray(body.viewedIds)
      ? body.viewedIds.filter((v): v is string => typeof v === "string")
      : [];

    return { ok: true, viewedIds };
  } catch {
    return { ok: false, viewedIds: [], unavailable: true };
  }
}

export async function postStatusView(
  statusId: string,
  accessToken?: string | null,
  allowRetryAfterReset = true,
): Promise<RecordStatusViewResponse> {
  try {
    const url = buildAiApiUrl(
      `/api/statuses/${encodeURIComponent(statusId)}/view`,
      getStatusApiBaseUrl(),
    );
    const resp = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: buildRequestHeaders({ accessToken, isMutation: true }),
      body: JSON.stringify({}),
    });

    const tokenHeader = resp.headers.get("X-SV-Device-Token");
    if (tokenHeader) saveStoredDeviceToken(tokenHeader);

    const body = (await resp.json().catch(() => ({}))) as {
      success?: boolean;
      counted?: boolean;
      total_views?: number;
      code?: string;
      error?: string;
      deviceToken?: string | null;
    };
    if (body.deviceToken) saveStoredDeviceToken(body.deviceToken);

    if (
      resp.status === 400 &&
      allowRetryAfterReset &&
      /anonymous device identifier/i.test(String(body.error || ""))
    ) {
      clearStoredDeviceToken();
      return postStatusView(statusId, accessToken, false);
    }

    const migrationPending = resp.status === 503 || body.code === "MIGRATION_PENDING";
    if (!resp.ok) {
      return {
        ok: false,
        counted: false,
        statusCode: resp.status,
        unavailable: migrationPending,
        migrationPending,
      };
    }

    return {
      ok: Boolean(body.success),
      counted: Boolean(body.counted),
      totalViews: typeof body.total_views === "number" ? body.total_views : undefined,
      statusCode: resp.status,
    };
  } catch {
    return { ok: false, counted: false, statusCode: 0, unavailable: true };
  }
}

export async function reconcileAnonymousDeviceViews(
  accessToken: string,
): Promise<{ ok: boolean; reconciledCount: number; unavailable?: boolean }> {
  try {
    const url = buildAiApiUrl("/api/statuses/reconcile-device", getStatusApiBaseUrl());
    const resp = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: buildRequestHeaders({ accessToken, isMutation: true }),
      body: JSON.stringify({}),
    });
    if (resp.status === 400) {
      // Stale device token on client; clear so subsequent guest views receive a fresh signed token
      clearStoredDeviceToken();
      return { ok: true, reconciledCount: 0 };
    }
    if (!resp.ok) {
      return { ok: false, reconciledCount: 0, unavailable: resp.status >= 500 };
    }
    const body = (await resp.json().catch(() => ({}))) as {
      success?: boolean;
      reconciledCount?: number;
    };
    return {
      ok: Boolean(body.success),
      reconciledCount: Number(body.reconciledCount || 0),
    };
  } catch {
    return { ok: false, reconciledCount: 0, unavailable: true };
  }
}

export async function fetchAuthoritativeStatusCount(statusId: string): Promise<number | null> {
  try {
    const url = buildAiApiUrl(
      `/api/statuses/${encodeURIComponent(statusId)}/views`,
      getStatusApiBaseUrl(),
    );
    const resp = await fetch(url, {
      method: "GET",
      credentials: "include",
    });
    if (!resp.ok) return null;
    const body = (await resp.json().catch(() => ({}))) as {
      success?: boolean;
      total_views?: number;
    };
    return body.success && typeof body.total_views === "number" ? body.total_views : null;
  } catch {
    return null;
  }
}
