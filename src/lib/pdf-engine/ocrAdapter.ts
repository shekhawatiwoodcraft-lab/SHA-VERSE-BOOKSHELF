import { resolveOcrLanguage, preprocessRgbaForOcr, type OcrParagraphResult } from "../reader/ocr";
import { encodeRgbaToPngBuffer, normalizeImageToRgba } from "./pngEncoder";

export interface PageImagePayload {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
  kind?: number;
  /** Optional pre-encoded PNG buffer (e.g., from pdftoppm full-page rasterization). */
  pngBuffer?: Buffer;
}

export type OcrProviderMode = "auto" | "document-ai" | "tesseract" | "none";

export interface ServerOcrOutput {
  paragraphs: OcrParagraphResult[];
  avgConfidence: number;
  ocrEngine: "tesseract-lstm" | "document-ai";
  warning?: string;
}

export function resolveOcrProvider(explicit?: OcrProviderMode): OcrProviderMode {
  if (explicit) return explicit;
  const raw = (process.env.OCR_PROVIDER || "auto").trim().toLowerCase();
  if (raw === "document-ai" || raw === "tesseract" || raw === "none" || raw === "auto") {
    return raw;
  }
  return "auto";
}

interface PooledWorker {
  lang: string;
  worker: Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>>;
  lastUsed: number;
}

const workerPool = new Map<string, Promise<PooledWorker>>();

async function resetTesseractWorker(langHint?: string): Promise<void> {
  const tessLang = resolveOcrLanguage(langHint);
  const existing = workerPool.get(tessLang);
  workerPool.delete(tessLang);
  if (existing) {
    try {
      const entry = await existing;
      await entry.worker.terminate();
    } catch {
      /* ignore cleanup error */
    }
  }
}

async function getTesseractWorker(langHint?: string): Promise<PooledWorker> {
  const tessLang = resolveOcrLanguage(langHint);
  let entryPromise = workerPool.get(tessLang);
  if (!entryPromise) {
    entryPromise = (async () => {
      const { createWorker } = await import("tesseract.js");
      let worker: Awaited<ReturnType<typeof createWorker>>;
      const workerOpts = {
        cachePath: "/tmp/shaverse-tessdata",
        logger: () => {
          /* silent in production/test stdout */
        },
        errorHandler: () => {
          /* handled cleanly by recognize/createWorker promise rejection */
        },
      };
      try {
        worker = await createWorker(tessLang, 1, workerOpts);
      } catch {
        // Graceful fallback to English model if multi-language traineddata cannot be fetched
        worker = await createWorker("eng", 1, workerOpts);
      }
      return { lang: tessLang, worker, lastUsed: Date.now() };
    })();
    workerPool.set(tessLang, entryPromise);
    // Avoid stale rejected promises getting stuck in pool across retries
    entryPromise.catch(() => {
      if (workerPool.get(tessLang) === entryPromise) {
        workerPool.delete(tessLang);
      }
    });
  }
  const pooled = await entryPromise;
  pooled.lastUsed = Date.now();
  return pooled;
}

export async function shutdownServerOcrWorkers(): Promise<void> {
  const entries = Array.from(workerPool.values());
  workerPool.clear();
  for (const p of entries) {
    try {
      const entry = await p;
      await entry.worker.terminate();
    } catch {
      /* ignore termination cleanup errors */
    }
  }
}

/**
 * Optional Google Cloud Document AI adapter (activated strictly via server environment
 * variables DOCUMENT_AI_PROCESSOR_NAME and DOCUMENT_AI_ACCESS_TOKEN; never uses LLMs).
 */
async function tryDocumentAiOcr(pngBuffer: Buffer): Promise<ServerOcrOutput | null> {
  const processorName = process.env.DOCUMENT_AI_PROCESSOR_NAME?.trim();
  const accessToken = process.env.DOCUMENT_AI_ACCESS_TOKEN?.trim();
  if (!processorName || !accessToken) return null;

  const endpoint = `https://documentai.googleapis.com/v1/${processorName.replace(/^\/+/, "")}:process`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        rawDocument: {
          content: pngBuffer.toString("base64"),
          mimeType: "image/png",
        },
      }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      return null;
    }

    const payload = (await resp.json()) as {
      document?: {
        text?: string;
        pages?: Array<{
          paragraphs?: Array<{
            layout?: {
              confidence?: number;
              textAnchor?: {
                textSegments?: Array<{ startIndex?: string | number; endIndex?: string | number }>;
              };
            };
          }>;
        }>;
      };
    };

    const fullText = payload.document?.text ?? "";
    const paragraphs: OcrParagraphResult[] = [];
    const docPages = payload.document?.pages ?? [];
    for (const p of docPages) {
      for (const para of p.paragraphs ?? []) {
        const segs = para.layout?.textAnchor?.textSegments ?? [];
        const text = segs
          .map((s) => fullText.slice(Number(s.startIndex || 0), Number(s.endIndex || 0)))
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        if (!text) continue;
        const conf = typeof para.layout?.confidence === "number" ? para.layout.confidence : 0.9;
        paragraphs.push({ text, confidence: Math.max(0, Math.min(1, conf)) });
      }
    }

    if (paragraphs.length === 0 && fullText.trim()) {
      for (const chunk of fullText.split(/\n{2,}/)) {
        const clean = chunk.replace(/\s+/g, " ").trim();
        if (clean) paragraphs.push({ text: clean, confidence: 0.85 });
      }
    }

    const avgConfidence =
      paragraphs.length > 0
        ? paragraphs.reduce((acc, p) => acc + p.confidence, 0) / paragraphs.length
        : 0;
    return { paragraphs, avgConfidence, ocrEngine: "document-ai" };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function recognizePngWithRetry(params: {
  pngBuffer: Buffer;
  languageHint?: string;
  timeoutMs: number;
}): Promise<{ res: Awaited<ReturnType<PooledWorker["worker"]["recognize"]>> | null; timedOut: boolean; error?: unknown }> {
  const { pngBuffer, languageHint, timeoutMs } = params;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const pooled = await getTesseractWorker(languageHint);
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      const recognizePromise = pooled.worker.recognize(pngBuffer);
      const timeoutPromise = new Promise<null>((resolve) => {
        timeoutId = setTimeout(() => resolve(null), timeoutMs);
      });

      const res = await Promise.race([recognizePromise, timeoutPromise]).finally(() => {
        if (timeoutId) clearTimeout(timeoutId);
      });
      if (!res) {
        return { res: null, timedOut: true };
      }
      return { res, timedOut: false };
    } catch (err) {
      await resetTesseractWorker(languageHint);
      if (attempt === 1) {
        return { res: null, timedOut: false, error: err };
      }
    }
  }
  return { res: null, timedOut: false };
}

/**
 * Runs deterministic OCR (optional Document AI -> default Tesseract.js LSTM)
 * on extracted PDF raster image payloads after contrast normalization, despeckling,
 * deskewing & adaptive thresholding.
 */
export async function runServerOcrOnImages(params: {
  images: PageImagePayload[];
  languageHint?: string;
  timeoutMs?: number;
  provider?: OcrProviderMode;
}): Promise<ServerOcrOutput> {
  const { images, languageHint, timeoutMs = 25_000 } = params;
  const providerMode = resolveOcrProvider(params.provider);

  if (providerMode === "none") {
    return {
      paragraphs: [],
      avgConfidence: 0,
      ocrEngine: "tesseract-lstm",
      warning: "OCR skipped because OCR_PROVIDER is configured as none.",
    };
  }

  if (!images || images.length === 0) {
    return {
      paragraphs: [],
      avgConfidence: 0,
      ocrEngine: "tesseract-lstm",
      warning: "No raster images available for OCR on this page.",
    };
  }

  const allParagraphs: OcrParagraphResult[] = [];
  let usedEngine: "tesseract-lstm" | "document-ai" = "tesseract-lstm";

  for (const img of images) {
    let pngBuffer: Buffer;
    if (img.pngBuffer && img.pngBuffer.length > 0) {
      pngBuffer = img.pngBuffer;
    } else {
      if (img.width < 16 || img.height < 16) continue;
      const rgba = normalizeImageToRgba(img);
      const enhanced = preprocessRgbaForOcr(rgba, img.width, img.height);
      pngBuffer = encodeRgbaToPngBuffer(enhanced, img.width, img.height);
    }

    if (providerMode === "auto" || providerMode === "document-ai") {
      const docAi = await tryDocumentAiOcr(pngBuffer);
      if (docAi && docAi.paragraphs.length > 0) {
        usedEngine = "document-ai";
        allParagraphs.push(...docAi.paragraphs);
        continue;
      }
      if (providerMode === "document-ai") {
        return {
          paragraphs: allParagraphs,
          avgConfidence:
            allParagraphs.length > 0
              ? allParagraphs.reduce((s, p) => s + p.confidence, 0) / allParagraphs.length
              : 0,
          ocrEngine: "document-ai",
          warning: "Document AI OCR requested but credentials or response unavailable.",
        };
      }
    }

    const { res, timedOut, error } = await recognizePngWithRetry({
      pngBuffer,
      languageHint,
      timeoutMs,
    });

    if (timedOut) {
      return {
        paragraphs: allParagraphs,
        avgConfidence:
          allParagraphs.length > 0
            ? allParagraphs.reduce((s, p) => s + p.confidence, 0) / allParagraphs.length
            : 0,
        ocrEngine: usedEngine,
        warning: "OCR recognition timed out on a complex scanned image.",
      };
    }

    if (error || !res) {
      return {
        paragraphs: allParagraphs,
        avgConfidence:
          allParagraphs.length > 0
            ? allParagraphs.reduce((s, p) => s + p.confidence, 0) / allParagraphs.length
            : 0,
        ocrEngine: usedEngine,
        warning: `OCR fallback warning: ${error instanceof Error ? error.message : String(error ?? "unknown")}`,
      };
    }

    const rawText = String(res.data?.text || "");
    const pageConf =
      typeof res.data?.confidence === "number"
        ? Math.max(0, Math.min(1, res.data.confidence / 100))
        : 0.72;

    const dataParagraphs = (
      res.data as unknown as {
        paragraphs?: Array<{
          text?: string;
          confidence?: number;
          bbox?: { x0: number; y0: number; x1: number; y1: number };
        }>;
      }
    )?.paragraphs;

    if (Array.isArray(dataParagraphs) && dataParagraphs.length > 0) {
      for (const p of dataParagraphs) {
        const clean = (p.text || "").replace(/\s*\n\s*/g, " ").trim();
        if (!clean) continue;
        const conf =
          typeof p.confidence === "number"
            ? Math.max(0, Math.min(1, p.confidence / 100))
            : pageConf;
        allParagraphs.push({
          text: clean,
          confidence: conf,
          bbox: p.bbox
            ? [
                p.bbox.x0,
                p.bbox.y0,
                Math.max(0, p.bbox.x1 - p.bbox.x0),
                Math.max(0, p.bbox.y1 - p.bbox.y0),
              ]
            : undefined,
        });
      }
    } else {
      for (const chunk of rawText.split(/\n{2,}/)) {
        const clean = chunk.replace(/\s*\n\s*/g, " ").trim();
        if (clean) {
          allParagraphs.push({ text: clean, confidence: pageConf });
        }
      }
    }
  }

  const avgConfidence =
    allParagraphs.length > 0
      ? allParagraphs.reduce((acc, p) => acc + p.confidence, 0) / allParagraphs.length
      : 0;

  return {
    paragraphs: allParagraphs,
    avgConfidence,
    ocrEngine: usedEngine,
  };
}
