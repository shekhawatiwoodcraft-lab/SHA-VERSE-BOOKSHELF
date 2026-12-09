import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { CompressionDecision, SupportedBookFormat } from "./types";

export const DEFAULT_MIN_SAVINGS_RATIO = 0.05; // > 5% strict threshold
export const DEFAULT_OPTIMIZATION_TIMEOUT_MS = 180_000; // 3 min safety timeout for large books
export const MAX_OPTIMIZABLE_FILE_BYTES = 200 * 1024 * 1024; // 200 MB guard

/**
 * Evaluates zero-data-loss atomic replacement policy:
 * Only replace original when output is valid, has page/chapter count > 0,
 * optimizedSize < originalSize, and savings strictly exceed minSavingsRatio (default > 5%).
 */
export function evaluateAtomicReplacement(params: {
  originalSizeBytes: number;
  optimizedSizeBytes: number;
  pageOrChapterCount: number;
  minSavingsRatio?: number;
}): CompressionDecision {
  const {
    originalSizeBytes,
    optimizedSizeBytes,
    pageOrChapterCount,
    minSavingsRatio = DEFAULT_MIN_SAVINGS_RATIO,
  } = params;

  if (!Number.isFinite(optimizedSizeBytes) || optimizedSizeBytes <= 0) {
    return {
      shouldReplace: false,
      reason: "INVALID_OUTPUT_EMPTY",
      originalSizeBytes,
      optimizedSizeBytes: Math.max(0, optimizedSizeBytes || 0),
      savingsBytes: 0,
      savingsPercent: 0,
    };
  }

  if (!Number.isFinite(pageOrChapterCount) || pageOrChapterCount <= 0) {
    return {
      shouldReplace: false,
      reason: "INVALID_OUTPUT_STRUCTURE",
      originalSizeBytes,
      optimizedSizeBytes,
      savingsBytes: 0,
      savingsPercent: 0,
    };
  }

  if (!Number.isFinite(originalSizeBytes) || originalSizeBytes <= 0) {
    return {
      shouldReplace: false,
      reason: "NO_SIZE_REDUCTION",
      originalSizeBytes: 0,
      optimizedSizeBytes,
      savingsBytes: 0,
      savingsPercent: 0,
    };
  }

  const savingsBytes = originalSizeBytes - optimizedSizeBytes;
  const savingsRatio = savingsBytes / originalSizeBytes;
  const savingsPercent = Number((savingsRatio * 100).toFixed(2));

  if (optimizedSizeBytes >= originalSizeBytes) {
    return {
      shouldReplace: false,
      reason: "NO_SIZE_REDUCTION",
      originalSizeBytes,
      optimizedSizeBytes,
      savingsBytes: 0,
      savingsPercent: 0,
    };
  }

  if (savingsRatio <= minSavingsRatio) {
    return {
      shouldReplace: false,
      reason: "BELOW_MIN_SAVINGS_THRESHOLD",
      originalSizeBytes,
      optimizedSizeBytes,
      savingsBytes,
      savingsPercent,
    };
  }

  return {
    shouldReplace: true,
    reason: "SAVINGS_THRESHOLD_MET",
    originalSizeBytes,
    optimizedSizeBytes,
    savingsBytes,
    savingsPercent,
  };
}

export function sanitizeFileStem(rawName: string): string {
  const base = path.basename(rawName || "book").replace(/\.[^.]+$/, "");
  const clean = base.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return (clean || "book").slice(0, 80);
}

export function buildOptimizedFilename(originalName: string, targetExt?: string): string {
  const cleanOriginal = path.basename(originalName || "book.pdf");
  const extFromName = path.extname(cleanOriginal).replace(/^\./, "").toLowerCase();
  const ext = (targetExt || extFromName || "pdf").replace(/[^a-z0-9]/gi, "").toLowerCase();
  const stem = sanitizeFileStem(cleanOriginal).replace(/^optimized_+/i, "");
  return `optimized_${stem}.${ext}`;
}

export function buildTempUploadObjectPath(userId: string, extension = "pdf"): string {
  const safeUser = userId.replace(/[^a-zA-Z0-9_-]/g, "");
  const safeExt = extension.replace(/[^a-z0-9]/gi, "").toLowerCase() || "pdf";
  const rand = crypto.randomBytes(4).toString("hex");
  return `${safeUser}/temp_uploads/${Date.now()}_${rand}.${safeExt}`;
}

export function buildOptimizedStoragePath(
  userId: string,
  originalName: string,
  targetExt?: string,
): string {
  const safeUser = userId.replace(/[^a-zA-Z0-9_-]/g, "");
  const rand = crypto.randomBytes(4).toString("hex");
  const optimizedName = buildOptimizedFilename(originalName, targetExt);
  return `${safeUser}/files/${Date.now()}_${rand}_${optimizedName}`;
}

export function buildCoverStoragePaths(userId: string, uniqueSeed?: string): {
  coverObjectPath: string;
  thumbnailObjectPath: string;
} {
  const safeUser = userId.replace(/[^a-zA-Z0-9_-]/g, "");
  const seed = (uniqueSeed || `${Date.now()}_${crypto.randomBytes(4).toString("hex")}`).replace(
    /[^a-zA-Z0-9_-]/g,
    "_",
  );
  return {
    coverObjectPath: `${safeUser}/covers/${seed}.webp`,
    thumbnailObjectPath: `${safeUser}/covers/${seed}_thumb_300.webp`,
  };
}

/**
 * Zip-Slip & path traversal guard for archive entry names (EPUB, CBZ, CBR).
 */
export function assertSafeZipEntryPath(entryName: string): string {
  if (!entryName || entryName.includes("\0") || entryName.includes("\\") || entryName.startsWith("/")) {
    throw new Error(`Unsafe archive entry path rejected: "${entryName}"`);
  }
  const normalized = path.posix.normalize(entryName);
  if (
    !normalized ||
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.includes("/../") ||
    normalized.startsWith("/")
  ) {
    throw new Error(`Archive path traversal detected in "${entryName}"`);
  }
  return normalized;
}

/**
 * Resolves a path strictly inside baseDir, preventing local temp directory escapes.
 */
export function resolveConstrainedPath(baseDir: string, fileName: string): string {
  const resolvedBase = path.resolve(baseDir);
  const safeName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, "_");
  const fullPath = path.resolve(resolvedBase, safeName);
  if (fullPath !== resolvedBase && !fullPath.startsWith(resolvedBase + path.sep)) {
    throw new Error(`Path escape rejected for "${fileName}"`);
  }
  return fullPath;
}

export function detectBookFormat(params: {
  fileName?: string | null;
  mimeType?: string | null;
  magicBytes?: Uint8Array | null;
}): SupportedBookFormat | null {
  const { fileName, mimeType, magicBytes } = params;

  if (magicBytes && magicBytes.length >= 4) {
    // PDF: %PDF-
    const headStr = Buffer.from(magicBytes.subarray(0, Math.min(1024, magicBytes.length))).toString("latin1");
    if (headStr.includes("%PDF-")) return "pdf";
    // RAR: Rar!\x1a\x07
    if (
      magicBytes[0] === 0x52 &&
      magicBytes[1] === 0x61 &&
      magicBytes[2] === 0x72 &&
      magicBytes[3] === 0x21
    ) {
      return "cbr";
    }
    // ZIP (EPUB or CBZ): PK\x03\x04
    if (magicBytes[0] === 0x50 && magicBytes[1] === 0x4b) {
      const lower = (fileName || "").toLowerCase();
      if (lower.endsWith(".cbz") || mimeType?.includes("comicbook+zip") || mimeType?.includes("x-cbz")) {
        return "cbz";
      }
      if (headStr.includes("application/epub+zip") || lower.endsWith(".epub") || mimeType?.includes("epub")) {
        return "epub";
      }
    }
  }

  const ext = path.extname((fileName || "").split("?")[0]).toLowerCase();
  if (ext === ".pdf" || mimeType === "application/pdf") return "pdf";
  if (ext === ".epub" || mimeType === "application/epub+zip") return "epub";
  if (ext === ".cbz" || mimeType === "application/vnd.comicbook+zip" || mimeType === "application/x-cbz") {
    return "cbz";
  }
  if (ext === ".cbr" || mimeType === "application/vnd.comicbook-rar" || mimeType === "application/x-cbr") {
    return "cbr";
  }
  return null;
}

export async function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

export function sha256Buffer(buffer: Uint8Array): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

/**
 * Structure-preserving CSS minifier (removes comments & redundant whitespace without breaking @rules or urls).
 */
export function minifyCssSafe(css: string): string {
  if (!css || css.length < 32) return css;
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{}:;,>~])\s*/g, "$1")
    .replace(/;}/g, "}")
    .trim();
}

/**
 * Structure-preserving XHTML/HTML minifier for EPUB documents.
 * Preserves <pre>, <code>, <textarea>, <script>, <style>, and XML declarations verbatim.
 */
export function minifyHtmlSafe(html: string): string {
  if (!html || html.length < 48) return html;
  const preserved: string[] = [];
  const tokenPrefix = "__SV_PRESERVE_BLOCK_";

  let masked = html.replace(
    /<(pre|code|textarea|script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,
    (match) => {
      const idx = preserved.length;
      preserved.push(match);
      return `${tokenPrefix}${idx}__`;
    },
  );

  // Strip HTML comments (keeping conditional/XML comments if any)
  masked = masked.replace(/<!--(?!\[if)[\s\S]*?-->/g, "");
  // Collapse whitespace strictly between tags, preserving single spaces inside text runs
  masked = masked.replace(/>\s+</g, "><").replace(/[ \t\r\n]{2,}/g, " ").trim();

  return masked.replace(/__SV_PRESERVE_BLOCK_(\d+)__/g, (_, i) => preserved[Number(i)] ?? "");
}

/**
 * Structure-preserving SVG minifier for EPUB vector illustrations.
 */
export function minifySvgSafe(svg: string): string {
  if (!svg || svg.length < 48) return svg;
  return svg
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/>\s+</g, "><")
    .replace(/[ \t\r\n]{2,}/g, " ")
    .trim();
}
