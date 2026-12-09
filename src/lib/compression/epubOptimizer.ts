import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { optimizeImageBuffer } from "./imageProcessor";
import {
  assertSafeZipEntryPath,
  buildOptimizedFilename,
  DEFAULT_MIN_SAVINGS_RATIO,
  evaluateAtomicReplacement,
  minifyCssSafe,
  minifyHtmlSafe,
  minifySvgSafe,
  resolveConstrainedPath,
} from "./safety";
import type { EpubOptimizationOptions, FormatOptimizationResult } from "./types";

const MAX_EPUB_ENTRIES = 5000;
const MAX_EPUB_UNCOMPRESSED_BYTES = 512 * 1024 * 1024;
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const MARKUP_HTML_EXTENSIONS = new Set([".html", ".xhtml", ".htm"]);

/**
 * Inspects the raw ZIP Local File Header (first entry) to confirm EPUB OCF compliance:
 * Entry #0 MUST be `mimetype`, stored uncompressed (`compressionMethod === 0` / ZIP_STORED).
 */
export function inspectEpubZipMimetypeHeader(zipBuffer: Buffer): {
  valid: boolean;
  firstEntryName: string | null;
  compressionMethod: number | null;
  mimetypeText: string | null;
} {
  if (!zipBuffer || zipBuffer.length < 38) {
    return { valid: false, firstEntryName: null, compressionMethod: null, mimetypeText: null };
  }
  // Local file header signature: 0x04034b50 ("PK\x03\x04")
  if (zipBuffer.readUInt32LE(0) !== 0x04034b50) {
    return { valid: false, firstEntryName: null, compressionMethod: null, mimetypeText: null };
  }
  const compressionMethod = zipBuffer.readUInt16LE(8);
  const compressedSize = zipBuffer.readUInt32LE(18);
  const fileNameLength = zipBuffer.readUInt16LE(26);
  const extraFieldLength = zipBuffer.readUInt16LE(28);
  const nameStart = 30;
  const nameEnd = nameStart + fileNameLength;
  if (nameEnd > zipBuffer.length) {
    return { valid: false, firstEntryName: null, compressionMethod, mimetypeText: null };
  }
  const firstEntryName = zipBuffer.subarray(nameStart, nameEnd).toString("utf8");
  const dataStart = nameEnd + extraFieldLength;
  const dataEnd = dataStart + compressedSize;
  const mimetypeText =
    compressionMethod === 0 && dataEnd <= zipBuffer.length
      ? zipBuffer.subarray(dataStart, dataEnd).toString("utf8")
      : null;

  return {
    valid:
      firstEntryName === "mimetype" &&
      compressionMethod === 0 &&
      mimetypeText === "application/epub+zip",
    firstEntryName,
    compressionMethod,
    mimetypeText,
  };
}

async function countEpubChapters(zip: JSZip): Promise<{ chapterCount: number; opfPath: string | null }> {
  const containerEntry = zip.file("META-INF/container.xml");
  let opfPath: string | null = null;
  if (containerEntry) {
    const xml = await containerEntry.async("string");
    const match = /full-path\s*=\s*["']([^"']+)["']/i.exec(xml);
    if (match?.[1]) {
      opfPath = assertSafeZipEntryPath(match[1]);
    }
  }

  let chapterCount = 0;
  if (opfPath) {
    const opfEntry = zip.file(opfPath);
    if (opfEntry) {
      const opfXml = await opfEntry.async("string");
      const spineMatches = opfXml.match(/<(?:\w+:)?itemref\b/gi);
      if (spineMatches) chapterCount = spineMatches.length;
    }
  }

  if (chapterCount === 0) {
    zip.forEach((relativePath, file) => {
      if (file.dir) return;
      const ext = path.posix.extname(relativePath).toLowerCase();
      if (MARKUP_HTML_EXTENSIONS.has(ext)) {
        chapterCount += 1;
      }
    });
  }

  return { chapterCount, opfPath };
}

/**
 * Optimizes an EPUB archive safely into `optimized_<filename>` without altering the source file.
 */
export async function optimizeEpubFile(params: {
  inputPath: string;
  workDir: string;
  originalFileName: string;
  options?: EpubOptimizationOptions;
}): Promise<FormatOptimizationResult> {
  const { inputPath, workDir, originalFileName, options = {} } = params;
  const {
    maxImageWidth = 1600,
    imageQuality = 80,
    convertOpaquePng = true,
    minifyMarkup = true,
    minSavingsRatio = DEFAULT_MIN_SAVINGS_RATIO,
  } = options;

  const notes: string[] = [];
  if (!fs.existsSync(inputPath)) {
    return {
      format: "epub",
      success: false,
      outputPath: null,
      originalSizeBytes: 0,
      optimizedSizeBytes: 0,
      savingsBytes: 0,
      savingsPercent: 0,
      pageOrChapterCount: 0,
      keptOriginal: true,
      linearized: false,
      mimeType: "application/epub+zip",
      targetExtension: "epub",
      notes: ["Input EPUB file not found."],
      errorCode: "INPUT_MISSING",
      errorMessage: "Input EPUB file not found.",
    };
  }

  const originalBuffer = fs.readFileSync(inputPath);
  const originalSizeBytes = originalBuffer.byteLength;

  try {
    const sourceZip = await JSZip.loadAsync(originalBuffer);
    const entryNames = Object.keys(sourceZip.files);
    if (entryNames.length > MAX_EPUB_ENTRIES) {
      throw new Error(`EPUB entry count (${entryNames.length}) exceeds limit (${MAX_EPUB_ENTRIES}).`);
    }

    const { chapterCount: originalChapters } = await countEpubChapters(sourceZip);
    if (originalChapters <= 0) {
      throw new Error("EPUB has 0 spine chapters or readable XHTML documents.");
    }

    const outZip = new JSZip();
    // EPUB Spec Requirement: `mimetype` MUST be the very first file and uncompressed (ZIP_STORED)
    outZip.file("mimetype", "application/epub+zip", { compression: "STORE" });

    let totalUncompressedBytes = 0;
    let imagesOptimized = 0;
    let markupMinified = 0;
    const pathReplacements = new Map<string, { newRelPath: string; newMime: string }>();

    // Collect & optimize images first so we know any renamed opaque PNG -> WebP/JPEG paths
    const textEntries: Array<{ safePath: string; content: string }> = [];
    const binaryEntries: Array<{ safePath: string; content: Buffer }> = [];

    for (const rawName of entryNames) {
      const entry = sourceZip.files[rawName];
      if (!entry || entry.dir) continue;
      const safePath = assertSafeZipEntryPath(rawName);
      if (safePath === "mimetype") continue;

      const rawBuf = await entry.async("nodebuffer");
      totalUncompressedBytes += rawBuf.byteLength;
      if (totalUncompressedBytes > MAX_EPUB_UNCOMPRESSED_BYTES) {
        throw new Error("EPUB uncompressed payload exceeds 512MB safety ceiling.");
      }

      const ext = path.posix.extname(safePath).toLowerCase();

      if (IMAGE_EXTENSIONS.has(ext) && rawBuf.byteLength > 2048) {
        const processed = await optimizeImageBuffer(rawBuf, {
          sourceExtension: ext.slice(1),
          targetFormat: "auto",
          maxWidth: maxImageWidth,
          quality: imageQuality,
          convertOpaquePngTo: convertOpaquePng ? "jpeg" : null,
        });

        if (processed.reencoded && processed.buffer.byteLength < rawBuf.byteLength) {
          imagesOptimized += 1;
          const nextExt = `.${processed.extension === "jpeg" ? "jpg" : processed.extension}`;
          if (nextExt !== ext && !safePath.endsWith(nextExt)) {
            const newPath = safePath.slice(0, -ext.length) + nextExt;
            pathReplacements.set(safePath, {
              newRelPath: newPath,
              newMime: processed.mimeType,
            });
            binaryEntries.push({ safePath: newPath, content: processed.buffer });
          } else {
            binaryEntries.push({ safePath, content: processed.buffer });
          }
          continue;
        }
      }

      if (
        minifyMarkup &&
        (MARKUP_HTML_EXTENSIONS.has(ext) || ext === ".css" || ext === ".svg")
      ) {
        const rawText = rawBuf.toString("utf8");
        textEntries.push({ safePath, content: rawText });
        continue;
      }

      if (ext === ".opf") {
        textEntries.push({ safePath, content: rawBuf.toString("utf8") });
        continue;
      }

      binaryEntries.push({ safePath, content: rawBuf });
    }

    // Apply any renamed image references to OPF + HTML/CSS + SVG cleanly, then minify
    for (const item of textEntries) {
      let text = item.content;
      const ext = path.posix.extname(item.safePath).toLowerCase();

      if (pathReplacements.size > 0) {
        for (const [oldFullPath, repl] of pathReplacements.entries()) {
          const oldBase = path.posix.basename(oldFullPath);
          const newBase = path.posix.basename(repl.newRelPath);
          if (oldBase !== newBase && text.includes(oldBase)) {
            text = text.split(oldBase).join(newBase);
            if (ext === ".opf") {
              text = text.replace(
                new RegExp(
                  `(<(?:\\w+:)?item\\b[^>]*href=["'][^"']*${newBase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*media-type=["'])image\\/png(["'])`,
                  "gi",
                ),
                `$1${repl.newMime}$2`,
              );
            }
          }
        }
      }

      let finalText = text;
      if (minifyMarkup) {
        if (MARKUP_HTML_EXTENSIONS.has(ext)) {
          finalText = minifyHtmlSafe(text);
        } else if (ext === ".css") {
          finalText = minifyCssSafe(text);
        } else if (ext === ".svg") {
          finalText = minifySvgSafe(text);
        }
        if (finalText.length < text.length) {
          markupMinified += 1;
        } else {
          finalText = text;
        }
      }

      outZip.file(item.safePath, finalText, {
        compression: "DEFLATE",
        compressionOptions: { level: 9 },
      });
    }

    for (const bin of binaryEntries) {
      outZip.file(bin.safePath, bin.content, {
        compression: "DEFLATE",
        compressionOptions: { level: 9 },
      });
    }

    const optimizedBuffer = await outZip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 9 },
    });

    // Strict EPUB OCF verification
    const headerCheck = inspectEpubZipMimetypeHeader(optimizedBuffer);
    if (!headerCheck.valid) {
      throw new Error(
        `Repackaged EPUB failed OCF mimetype header check (first=${headerCheck.firstEntryName}, method=${headerCheck.compressionMethod}).`,
      );
    }

    const verifyZip = await JSZip.loadAsync(optimizedBuffer);
    const { chapterCount: outChapters } = await countEpubChapters(verifyZip);
    if (outChapters < originalChapters) {
      throw new Error(`EPUB chapter count mismatch (${outChapters} vs original ${originalChapters}).`);
    }

    const optimizedSizeBytes = optimizedBuffer.byteLength;
    const decision = evaluateAtomicReplacement({
      originalSizeBytes,
      optimizedSizeBytes,
      pageOrChapterCount: outChapters,
      minSavingsRatio,
    });

    if (!decision.shouldReplace) {
      notes.push(`Kept original EPUB (${decision.reason}: ${decision.savingsPercent}% change).`);
      return {
        format: "epub",
        success: true,
        outputPath: null,
        originalSizeBytes,
        optimizedSizeBytes: originalSizeBytes,
        savingsBytes: 0,
        savingsPercent: 0,
        pageOrChapterCount: originalChapters,
        keptOriginal: true,
        linearized: false,
        mimeType: "application/epub+zip",
        targetExtension: "epub",
        notes,
      };
    }

    const outputPath = resolveConstrainedPath(
      workDir,
      buildOptimizedFilename(originalFileName, "epub"),
    );
    fs.writeFileSync(outputPath, optimizedBuffer, { mode: 0o600 });

    notes.push(
      `EPUB optimized (${imagesOptimized} images compressed, ${markupMinified} HTML/CSS/SVG files minified, mimetype stored uncompressed as entry #0, -${decision.savingsPercent}%).`,
    );

    return {
      format: "epub",
      success: true,
      outputPath,
      originalSizeBytes,
      optimizedSizeBytes,
      savingsBytes: decision.savingsBytes,
      savingsPercent: decision.savingsPercent,
      pageOrChapterCount: outChapters,
      keptOriginal: false,
      linearized: false,
      mimeType: "application/epub+zip",
      targetExtension: "epub",
      notes,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    notes.push(`EPUB optimization failed safely; preserving original (${msg}).`);
    return {
      format: "epub",
      success: false,
      outputPath: null,
      originalSizeBytes,
      optimizedSizeBytes: originalSizeBytes,
      savingsBytes: 0,
      savingsPercent: 0,
      pageOrChapterCount: 0,
      keptOriginal: true,
      linearized: false,
      mimeType: "application/epub+zip",
      targetExtension: "epub",
      notes,
      errorCode: "EPUB_OPTIMIZATION_FAILED",
      errorMessage: msg,
    };
  }
}
