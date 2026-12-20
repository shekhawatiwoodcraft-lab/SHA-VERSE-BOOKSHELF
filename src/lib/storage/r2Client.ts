import crypto from "node:crypto";

export type R2StorageMode = "off" | "auto" | "always";

export interface R2StorageConfig {
  accountId?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  bucketName?: string;
  publicBaseUrl?: string;
  mode?: R2StorageMode;
  thresholdBooks?: number;
  fetchImpl?: typeof fetch;
}

export interface R2RoutingDecision {
  target: "r2" | "supabase";
  reason: string;
  mode: R2StorageMode;
  thresholdBooks: number;
  currentBookCount: number;
  configured: boolean;
}

const DEFAULT_THRESHOLD_BOOKS = 2000;
const DEFAULT_BUCKET_NAME = "shaverse-books";

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data: Buffer | string | Uint8Array): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function rfc3986Encode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodeCanonicalPath(objectKey: string): string {
  return sanitizeR2ObjectKey(objectKey)
    .split("/")
    .map((seg) => rfc3986Encode(seg))
    .join("/");
}

function toAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

function normalizeR2Mode(raw?: string | null): R2StorageMode {
  const clean = (raw || "").trim().toLowerCase();
  if (clean === "always" || clean === "force" || clean === "on") return "always";
  if (clean === "off" || clean === "disabled" || clean === "false") return "off";
  return "auto";
}

function normalizePublicBaseUrl(raw?: string | null): string {
  const clean = (raw || "").trim().replace(/\/+$/, "");
  if (!clean) return "";
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    if (parsed.username || parsed.password) return "";
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

export function sanitizeR2ObjectKey(rawKey: string): string {
  const clean = rawKey.trim().replace(/^\/+/, "").replace(/\\+/g, "/");
  if (!clean || clean.includes("\0") || clean.length > 512) {
    throw new Error("Invalid R2 object key.");
  }
  const parts = clean.split("/").filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === "." || p === ".." || /[\r\n]/.test(p))) {
    throw new Error("Invalid R2 object key segment.");
  }
  return parts.join("/");
}

export function buildR2PdfObjectKey(params: {
  ownerId: string;
  fileName?: string;
  suffix?: string;
  prefix?: "pdfs" | "optimized" | "migrated";
}): string {
  const safeOwner = params.ownerId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) || "library";
  const folder = params.prefix || "pdfs";
  const rawBase = (params.fileName || "book.pdf")
    .split(/[/\\]/)
    .pop()
    ?.replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(0, 80) || "book.pdf";
  const finalName = rawBase.toLowerCase().endsWith(".pdf") ? rawBase : `${rawBase}.pdf`;
  const unique = (params.suffix || crypto.randomBytes(6).toString("hex")).replace(/[^a-zA-Z0-9_-]/g, "");
  return sanitizeR2ObjectKey(`books/${safeOwner}/${folder}/${Date.now()}_${unique}_${finalName}`);
}

export function decideHybridStorageTarget(params: {
  configured: boolean;
  mode: R2StorageMode;
  thresholdBooks: number;
  currentBookCount: number;
  forceR2?: boolean;
}): R2RoutingDecision {
  const { configured, mode, thresholdBooks, currentBookCount, forceR2 } = params;
  if (!configured) {
    return {
      target: "supabase",
      reason: "r2_not_configured",
      mode,
      thresholdBooks,
      currentBookCount,
      configured: false,
    };
  }
  if (mode === "off") {
    return {
      target: "supabase",
      reason: "r2_mode_off",
      mode,
      thresholdBooks,
      currentBookCount,
      configured: true,
    };
  }
  if (forceR2 || mode === "always") {
    return {
      target: "r2",
      reason: forceR2 ? "force_r2" : "r2_mode_always",
      mode,
      thresholdBooks,
      currentBookCount,
      configured: true,
    };
  }
  if (currentBookCount >= thresholdBooks) {
    return {
      target: "r2",
      reason: "threshold_reached",
      mode,
      thresholdBooks,
      currentBookCount,
      configured: true,
    };
  }
  return {
    target: "supabase",
    reason: "below_threshold",
    mode,
    thresholdBooks,
    currentBookCount,
    configured: true,
  };
}

export function readR2ConfigFromEnv(env: NodeJS.ProcessEnv = process.env): R2StorageConfig {
  const rawThreshold = Number(env.R2_MIGRATION_THRESHOLD_BOOKS ?? DEFAULT_THRESHOLD_BOOKS);
  const thresholdBooks = Number.isFinite(rawThreshold)
    ? Math.max(0, Math.min(1_000_000, Math.floor(rawThreshold)))
    : DEFAULT_THRESHOLD_BOOKS;

  return {
    accountId: (env.R2_ACCOUNT_ID || "").trim(),
    accessKeyId: (env.R2_ACCESS_KEY_ID || "").trim(),
    secretAccessKey: (env.R2_SECRET_ACCESS_KEY || "").trim(),
    bucketName: (env.R2_BUCKET_NAME || DEFAULT_BUCKET_NAME).trim() || DEFAULT_BUCKET_NAME,
    publicBaseUrl: normalizePublicBaseUrl(env.R2_PUBLIC_BASE_URL),
    mode: normalizeR2Mode(env.R2_STORAGE_MODE),
    thresholdBooks,
  };
}

function getSigningKey(secretAccessKey: string, dateStamp: string, region: string, service: string): Buffer {
  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  return hmacSha256(kService, "aws4_request");
}

export class R2StorageClient {
  public readonly accountId: string;
  public readonly bucketName: string;
  public readonly publicBaseUrl: string;
  public readonly mode: R2StorageMode;
  public readonly thresholdBooks: number;

  private readonly accessKeyId: string;
  private readonly secretAccessKey: string;
  private readonly endpointHost: string;
  private readonly publicOrigin: string;
  private readonly publicPathPrefix: string;
  private readonly fetchImpl: typeof fetch;
  private readonly region = "auto";
  private readonly service = "s3";

  constructor(config?: R2StorageConfig) {
    this.accountId = (config?.accountId || "").trim();
    this.accessKeyId = (config?.accessKeyId || "").trim();
    this.secretAccessKey = (config?.secretAccessKey || "").trim();
    this.bucketName = (config?.bucketName || DEFAULT_BUCKET_NAME).trim() || DEFAULT_BUCKET_NAME;
    this.publicBaseUrl = normalizePublicBaseUrl(config?.publicBaseUrl);
    this.mode = normalizeR2Mode(config?.mode);
    const rawThreshold = config?.thresholdBooks ?? DEFAULT_THRESHOLD_BOOKS;
    this.thresholdBooks = Number.isFinite(rawThreshold)
      ? Math.max(0, Math.min(1_000_000, Math.floor(rawThreshold)))
      : DEFAULT_THRESHOLD_BOOKS;
    this.endpointHost = this.accountId ? `${this.accountId}.r2.cloudflarestorage.com` : "";
    this.fetchImpl = config?.fetchImpl ?? fetch;

    if (this.publicBaseUrl) {
      const parsed = new URL(this.publicBaseUrl);
      this.publicOrigin = parsed.origin.toLowerCase();
      this.publicPathPrefix = parsed.pathname.replace(/\/+$/, "");
    } else {
      this.publicOrigin = "";
      this.publicPathPrefix = "";
    }
  }

  public get isConfigured(): boolean {
    return Boolean(
      this.accountId &&
        this.accessKeyId &&
        this.secretAccessKey &&
        this.bucketName &&
        this.publicBaseUrl &&
        /^[a-z0-9-]+$/i.test(this.accountId),
    );
  }

  public decideTarget(currentBookCount: number, forceR2?: boolean): R2RoutingDecision {
    return decideHybridStorageTarget({
      configured: this.isConfigured,
      mode: this.mode,
      thresholdBooks: this.thresholdBooks,
      currentBookCount,
      forceR2,
    });
  }

  public buildPublicUrl(objectKey: string): string {
    if (!this.publicBaseUrl) {
      throw new Error("R2_PUBLIC_BASE_URL is not configured.");
    }
    return `${this.publicBaseUrl}/${encodeCanonicalPath(objectKey)}`;
  }

  public parseR2PublicUrl(rawUrl?: string | null): string | null {
    if (!rawUrl || !this.publicOrigin) return null;
    if (/(?:^|\/|\\)\.\.(?:\/|\\|$)|%2e%2e|\0/i.test(rawUrl)) return null;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.origin.toLowerCase() !== this.publicOrigin) return null;
      let pathPart = parsed.pathname;
      if (this.publicPathPrefix) {
        if (!pathPart.startsWith(`${this.publicPathPrefix}/`)) return null;
        pathPart = pathPart.slice(this.publicPathPrefix.length);
      }
      const decoded = decodeURIComponent(pathPart.replace(/^\/+/, ""));
      return sanitizeR2ObjectKey(decoded);
    } catch {
      return null;
    }
  }

  private signHeaders(params: {
    method: "PUT" | "HEAD" | "DELETE" | "GET";
    objectKey: string;
    payloadHash: string;
    contentType?: string;
    cacheControl?: string;
    now?: Date;
  }): { url: string; headers: Record<string, string> } {
    if (!this.isConfigured) {
      throw new Error("Cloudflare R2 storage is not configured.");
    }
    const cleanKey = sanitizeR2ObjectKey(params.objectKey);
    const canonicalUri = `/${rfc3986Encode(this.bucketName)}/${encodeCanonicalPath(cleanKey)}`;
    const now = params.now ?? new Date();
    const { amzDate, dateStamp } = toAmzDate(now);

    const headerMap: Record<string, string> = {
      host: this.endpointHost,
      "x-amz-content-sha256": params.payloadHash,
      "x-amz-date": amzDate,
    };
    if (params.contentType) {
      headerMap["content-type"] = params.contentType;
    }
    if (params.cacheControl) {
      headerMap["cache-control"] = params.cacheControl;
    }

    const sortedKeys = Object.keys(headerMap).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${headerMap[k].trim()}\n`).join("");
    const signedHeaders = sortedKeys.join(";");

    const canonicalRequest = [
      params.method,
      canonicalUri,
      "",
      canonicalHeaders,
      signedHeaders,
      params.payloadHash,
    ].join("\n");

    const credentialScope = `${dateStamp}/${this.region}/${this.service}/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join("\n");

    const signingKey = getSigningKey(this.secretAccessKey, dateStamp, this.region, this.service);
    const signature = crypto.createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");

    const authorization =
      `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${credentialScope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const outHeaders: Record<string, string> = {
      "x-amz-content-sha256": params.payloadHash,
      "x-amz-date": amzDate,
      Authorization: authorization,
    };
    if (params.contentType) outHeaders["Content-Type"] = params.contentType;
    if (params.cacheControl) outHeaders["Cache-Control"] = params.cacheControl;

    return {
      url: `https://${this.endpointHost}${canonicalUri}`,
      headers: outHeaders,
    };
  }

  public createPresignedPutUrl(params: {
    objectKey: string;
    contentType: string;
    expiresInSeconds?: number;
    now?: Date;
  }): { uploadUrl: string; publicUrl: string; objectKey: string; headers: Record<string, string> } {
    if (!this.isConfigured) {
      throw new Error("Cloudflare R2 storage is not configured.");
    }
    const cleanKey = sanitizeR2ObjectKey(params.objectKey);
    const canonicalUri = `/${rfc3986Encode(this.bucketName)}/${encodeCanonicalPath(cleanKey)}`;
    const now = params.now ?? new Date();
    const { amzDate, dateStamp } = toAmzDate(now);
    const expires = Math.max(60, Math.min(3600, Math.floor(params.expiresInSeconds ?? 900)));
    const credentialScope = `${dateStamp}/${this.region}/${this.service}/aws4_request`;

    const queryPairs: Array<[string, string]> = [
      ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
      ["X-Amz-Credential", `${this.accessKeyId}/${credentialScope}`],
      ["X-Amz-Date", amzDate],
      ["X-Amz-Expires", String(expires)],
      ["X-Amz-SignedHeaders", "content-type;host"],
    ];
    queryPairs.sort((a, b) => a[0].localeCompare(b[0]));
    const canonicalQuery = queryPairs
      .map(([k, v]) => `${rfc3986Encode(k)}=${rfc3986Encode(v)}`)
      .join("&");

    const canonicalHeaders = `content-type:${params.contentType.trim()}\nhost:${this.endpointHost}\n`;
    const canonicalRequest = [
      "PUT",
      canonicalUri,
      canonicalQuery,
      canonicalHeaders,
      "content-type;host",
      "UNSIGNED-PAYLOAD",
    ].join("\n");

    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join("\n");

    const signingKey = getSigningKey(this.secretAccessKey, dateStamp, this.region, this.service);
    const signature = crypto.createHmac("sha256", signingKey).update(stringToSign, "utf8").digest("hex");

    const uploadUrl = `https://${this.endpointHost}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
    return {
      uploadUrl,
      publicUrl: this.buildPublicUrl(cleanKey),
      objectKey: cleanKey,
      headers: {
        "Content-Type": params.contentType.trim(),
      },
    };
  }

  public async putObject(params: {
    objectKey: string;
    bytes: Uint8Array;
    contentType: string;
    cacheControl?: string;
  }): Promise<{ objectKey: string; publicUrl: string; sizeBytes: number; sha256: string }> {
    const cleanKey = sanitizeR2ObjectKey(params.objectKey);
    const payloadHash = sha256Hex(params.bytes);
    const cacheControl = params.cacheControl ?? "public, max-age=31536000, immutable";
    const { url, headers } = this.signHeaders({
      method: "PUT",
      objectKey: cleanKey,
      payloadHash,
      contentType: params.contentType,
      cacheControl,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90_000);
    try {
      const resp = await this.fetchImpl(url, {
        method: "PUT",
        headers,
        body: Buffer.from(params.bytes),
        signal: controller.signal,
      });
      if (!resp.ok) {
        const text = await resp.text().catch(() => "");
        throw new Error(`Cloudflare R2 upload failed (${resp.status}): ${text.slice(0, 180)}`);
      }
      return {
        objectKey: cleanKey,
        publicUrl: this.buildPublicUrl(cleanKey),
        sizeBytes: params.bytes.byteLength,
        sha256: payloadHash,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  public async headObject(objectKey: string): Promise<{ exists: boolean; contentLength: number | null }> {
    const cleanKey = sanitizeR2ObjectKey(objectKey);
    const { url, headers } = this.signHeaders({
      method: "HEAD",
      objectKey: cleanKey,
      payloadHash: "UNSIGNED-PAYLOAD",
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const resp = await this.fetchImpl(url, {
        method: "HEAD",
        headers,
        signal: controller.signal,
      });
      if (resp.status === 404) {
        return { exists: false, contentLength: null };
      }
      if (!resp.ok) {
        throw new Error(`Cloudflare R2 HEAD failed (${resp.status}).`);
      }
      const rawLen = resp.headers.get("content-length");
      const contentLength = rawLen ? Number(rawLen) : null;
      return {
        exists: true,
        contentLength: contentLength !== null && Number.isFinite(contentLength) ? contentLength : null,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  public async deleteObject(objectKey: string): Promise<boolean> {
    const cleanKey = sanitizeR2ObjectKey(objectKey);
    const { url, headers } = this.signHeaders({
      method: "DELETE",
      objectKey: cleanKey,
      payloadHash: "UNSIGNED-PAYLOAD",
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const resp = await this.fetchImpl(url, {
        method: "DELETE",
        headers,
        signal: controller.signal,
      });
      return resp.ok || resp.status === 404;
    } finally {
      clearTimeout(timer);
    }
  }
}
