import { PdfValidationError } from "./pdfValidator";

export const ORIGINAL_BOOKS_BUCKET = "books";
export const PDF_ARTIFACTS_BUCKET = "pdf-artifacts";

export interface StorageObjectRef {
  bucket: string;
  objectPath: string;
}

export function sanitizeStorageObjectPath(rawPath: string): string {
  const clean = rawPath.trim().replace(/^\/+/, "").replace(/\\+/g, "/");
  if (!clean || clean.includes("..") || clean.includes("\0") || clean.length > 512) {
    throw new PdfValidationError("Invalid storage object path.", 400, "INVALID_STORAGE_PATH");
  }
  const parts = clean.split("/").filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === "." || p === ".." || /[\r\n]/.test(p))) {
    throw new PdfValidationError("Invalid storage object path segment.", 400, "INVALID_STORAGE_PATH");
  }
  return parts.join("/");
}

function encodeStoragePath(objectPath: string): string {
  return sanitizeStorageObjectPath(objectPath)
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

export class PdfStorageService {
  private supabaseUrl: string;
  private anonKey: string;
  private secretKey: string;
  private expectedHost: string;

  constructor(config?: {
    supabaseUrl?: string;
    supabaseAnonKey?: string;
    supabaseSecretKey?: string;
  }) {
    this.supabaseUrl = (config?.supabaseUrl || "").replace(/\/+$/, "");
    this.anonKey = config?.supabaseAnonKey || "";
    this.secretKey = config?.supabaseSecretKey || "";
    try {
      this.expectedHost = this.supabaseUrl ? new URL(this.supabaseUrl).hostname.toLowerCase() : "";
    } catch {
      this.expectedHost = "";
    }
  }

  public get isConfigured(): boolean {
    return Boolean(this.supabaseUrl && (this.secretKey || this.anonKey));
  }

  public get hasServiceSigning(): boolean {
    return Boolean(this.supabaseUrl && this.secretKey);
  }

  private headers(userToken?: string | null, contentType?: string): Record<string, string> {
    const key = this.secretKey || this.anonKey;
    const bearer = this.secretKey || userToken || this.anonKey;
    const h: Record<string, string> = {
      apikey: key,
      Authorization: `Bearer ${bearer}`,
    };
    if (contentType) {
      h["Content-Type"] = contentType;
    }
    return h;
  }

  /**
   * Parses a Supabase Storage URL belonging to our configured project host without duplicating files.
   */
  public parseStorageObjectRef(sourceUrl: string): StorageObjectRef | null {
    if (!sourceUrl || !this.expectedHost) return null;
    try {
      const parsed = new URL(sourceUrl);
      if (parsed.hostname.toLowerCase() !== this.expectedHost) {
        return null;
      }
      const match = /^\/storage\/v1\/object\/(?:public|authenticated|sign)\/([^/]+)\/(.+)$/.exec(
        parsed.pathname,
      );
      if (!match) return null;
      const bucket = decodeURIComponent(match[1]);
      const rawObjPath = decodeURIComponent(match[2]);
      return {
        bucket,
        objectPath: sanitizeStorageObjectPath(rawObjPath),
      };
    } catch {
      return null;
    }
  }

  public buildArtifactPrefix(bookId: string, version: number): string {
    return sanitizeStorageObjectPath(`${bookId}/v${version}`);
  }

  public buildCheckpointPath(bookId: string, jobId: string): string {
    return sanitizeStorageObjectPath(`${bookId}/tmp/checkpoint_${jobId}.json`);
  }

  public async uploadJsonArtifact(
    objectPath: string,
    payload: unknown,
    userToken?: string | null,
    bucket = PDF_ARTIFACTS_BUCKET,
  ): Promise<string | null> {
    if (!this.isConfigured) return null;
    const cleanPath = sanitizeStorageObjectPath(objectPath);
    const encoded = encodeStoragePath(cleanPath);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const resp = await fetch(`${this.supabaseUrl}/storage/v1/object/${bucket}/${encoded}`, {
        method: "POST",
        headers: {
          ...this.headers(userToken, "application/json"),
          "x-upsert": "true",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      return resp.ok ? cleanPath : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  public async uploadBinaryArtifact(
    objectPath: string,
    bytes: Uint8Array,
    contentType: "image/png" | "image/webp" | "image/jpeg",
    userToken?: string | null,
    bucket = PDF_ARTIFACTS_BUCKET,
  ): Promise<string | null> {
    if (!this.isConfigured) return null;
    const cleanPath = sanitizeStorageObjectPath(objectPath);
    const encoded = encodeStoragePath(cleanPath);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const resp = await fetch(`${this.supabaseUrl}/storage/v1/object/${bucket}/${encoded}`, {
        method: "POST",
        headers: {
          ...this.headers(userToken, contentType),
          "x-upsert": "true",
        },
        body: Buffer.from(bytes),
        signal: controller.signal,
      });
      return resp.ok ? cleanPath : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  public async downloadJsonArtifact<T>(
    objectPath: string,
    userToken?: string | null,
    bucket = PDF_ARTIFACTS_BUCKET,
  ): Promise<T | null> {
    if (!this.isConfigured) return null;
    const encoded = encodeStoragePath(objectPath);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const resp = await fetch(`${this.supabaseUrl}/storage/v1/object/authenticated/${bucket}/${encoded}`, {
        headers: this.headers(userToken),
        signal: controller.signal,
      });
      if (!resp.ok) return null;
      return (await resp.json()) as T;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  public async deleteArtifacts(
    objectPaths: string[],
    userToken?: string | null,
    bucket = PDF_ARTIFACTS_BUCKET,
  ): Promise<void> {
    if (!this.isConfigured || objectPaths.length === 0) return;
    const cleaned = objectPaths.map((p) => sanitizeStorageObjectPath(p));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      await fetch(`${this.supabaseUrl}/storage/v1/object/${bucket}`, {
        method: "DELETE",
        headers: this.headers(userToken, "application/json"),
        body: JSON.stringify({ prefixes: cleaned }),
        signal: controller.signal,
      });
    } catch {
      /* temporary cleanup failure is non-fatal */
    } finally {
      clearTimeout(timer);
    }
  }

  public async createSignedUrl(params: {
    bucket: string;
    objectPath: string;
    expiresInSeconds?: number;
    userToken?: string | null;
  }): Promise<string | null> {
    if (!this.isConfigured) return null;
    const expiresIn = Math.max(60, Math.min(3600, params.expiresInSeconds ?? 900));
    const encoded = encodeStoragePath(params.objectPath);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const resp = await fetch(
        `${this.supabaseUrl}/storage/v1/object/sign/${encodeURIComponent(params.bucket)}/${encoded}`,
        {
          method: "POST",
          headers: this.headers(params.userToken, "application/json"),
          body: JSON.stringify({ expiresIn }),
          signal: controller.signal,
        },
      );
      if (!resp.ok) return null;
      const body = (await resp.json()) as { signedURL?: string; signedUrl?: string };
      const rel = body.signedURL || body.signedUrl;
      if (!rel) return null;
      if (rel.startsWith("http://") || rel.startsWith("https://")) {
        return rel;
      }
      return `${this.supabaseUrl}/storage/v1${rel.startsWith("/") ? "" : "/"}${rel}`;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
