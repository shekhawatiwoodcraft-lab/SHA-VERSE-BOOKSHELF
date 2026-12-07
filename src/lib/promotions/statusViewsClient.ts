import { buildAiApiUrl, getConfiguredOrNativeApiBaseUrl } from "@/lib/ai/apiBase";
import { ANON_DEVICE_HEADER_NAME, isValidUuid } from "./deviceIdentity";

const DEVICE_TOKEN_STORAGE_KEY = "sv_anon_device_token";
const LEGACY_NATIVE_DEVICE_TOKEN_STORAGE_KEY = "sv_native_anon_device_token";
const FALLBACK_DEVICE_UUID_STORAGE_KEY = "sv_anon_fallback_uuid";

let inMemoryDeviceToken: string | null = null;
let inMemoryFallbackUuid: string | null = null;

export function getStatusApiBaseUrl(): string | undefined {
  return getConfiguredOrNativeApiBaseUrl();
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

function generateClientUuidV4(): string | null {
  if (typeof window === "undefined") return null;
  try {
    if (typeof window.crypto?.randomUUID === "function") {
      return window.crypto.randomUUID().toLowerCase();
    }
    if (typeof window.crypto?.getRandomValues === "function") {
      const bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
  } catch {
    // Ignore crypto errors in restricted contexts
  }
  return null;
}

export function saveStoredDeviceToken(token?: string | null) {
  if (!token || typeof token !== "string") return;
  const trimmed = token.trim();
  if (!trimmed) return;
  inMemoryDeviceToken = trimmed;

  const dotIdx = trimmed.indexOf(".");
  const tokenUuid = dotIdx > 0 ? trimmed.slice(0, dotIdx).toLowerCase() : "";

  if (typeof window === "undefined") {
    if (isValidUuid(tokenUuid) && !inMemoryFallbackUuid) {
      inMemoryFallbackUuid = tokenUuid;
    }
    return;
  }
  try {
    window.localStorage.setItem(DEVICE_TOKEN_STORAGE_KEY, trimmed);
    window.localStorage.setItem(LEGACY_NATIVE_DEVICE_TOKEN_STORAGE_KEY, trimmed);
    if (isValidUuid(tokenUuid)) {
      const existingFallback = window.localStorage.getItem(FALLBACK_DEVICE_UUID_STORAGE_KEY);
      if (!isValidUuid(existingFallback)) {
        window.localStorage.setItem(FALLBACK_DEVICE_UUID_STORAGE_KEY, tokenUuid);
        inMemoryFallbackUuid = tokenUuid;
      }
    }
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
 * Prefers the persisted fallback UUID or the UUID prefix of the server-signed device token.
 */
export function getOrCreateClientDeviceUuid(): string | null {
  const signed = getStoredDeviceToken();
  if (signed) {
    const dotIdx = signed.indexOf(".");
    const candidate = dotIdx > 0 ? signed.slice(0, dotIdx) : "";
    if (isValidUuid(candidate)) {
      const normalized = candidate.toLowerCase();
      inMemoryFallbackUuid = normalized;
      if (typeof window !== "undefined") {
        try {
          const existing = window.localStorage.getItem(FALLBACK_DEVICE_UUID_STORAGE_KEY);
          if (!isValidUuid(existing)) {
            window.localStorage.setItem(FALLBACK_DEVICE_UUID_STORAGE_KEY, normalized);
          }
        } catch {
          // Ignore storage errors
        }
      }
      return normalized;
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
      const created = generateClientUuidV4();
      if (created && isValidUuid(created)) {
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

function isUnavailableHttpFailure(status: number, isValidJson: boolean): boolean {
  if (!isValidJson) return true;
  if (status >= 500 || status === 0) return true;
  return status === 401 || status === 403 || status === 404 || status === 405;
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

    const body = (await resp.json().catch(() => null)) as {
      success?: boolean;
      viewedIds?: unknown;
      deviceToken?: string | null;
    } | null;

    if (!resp.ok || !body || typeof body !== "object" || body.success !== true) {
      return {
        ok: false,
        viewedIds: [],
        unavailable: isUnavailableHttpFailure(resp.status, Boolean(body)),
      };
    }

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

    const parsed = (await resp.json().catch(() => null)) as {
      success?: boolean;
      counted?: boolean;
      total_views?: number;
      status_id?: string;
      code?: string;
      error?: string;
      deviceToken?: string | null;
    } | null;
    const body = parsed && typeof parsed === "object" ? parsed : {};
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
    const isExplicitStatusNotFound =
      resp.status === 404 &&
      body.status_id === statusId &&
      /status not found/i.test(String(body.error || ""));

    if (!resp.ok || !parsed || typeof parsed !== "object" || typeof body.success !== "boolean") {
      const routeUnavailable =
        !isExplicitStatusNotFound &&
        (migrationPending || isUnavailableHttpFailure(resp.status, Boolean(parsed)));
      return {
        ok: false,
        counted: false,
        statusCode: resp.status,
        unavailable: routeUnavailable,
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
      // Stale device token on client; clear and allow Supabase fallback reconciliation via stable fallback UUID
      clearStoredDeviceToken();
      return { ok: false, reconciledCount: 0, unavailable: true };
    }
    const body = (await resp.json().catch(() => null)) as {
      success?: boolean;
      reconciledCount?: number;
    } | null;
    if (!resp.ok || !body || typeof body !== "object" || body.success !== true) {
      return {
        ok: false,
        reconciledCount: 0,
        unavailable: isUnavailableHttpFailure(resp.status, Boolean(body)),
      };
    }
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
