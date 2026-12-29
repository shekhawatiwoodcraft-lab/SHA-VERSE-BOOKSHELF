/**
 * Lazy OCR bridge + deterministic image preprocessing for scanned pages.
 *
 * Works in both browser (Canvas/Blob -> Tesseract LSTM) and Node workers
 * (RGBA pixel preprocessing -> PNG -> Tesseract LSTM), supporting English,
 * Hindi (Devanagari), and mixed Hindi+English documents.
 */

import type { Worker as TesseractWorker } from "tesseract.js";

export interface OcrParagraphResult {
  text: string;
  /** Normalized confidence in [0, 1]. */
  confidence: number;
  /** Bounding box [x0, y0, x1, y1] in image pixel space when available. */
  bbox?: [number, number, number, number];
}

export interface OcrRecognitionResult {
  paragraphs: OcrParagraphResult[];
  avgConfidence: number;
  ocrEngine: string;
  language: string;
}

export interface OcrWorker {
  recognize: (image: Blob | Buffer | Uint8Array) => Promise<string[]>;
  recognizeDetailed: (image: Blob | Buffer | Uint8Array) => Promise<OcrRecognitionResult>;
  terminate: () => Promise<void>;
}

const VALID_TESSERACT_CODES = new Set([
  "eng",
  "hin",
  "urd",
  "ara",
  "ben",
  "fra",
  "spa",
  "deu",
  "ita",
  "por",
  "rus",
  "tam",
  "tel",
  "guj",
  "pan",
  "mar",
  "kan",
  "mal",
  "nep",
  "san",
  "ori",
]);

const OCR_LANGUAGE_ALIASES: Record<string, string> = {
  "": "eng+hin",
  auto: "eng+hin",
  und: "eng+hin",
  unknown: "eng+hin",
  default: "eng+hin",
  mixed: "eng+hin",
  hinglish: "eng+hin",
  multilingual: "eng+hin",
  hi: "hin+eng",
  hin: "hin+eng",
  hindi: "hin+eng",
  devanagari: "hin+eng",
  "hi+en": "eng+hin",
  "en+hi": "eng+hin",
  "hin+eng": "eng+hin",
  "eng+hin": "eng+hin",
  en: "eng",
  eng: "eng",
  english: "eng",
  ur: "urd+eng",
  urd: "urd+eng",
  urdu: "urd+eng",
  ar: "ara+eng",
  ara: "ara+eng",
  arabic: "ara+eng",
  bn: "ben+eng",
  ben: "ben+eng",
  bengali: "ben+eng",
  bangla: "ben+eng",
  fr: "fra+eng",
  fra: "fra+eng",
  french: "fra+eng",
  es: "spa+eng",
  spa: "spa+eng",
  spanish: "spa+eng",
  de: "deu+eng",
  deu: "deu+eng",
  german: "deu+eng",
  ta: "tam+eng",
  tam: "tam+eng",
  tamil: "tam+eng",
  te: "tel+eng",
  tel: "tel+eng",
  telugu: "tel+eng",
  gu: "guj+eng",
  guj: "guj+eng",
  gujarati: "guj+eng",
  pa: "pan+eng",
  pan: "pan+eng",
  punjabi: "pan+eng",
  mr: "mar+eng",
  mar: "mar+eng",
  marathi: "mar+eng",
  ne: "nep+eng",
  nep: "nep+eng",
  nepali: "nep+eng",
  sa: "san+eng",
  san: "san+eng",
  sanskrit: "san+eng",
  kn: "kan+eng",
  kan: "kan+eng",
  kannada: "kan+eng",
  ml: "mal+eng",
  mal: "mal+eng",
  malayalam: "mal+eng",
  or: "ori+eng",
  ori: "ori+eng",
  odia: "ori+eng",
  oriya: "ori+eng",
  it: "ita+eng",
  ita: "ita+eng",
  italian: "ita+eng",
  pt: "por+eng",
  por: "por+eng",
  portuguese: "por+eng",
  ru: "rus+eng",
  rus: "rus+eng",
  russian: "rus+eng",
  fa: "urd+eng",
  fas: "urd+eng",
  farsi: "urd+eng",
  persian: "urd+eng",
};

/**
 * Map UI / ISO language codes to Tesseract LSTM traineddata language identifiers.
 * Rejects undetermined/invalid tags like "und" so Tesseract never fetches 404 traineddata URLs.
 */
export function resolveOcrLanguage(input?: string): string {
  const raw = (input || "").trim().toLowerCase();
  if (!raw) return "eng+hin";
  if (OCR_LANGUAGE_ALIASES[raw]) {
    return OCR_LANGUAGE_ALIASES[raw];
  }

  // Handle compound tags like "hin+eng" or "en-US" safely
  if (raw.includes("+")) {
    const parts = raw
      .split("+")
      .map((part) => {
        const clean = part.trim().split(/[-_]/)[0];
        if (!clean || clean === "und" || clean === "auto" || clean === "unknown") return "";
        const mapped = OCR_LANGUAGE_ALIASES[clean];
        if (mapped) return mapped.split("+")[0];
        return VALID_TESSERACT_CODES.has(clean) ? clean : "";
      })
      .filter(Boolean);
    const unique = Array.from(new Set(parts));
    if (unique.length > 0) return unique.join("+");
  }

  const base = raw.split(/[-_]/)[0];
  if (OCR_LANGUAGE_ALIASES[base]) {
    return OCR_LANGUAGE_ALIASES[base];
  }
  if (VALID_TESSERACT_CODES.has(base)) {
    return base;
  }
  return "eng+hin";
}

/**
 * Removes isolated salt-and-pepper noise specks (1px dots whose >=7 of 8 neighbors
 * have the opposite luminance polarity) while preserving all real character strokes
 * and Devanagari shirorekha top bars.
 */
export function despeckleRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): Uint8ClampedArray {
  const totalPixels = Math.max(0, width * height);
  const out = new Uint8ClampedArray(totalPixels * 4);
  if (totalPixels === 0 || rgba.length < totalPixels * 4) return out;
  out.set(rgba.subarray(0, totalPixels * 4));
  if (width < 3 || height < 3) return out;

  const getLum = (idx: number) => {
    const p = idx * 4;
    return 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  };

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const cIdx = y * width + x;
      const center = getLum(cIdx);
      const isDark = center < 110;
      const isBright = center > 200;
      if (!isDark && !isBright) continue;

      let oppositeCount = 0;
      let neighborSum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nl = getLum((y + dy) * width + (x + dx));
          neighborSum += nl;
          if (isDark && nl > 195) oppositeCount += 1;
          else if (isBright && nl < 110) oppositeCount += 1;
        }
      }

      if (oppositeCount >= 7) {
        const replacement = Math.min(255, Math.max(0, Math.round(neighborSum / 8)));
        const p = cIdx * 4;
        out[p] = replacement;
        out[p + 1] = replacement;
        out[p + 2] = replacement;
      }
    }
  }

  return out;
}

/**
 * Estimates page skew angle in degrees (within [-6, +6]) using horizontal
 * projection profile variance maximization. Returns 0 for straight pages.
 */
export function estimateSkewAngle(
  gray: Uint8Array,
  width: number,
  height: number,
): number {
  if (width < 64 || height < 64 || gray.length < width * height) return 0;

  // Downsample for speed on large 220-DPI scans
  const step = Math.max(1, Math.floor(Math.max(width, height) / 280));
  const sw = Math.max(16, Math.floor(width / step));
  const sh = Math.max(16, Math.floor(height / step));
  const inkCoords: Array<{ x: number; y: number }> = [];
  const cx = sw / 2;
  const cy = sh / 2;

  for (let y = 0; y < sh; y++) {
    const sy = Math.min(height - 1, y * step);
    for (let x = 0; x < sw; x++) {
      const sx = Math.min(width - 1, x * step);
      if (gray[sy * width + sx] < 145) {
        inkCoords.push({ x: x - cx, y: y - cy });
      }
    }
  }

  if (inkCoords.length < 40) return 0;

  const scoreAngle = (deg: number) => {
    const rad = (deg * Math.PI) / 180;
    const sinA = Math.sin(rad);
    const cosA = Math.cos(rad);
    const bins = new Int32Array(sh + 24);
    const offset = Math.floor(cy) + 12;
    for (const pt of inkCoords) {
      const ry = Math.round(-pt.x * sinA + pt.y * cosA) + offset;
      if (ry >= 0 && ry < bins.length) bins[ry] += 1;
    }
    let energy = 0;
    for (let i = 0; i < bins.length; i++) {
      energy += bins[i] * bins[i];
    }
    return energy;
  };

  const zeroScore = scoreAngle(0);
  let bestAngle = 0;
  let bestScore = zeroScore;

  for (let deg = -6; deg <= 6; deg += 0.5) {
    if (deg === 0) continue;
    const s = scoreAngle(deg);
    if (s > bestScore) {
      bestScore = s;
      bestAngle = deg;
    }
  }

  if (Math.abs(bestAngle) < 1.0 || bestScore < zeroScore * 1.12) {
    return 0;
  }
  return bestAngle;
}

/**
 * Rotates an RGBA image by `-angleDeg` around its center to correct page tilt.
 */
export function deskewRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  angleDeg: number,
): Uint8ClampedArray {
  const totalPixels = Math.max(0, width * height);
  const out = new Uint8ClampedArray(totalPixels * 4);
  if (totalPixels === 0 || rgba.length < totalPixels * 4) return out;
  if (Math.abs(angleDeg) < 0.75) {
    out.set(rgba.subarray(0, totalPixels * 4));
    return out;
  }

  const rad = (-angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;

  for (let y = 0; y < height; y++) {
    const dy = y - cy;
    for (let x = 0; x < width; x++) {
      const dx = x - cx;
      const sx = dx * cosA + dy * sinA + cx;
      const sy = -dx * sinA + dy * cosA + cy;
      const dstIdx = (y * width + x) * 4;

      if (sx < 0 || sx >= width - 1 || sy < 0 || sy >= height - 1) {
        out[dstIdx] = 255;
        out[dstIdx + 1] = 255;
        out[dstIdx + 2] = 255;
        out[dstIdx + 3] = 255;
        continue;
      }

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      const i00 = (y0 * width + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + width * 4;
      const i11 = i01 + 4;

      for (let c = 0; c < 3; c++) {
        const v00 = rgba[i00 + c];
        const v10 = rgba[i10 + c];
        const v01 = rgba[i01 + c];
        const v11 = rgba[i11 + c];
        const top = v00 + (v10 - v00) * fx;
        const bot = v01 + (v11 - v01) * fx;
        out[dstIdx + c] = Math.min(255, Math.max(0, Math.round(top + (bot - top) * fy)));
      }
      out[dstIdx + 3] = 255;
    }
  }

  return out;
}

/**
 * Estimates whether a scanned image is oriented upright (0) or rotated 90 degrees
 * by comparing horizontal vs vertical text-line projection variance.
 */
export function detectOrientationHint(
  gray: Uint8Array,
  width: number,
  height: number,
): 0 | 90 {
  if (width < 64 || height < 64 || gray.length < width * height) return 0;
  const rowCounts = new Int32Array(height);
  const colCounts = new Int32Array(width);
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      if (gray[y * width + x] < 145) {
        rowCounts[y] += 1;
        colCounts[x] += 1;
      }
    }
  }
  const variance = (arr: Int32Array, norm: number) => {
    let sum = 0;
    let sq = 0;
    for (let i = 0; i < arr.length; i += 2) {
      const v = arr[i] / Math.max(1, norm);
      sum += v;
      sq += v * v;
    }
    const n = Math.max(1, Math.ceil(arr.length / 2));
    const mean = sum / n;
    return sq / n - mean * mean;
  };
  const hVar = variance(rowCounts, width);
  const vVar = variance(colCounts, height);
  return vVar > hVar * 2.2 ? 90 : 0;
}

/**
 * Pure TypeScript grayscale + percentile contrast normalization + adaptive
 * thresholding + despeckle + auto-deskew on RGBA pixel arrays. Boosts OCR legibility
 * on faint scans, uneven paper lighting, tilted scans, and Devanagari shirorekha.
 */
export function preprocessRgbaForOcr(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): Uint8ClampedArray {
  const totalPixels = Math.max(0, width * height);
  const out = new Uint8ClampedArray(totalPixels * 4);
  if (totalPixels === 0 || rgba.length < totalPixels * 4) return out;

  const gray = new Uint8Array(totalPixels);
  const hist = new Uint32Array(256);

  for (let i = 0, p = 0; i < totalPixels; i++, p += 4) {
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    const lum = Math.min(255, Math.max(0, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
    gray[i] = lum;
    hist[lum] += 1;
  }

  // 2nd and 98th percentile contrast stretch bounds
  const lowTarget = Math.floor(totalPixels * 0.02);
  const highTarget = Math.floor(totalPixels * 0.98);
  let acc = 0;
  let low = 0;
  let high = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= lowTarget) {
      low = v;
      break;
    }
  }
  acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= highTarget) {
      high = v;
      break;
    }
  }

  // Guard blank/uniform paper scans (narrow dynamic range + no meaningful dark ink outliers)
  // so subtle paper grain is never stretched 10x into fake OCR speckle noise.
  const sortedBoundsGap = high - low;
  if (sortedBoundsGap < 28) {
    const inkCutoff = Math.max(0, low - 18);
    let inkOutliers = 0;
    for (let i = 0; i < totalPixels; i++) {
      if (gray[i] < inkCutoff) inkOutliers += 1;
    }
    if (inkOutliers <= totalPixels * 0.0015) {
      for (let i = 0, p = 0; i < totalPixels; i++, p += 4) {
        out[p] = 255;
        out[p + 1] = 255;
        out[p + 2] = 255;
        out[p + 3] = 255;
      }
      return out;
    }
  }

  const span = Math.max(28, sortedBoundsGap);
  const stretched = new Uint8Array(totalPixels);
  for (let i = 0; i < totalPixels; i++) {
    const norm = Math.round(((gray[i] - low) * 255) / span);
    stretched[i] = Math.min(255, Math.max(0, norm));
  }

  // Soft adaptive Sauvola-like contrast preservation (keeps anti-aliasing for LSTM)
  let sum = 0;
  for (let i = 0; i < totalPixels; i++) sum += stretched[i];
  const mean = sum / totalPixels;
  const darkBias = mean < 140 ? 18 : 0;

  for (let i = 0, p = 0; i < totalPixels; i++, p += 4) {
    let val = stretched[i] + darkBias;
    if (val > 232) val = 255;
    else if (val < 36) val = 0;
    else {
      // Gently boost contrast around dark ink vs paper background
      val = Math.min(255, Math.max(0, Math.round((val - 128) * 1.15 + 134)));
    }
    out[p] = val;
    out[p + 1] = val;
    out[p + 2] = val;
    out[p + 3] = 255;
  }

  if (width >= 64 && height >= 64) {
    const despeckled = despeckleRgba(out, width, height);
    const skewDeg = estimateSkewAngle(stretched, width, height);
    return skewDeg !== 0 ? deskewRgba(despeckled, width, height, skewDeg) : despeckled;
  }

  return out;
}

/** Preprocess a browser Blob onto an offscreen canvas if running in DOM context. */
async function preprocessBlobInBrowser(image: Blob): Promise<Blob> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") {
    return image;
  }
  try {
    const bmp = await createImageBitmap(image);
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bmp.close();
      return image;
    }
    ctx.drawImage(bmp, 0, 0);
    bmp.close();

    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const processed = preprocessRgbaForOcr(imgData.data, canvas.width, canvas.height);
    const targetData = ctx.createImageData(canvas.width, canvas.height);
    targetData.data.set(processed);
    ctx.putImageData(targetData, 0, 0);

    const outBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/png"),
    );
    return outBlob ?? image;
  } catch {
    return image;
  }
}

export async function createOcrWorker(language = "eng"): Promise<OcrWorker> {
  const { createWorker } = await import("tesseract.js");
  const resolvedLang = resolveOcrLanguage(language);
  let activeLang = resolvedLang;
  interface TesseractParagraphShape {
    text?: string;
    confidence?: number;
    bbox?: { x0?: number; y0?: number; x1?: number; y1?: number };
  }
  interface TesseractBlockShape {
    paragraphs?: TesseractParagraphShape[];
  }
  interface TesseractRecognizeData {
    text?: string;
    confidence?: number;
    blocks?: TesseractBlockShape[] | null;
  }

  let worker: TesseractWorker;
  try {
    worker = await createWorker(resolvedLang, 1, {
      errorHandler: () => {
        /* prevent unhandled async worker error crashes when offline or 404 */
      },
    });
  } catch {
    activeLang = "eng";
    worker = await createWorker("eng", 1, {
      errorHandler: () => {
        /* fallback gracefully */
      },
    });
  }

  const recognizeDetailed = async (image: Blob | Buffer | Uint8Array): Promise<OcrRecognitionResult> => {
    const preparedInput =
      typeof Blob !== "undefined" && image instanceof Blob
        ? await preprocessBlobInBrowser(image)
        : image;

    const result = await worker.recognize(preparedInput, {}, { blocks: true, text: true });
    const data = (result?.data ?? {}) as TesseractRecognizeData;
    const docConf = typeof data.confidence === "number" ? Math.max(0, Math.min(1, data.confidence / 100)) : 0.78;

    const fromBlocks: OcrParagraphResult[] = (data.blocks ?? [])
      .flatMap((block) => block?.paragraphs ?? [])
      .map((paragraph) => {
        const text = String(paragraph?.text ?? "")
          .replace(/\s+/g, " ")
          .trim();
        const confRaw = typeof paragraph?.confidence === "number" ? paragraph.confidence / 100 : docConf;
        const b = paragraph?.bbox;
        const bbox: [number, number, number, number] | undefined =
          b &&
          typeof b.x0 === "number" &&
          typeof b.y0 === "number" &&
          typeof b.x1 === "number" &&
          typeof b.y1 === "number"
            ? [
                b.x0,
                b.y0,
                Math.max(0, b.x1 - b.x0),
                Math.max(0, b.y1 - b.y0),
              ]
            : undefined;
        return {
          text,
          confidence: Math.max(0, Math.min(1, confRaw)),
          bbox,
        };
      })
      .filter((p) => p.text.length > 0);

    if (fromBlocks.length) {
      const avg =
        fromBlocks.reduce((acc, item) => acc + item.confidence, 0) / fromBlocks.length;
      return {
        paragraphs: fromBlocks,
        avgConfidence: Number(avg.toFixed(3)),
        ocrEngine: "tesseract-lstm",
        language: activeLang,
      };
    }

    const fallbackChunks: OcrParagraphResult[] = String(data.text ?? "")
      .split(/\n\s*\n/)
      .map((chunk: string) => chunk.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .map((text: string) => ({
        text,
        confidence: Number(docConf.toFixed(3)),
      }));

    return {
      paragraphs: fallbackChunks,
      avgConfidence: Number(docConf.toFixed(3)),
      ocrEngine: "tesseract-lstm",
      language: activeLang,
    };
  };

  return {
    async recognize(image) {
      const detailed = await recognizeDetailed(image);
      return detailed.paragraphs.map((p) => p.text);
    },
    recognizeDetailed,
    async terminate() {
      try {
        await worker.terminate();
      } catch {
        /* ignore */
      }
    },
  };
}
