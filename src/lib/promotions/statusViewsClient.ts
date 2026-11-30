import { Capacitor } from "@capacitor/core";
import { buildAiApiUrl } from "@/lib/ai/apiBase";
import { ANON_DEVICE_HEADER_NAME } from "./deviceIdentity";

const NATIVE_DEVICE_TOKEN_STORAGE_KEY = "sv_native_anon_device_token";
let inMemoryNativeToken: string | null = null;

function isNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function getConfiguredApiBase(): string | undefined {
  try {
    return (import.meta as unknown as { env?: Record<string, string | undefined> })?.env
      ?.VITE_API_BASE_URL;
  } catch {
    return undefined;
  }
}

function getNativeDeviceToken(): string | null {
  if (!isNativePlatform()) return null;
  if (inMemoryNativeToken) return inMemoryNativeToken;
  if (typeof window === "undefined") return null;
  try {
    const stored = window.localStorage.getItem(NATIVE_DEVICE_TOKEN_STORAGE_KEY);
    if (stored) inMemoryNativeToken = stored;
    return stored;
  } catch {
    return null;
  }
}

function saveNativeDeviceToken(token?: string | null) {
  if (!isNativePlatform() || !token) return;
  inMemoryNativeToken = token;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(NATIVE_DEVICE_TOKEN_STORAGE_KEY, token);
  } catch {
    // Ignore native storage errors
  }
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
  const nativeToken = getNativeDeviceToken();
  if (nativeToken) {
    headers[ANON_DEVICE_HEADER_NAME] = nativeToken;
  }
  return headers;
}

export interface RecordStatusViewResponse {
  ok: boolean;
  counted: boolean;
  totalViews?: number;
  statusCode: number;
  unavailable?: boolean;
}

export interface ViewedStatusesResponse {
  ok: boolean;
  viewedIds: string[];
  unavailable?: boolean;
}

export async function fetchViewedStatusIds(
  accessToken?: string | null,
): Promise<ViewedStatusesResponse> {
  try {
    const url = buildAiApiUrl("/api/statuses/viewed", getConfiguredApiBase());
    const resp = await fetch(url, {
      method: "GET",
      credentials: "include",
      headers: buildRequestHeaders({ accessToken }),
    });

    const tokenHeader = resp.headers.get("X-SV-Device-Token");
    if (tokenHeader) saveNativeDeviceToken(tokenHeader);

    if (!resp.ok) {
      return { ok: false, viewedIds: [], unavailable: resp.status >= 500 };
    }

    const body = (await resp.json()) as {
      success?: boolean;
      viewedIds?: unknown;
      deviceToken?: string | null;
    };
    if (body.deviceToken) saveNativeDeviceToken(body.deviceToken);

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
): Promise<RecordStatusViewResponse> {
  try {
    const url = buildAiApiUrl(
      `/api/statuses/${encodeURIComponent(statusId)}/view`,
      getConfiguredApiBase(),
    );
    const resp = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: buildRequestHeaders({ accessToken, isMutation: true }),
      body: JSON.stringify({}),
    });

    const tokenHeader = resp.headers.get("X-SV-Device-Token");
    if (tokenHeader) saveNativeDeviceToken(tokenHeader);

    const body = (await resp.json().catch(() => ({}))) as {
      success?: boolean;
      counted?: boolean;
      total_views?: number;
      code?: string;
      deviceToken?: string | null;
    };
    if (body.deviceToken) saveNativeDeviceToken(body.deviceToken);

    if (!resp.ok) {
      return {
        ok: false,
        counted: false,
        statusCode: resp.status,
        unavailable: resp.status === 503 || body.code === "MIGRATION_PENDING",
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
): Promise<{ ok: boolean; reconciledCount: number }> {
  try {
    const url = buildAiApiUrl("/api/statuses/reconcile-device", getConfiguredApiBase());
    const resp = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: buildRequestHeaders({ accessToken, isMutation: true }),
      body: JSON.stringify({}),
    });
    if (!resp.ok) {
      return { ok: false, reconciledCount: 0 };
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
    return { ok: false, reconciledCount: 0 };
  }
}

export async function fetchAuthoritativeStatusCount(statusId: string): Promise<number | null> {
  try {
    const url = buildAiApiUrl(
      `/api/statuses/${encodeURIComponent(statusId)}/views`,
      getConfiguredApiBase(),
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
