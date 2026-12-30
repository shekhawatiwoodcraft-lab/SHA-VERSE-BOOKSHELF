import { resolveClientApiUrl } from "@/lib/ai/apiBase";
import { getAuthTokenForAi } from "@/lib/ai/cache";
import type {
  Block,
  ExtractionQualityReport,
  SemanticChapterPayload,
  SemanticDocumentManifest,
} from "@/lib/reader/types";

function pdfApiUrl(path: string): string {
  return resolveClientApiUrl(path);
}

async function pdfHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const token = await getAuthTokenForAi().catch(() => null);
  const headers: Record<string, string> = {
    "X-Requested-With": "XMLHttpRequest",
    ...(extra || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export interface PdfJobStatusDto {
  jobId: string;
  bookId: string;
  documentVersionId: string | null;
  sourceUrl: string;
  sourceHash: string;
  status: "queued" | "processing" | "completed" | "failed";
  stage:
    | "queued"
    | "analyzing"
    | "extracting"
    | "ocr"
    | "cleaning"
    | "structuring"
    | "validating"
    | "completed"
    | "failed";
  progress: number;
  processedPages: number;
  totalPages: number;
  errorMessage?: string;
}

export interface PdfDocumentStatusDto {
  documentId: string;
  ready: boolean;
  status: string;
  version: number;
  sourceType?: "digital" | "scanned" | "mixed" | null;
  language?: string | null;
  totalPages?: number;
  totalBlocks?: number;
  chapterCount?: number;
  ocrUsed?: boolean;
  qualityReport?: ExtractionQualityReport | null;
  job?: PdfJobStatusDto | null;
}

export interface PdfRemoteSearchHit {
  chapterId: string;
  chapterTitle: string;
  chapterIndex: number;
  page: number;
  blockId: string;
  snippet: string;
  matchIndex: number;
}

const STATUS_TIMEOUT_MS = 350;
const UNREACHABLE_BACKOFF_MS = 60_000;
let backendUnavailableUntil = 0;

export async function fetchPdfDocumentStatus(
  documentId: string,
  signal?: AbortSignal,
): Promise<PdfDocumentStatusDto | null> {
  if (Date.now() < backendUnavailableUntil) return null;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), STATUS_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeoutId);
      return null;
    }
    signal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    const res = await fetch(
      pdfApiUrl(`/api/pdf/documents/${encodeURIComponent(documentId)}/status`),
      { headers: await pdfHeaders(), signal: controller.signal },
    );
    if (!res.ok) {
      if (res.status >= 500) {
        backendUnavailableUntil = Date.now() + UNREACHABLE_BACKOFF_MS;
      }
      return null;
    }
    backendUnavailableUntil = 0;
    return (await res.json()) as PdfDocumentStatusDto;
  } catch {
    if (!signal?.aborted) {
      backendUnavailableUntil = Date.now() + UNREACHABLE_BACKOFF_MS;
    }
    return null;
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function startPdfProcessingJob(
  payload: {
    bookId: string;
    sourceUrl: string;
    title?: string;
    author?: string;
    ocrLanguage?: string;
    forceReprocess?: boolean;
  },
  signal?: AbortSignal,
): Promise<{
  job: PdfJobStatusDto;
  reused: boolean;
  manifest: SemanticDocumentManifest | null;
} | null> {
  try {
    const res = await fetch(pdfApiUrl("/api/pdf/process"), {
      method: "POST",
      headers: await pdfHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
      signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as {
      job: PdfJobStatusDto;
      reused: boolean;
      manifest: SemanticDocumentManifest | null;
    };
  } catch {
    return null;
  }
}

export async function fetchPdfJobStatus(
  jobId: string,
  signal?: AbortSignal,
): Promise<PdfJobStatusDto | null> {
  try {
    const res = await fetch(pdfApiUrl(`/api/pdf/process/${encodeURIComponent(jobId)}`), {
      headers: await pdfHeaders(),
      signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { job?: PdfJobStatusDto };
    return data.job ?? null;
  } catch {
    return null;
  }
}

export async function fetchPdfDocumentManifest(
  documentId: string,
  includeBlocks = true,
  signal?: AbortSignal,
): Promise<{ manifest: SemanticDocumentManifest; blocks?: Block[] } | null> {
  try {
    const qs = includeBlocks ? "?includeBlocks=1" : "";
    const res = await fetch(
      pdfApiUrl(`/api/pdf/documents/${encodeURIComponent(documentId)}${qs}`),
      { headers: await pdfHeaders(), signal },
    );
    if (!res.ok) return null;
    return (await res.json()) as { manifest: SemanticDocumentManifest; blocks?: Block[] };
  } catch {
    return null;
  }
}

export async function fetchPdfChapter(
  documentId: string,
  chapterId: string,
  signal?: AbortSignal,
): Promise<SemanticChapterPayload | null> {
  try {
    const res = await fetch(
      pdfApiUrl(
        `/api/pdf/documents/${encodeURIComponent(documentId)}/chapters/${encodeURIComponent(chapterId)}`,
      ),
      { headers: await pdfHeaders(), signal },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { chapter?: SemanticChapterPayload };
    return data.chapter ?? null;
  } catch {
    return null;
  }
}

export async function searchPdfDocument(
  documentId: string,
  query: string,
  signal?: AbortSignal,
): Promise<PdfRemoteSearchHit[]> {
  try {
    const res = await fetch(
      pdfApiUrl(
        `/api/pdf/documents/${encodeURIComponent(documentId)}/search?q=${encodeURIComponent(query)}`,
      ),
      { headers: await pdfHeaders(), signal },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { hits?: PdfRemoteSearchHit[] };
    return Array.isArray(data.hits) ? data.hits : [];
  } catch {
    return [];
  }
}

export async function reprocessPdfDocument(
  documentId: string,
  payload?: { sourceUrl?: string; title?: string; author?: string; ocrLanguage?: string },
  signal?: AbortSignal,
): Promise<{ job: PdfJobStatusDto; manifest: SemanticDocumentManifest | null } | null> {
  try {
    const res = await fetch(
      pdfApiUrl(`/api/pdf/documents/${encodeURIComponent(documentId)}/reprocess`),
      {
        method: "POST",
        headers: await pdfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload || {}),
        signal,
      },
    );
    if (!res.ok) return null;
    return (await res.json()) as {
      job: PdfJobStatusDto;
      manifest: SemanticDocumentManifest | null;
    };
  } catch {
    return null;
  }
}
