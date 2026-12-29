/**
 * Drives PDF → flowing text extraction with hybrid backend manifest hydration,
 * offline-first IndexedDB cache, and progressive page-by-page streaming so
 * the reader remains responsive across small digital books and 500+ page PDFs.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { extractReflowBook } from "@/lib/reader/extract";
import { clearCachedBook, loadCachedBook, saveCachedBook } from "@/lib/reader/cache";
import {
  fetchPdfChapter,
  fetchPdfDocumentManifest,
  fetchPdfDocumentStatus,
  startPdfProcessingJob,
} from "@/lib/reader/pdfEngineClient";
import {
  FLOW_ALGORITHM_VERSION,
  REFLOW_MODEL_VERSION,
  type Block,
  type ExtractionQualityReport,
  type ReflowBook,
} from "@/lib/reader/types";
import { reconcileRunsWithBlockText } from "@/lib/reader/integrity";

interface Options {
  bookId?: string;
  url?: string;
  title?: string;
  author?: string;
  metadataLanguage?: string;
  enabled: boolean;
  ocr?: boolean;
  ocrLanguage?: string;
}

interface State {
  book: ReflowBook | null;
  status: "idle" | "cached" | "extracting" | "ready" | "error";
  stageLabel: string;
  progress: number;
  pagesDone: number;
  totalPages: number;
  error: string | null;
  fromCache: boolean;
  qualityReport: ExtractionQualityReport | null;
  documentVersion: number;
}

const INITIAL: State = {
  book: null,
  status: "idle",
  stageLabel: "Preparing Flowing Text…",
  progress: 0,
  pagesDone: 0,
  totalPages: 0,
  error: null,
  fromCache: false,
  qualityReport: null,
  documentVersion: 1,
};

function manifestToReflowBook(
  manifest: NonNullable<Awaited<ReturnType<typeof fetchPdfDocumentManifest>>>["manifest"],
  blocks: Block[],
  fallbackTitle?: string,
  fallbackAuthor?: string,
): ReflowBook {
  const safeBlocks = blocks.map((b) => {
    if ((b.type === "paragraph" || b.type === "heading") && b.runs) {
      const reconciled = reconcileRunsWithBlockText(b.text, b.runs);
      if (reconciled.repaired) {
        return { ...b, runs: reconciled.runs };
      }
    }
    return b;
  });

  return {
    version: REFLOW_MODEL_VERSION,
    bookId: manifest.bookId,
    meta: {
      title: fallbackTitle || "Document",
      author: fallbackAuthor,
      language: manifest.primaryLanguage,
      totalPages: manifest.totalPages,
      scanned: (manifest.qualityReport?.ocrPages ?? 0) > 0,
      ocrPages: manifest.qualityReport?.ocrPages,
      rasterizedPages: manifest.qualityReport?.rasterizedPages,
      extractionWarnings: manifest.qualityReport?.warnings ?? [],
      dir: manifest.direction,
      qualityReport: manifest.qualityReport,
      documentVersion: manifest.versionNumber,
      documentVersionId: manifest.documentId,
    },
    blocks: safeBlocks,
    chapters: manifest.chapters.map((c) => ({
      id: c.chapterId,
      title: c.title,
      blockIndex: c.blockIndex,
      page: c.startPage,
      endPage: c.endPage,
      level: c.level,
      blockCount: c.blockCount,
    })),
  };
}

export function useReflowBook({
  bookId,
  url,
  title,
  author,
  metadataLanguage,
  enabled,
  ocr,
  ocrLanguage,
}: Options) {
  const [state, setState] = useState<State>(INITIAL);
  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);

  const run = useCallback(
    async (force: boolean) => {
      if (!enabled || !bookId || !url) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const runId = ++runIdRef.current;

      setState({
        ...INITIAL,
        status: "extracting",
        stageLabel: force ? "Reprocessing PDF…" : "Checking processed chapters…",
      });

      if (force) {
        await clearCachedBook(bookId);
      } else {
        // 1) Fast offline cache hit
        const cached = await loadCachedBook(bookId);
        if (cached && runId === runIdRef.current) {
          setState({
            book: cached,
            status: "ready",
            stageLabel: "Ready",
            progress: 100,
            pagesDone: cached.meta.totalPages,
            totalPages: cached.meta.totalPages,
            error: null,
            fromCache: true,
            qualityReport: cached.meta.qualityReport ?? null,
            documentVersion: cached.meta.documentVersion ?? 1,
          });
          return;
        }

        // 2) Check persisted backend /api/pdf/documents/:bookId/status
        try {
          const remoteStatus = await fetchPdfDocumentStatus(bookId, controller.signal);
          if (remoteStatus?.ready && !controller.signal.aborted && runId === runIdRef.current) {
            setState((prev) => ({
              ...prev,
              stageLabel: "Loading converted chapters…",
              progress: 45,
            }));
            const doc = await fetchPdfDocumentManifest(bookId, true, controller.signal);
            if (
              doc?.manifest &&
              doc.manifest.status === "completed" &&
              doc.manifest.totalPages > 0 &&
              doc.manifest.qualityReport?.algorithmVersion === FLOW_ALGORITHM_VERSION &&
              runId === runIdRef.current
            ) {
              let blocks = doc.blocks ?? [];
              if (blocks.length === 0 && doc.manifest.chapters.length > 0) {
                const loadedChapters = await Promise.all(
                  doc.manifest.chapters.map((c) =>
                    fetchPdfChapter(bookId, c.chapterId, controller.signal),
                  ),
                );
                blocks = loadedChapters.flatMap((c) => c?.blocks ?? []);
              }
              if (blocks.length > 0) {
                const hydrated = manifestToReflowBook(doc.manifest, blocks, title, author);
                void saveCachedBook(hydrated);
                setState({
                  book: hydrated,
                  status: "ready",
                  stageLabel: "Ready",
                  progress: 100,
                  pagesDone: hydrated.meta.totalPages,
                  totalPages: hydrated.meta.totalPages,
                  error: null,
                  fromCache: true,
                  qualityReport: hydrated.meta.qualityReport ?? null,
                  documentVersion: doc.manifest.versionNumber,
                });
                return;
              }
            }
          }
        } catch {
          /* fall through smoothly to local progressive extraction */
        }
      }

      // 3) Queue non-blocking background server job when online (benefiting multi-device sync & 500+ page books)
      if (!force || ocr) {
        void startPdfProcessingJob(
          {
            bookId,
            sourceUrl: url,
            title,
            author,
            ocrLanguage,
            forceReprocess: force,
          },
          controller.signal,
        ).catch(() => {
          /* local extraction still completes smoothly offline */
        });
      }

      // 4) Progressive streaming extraction on client so page 1 renders within milliseconds
      try {
        let lastPaint = 0;
        for await (const step of extractReflowBook(url, {
          bookId,
          title,
          author,
          metadataLanguage,
          ocr,
          ocrLanguage,
          signal: controller.signal,
        })) {
          if (controller.signal.aborted || runId !== runIdRef.current) return;

          const now = performance.now();
          const shouldPaint = step.done || step.page <= 3 || now - lastPaint > 180;
          if (!shouldPaint) continue;
          lastPaint = now;

          const stageLabel = step.done
            ? "Ready"
            : step.book.meta.scanned
              ? `Recognizing scanned text (page ${step.page}/${step.totalPages})…`
              : `Converting pages (${step.page}/${step.totalPages})…`;

          setState({
            book: { ...step.book, blocks: step.book.blocks.slice() },
            status: step.done ? "ready" : "extracting",
            stageLabel,
            progress: Math.round((step.page / Math.max(step.totalPages, 1)) * 100),
            pagesDone: step.page,
            totalPages: step.totalPages,
            error: null,
            fromCache: false,
            qualityReport: step.book.meta.qualityReport ?? null,
            documentVersion: step.book.meta.documentVersion ?? 1,
          });

          if (step.done) void saveCachedBook(step.book);
        }
      } catch (err) {
        if (controller.signal.aborted || runId !== runIdRef.current) return;
        console.error("[Bookshelf] reflow extraction failed:", err);
        const msg = err instanceof Error ? err.message : "";
        const friendly =
          /password/i.test(msg)
            ? "This PDF is password-protected. You can read it in Original PDF view."
            : "We couldn't convert this PDF to Flowing Text cleanly. Try Retry or switch to Original PDF.";
        setState((prev) => ({
          ...prev,
          status: "error",
          stageLabel: "Conversion failed",
          error: friendly,
        }));
      }
    },
    [bookId, url, title, author, metadataLanguage, enabled, ocr, ocrLanguage],
  );

  useEffect(() => {
    void run(false);
    return () => abortRef.current?.abort();
  }, [run]);

  const reprocess = useCallback(() => void run(true), [run]);

  return { ...state, reprocess };
}
