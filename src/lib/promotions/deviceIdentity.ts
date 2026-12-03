import crypto from "crypto";

export const ANON_DEVICE_COOKIE_NAME = "sv_anon_device";
export const ANON_DEVICE_HEADER_NAME = "x-sv-device-token";
export const NIL_UUID = "00000000-0000-0000-0000-000000000000";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed === NIL_UUID) return false;
  return UUID_REGEX.test(trimmed);
}

export function signDeviceUuid(deviceUuid: string, secret: string): string {
  const normalized = deviceUuid.trim().toLowerCase();
  if (!isValidUuid(normalized)) {
    throw new Error("Cannot sign invalid device UUID");
  }
  const sig = crypto
    .createHmac("sha256", secret)
    .update(normalized, "utf8")
    .digest("base64url");
  return `${normalized}.${sig}`;
}

export function verifySignedDeviceToken(
  rawToken: unknown,
  secret: string,
): { valid: boolean; deviceUuid?: string } {
  if (typeof rawToken !== "string") return { valid: false };
  const trimmed = rawToken.trim();
  const dotIdx = trimmed.indexOf(".");
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) {
    return { valid: false };
  }

  const candidateUuid = trimmed.slice(0, dotIdx).toLowerCase();
  const providedSig = trimmed.slice(dotIdx + 1);
  if (!isValidUuid(candidateUuid)) {
    return { valid: false };
  }

  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(candidateUuid, "utf8")
    .digest("base64url");

  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return { valid: false };
  }

  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return { valid: false };
  }

  return { valid: true, deviceUuid: candidateUuid };
}

export function parseCookieHeader(cookieHeader?: string | null): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader || typeof cookieHeader !== "string") return result;

  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

export function buildAnonDeviceSetCookie(
  signedToken: string,
  options?: { isSecure?: boolean },
): string {
  const encoded = encodeURIComponent(signedToken);
  const isSecure = options?.isSecure !== false;
  if (isSecure) {
    return `${ANON_DEVICE_COOKIE_NAME}=${encoded}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=None; Partitioned`;
  }
  return `${ANON_DEVICE_COOKIE_NAME}=${encoded}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`;
}

export function buildClearAnonDeviceCookie(options?: { isSecure?: boolean }): string {
  const isSecure = options?.isSecure !== false;
  if (isSecure) {
    return `${ANON_DEVICE_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`;
  }
  return `${ANON_DEVICE_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
}

export function isTrustedMutationRequest(params: {
  originHeader?: string | null;
  hostHeader?: string | null;
  forwardedHostHeader?: string | null;
  requestedWithHeader?: string | null;
  allowedOrigins?: Set<string>;
}): boolean {
  const {
    originHeader,
    hostHeader,
    forwardedHostHeader,
    requestedWithHeader,
    allowedOrigins,
  } = params;

  if ((requestedWithHeader || "").toLowerCase() === "xmlhttprequest") {
    if (!originHeader) return true;
  }

  if (!originHeader) {
    return (requestedWithHeader || "").toLowerCase() === "xmlhttprequest";
  }

  try {
    const parsed = new URL(originHeader);
    const requestHost = (forwardedHostHeader || hostHeader || "").split(",")[0].trim().toLowerCase();
    if (requestHost && parsed.host.toLowerCase() === requestHost) {
      return true;
    }
    if (allowedOrigins?.has(parsed.origin)) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}
