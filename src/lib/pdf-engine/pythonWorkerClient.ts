import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { resolveSafeCachePath, sanitizeLocalTempDir } from "./pdfValidator";
import { validateSemanticDocument, type SemanticDocumentBundle } from "./schema";

const execFileAsync = promisify(execFile);

export interface PythonWorkerHealth {
  available: boolean;
  pymupdf: boolean;
  pillow: boolean;
  ocrEngines: string[];
  pythonVersion?: string;
  checkedAt: number;
  reason?: string;
}

const WORKER_SCRIPT_PATH = path.resolve(process.cwd(), "services/pdf-worker/extract_pdf.py");
let cachedHealth: PythonWorkerHealth | null = null;

/**
 * Probes the isolated Python/PyMuPDF worker via `execFile` (never shell-interpolated).
 * Result is cached in-memory so subsequent PDF jobs incur zero startup overhead when
 * PyMuPDF is absent and immediately fall back to the Node pipeline.
 */
export async function probePythonPdfWorker(forceRefresh = false): Promise<PythonWorkerHealth> {
  if (cachedHealth && !forceRefresh && Date.now() - cachedHealth.checkedAt < 300_000) {
    return cachedHealth;
  }

  if (!fs.existsSync(WORKER_SCRIPT_PATH)) {
    cachedHealth = {
      available: false,
      pymupdf: false,
      pillow: false,
      ocrEngines: [],
      checkedAt: Date.now(),
      reason: "Worker script not found.",
    };
    return cachedHealth;
  }

  try {
    const { stdout } = await execFileAsync(
      process.env.PDF_PYTHON_BIN || "python3",
      [WORKER_SCRIPT_PATH, "--healthcheck"],
      { timeout: 3000 },
    );
    const parsed = JSON.parse(stdout.trim()) as Partial<PythonWorkerHealth>;
    cachedHealth = {
      available: Boolean(parsed.available),
      pymupdf: Boolean(parsed.pymupdf),
      pillow: Boolean(parsed.pillow),
      ocrEngines: Array.isArray(parsed.ocrEngines) ? parsed.ocrEngines : [],
      pythonVersion: parsed.pythonVersion,
      checkedAt: Date.now(),
      reason: parsed.available ? undefined : "PyMuPDF (fitz) is not installed in Python environment.",
    };
  } catch (err) {
    cachedHealth = {
      available: false,
      pymupdf: false,
      pillow: false,
      ocrEngines: [],
      checkedAt: Date.now(),
      reason: err instanceof Error ? err.message : String(err),
    };
  }

  return cachedHealth;
}

export async function tryRunPythonPdfWorker(params: {
  bookId: string;
  documentVersionId: string;
  version: number;
  pdfBytes: Uint8Array;
  title?: string;
  author?: string;
  ocrLanguage?: string;
  enableOcr?: boolean;
  timeoutMs?: number;
}): Promise<{ bundle: SemanticDocumentBundle | null; health: PythonWorkerHealth; fallbackReason?: string }> {
  const health = await probePythonPdfWorker();
  if (!health.available) {
    return {
      bundle: null,
      health,
      fallbackReason: health.reason || "Python PyMuPDF worker unavailable; using Node fallback.",
    };
  }

  const tmpBase = path.join(os.tmpdir(), "shaverse-python-worker");
  sanitizeLocalTempDir(tmpBase);
  const runId = crypto.randomUUID();
  const inPdfPath = resolveSafeCachePath(tmpBase, `${runId}.pdf`);
  const outJsonPath = resolveSafeCachePath(tmpBase, `${runId}.json`);

  try {
    fs.writeFileSync(inPdfPath, params.pdfBytes, { mode: 0o600 });
    const args = [
      WORKER_SCRIPT_PATH,
      "--input",
      inPdfPath,
      "--output",
      outJsonPath,
      "--book-id",
      params.bookId,
      "--document-version-id",
      params.documentVersionId,
      "--version",
      String(params.version),
      "--lang",
      params.ocrLanguage || "auto",
      "--dpi",
      "220",
    ];
    if (params.title) args.push("--title", params.title);
    if (params.author) args.push("--author", params.author);
    if (params.enableOcr !== false) args.push("--enable-ocr");

    await execFileAsync(process.env.PDF_PYTHON_BIN || "python3", args, {
      timeout: params.timeoutMs ?? 120_000,
      maxBuffer: 4 * 1024 * 1024,
    });

    if (!fs.existsSync(outJsonPath)) {
      return { bundle: null, health, fallbackReason: "Python worker produced no output file." };
    }

    const rawJson = fs.readFileSync(outJsonPath, "utf8");
    const parsed = JSON.parse(rawJson) as SemanticDocumentBundle;
    const validation = validateSemanticDocument(parsed);
    if (!validation.valid) {
      return {
        bundle: null,
        health,
        fallbackReason: `Python worker output failed Zod validation: ${validation.errors[0]}`,
      };
    }

    return { bundle: parsed, health };
  } catch (err) {
    return {
      bundle: null,
      health,
      fallbackReason: err instanceof Error ? err.message : String(err),
    };
  } finally {
    try {
      if (fs.existsSync(inPdfPath)) fs.unlinkSync(inPdfPath);
      if (fs.existsSync(outJsonPath)) fs.unlinkSync(outJsonPath);
    } catch {
      /* ignore cleanup */
    }
  }
}
