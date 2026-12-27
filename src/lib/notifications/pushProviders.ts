import crypto from "node:crypto";
import type { PushDispatchPayload } from "./types";

export interface PushProviderEnv {
  vapidPublicKey: string;
  vapidPrivateKey: string;
  vapidSubject: string;
  fcmProjectId: string;
  fcmClientEmail: string;
  fcmPrivateKey: string;
  apnsKeyId: string;
  apnsTeamId: string;
  apnsBundleId: string;
  apnsPrivateKey: string;
  apnsUseSandbox: boolean;
}

export interface PushDeliveryResult {
  ok: boolean;
  channel: "fcm" | "apns" | "webpush";
  httpStatus: number;
  providerMessageId?: string;
  errorCode?: string;
  errorDetail?: string;
  permanentInvalidToken?: boolean;
  skippedUnconfigured?: boolean;
}

export function readPushProviderEnv(): PushProviderEnv {
  return {
    vapidPublicKey: (process.env.VAPID_PUBLIC_KEY || process.env.VITE_FIREBASE_VAPID_KEY || "").trim(),
    vapidPrivateKey: (process.env.VAPID_PRIVATE_KEY || "").trim(),
    vapidSubject: (process.env.VAPID_SUBJECT || "mailto:admin@shaverse.app").trim(),
    fcmProjectId: (process.env.FCM_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || "").trim(),
    fcmClientEmail: (process.env.FCM_CLIENT_EMAIL || "").trim(),
    fcmPrivateKey: (process.env.FCM_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim(),
    apnsKeyId: (process.env.APNS_KEY_ID || "").trim(),
    apnsTeamId: (process.env.APNS_TEAM_ID || "").trim(),
    apnsBundleId: (process.env.APNS_BUNDLE_ID || "com.shaverse.bookshelf").trim(),
    apnsPrivateKey: (process.env.APNS_PRIVATE_KEY || "").replace(/\\n/g, "\n").trim(),
    apnsUseSandbox: String(process.env.APNS_USE_SANDBOX || "").toLowerCase() === "true",
  };
}

export function inspectPushChannelReadiness(env: PushProviderEnv = readPushProviderEnv()): {
  fcm: boolean;
  apns: boolean;
  webpush: boolean;
  missingRequirements: string[];
} {
  const fcm = Boolean(env.fcmProjectId && env.fcmClientEmail && env.fcmPrivateKey);
  const apns = Boolean(env.apnsKeyId && env.apnsTeamId && env.apnsPrivateKey && env.apnsBundleId);
  const webpush = Boolean(env.vapidPublicKey && env.vapidPrivateKey && env.vapidSubject);

  const missingRequirements: string[] = [];
  if (!fcm) {
    missingRequirements.push(
      "Android/FCM push requires FCM_PROJECT_ID, FCM_CLIENT_EMAIL, FCM_PRIVATE_KEY (and google-services.json in android/app/).",
    );
  }
  if (!apns) {
    missingRequirements.push(
      "Direct iOS APNs push requires APNS_KEY_ID, APNS_TEAM_ID, APNS_PRIVATE_KEY, APNS_BUNDLE_ID (or route iOS tokens through FCM with APNs key uploaded in Firebase Console).",
    );
  }
  if (!webpush) {
    missingRequirements.push(
      "PWA Web Push requires VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and VAPID_SUBJECT on the server.",
    );
  }

  return { fcm, apns, webpush, missingRequirements };
}

function base64UrlEncode(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(str: string): Buffer {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(padLen), "base64");
}

function signJwt(header: Record<string, string>, payload: Record<string, unknown>, privateKeyPem: string, alg: "RS256" | "ES256"): string {
  const h = base64UrlEncode(Buffer.from(JSON.stringify(header)));
  const p = base64UrlEncode(Buffer.from(JSON.stringify(payload)));
  const data = `${h}.${p}`;
  const signer = crypto.createSign("SHA256");
  signer.update(data);
  signer.end();
  const sig =
    alg === "ES256"
      ? signer.sign({ key: privateKeyPem, dsaEncoding: "ieee-p1363" })
      : signer.sign(privateKeyPem);
  return `${data}.${base64UrlEncode(sig)}`;
}

// ----------------------------------------------------------------------------
// 1. FCM HTTP v1 (Android + iOS via APNs-bridged FCM)
// ----------------------------------------------------------------------------
let cachedFcmAccessToken: { token: string; expiresAt: number; keyHash: string } | null = null;

async function getFcmAccessToken(env: PushProviderEnv): Promise<string> {
  const keyHash = crypto.createHash("sha256").update(`${env.fcmClientEmail}:${env.fcmProjectId}`).digest("hex");
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedFcmAccessToken && cachedFcmAccessToken.keyHash === keyHash && cachedFcmAccessToken.expiresAt > nowSec + 60) {
    return cachedFcmAccessToken.token;
  }

  const assertion = signJwt(
    { alg: "RS256", typ: "JWT" },
    {
      iss: env.fcmClientEmail,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: nowSec,
      exp: nowSec + 3600,
    },
    env.fcmPrivateKey,
    "RS256",
  );

  const resp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => "");
    throw new Error(`FCM OAuth token exchange failed (${resp.status}): ${text.slice(0, 200)}`);
  }
  const body = (await resp.json()) as { access_token: string; expires_in?: number };
  cachedFcmAccessToken = {
    token: body.access_token,
    expiresAt: nowSec + (body.expires_in || 3500),
    keyHash,
  };
  return body.access_token;
}

export async function sendFcmPush(
  deviceToken: string,
  payload: PushDispatchPayload,
  platform: "android" | "ios",
  env: PushProviderEnv = readPushProviderEnv(),
): Promise<PushDeliveryResult> {
  if (!env.fcmProjectId || !env.fcmClientEmail || !env.fcmPrivateKey) {
    return {
      ok: false,
      channel: "fcm",
      httpStatus: 0,
      errorCode: "FCM_NOT_CONFIGURED",
      errorDetail: "Missing FCM_PROJECT_ID, FCM_CLIENT_EMAIL, or FCM_PRIVATE_KEY.",
      skippedUnconfigured: true,
    };
  }

  try {
    const accessToken = await getFcmAccessToken(env);
    const isHigh = payload.priority === "high" || payload.priority === "critical";
    const fcmMessage = {
      message: {
        token: deviceToken,
        notification: {
          title: payload.title,
          body: payload.body,
          ...(payload.image ? { image: payload.image } : {}),
        },
        data: {
          ...payload.data,
          title: payload.title,
          body: payload.body,
          actionUrl: payload.actionUrl,
          privacyHidden: String(Boolean(payload.privacyHidden)),
        },
        android: {
          priority: isHigh ? "HIGH" : "NORMAL",
          ...(payload.tag ? { collapse_key: payload.tag } : {}),
          notification: {
            channel_id: payload.androidChannelId,
            tag: payload.tag || payload.notificationId,
            visibility: payload.privacyHidden ? "PRIVATE" : "PUBLIC",
            default_sound: payload.priority !== "low",
            ...(typeof payload.badgeCount === "number" ? { notification_count: payload.badgeCount } : {}),
            ...(payload.image ? { image: payload.image } : {}),
          },
        },
        apns: {
          headers: {
            "apns-priority": isHigh ? "10" : "5",
            ...(payload.tag ? { "apns-collapse-id": payload.tag.slice(0, 64) } : {}),
          },
          payload: {
            aps: {
              alert: {
                title: payload.title,
                body: payload.body,
              },
              sound: payload.priority === "low" ? undefined : "default",
              ...(typeof payload.badgeCount === "number" ? { badge: payload.badgeCount } : {}),
              "mutable-content": 1,
              "thread-id": payload.tag || payload.category,
            },
          },
          ...(payload.image ? { fcm_options: { image: payload.image } } : {}),
        },
      },
    };

    const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(env.fcmProjectId)}/messages:send`;
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(fcmMessage),
    });

    const bodyText = await resp.text();
    let parsed: { name?: string; error?: { status?: string; message?: string; details?: Array<{ errorCode?: string }> } } = {};
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      /* non-json error */
    }

    if (resp.ok) {
      return {
        ok: true,
        channel: platform === "ios" ? "apns" : "fcm",
        httpStatus: resp.status,
        providerMessageId: parsed.name,
      };
    }

    const detailCode = parsed.error?.details?.[0]?.errorCode || parsed.error?.status || `HTTP_${resp.status}`;
    const permanent =
      resp.status === 404 ||
      resp.status === 410 ||
      detailCode === "UNREGISTERED" ||
      detailCode === "INVALID_ARGUMENT";

    return {
      ok: false,
      channel: platform === "ios" ? "apns" : "fcm",
      httpStatus: resp.status,
      errorCode: detailCode,
      errorDetail: parsed.error?.message || bodyText.slice(0, 240),
      permanentInvalidToken: permanent && detailCode !== "INVALID_ARGUMENT",
    };
  } catch (err) {
    return {
      ok: false,
      channel: platform === "ios" ? "apns" : "fcm",
      httpStatus: 0,
      errorCode: "FCM_NETWORK_ERROR",
      errorDetail: err instanceof Error ? err.message : String(err),
    };
  }
}

// ----------------------------------------------------------------------------
// 2. Web Push (RFC 8292 VAPID + RFC 8291 aes128gcm) — zero external dependencies
// ----------------------------------------------------------------------------
function buildVapidPrivateKeyObject(privateKeyB64Url: string, publicKeyB64Url: string): crypto.KeyObject {
  const pubRaw = base64UrlDecode(publicKeyB64Url);
  if (pubRaw.length !== 65 || pubRaw[0] !== 0x04) {
    throw new Error("Invalid VAPID_PUBLIC_KEY format (expected 65-byte uncompressed P-256 point).");
  }
  const x = base64UrlEncode(pubRaw.subarray(1, 33));
  const y = base64UrlEncode(pubRaw.subarray(33, 65));
  return crypto.createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x,
      y,
      d: privateKeyB64Url.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
    },
    format: "jwk",
  });
}

function encryptWebPushPayload(
  plaintext: Buffer,
  uaPublicKeyB64Url: string,
  authSecretB64Url: string,
): Buffer {
  const uaPublic = base64UrlDecode(uaPublicKeyB64Url);
  const authSecret = base64UrlDecode(authSecretB64Url);
  if (uaPublic.length !== 65 || authSecret.length < 16) {
    throw new Error("Invalid Web Push subscription keys.");
  }

  const localEcdh = crypto.createECDH("prime256v1");
  localEcdh.generateKeys();
  const asPublic = localEcdh.getPublicKey();
  const sharedSecret = localEcdh.computeSecret(uaPublic);
  const salt = crypto.randomBytes(16);

  // RFC 8291 §3.3
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", sharedSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));

  // Add RFC 8188 delimiter (0x02 = last record)
  const padded = Buffer.concat([plaintext, Buffer.from([0x02])]);
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(padded), cipher.final(), cipher.getAuthTag()]);

  // RFC 8188 aes128gcm content-coding header: salt(16) || rs(4 BE) || idlen(1) || keyid(65)
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096, 0);
  const idlen = Buffer.from([asPublic.length]);
  return Buffer.concat([salt, rs, idlen, asPublic, ciphertext]);
}

function isAllowedWebPushEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    // Block loopback / private hosts (SSRF protection)
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return (
      host.endsWith("push.services.mozilla.com") ||
      host.endsWith("fcm.googleapis.com") ||
      host.endsWith("googleapis.com") ||
      host.endsWith("push.apple.com") ||
      host.endsWith("notify.windows.com") ||
      host.endsWith("autopush.prod.mozaws.net")
    );
  } catch {
    return false;
  }
}

export async function sendWebPush(
  subscription: { endpoint: string; p256dh: string; auth: string },
  payload: PushDispatchPayload,
  env: PushProviderEnv = readPushProviderEnv(),
): Promise<PushDeliveryResult> {
  if (!env.vapidPublicKey || !env.vapidPrivateKey || !env.vapidSubject) {
    return {
      ok: false,
      channel: "webpush",
      httpStatus: 0,
      errorCode: "VAPID_NOT_CONFIGURED",
      errorDetail: "Missing VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, or VAPID_SUBJECT.",
      skippedUnconfigured: true,
    };
  }

  if (!isAllowedWebPushEndpoint(subscription.endpoint)) {
    return {
      ok: false,
      channel: "webpush",
      httpStatus: 400,
      errorCode: "INVALID_PUSH_ENDPOINT",
      errorDetail: "Push endpoint is not an allowed HTTPS browser push service.",
      permanentInvalidToken: true,
    };
  }

  try {
    const parsedUrl = new URL(subscription.endpoint);
    const audience = `${parsedUrl.protocol}//${parsedUrl.host}`;
    const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
    const privKey = buildVapidPrivateKeyObject(env.vapidPrivateKey, env.vapidPublicKey);

    const h = base64UrlEncode(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
    const p = base64UrlEncode(Buffer.from(JSON.stringify({ aud: audience, exp, sub: env.vapidSubject })));
    const signer = crypto.createSign("SHA256");
    signer.update(`${h}.${p}`);
    signer.end();
    const sig = signer.sign({ key: privKey, dsaEncoding: "ieee-p1363" });
    const jwt = `${h}.${p}.${base64UrlEncode(sig)}`;

    const body = encryptWebPushPayload(
      Buffer.from(JSON.stringify(payload), "utf8"),
      subscription.p256dh,
      subscription.auth,
    );

    const resp = await fetch(subscription.endpoint, {
      method: "POST",
      headers: {
        Authorization: `vapid t=${jwt}, k=${env.vapidPublicKey}`,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        "Content-Length": String(body.length),
        TTL: payload.priority === "critical" ? "86400" : "21600",
        Urgency: payload.priority === "critical" || payload.priority === "high" ? "high" : payload.priority === "low" ? "low" : "normal",
        ...(payload.tag ? { Topic: payload.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) } : {}),
      },
      body: new Uint8Array(body),
    });

    if (resp.ok || resp.status === 201) {
      return {
        ok: true,
        channel: "webpush",
        httpStatus: resp.status,
        providerMessageId: resp.headers.get("location") || undefined,
      };
    }

    const errText = await resp.text().catch(() => "");
    return {
      ok: false,
      channel: "webpush",
      httpStatus: resp.status,
      errorCode: resp.status === 410 || resp.status === 404 ? "UNREGISTERED" : `HTTP_${resp.status}`,
      errorDetail: errText.slice(0, 240),
      permanentInvalidToken: resp.status === 404 || resp.status === 410,
    };
  } catch (err) {
    return {
      ok: false,
      channel: "webpush",
      httpStatus: 0,
      errorCode: "WEBPUSH_ERROR",
      errorDetail: err instanceof Error ? err.message : String(err),
    };
  }
}
