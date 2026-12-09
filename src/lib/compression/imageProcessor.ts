import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { resolveConstrainedPath } from "./safety";

const execFileAsync = promisify(execFile);

export type OutputImageFormat = "webp" | "jpeg" | "png";

export interface ProcessedImageResult {
  buffer: Buffer;
  mimeType: string;
  extension: OutputImageFormat;
  width?: number;
  height?: number;
  hasAlpha: boolean;
  reencoded: boolean;
  processor: "sharp" | "pillow" | "none";
}

interface SharpInstance {
  metadata(): Promise<{ width?: number; height?: number; hasAlpha?: boolean; format?: string }>;
  stats(): Promise<{ isOpaque?: boolean }>;
  rotate(): SharpInstance;
  resize(opts: { width?: number; withoutEnlargement?: boolean }): SharpInstance;
  webp(opts: { quality: number; effort?: number }): SharpInstance;
  jpeg(opts: { quality: number; progressive?: boolean; mozjpeg?: boolean }): SharpInstance;
  png(opts: { compressionLevel?: number; palette?: boolean; quality?: number }): SharpInstance;
  toBuffer(): Promise<Buffer>;
}

type SharpFactory = (input: Buffer) => SharpInstance;

let cachedSharp: SharpFactory | null | undefined;
let cachedPillow: boolean | undefined;

export async function getSharpFactory(): Promise<SharpFactory | null> {
  if (cachedSharp !== undefined) return cachedSharp;
  try {
    // Dynamic optional import so environments without native libvips/sharp build cleanly
    const modName = "sharp";
    const mod = (await import(/* @vite-ignore */ modName)) as { default?: SharpFactory };
    cachedSharp = typeof mod.default === "function" ? mod.default : null;
  } catch {
    cachedSharp = null;
  }
  return cachedSharp;
}

export async function hasPythonPillow(): Promise<boolean> {
  if (cachedPillow !== undefined) return cachedPillow;
  try {
    await execFileAsync(
      process.env.PDF_PYTHON_BIN || "python3",
      ["-c", "from PIL import Image; print('ok')"],
      { timeout: 3000 },
    );
    cachedPillow = true;
  } catch {
    cachedPillow = false;
  }
  return cachedPillow;
}

export async function detectImageCapabilities(): Promise<{ sharp: boolean; pillow: boolean }> {
  const [sharpFn, pillowOk] = await Promise.all([getSharpFactory(), hasPythonPillow()]);
  return { sharp: Boolean(sharpFn), pillow: pillowOk };
}

/**
 * Re-compresses/resizes an image buffer using Sharp (preferred) or Pillow fallback.
 * If neither binary/library is available, returns the original buffer with reencoded=false.
 */
export async function optimizeImageBuffer(
  inputBuffer: Buffer,
  options: {
    sourceExtension?: string;
    targetFormat?: OutputImageFormat | "auto";
    maxWidth?: number;
    quality?: number;
    convertOpaquePngTo?: "webp" | "jpeg" | null;
  } = {},
): Promise<ProcessedImageResult> {
  const {
    sourceExtension = "jpg",
    targetFormat = "auto",
    maxWidth = 1600,
    quality = 80,
    convertOpaquePngTo = "webp",
  } = options;

  const normalizedExt = sourceExtension.toLowerCase().replace(/^\./, "");
  const fallbackExt: OutputImageFormat =
    normalizedExt === "png" ? "png" : normalizedExt === "webp" ? "webp" : "jpeg";

  const sharpFactory = await getSharpFactory();
  if (sharpFactory) {
    try {
      const base = sharpFactory(inputBuffer).rotate();
      const meta = await base.metadata();
      let isTransparent = Boolean(meta.hasAlpha);
      if (isTransparent && normalizedExt === "png") {
        try {
          const stats = await sharpFactory(inputBuffer).stats();
          if (stats.isOpaque) isTransparent = false;
        } catch {
          /* keep hasAlpha as reported */
        }
      }

      let chosenFormat: OutputImageFormat;
      if (targetFormat !== "auto") {
        chosenFormat = targetFormat;
      } else if (normalizedExt === "png") {
        chosenFormat = !isTransparent && convertOpaquePngTo ? convertOpaquePngTo : "png";
      } else if (normalizedExt === "webp") {
        chosenFormat = "webp";
      } else {
        chosenFormat = "jpeg";
      }

      let pipeline = sharpFactory(inputBuffer).rotate();
      if (maxWidth > 0 && meta.width && meta.width > maxWidth) {
        pipeline = pipeline.resize({ width: maxWidth, withoutEnlargement: true });
      }

      if (chosenFormat === "webp") {
        pipeline = pipeline.webp({ quality, effort: 4 });
      } else if (chosenFormat === "jpeg") {
        pipeline = pipeline.jpeg({ quality, progressive: true, mozjpeg: true });
      } else {
        pipeline = pipeline.png({ compressionLevel: 9, palette: true, quality });
      }

      const outBuf = await pipeline.toBuffer();
      return {
        buffer: outBuf,
        mimeType: `image/${chosenFormat}`,
        extension: chosenFormat,
        width: meta.width,
        height: meta.height,
        hasAlpha: isTransparent,
        reencoded: true,
        processor: "sharp",
      };
    } catch {
      /* fall through to Pillow / original */
    }
  }

  // Fallback: Python Pillow via execFile (never shell-interpolated)
  if (await hasPythonPillow()) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sv-img-"));
    const id = crypto.randomUUID();
    const inPath = resolveConstrainedPath(tmpDir, `${id}_in.${normalizedExt || "bin"}`);
    const outPath = resolveConstrainedPath(tmpDir, `${id}_out.bin`);
    try {
      fs.writeFileSync(inPath, inputBuffer, { mode: 0o600 });
      const pyScript = `
import json, sys
from PIL import Image, ImageOps
in_p, out_p, target_fmt, max_w, qual, conv_png = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5]), sys.argv[6]
im = Image.open(in_p)
im = ImageOps.exif_transpose(im)
has_alpha = im.mode in ("RGBA", "LA") or ("transparency" in im.info)
if has_alpha and im.mode in ("RGBA", "LA"):
    alpha_band = im.getchannel("A")
    lo, hi = alpha_band.getextrema()
    if lo == 255:
        has_alpha = False
if max_w > 0 and im.width > max_w:
    ratio = max_w / float(im.width)
    im = im.resize((max_w, max(1, int(round(im.height * ratio)))), Image.Resampling.LANCZOS)
if target_fmt == "auto":
    if in_p.lower().endswith(".png"):
        chosen = conv_png if (not has_alpha and conv_png in ("webp", "jpeg")) else "png"
    elif in_p.lower().endswith(".webp"):
        chosen = "webp"
    else:
        chosen = "jpeg"
else:
    chosen = target_fmt
if chosen in ("jpeg",) and im.mode not in ("RGB", "L"):
    im = im.convert("RGB")
elif chosen == "webp" and im.mode not in ("RGB", "RGBA"):
    im = im.convert("RGBA" if has_alpha else "RGB")
save_kwargs = {"quality": qual}
if chosen == "jpeg":
    save_kwargs["optimize"] = True
    save_kwargs["progressive"] = True
elif chosen == "webp":
    save_kwargs["method"] = 4
elif chosen == "png":
    save_kwargs = {"optimize": True}
im.save(out_p, format=chosen.upper(), **save_kwargs)
print(json.dumps({"ext": chosen, "hasAlpha": has_alpha, "width": im.width, "height": im.height}))
`;
      const { stdout } = await execFileAsync(
        process.env.PDF_PYTHON_BIN || "python3",
        ["-c", pyScript, inPath, outPath, targetFormat, String(maxWidth), String(quality), convertOpaquePngTo || "none"],
        { timeout: 30_000 },
      );
      if (fs.existsSync(outPath)) {
        const meta = JSON.parse(stdout.trim()) as {
          ext: OutputImageFormat;
          hasAlpha: boolean;
          width?: number;
          height?: number;
        };
        const outBuf = fs.readFileSync(outPath);
        return {
          buffer: outBuf,
          mimeType: `image/${meta.ext}`,
          extension: meta.ext,
          width: meta.width,
          height: meta.height,
          hasAlpha: Boolean(meta.hasAlpha),
          reencoded: true,
          processor: "pillow",
        };
      }
    } catch {
      /* fallback cleanly to original */
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        /* ignore cleanup errors */
      }
    }
  }

  return {
    buffer: inputBuffer,
    mimeType: `image/${fallbackExt}`,
    extension: fallbackExt,
    hasAlpha: fallbackExt === "png",
    reencoded: false,
    processor: "none",
  };
}
