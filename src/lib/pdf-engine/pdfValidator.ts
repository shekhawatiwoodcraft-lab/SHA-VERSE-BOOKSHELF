import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";

export const MAX_PDF_BYTES = 150 * 1024 * 1024; // 150 MB upper bound
export const DEFAULT_MAX_PDF_PAGES = (() => {
  const raw = Number(process.env.PDF_MAX_PAGES || 1500);
  return Number.isFinite(raw) ? Math.max(1, Math.min(5000, Math.floor(raw))) : 1500;
})();

export class PdfValidationError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 400, code = "PDF_INVALID") {
    super(message);
    this.name = "PdfValidationError";
    this.status = status;
    this.code = code;
  }
}

export function assertSafePdfPageCount(totalPages: number, maxPages = DEFAULT_MAX_PDF_PAGES): void {
  const limit = Math.max(1, Math.min(5000, Math.floor(maxPages || DEFAULT_MAX_PDF_PAGES)));
  if (totalPages > limit) {
    throw new PdfValidationError(
      `PDF exceeds maximum allowed page limit (${totalPages} pages > ${limit} max).`,
      422,
      "PDF_TOO_MANY_PAGES",
    );
  }
}

export function assertNotCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new PdfValidationError("PDF processing job was cancelled.", 499, "JOB_CANCELLED");
  }
}

export function hasPdfMagicSignature(bytes: Uint8Array): boolean {
  if (!bytes || bytes.length < 5) return false;
  // Per PDF specification, %PDF- header may appear anywhere within the first 1024 bytes
  const scanLimit = Math.min(bytes.length - 5, 1024);
  for (let i = 0; i <= scanLimit; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

export function detectPdfEncryptionMarker(bytes: Uint8Array): boolean {
  // Fast heuristic check in tail/header bytes; full check still performed by pdfjs-dist
  const tailSlice = bytes.subarray(Math.max(0, bytes.length - 64 * 1024));
  const tailStr = Buffer.from(tailSlice).toString("latin1");
  return /\/Encrypt\b/.test(tailStr);
}

export function assertValidPdfBuffer(bytes: Uint8Array, mimeType?: string): void {
  if (!bytes || bytes.byteLength === 0) {
    throw new PdfValidationError("PDF payload is empty.", 400, "PDF_EMPTY");
  }
  if (bytes.byteLength > MAX_PDF_BYTES) {
    throw new PdfValidationError(
      `PDF exceeds maximum allowed size of ${Math.round(MAX_PDF_BYTES / (1024 * 1024))} MB.`,
      413,
      "PDF_TOO_LARGE",
    );
  }
  if (mimeType && !/pdf|octet-stream/i.test(mimeType)) {
    throw new PdfValidationError(
      `Unsupported MIME type "${mimeType}". Expected application/pdf.`,
      415,
      "UNSUPPORTED_MIME",
    );
  }
  if (!hasPdfMagicSignature(bytes)) {
    throw new PdfValidationError(
      "File does not contain a valid %PDF- file header.",
      400,
      "INVALID_PDF_HEADER",
    );
  }
}

export function sha256Hex(input: Uint8Array | string): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

function isPrivateOrBlockedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isPrivateOrBlockedIp(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, "").toLowerCase();
  const ipVer = net.isIP(clean);
  if (ipVer === 4) return isPrivateOrBlockedIpv4(clean);
  if (ipVer === 6) {
    if (clean === "::1" || clean === "::") return true;
    if (clean.startsWith("::ffff:")) {
      const mappedV4 = clean.slice(7);
      if (net.isIP(mappedV4) === 4) return isPrivateOrBlockedIpv4(mappedV4);
    }
    if (clean.startsWith("fc") || clean.startsWith("fd")) return true; // ULA
    if (clean.startsWith("fe80")) return true; // Link-local
    return false;
  }
  return false;
}

export interface UrlValidationOptions {
  allowLoopbackOrigins?: string[];
}

export function assertSafePdfSourceUrl(rawUrl: string, options?: UrlValidationOptions): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new PdfValidationError("Invalid PDF source URL.", 400, "INVALID_URL");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new PdfValidationError("Only http/https PDF URLs are permitted.", 400, "UNSAFE_URL_SCHEME");
  }

  if (parsed.username || parsed.password) {
    throw new PdfValidationError("Credentials in PDF URL are not permitted.", 400, "UNSAFE_URL_AUTH");
  }

  const explicitLoopbackAllowed = options?.allowLoopbackOrigins?.includes(parsed.origin) ?? false;
  const host = parsed.hostname.toLowerCase();
  const blockedHosts = new Set([
    "localhost",
    "metadata.google.internal",
    "metadata",
    "169.254.169.254",
  ]);

  if (!explicitLoopbackAllowed) {
    if (blockedHosts.has(host) || host.endsWith(".local") || host.endsWith(".internal")) {
      throw new PdfValidationError("Access to internal/local PDF hosts is blocked.", 403, "SSRF_BLOCKED");
    }
    if (isPrivateOrBlockedIp(host)) {
      throw new PdfValidationError("Access to private network PDF addresses is blocked.", 403, "SSRF_BLOCKED");
    }
  }

  return parsed;
}

/**
 * Confinement helper preventing directory traversal when reading/writing cache files.
 */
export function resolveSafeCachePath(baseDir: string, ...segments: string[]): string {
  const safeBase = path.resolve(baseDir);
  const cleaned = segments.map((s) => s.replace(/[^a-zA-Z0-9._-]/g, "_"));
  const resolved = path.resolve(safeBase, ...cleaned);
  if (resolved !== safeBase && !resolved.startsWith(safeBase + path.sep)) {
    throw new PdfValidationError("Invalid cache path traversal detected.", 400, "PATH_TRAVERSAL");
  }
  return resolved;
}

/**
 * Validates and fetches PDF bytes safely from a remote URL, checking Content-Length,
 * MIME type, redirect SSRF targets, and %PDF- signature.
 */
export async function fetchValidatedPdfBytes(
  sourceUrl: string,
  options?: UrlValidationOptions & { timeoutMs?: number; maxRedirects?: number },
): Promise<{ bytes: Uint8Array; sourceHash: string; finalUrl: string }> {
  const timeoutMs = options?.timeoutMs ?? 45_000;
  const maxRedirects = options?.maxRedirects ?? 4;
  let currentUrl = assertSafePdfSourceUrl(sourceUrl, options).toString();

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let resp: globalThis.Response;
    try {
      resp = await fetch(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          Accept: "application/pdf,application/octet-stream,*/*;q=0.8",
          "User-Agent": "SHA-VERSE-Bookshelf-PDFEngine/1.0",
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get("location");
      if (!loc) {
        throw new PdfValidationError("Redirect missing location header.", 400, "REDIRECT_INVALID");
      }
      const nextUrl = new URL(loc, currentUrl).toString();
      currentUrl = assertSafePdfSourceUrl(nextUrl, options).toString();
      continue;
    }

    if (!resp.ok) {
      throw new PdfValidationError(
        `Unable to download PDF source (HTTP ${resp.status}).`,
        resp.status === 404 ? 404 : 502,
        "PDF_FETCH_FAILED",
      );
    }

    const contentLengthHeader = resp.headers.get("content-length");
    if (contentLengthHeader) {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > MAX_PDF_BYTES) {
        throw new PdfValidationError("Remote PDF exceeds maximum allowed file size.", 413, "PDF_TOO_LARGE");
      }
    }

    const contentType = resp.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (contentType && /text\/html|application\/json|text\/xml/.test(contentType)) {
      throw new PdfValidationError(
        `Remote URL returned "${contentType}" instead of a PDF document.`,
        415,
        "UNSUPPORTED_MIME",
      );
    }

    const arrBuf = await resp.arrayBuffer();
    const bytes = new Uint8Array(arrBuf);
    assertValidPdfBuffer(bytes, contentType);
    return {
      bytes,
      sourceHash: sha256Hex(bytes),
      finalUrl: currentUrl,
    };
  }

  throw new PdfValidationError("Too many redirects while fetching PDF.", 400, "TOO_MANY_REDIRECTS");
}

export function sanitizeLocalTempDir(baseDir: string): void {
  const safeBase = path.resolve(baseDir);
  if (fs.existsSync(safeBase)) {
    const stat = fs.lstatSync(safeBase);
    if (stat.isSymbolicLink()) {
      throw new PdfValidationError("Cache directory must not be a symlink.", 500, "UNSAFE_CACHE_DIR");
    }
  } else {
    fs.mkdirSync(safeBase, { recursive: true, mode: 0o700 });
  }
}
