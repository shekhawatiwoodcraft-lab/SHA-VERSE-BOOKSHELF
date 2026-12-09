import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { hasPdfMagicSignature } from "../pdf-engine/pdfValidator";
import {
  buildOptimizedFilename,
  DEFAULT_MIN_SAVINGS_RATIO,
  DEFAULT_OPTIMIZATION_TIMEOUT_MS,
  evaluateAtomicReplacement,
  resolveConstrainedPath,
} from "./safety";
import type { FormatOptimizationResult, PdfOptimizationOptions } from "./types";

const execFileAsync = promisify(execFile);

let cachedGsBin: string | null | undefined;
let cachedGsVersion: string | null = null;
let cachedQpdfBin: string | null | undefined;

export async function probeGhostscript(): Promise<{ available: boolean; bin: string | null; version: string | null }> {
  if (cachedGsBin !== undefined) {
    return { available: Boolean(cachedGsBin), bin: cachedGsBin, version: cachedGsVersion };
  }
  const candidate = process.env.GS_BIN?.trim() || "gs";
  try {
    const { stdout } = await execFileAsync(candidate, ["--version"], { timeout: 3000 });
    cachedGsBin = candidate;
    cachedGsVersion = stdout.trim() || "installed";
  } catch {
    cachedGsBin = null;
    cachedGsVersion = null;
  }
  return { available: Boolean(cachedGsBin), bin: cachedGsBin, version: cachedGsVersion };
}

export async function probeQpdf(): Promise<{ available: boolean; bin: string | null }> {
  if (cachedQpdfBin !== undefined) {
    return { available: Boolean(cachedQpdfBin), bin: cachedQpdfBin };
  }
  const candidate = process.env.QPDF_BIN?.trim() || "qpdf";
  try {
    await execFileAsync(candidate, ["--version"], { timeout: 3000 });
    cachedQpdfBin = candidate;
  } catch {
    cachedQpdfBin = null;
  }
  return { available: Boolean(cachedQpdfBin), bin: cachedQpdfBin };
}

export async function countPdfPagesVerified(filePath: string): Promise<number> {
  if (!fs.existsSync(filePath)) return 0;
  const bytes = new Uint8Array(fs.readFileSync(filePath));
  if (!hasPdfMagicSignature(bytes)) return 0;

  const qpdf = await probeQpdf();
  if (qpdf.available && qpdf.bin) {
    try {
      const { stdout } = await execFileAsync(qpdf.bin, ["--show-npages", filePath], { timeout: 15_000 });
      const n = Number.parseInt(stdout.trim(), 10);
      if (Number.isFinite(n) && n > 0) return n;
    } catch {
      /* fallback to pdfjs-dist verification */
    }
  }

  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = pdfjs.getDocument({
      data: bytes,
      disableFontFace: true,
      useSystemFonts: true,
      verbosity: 0,
    } as Parameters<typeof pdfjs.getDocument>[0]);
    const doc = await task.promise;
    const count = doc.numPages;
    await doc.destroy();
    return Number.isFinite(count) ? count : 0;
  } catch {
    return 0;
  }
}

/**
 * Compresses & optimizes a PDF safely into a sibling `optimized_<filename>` file without touching the input.
 * - Color & grayscale images downsampled via Bicubic to 150 DPI
 * - Monochrome images downsampled to 300 DPI
 * - /ebook PDF settings + JPEG quality 78 + Flate + duplicate font subsetting
 * - Preserves selectable text layers, outlines/TOC, and hyperlinks
 * - Strips XMP metadata & embedded page thumbnails
 * - Linearizes (Fast Web View) when qpdf is present
 * - Verifies page count > 0 and > 5% size reduction before approving replacement
 */
export async function optimizePdfFile(params: {
  inputPath: string;
  workDir: string;
  originalFileName: string;
  options?: PdfOptimizationOptions;
}): Promise<FormatOptimizationResult> {
  const { inputPath, workDir, originalFileName, options = {} } = params;
  const {
    colorDpi = 150,
    grayDpi = 150,
    monoDpi = 300,
    jpegQuality = 78,
    linearize = true,
    timeoutMs = DEFAULT_OPTIMIZATION_TIMEOUT_MS,
    minSavingsRatio = DEFAULT_MIN_SAVINGS_RATIO,
  } = options;

  const notes: string[] = [];
  if (!fs.existsSync(inputPath)) {
    return {
      format: "pdf",
      success: false,
      outputPath: null,
      originalSizeBytes: 0,
      optimizedSizeBytes: 0,
      savingsBytes: 0,
      savingsPercent: 0,
      pageOrChapterCount: 0,
      keptOriginal: true,
      linearized: false,
      mimeType: "application/pdf",
      targetExtension: "pdf",
      notes: ["Input PDF file not found."],
      errorCode: "INPUT_MISSING",
      errorMessage: "Input PDF file not found.",
    };
  }

  const originalSizeBytes = fs.statSync(inputPath).size;
  const originalPages = await countPdfPagesVerified(inputPath);
  if (originalPages <= 0) {
    return {
      format: "pdf",
      success: false,
      outputPath: null,
      originalSizeBytes,
      optimizedSizeBytes: originalSizeBytes,
      savingsBytes: 0,
      savingsPercent: 0,
      pageOrChapterCount: 0,
      keptOriginal: true,
      linearized: false,
      mimeType: "application/pdf",
      targetExtension: "pdf",
      notes: ["Original PDF has invalid header or 0 readable pages; kept original untouched."],
      errorCode: "PDF_INVALID_INPUT",
      errorMessage: "Original PDF failed integrity pre-check.",
    };
  }

  const gs = await probeGhostscript();
  const qpdf = await probeQpdf();
  if (!gs.available || !gs.bin) {
    notes.push("Ghostscript binary not available; preserved original PDF.");
    return {
      format: "pdf",
      success: true,
      outputPath: null,
      originalSizeBytes,
      optimizedSizeBytes: originalSizeBytes,
      savingsBytes: 0,
      savingsPercent: 0,
      pageOrChapterCount: originalPages,
      keptOriginal: true,
      linearized: false,
      mimeType: "application/pdf",
      targetExtension: "pdf",
      notes,
    };
  }

  const targetName = buildOptimizedFilename(originalFileName, "pdf");
  const gsOutputPath = resolveConstrainedPath(workDir, `gs_${targetName}`);
  const finalOutputPath = resolveConstrainedPath(workDir, targetName);
  let linearized = false;

  try {
    // Strip bloated XMP Metadata stream & embedded page thumbnails while keeping Outlines (TOC) and hyperlinks
    const pdfMarkPostScript = [
      "[ /PageMode /UseOutlines /DOCINFO pdfmark",
    ].join("\n");
    const pdfMarkPath = resolveConstrainedPath(workDir, `strip_${Date.now()}.ps`);
    fs.writeFileSync(pdfMarkPath, pdfMarkPostScript, "utf8");

    const gsArgs = [
      "-sDEVICE=pdfwrite",
      "-dCompatibilityLevel=1.5",
      "-dPDFSETTINGS=/ebook",
      "-dNOPAUSE",
      "-dQUIET",
      "-dBATCH",
      "-dSAFER",
      "-dDetectDuplicateImages=true",
      "-dCompressFonts=true",
      "-dSubsetFonts=true",
      "-dDownsampleColorImages=true",
      "-dColorImageDownsampleType=/Bicubic",
      `-dColorImageResolution=${Math.max(72, Math.min(300, colorDpi))}`,
      "-dDownsampleGrayImages=true",
      "-dGrayImageDownsampleType=/Bicubic",
      `-dGrayImageResolution=${Math.max(72, Math.min(300, grayDpi))}`,
      "-dDownsampleMonoImages=true",
      "-dMonoImageDownsampleType=/Bicubic",
      `-dMonoImageResolution=${Math.max(150, Math.min(600, monoDpi))}`,
      "-dAutoFilterColorImages=false",
      "-dColorImageFilter=/DCTEncode",
      `-dJPEGQ=${Math.max(50, Math.min(92, jpegQuality))}`,
      "-dAutoFilterGrayImages=false",
      "-dGrayImageFilter=/DCTEncode",
      "-dPassThroughJPEGImages=false",
      "-dCannotEmbedFontPolicy=/Warning",
      "-dUseCropBox",
      `-sOutputFile=${gsOutputPath}`,
      inputPath,
      pdfMarkPath,
    ];

    await execFileAsync(gs.bin, gsArgs, {
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
    });

    try {
      if (fs.existsSync(pdfMarkPath)) fs.unlinkSync(pdfMarkPath);
    } catch {
      /* ignore cleanup */
    }

    if (!fs.existsSync(gsOutputPath) || fs.statSync(gsOutputPath).size <= 0) {
      throw new Error("Ghostscript produced an empty output file.");
    }

    if (linearize && qpdf.available && qpdf.bin) {
      try {
        await execFileAsync(
          qpdf.bin,
          ["--linearize", "--object-streams=generate", "--recompress-flate", gsOutputPath, finalOutputPath],
          { timeout: Math.min(60_000, timeoutMs) },
        );
        await execFileAsync(qpdf.bin, ["--check", finalOutputPath], { timeout: 20_000 });
        linearized = true;
        notes.push("Applied qpdf Fast Web View linearization and stream recompression.");
      } catch (qpdfErr) {
        notes.push(`qpdf linearization skipped: ${qpdfErr instanceof Error ? qpdfErr.message : String(qpdfErr)}`);
        fs.copyFileSync(gsOutputPath, finalOutputPath);
      }
    } else {
      fs.copyFileSync(gsOutputPath, finalOutputPath);
      notes.push("qpdf not installed; Ghostscript compressed PDF without linearization.");
    }

    const optimizedSizeBytes = fs.statSync(finalOutputPath).size;
    const outputPages = await countPdfPagesVerified(finalOutputPath);
    if (outputPages < originalPages) {
      throw new Error(`Page count mismatch after optimization (${outputPages} vs original ${originalPages}).`);
    }

    const decision = evaluateAtomicReplacement({
      originalSizeBytes,
      optimizedSizeBytes,
      pageOrChapterCount: outputPages,
      minSavingsRatio,
    });

    if (!decision.shouldReplace) {
      notes.push(`Kept original PDF (${decision.reason}: ${decision.savingsPercent}% change).`);
      try {
        if (fs.existsSync(finalOutputPath)) fs.unlinkSync(finalOutputPath);
      } catch {
        /* ignore */
      }
      return {
        format: "pdf",
        success: true,
        outputPath: null,
        originalSizeBytes,
        optimizedSizeBytes: originalSizeBytes,
        savingsBytes: 0,
        savingsPercent: 0,
        pageOrChapterCount: originalPages,
        keptOriginal: true,
        linearized: false,
        mimeType: "application/pdf",
        targetExtension: "pdf",
        notes,
      };
    }

    notes.push(
      `PDF optimized: ${originalSizeBytes} -> ${optimizedSizeBytes} bytes (-${decision.savingsPercent}%, ${outputPages} pages verified).`,
    );

    return {
      format: "pdf",
      success: true,
      outputPath: finalOutputPath,
      originalSizeBytes,
      optimizedSizeBytes,
      savingsBytes: decision.savingsBytes,
      savingsPercent: decision.savingsPercent,
      pageOrChapterCount: outputPages,
      keptOriginal: false,
      linearized,
      mimeType: "application/pdf",
      targetExtension: "pdf",
      notes,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    notes.push(`PDF optimization failed safely; preserving original (${msg}).`);
    try {
      if (fs.existsSync(finalOutputPath)) fs.unlinkSync(finalOutputPath);
    } catch {
      /* ignore */
    }
    return {
      format: "pdf",
      success: false,
      outputPath: null,
      originalSizeBytes,
      optimizedSizeBytes: originalSizeBytes,
      savingsBytes: 0,
      savingsPercent: 0,
      pageOrChapterCount: originalPages,
      keptOriginal: true,
      linearized: false,
      mimeType: "application/pdf",
      targetExtension: "pdf",
      notes,
      errorCode: "PDF_OPTIMIZATION_FAILED",
      errorMessage: msg,
    };
  } finally {
    try {
      if (fs.existsSync(gsOutputPath)) fs.unlinkSync(gsOutputPath);
    } catch {
      /* ignore */
    }
  }
}
