import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import JSZip from "jszip";
import { optimizeImageBuffer } from "./imageProcessor";
import {
  assertSafeZipEntryPath,
  buildOptimizedFilename,
  DEFAULT_MIN_SAVINGS_RATIO,
  evaluateAtomicReplacement,
  resolveConstrainedPath,
} from "./safety";
import type { ComicOptimizationOptions, FormatOptimizationResult } from "./types";

const execFileAsync = promisify(execFile);
const COMIC_IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp"]);

export async function probeSevenZip(): Promise<string | null> {
  for (const bin of ["7z", "7za", "unrar"]) {
    try {
      await execFileAsync(bin, [bin === "unrar" ? "-v" : "--help"], { timeout: 2500 });
      return bin;
    } catch {
      /* continue */
    }
  }
  return null;
}

/**
 * Optimizes CBZ (ZIP comic archive) and safely falls back on CBR unless conversion is supported cleanly.
 */
export async function optimizeComicArchiveFile(params: {
  inputPath: string;
  workDir: string;
  originalFileName: string;
  format: "cbz" | "cbr";
  options?: ComicOptimizationOptions;
}): Promise<FormatOptimizationResult> {
  const { inputPath, workDir, originalFileName, format, options = {} } = params;
  const {
    maxImageWidth = 1600,
    imageQuality = 80,
    minSavingsRatio = DEFAULT_MIN_SAVINGS_RATIO,
  } = options;

  const notes: string[] = [];
  if (!fs.existsSync(inputPath)) {
    return {
      format,
      success: false,
      outputPath: null,
      originalSizeBytes: 0,
      optimizedSizeBytes: 0,
      savingsBytes: 0,
      savingsPercent: 0,
      pageOrChapterCount: 0,
      keptOriginal: true,
      linearized: false,
      mimeType: format === "cbz" ? "application/vnd.comicbook+zip" : "application/vnd.comicbook-rar",
      targetExtension: format,
      notes: ["Input comic archive missing."],
      errorCode: "INPUT_MISSING",
      errorMessage: "Input comic archive missing.",
    };
  }

  const originalBuffer = fs.readFileSync(inputPath);
  const originalSizeBytes = originalBuffer.byteLength;

  if (format === "cbr") {
    const extractor = await probeSevenZip();
    if (!extractor) {
      notes.push("CBR extraction binary (7z/unrar) unavailable; preserved original CBR cleanly.");
      return {
        format: "cbr",
        success: true,
        outputPath: null,
        originalSizeBytes,
        optimizedSizeBytes: originalSizeBytes,
        savingsBytes: 0,
        savingsPercent: 0,
        pageOrChapterCount: 1,
        keptOriginal: true,
        linearized: false,
        mimeType: "application/vnd.comicbook-rar",
        targetExtension: "cbr",
        notes,
      };
    }

    // Safely extract CBR pages into isolated temp directory and repackage as standard optimized CBZ
    const extractDir = resolveConstrainedPath(workDir, `cbr_extract_${Date.now()}`);
    fs.mkdirSync(extractDir, { recursive: true });
    try {
      const args = extractor === "unrar" ? ["x", "-y", inputPath, extractDir] : ["x", "-y", `-o${extractDir}`, inputPath];
      await execFileAsync(extractor, args, { timeout: 60_000 });
      const tempZip = new JSZip();
      let imageCount = 0;

      const walk = (dir: string, relBase = "") => {
        for (const item of fs.readdirSync(dir)) {
          const full = path.join(dir, item);
          const rel = relBase ? `${relBase}/${item}` : item;
          const st = fs.statSync(full);
          if (st.isDirectory()) {
            walk(full, rel);
          } else {
            const safeRel = assertSafeZipEntryPath(rel);
            if (COMIC_IMAGE_EXTS.has(path.posix.extname(safeRel).toLowerCase())) {
              imageCount += 1;
            }
            tempZip.file(safeRel, fs.readFileSync(full));
          }
        }
      };
      walk(extractDir);
      if (imageCount === 0) throw new Error("No comic image pages extracted from CBR.");

      const tmpCbzPath = resolveConstrainedPath(workDir, `converted_${Date.now()}.cbz`);
      fs.writeFileSync(tmpCbzPath, await tempZip.generateAsync({ type: "nodebuffer" }));
      const cbzResult = await optimizeComicArchiveFile({
        inputPath: tmpCbzPath,
        workDir,
        originalFileName: originalFileName.replace(/\.cbr$/i, ".cbz"),
        format: "cbz",
        options,
      });
      try {
        if (fs.existsSync(tmpCbzPath)) fs.unlinkSync(tmpCbzPath);
      } catch {
        /* ignore */
      }
      if (!cbzResult.keptOriginal && cbzResult.outputPath && cbzResult.optimizedSizeBytes < originalSizeBytes * (1 - minSavingsRatio)) {
        return cbzResult;
      }
      return {
        format: "cbr",
        success: true,
        outputPath: null,
        originalSizeBytes,
        optimizedSizeBytes: originalSizeBytes,
        savingsBytes: 0,
        savingsPercent: 0,
        pageOrChapterCount: imageCount,
        keptOriginal: true,
        linearized: false,
        mimeType: "application/vnd.comicbook-rar",
        targetExtension: "cbr",
        notes: ["Kept original CBR because savings threshold was not exceeded."],
      };
    } catch (err) {
      notes.push(`CBR optimization skipped safely: ${err instanceof Error ? err.message : String(err)}`);
      return {
        format: "cbr",
        success: true,
        outputPath: null,
        originalSizeBytes,
        optimizedSizeBytes: originalSizeBytes,
        savingsBytes: 0,
        savingsPercent: 0,
        pageOrChapterCount: 1,
        keptOriginal: true,
        linearized: false,
        mimeType: "application/vnd.comicbook-rar",
        targetExtension: "cbr",
        notes,
      };
    } finally {
      try {
        fs.rmSync(extractDir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  }

  // CBZ optimization
  try {
    const srcZip = await JSZip.loadAsync(originalBuffer);
    const outZip = new JSZip();
    let pageCount = 0;
    let reencodedCount = 0;

    for (const rawName of Object.keys(srcZip.files)) {
      const entry = srcZip.files[rawName];
      if (!entry || entry.dir) continue;
      const safePath = assertSafeZipEntryPath(rawName);
      const rawBuf = await entry.async("nodebuffer");
      const ext = path.posix.extname(safePath).toLowerCase();

      if (COMIC_IMAGE_EXTS.has(ext)) {
        pageCount += 1;
        const processed = await optimizeImageBuffer(rawBuf, {
          sourceExtension: ext.slice(1),
          targetFormat: "webp",
          maxWidth: maxImageWidth,
          quality: imageQuality,
        });
        if (processed.reencoded && processed.buffer.byteLength < rawBuf.byteLength) {
          reencodedCount += 1;
          const nextPath = safePath.slice(0, -ext.length) + `.${processed.extension}`;
          outZip.file(nextPath, processed.buffer, { compression: "DEFLATE", compressionOptions: { level: 6 } });
          continue;
        }
      }

      outZip.file(safePath, rawBuf, { compression: "DEFLATE", compressionOptions: { level: 6 } });
    }

    if (pageCount <= 0) {
      throw new Error("CBZ contains 0 readable comic image pages.");
    }

    const outBuffer = await outZip.generateAsync({ type: "nodebuffer" });
    const decision = evaluateAtomicReplacement({
      originalSizeBytes,
      optimizedSizeBytes: outBuffer.byteLength,
      pageOrChapterCount: pageCount,
      minSavingsRatio,
    });

    if (!decision.shouldReplace) {
      notes.push(`Kept original CBZ (${decision.reason}: ${decision.savingsPercent}% change).`);
      return {
        format: "cbz",
        success: true,
        outputPath: null,
        originalSizeBytes,
        optimizedSizeBytes: originalSizeBytes,
        savingsBytes: 0,
        savingsPercent: 0,
        pageOrChapterCount: pageCount,
        keptOriginal: true,
        linearized: false,
        mimeType: "application/vnd.comicbook+zip",
        targetExtension: "cbz",
        notes,
      };
    }

    const outputPath = resolveConstrainedPath(workDir, buildOptimizedFilename(originalFileName, "cbz"));
    fs.writeFileSync(outputPath, outBuffer, { mode: 0o600 });
    notes.push(`CBZ optimized (${reencodedCount}/${pageCount} pages re-encoded, -${decision.savingsPercent}%).`);

    return {
      format: "cbz",
      success: true,
      outputPath,
      originalSizeBytes,
      optimizedSizeBytes: outBuffer.byteLength,
      savingsBytes: decision.savingsBytes,
      savingsPercent: decision.savingsPercent,
      pageOrChapterCount: pageCount,
      keptOriginal: false,
      linearized: false,
      mimeType: "application/vnd.comicbook+zip",
      targetExtension: "cbz",
      notes,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    notes.push(`CBZ optimization failed safely; preserving original (${msg}).`);
    return {
      format: "cbz",
      success: false,
      outputPath: null,
      originalSizeBytes,
      optimizedSizeBytes: originalSizeBytes,
      savingsBytes: 0,
      savingsPercent: 0,
      pageOrChapterCount: 0,
      keptOriginal: true,
      linearized: false,
      mimeType: "application/vnd.comicbook+zip",
      targetExtension: "cbz",
      notes,
      errorCode: "CBZ_OPTIMIZATION_FAILED",
      errorMessage: msg,
    };
  }
}
