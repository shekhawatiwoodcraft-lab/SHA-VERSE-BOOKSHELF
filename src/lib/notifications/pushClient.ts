import { Capacitor } from "@capacitor/core";
import { supabase } from "@/integrations/supabase/client";
import { resolveClientApiUrl } from "@/lib/ai/apiBase";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  type DevicePushStatusResponse,
  type NotificationPreferences,
  type PushPlatform,
} from "./types";
import { normalizeNotificationPreferences, sanitizeNotificationActionUrl } from "./rules";

const DEVICE_ID_STORAGE_KEY = "sv_push_device_id";
const ACTIVE_TOKEN_STORAGE_KEY = "sv_push_active_token";

export interface PushClientSupport {
  platform: PushPlatform;
  isNative: boolean;
  isIosBrowser: boolean;
  isStandalonePwa: boolean;
  isEmbeddedIframe: boolean;
  canUseWebPush: boolean;
  requiresIosHomeScreenInstall: boolean;
  permissionState: "granted" | "denied" | "default" | "unsupported";
}

export interface AdminPushHealthResponse {
  channels: {
    fcm: boolean;
    apns: boolean;
    webpush: boolean;
  };
  supabaseSecretConfigured: boolean;
  missingRequirements: string[];
  stats: {
    queuedCount: number;
    failedCount: number;
    activeTokensCount: number;
  };
}

export interface TestPushResponse {
  delivered: boolean;
  status: "sent" | "no_devices" | "not_configured" | "failed";
  message: string;
  sent?: number;
  failed?: number;
  skippedUnconfigured?: number;
  deactivated?: number;
  missingRequirements?: string[];
}

export function detectPushPlatform(): PushPlatform {
  try {
    if (Capacitor.isNativePlatform()) {
      const p = Capacitor.getPlatform();
      if (p === "android") return "android";
      if (p === "ios") return "ios";
    }
  } catch {
    /* ignore */
  }
  if (typeof window !== "undefined") {
    const standalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (standalone) return "pwa";
  }
  return "web";
}

export function getPushClientSupport(): PushClientSupport {
  const platform = detectPushPlatform();
  const isNative = platform === "android" || platform === "ios";
  if (typeof window === "undefined") {
    return {
      platform,
      isNative,
      isIosBrowser: false,
      isStandalonePwa: false,
      isEmbeddedIframe: false,
      canUseWebPush: false,
      requiresIosHomeScreenInstall: false,
      permissionState: "unsupported",
    };
  }

  let isEmbeddedIframe = false;
  try {
    isEmbeddedIframe = window.self !== window.top;
  } catch {
    isEmbeddedIframe = true;
  }

  const ua = window.navigator.userAgent || "";
  const isIos = /iPad|iPhone|iPod/.test(ua) && !(window as Window & { MSStream?: unknown }).MSStream;
  const isStandalonePwa =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  const isIosBrowser = isIos && !isNative;
  const hasPushApi =
    "serviceWorker" in window.navigator &&
    "PushManager" in window &&
    "Notification" in window;
  const permissionState = "Notification" in window ? Notification.permission : "unsupported";

  return {
    platform,
    isNative,
    isIosBrowser,
    isStandalonePwa,
    isEmbeddedIframe,
    canUseWebPush: !isNative && hasPushApi && (!isIosBrowser || isStandalonePwa),
    requiresIosHomeScreenInstall: isIosBrowser && !isStandalonePwa,
    permissionState,
  };
}

function getOrCreateDeviceId(): string {
  if (typeof window === "undefined") return "server";
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.length >= 8) return existing;
    const next =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `sv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, next);
    return next;
  } catch {
    return `sv-ephemeral-${Date.now()}`;
  }
}

function getDeviceLabel(): string {
  if (typeof window === "undefined") return "Unknown Device";
  const platform = detectPushPlatform();
  const ua = window.navigator.userAgent || "";
  if (platform === "android") return "Android App";
  if (platform === "ios") return "iOS App";
  const browser = /Edg/i.test(ua)
    ? "Edge"
    : /Chrome|CriOS/i.test(ua)
      ? "Chrome"
      : /Safari/i.test(ua)
        ? "Safari"
        : /Firefox/i.test(ua)
          ? "Firefox"
          : "Browser";
  const os = /Android/i.test(ua)
    ? "Android"
    : /iPhone|iPad|iPod/i.test(ua)
      ? "iOS"
      : /Windows/i.test(ua)
        ? "Windows"
        : /Mac/i.test(ua)
          ? "macOS"
          : /Linux/i.test(ua)
            ? "Linux"
            : "Web";
  return `${browser} on ${os}${platform === "pwa" ? " (PWA)" : ""}`;
}

function base64UrlToUint8Array(base64Url: string): Uint8Array {
  const padding = "=".repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

function arrayBufferToBase64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return "";
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function getAccessToken(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

async function authFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await getAccessToken();
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  return fetch(resolveClientApiUrl(path), {
    ...init,
    headers,
  });
}

export async function fetchPushConfig(): Promise<DevicePushStatusResponse> {
  try {
    const resp = await fetch(resolveClientApiUrl("/api/notifications/config"));
    if (!resp.ok) throw new Error("Config unavailable");
    return (await resp.json()) as DevicePushStatusResponse;
  } catch {
    return {
      vapidPublicKey: null,
      channels: { fcm: false, apns: false, webpush: false },
      missingRequirements: ["Push API server is currently unreachable."],
    };
  }
}

export async function fetchNotificationPreferences(): Promise<{
  preferences: NotificationPreferences;
  deviceCount: number;
}> {
  try {
    const resp = await authFetch("/api/notifications/preferences");
    if (!resp.ok) {
      return { preferences: { ...DEFAULT_NOTIFICATION_PREFERENCES }, deviceCount: 0 };
    }
    const data = (await resp.json()) as {
      preferences?: Partial<NotificationPreferences>;
      deviceCount?: number;
    };
    return {
      preferences: normalizeNotificationPreferences(data.preferences),
      deviceCount: typeof data.deviceCount === "number" ? data.deviceCount : 0,
    };
  } catch {
    return { preferences: { ...DEFAULT_NOTIFICATION_PREFERENCES }, deviceCount: 0 };
  }
}

export async function saveNotificationPreferences(
  preferences: Partial<NotificationPreferences>,
): Promise<{ ok: boolean; preferences: NotificationPreferences; error?: string }> {
  try {
    const resp = await authFetch("/api/notifications/preferences", {
      method: "PUT",
      body: JSON.stringify(preferences),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      preferences?: Partial<NotificationPreferences>;
      error?: string;
    };
    if (!resp.ok) {
      return {
        ok: false,
        preferences: normalizeNotificationPreferences(preferences),
        error: data.error || "Could not save notification preferences.",
      };
    }
    return {
      ok: true,
      preferences: normalizeNotificationPreferences(data.preferences),
    };
  } catch {
    return {
      ok: false,
      preferences: normalizeNotificationPreferences(preferences),
      error: "Network error while saving preferences.",
    };
  }
}

async function registerTokenWithServer(payload: {
  token: string;
  platform: PushPlatform;
  endpoint?: string;
  p256dh?: string;
  authSecret?: string;
  permissionState?: "granted" | "denied" | "default";
}): Promise<{ ok: boolean; error?: string }> {
  const resp = await authFetch("/api/notifications/tokens", {
    method: "POST",
    body: JSON.stringify({
      ...payload,
      deviceId: getOrCreateDeviceId(),
      deviceLabel: getDeviceLabel(),
      appVersion: "1.0.0",
    }),
  });
  if (!resp.ok) {
    const data = (await resp.json().catch(() => ({}))) as { error?: string };
    return { ok: false, error: data.error || "Could not register this device for push alerts." };
  }
  try {
    window.localStorage.setItem(ACTIVE_TOKEN_STORAGE_KEY, payload.token);
  } catch {
    /* ignore */
  }
  return { ok: true };
}

function withTimeout<T>(promise: Promise<T>, ms: number, errorMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(errorMessage)), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function waitForActiveRegistration(
  registration: ServiceWorkerRegistration,
  timeoutMs = 10_000,
): Promise<ServiceWorkerRegistration> {
  if (registration.active) return registration;
  const worker = registration.installing || registration.waiting;
  if (!worker) return registration;

  await withTimeout(
    new Promise<void>((resolve, reject) => {
      const onStateChange = () => {
        if (worker.state === "activated") {
          worker.removeEventListener("statechange", onStateChange);
          resolve();
        } else if (worker.state === "redundant") {
          worker.removeEventListener("statechange", onStateChange);
          reject(new Error("Service worker failed to activate."));
        }
      };
      worker.addEventListener("statechange", onStateChange);
      if (worker.state === "activated") {
        worker.removeEventListener("statechange", onStateChange);
        resolve();
      } else if (worker.state === "redundant") {
        worker.removeEventListener("statechange", onStateChange);
        reject(new Error("Service worker became redundant."));
      }
    }),
    timeoutMs,
    "Push service worker took too long to activate. Please refresh the page and try again.",
  );
  return registration;
}

/**
 * Safely finds or registers a push-capable service worker without hanging forever
 * on navigator.serviceWorker.ready (which never resolves in dev mode when /sw.js isn't registered).
 */
async function ensurePushServiceWorkerRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await window.navigator.serviceWorker.getRegistration();
  if (existing && (existing.active || existing.waiting || existing.installing)) {
    return waitForActiveRegistration(existing);
  }

  const isProd = (() => {
    try {
      return Boolean(import.meta.env?.PROD);
    } catch {
      return false;
    }
  })();

  // In production, prefer the combined Workbox /sw.js (which imports /push-sw.js).
  // In dev preview (where /sw.js is intentionally disabled), register lightweight /push-sw.js directly.
  const candidates = isProd ? ["/sw.js", "/push-sw.js"] : ["/push-sw.js"];
  let lastError: unknown = null;
  for (const scriptUrl of candidates) {
    try {
      const reg = await withTimeout(
        window.navigator.serviceWorker.register(scriptUrl, { scope: "/" }),
        10_000,
        `Timed out registering ${scriptUrl}.`,
      );
      await waitForActiveRegistration(reg);
      return reg;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Could not register the push service worker on this browser.");
}

export async function enableWebPushForCurrentDevice(): Promise<{
  ok: boolean;
  status: "enabled" | "permission_denied" | "not_configured" | "unsupported" | "error";
  message: string;
}> {
  const support = getPushClientSupport();
  if (support.isEmbeddedIframe) {
    return {
      ok: false,
      status: "permission_denied",
      message:
        "Browsers block notification permission inside embedded preview frames. Open your app in a full browser tab (or installed PWA/APK), then tap Enable Push → Allow.",
    };
  }
  if (support.requiresIosHomeScreenInstall) {
    return {
      ok: false,
      status: "unsupported",
      message: "On iPhone/iPad, tap Share → Add to Home Screen first to enable Push Notifications.",
    };
  }
  if (!support.canUseWebPush) {
    return {
      ok: false,
      status: "unsupported",
      message: "Push notifications are not supported in this browser.",
    };
  }

  let permission: NotificationPermission;
  try {
    permission = await Notification.requestPermission();
  } catch (err) {
    return {
      ok: false,
      status: "error",
      message: err instanceof Error ? err.message : "Could not request notification permission.",
    };
  }
  if (permission !== "granted") {
    return {
      ok: false,
      status: "permission_denied",
      message:
        permission === "denied"
          ? "Notification permission is blocked in browser settings. Click the site icon in the address bar → Site settings → Notifications → Allow, then retry."
          : "Notification permission prompt was dismissed.",
    };
  }

  const config = await fetchPushConfig();
  if (!config.vapidPublicKey) {
    return {
      ok: false,
      status: "not_configured",
      message:
        "Browser permission granted! However, server Web Push keys (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY) are not configured yet, so closed-app background push cannot deliver until they are added.",
    };
  }

  try {
    const registration = await ensurePushServiceWorkerRegistration();
    let subscription = await withTimeout(
      registration.pushManager.getSubscription(),
      10_000,
      "Timed out reading existing push subscription.",
    );
    if (!subscription) {
      subscription = await withTimeout(
        registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64UrlToUint8Array(config.vapidPublicKey) as BufferSource,
        }),
        12_000,
        "Browser push service did not respond in time. Please check your connection and try again.",
      );
    }

    const p256dh = arrayBufferToBase64Url(subscription.getKey("p256dh"));
    const authSecret = arrayBufferToBase64Url(subscription.getKey("auth"));
    if (!subscription.endpoint || !p256dh || !authSecret) {
      return {
        ok: false,
        status: "error",
        message: "Browser returned an incomplete push subscription.",
      };
    }

    const res = await withTimeout(
      registerTokenWithServer({
        token: subscription.endpoint,
        platform: support.platform,
        endpoint: subscription.endpoint,
        p256dh,
        authSecret,
        permissionState: "granted",
      }),
      12_000,
      "Timed out saving this device to the server. Please try again.",
    );

    if (!res.ok) {
      return { ok: false, status: "error", message: res.error || "Failed to save subscription." };
    }

    return {
      ok: true,
      status: "enabled",
      message: "Web Push notifications enabled for this device.",
    };
  } catch (err) {
    return {
      ok: false,
      status: "error",
      message: err instanceof Error ? err.message : "Could not enable Web Push notifications.",
    };
  }
}

interface CapacitorPushPluginLike {
  requestPermissions: () => Promise<{ receive: string }>;
  register: () => Promise<void>;
  addListener: (
    event: string,
    cb: (data: { value?: string; error?: string; notification?: { data?: Record<string, string> } }) => void,
  ) => Promise<{ remove: () => Promise<void> }>;
}

/**
 * Registers native Capacitor push notifications dynamically if the plugin is present
 * in the native APK/AAB/IPA build without breaking web builds when omitted.
 */
export async function enableNativePushIfAvailable(
  onNavigate?: (path: string) => void,
): Promise<{
  ok: boolean;
  status: "enabled" | "permission_denied" | "plugin_missing" | "error";
  message: string;
}> {
  const platform = detectPushPlatform();
  if (platform !== "android" && platform !== "ios") {
    return enableWebPushForCurrentDevice().then((r) => ({
      ok: r.ok,
      status: r.status === "permission_denied" ? "permission_denied" : r.ok ? "enabled" : "error",
      message: r.message,
    }));
  }

  try {
    const capPlugins = (Capacitor as unknown as { Plugins?: Record<string, CapacitorPushPluginLike> }).Plugins;
    const plugin = capPlugins?.PushNotifications;
    if (!plugin) {
      return {
        ok: false,
        status: "plugin_missing",
        message:
          "Native push plugin (@capacitor/push-notifications) is not bundled in this build yet. Install it, add google-services.json / GoogleService-Info.plist, and rebuild the app.",
      };
    }

    const perm = await plugin.requestPermissions();
    if (perm.receive !== "granted") {
      return {
        ok: false,
        status: "permission_denied",
        message: "Push notification permission denied on this device.",
      };
    }

    await plugin.addListener("registration", (event) => {
      if (event?.value) {
        void registerTokenWithServer({
          token: event.value,
          platform,
          permissionState: "granted",
        });
      }
    });

    await plugin.addListener("pushNotificationActionPerformed", (event) => {
      const target = event?.notification?.data?.actionUrl;
      if (target && onNavigate) {
        onNavigate(sanitizeNotificationActionUrl(target));
      }
    });

    await plugin.register();
    return {
      ok: true,
      status: "enabled",
      message: "Native push registration requested for this device.",
    };
  } catch (err) {
    return {
      ok: false,
      status: "error",
      message: err instanceof Error ? err.message : "Could not initialize native push notifications.",
    };
  }
}

export async function unregisterCurrentDevicePushToken(): Promise<void> {
  if (typeof window === "undefined") return;
  let storedToken = "";
  try {
    storedToken = window.localStorage.getItem(ACTIVE_TOKEN_STORAGE_KEY) || "";
  } catch {
    storedToken = "";
  }

  try {
    if ("serviceWorker" in window.navigator) {
      const reg = await window.navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager?.getSubscription();
      if (sub) {
        if (!storedToken) storedToken = sub.endpoint;
        await sub.unsubscribe().catch(() => {});
      }
    }
  } catch {
    /* ignore */
  }

  if (storedToken) {
    await authFetch(`/api/notifications/tokens/${encodeURIComponent(storedToken)}`, {
      method: "DELETE",
    }).catch(() => {});
    try {
      window.localStorage.removeItem(ACTIVE_TOKEN_STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }
}

export async function sendTestPushNotification(): Promise<TestPushResponse> {
  try {
    const resp = await authFetch("/api/notifications/test", { method: "POST" });
    const data = (await resp.json().catch(() => ({}))) as TestPushResponse;
    if (!resp.ok && !data.status) {
      return {
        delivered: false,
        status: "failed",
        message: "Failed to trigger test notification.",
      };
    }
    return data;
  } catch {
    return {
      delivered: false,
      status: "failed",
      message: "Network error while sending test notification.",
    };
  }
}

export async function fetchAdminPushHealth(): Promise<AdminPushHealthResponse | null> {
  try {
    const resp = await authFetch("/api/notifications/admin/health");
    if (!resp.ok) return null;
    return (await resp.json()) as AdminPushHealthResponse;
  } catch {
    return null;
  }
}

export async function triggerAdminDispatchQueue(): Promise<{
  ok: boolean;
  processed?: number;
  sent?: number;
  retried?: number;
  skipped?: number;
  error?: string;
}> {
  try {
    const resp = await authFetch("/api/notifications/dispatch", { method: "POST" });
    return (await resp.json().catch(() => ({ ok: false, error: "Request failed." }))) as {
      ok: boolean;
      processed?: number;
      sent?: number;
      retried?: number;
      skipped?: number;
      error?: string;
    };
  } catch {
    return { ok: false, error: "Network error while processing queue." };
  }
}

export async function sendAdminAnnouncement(payload: {
  title: string;
  message: string;
  actionUrl?: string;
  imageUrl?: string;
  priority?: "normal" | "high" | "critical";
  category?: "announcement" | "admin_status" | "policy" | "promotion";
}): Promise<{ ok: boolean; queued?: number; note?: string; error?: string }> {
  try {
    const resp = await authFetch("/api/notifications/admin/announcement", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    return (await resp.json().catch(() => ({ ok: false, error: "Broadcast failed." }))) as {
      ok: boolean;
      queued?: number;
      note?: string;
      error?: string;
    };
  } catch {
    return { ok: false, error: "Network error while sending announcement." };
  }
}

export function attachServiceWorkerPushListeners(params: {
  onNavigate: (path: string) => void;
  onSubscriptionChanged?: () => void;
}): () => void {
  if (typeof window === "undefined" || !("serviceWorker" in window.navigator)) {
    return () => {};
  }

  const handler = (event: MessageEvent) => {
    const data = event.data as { type?: string; actionUrl?: string } | null;
    if (!data || typeof data !== "object") return;
    if (data.type === "PUSH_NAVIGATE" && typeof data.actionUrl === "string") {
      params.onNavigate(sanitizeNotificationActionUrl(data.actionUrl));
    } else if (data.type === "PUSH_SUBSCRIPTION_CHANGED") {
      if (params.onSubscriptionChanged) {
        params.onSubscriptionChanged();
      } else {
        void enableWebPushForCurrentDevice();
      }
    }
  };

  window.navigator.serviceWorker.addEventListener("message", handler);
  return () => {
    window.navigator.serviceWorker.removeEventListener("message", handler);
  };
}
