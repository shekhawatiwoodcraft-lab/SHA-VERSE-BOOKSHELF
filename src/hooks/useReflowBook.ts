/**
 * Drives PDF → flowing text extraction with hybrid backend manifest hydration,
 * offline-first IndexedDB cache, and progressive page-by-page streaming so
 * the reader remains responsive across small digital books and 500+ page PDFs.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { extractReflowBook } from "@/lib/reader/extract";
import { clearCachedBook, loadCachedBook, peekCachedBook, saveCachedBook } from "@/lib/reader/cache";
import {
  fetchPdfChapter,
  fetchPdfDocumentManifest,
  fetchPdfDocumentStatus,
  startPdfProcessingJob,
} from "@/lib/reader/pdfEngineClient";
import {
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

function makeReadyState(book: ReflowBook, fromCache: boolean, documentVersion?: number): State {
  return {
    book,
    status: "ready",
    stageLabel: "Ready",
    progress: 100,
    pagesDone: book.meta.totalPages,
    totalPages: book.meta.totalPages,
    error: null,
    fromCache,
    qualityReport: book.meta.qualityReport ?? null,
    documentVersion: documentVersion ?? book.meta.documentVersion ?? 1,
  };
}

function getStreamingPaintIntervalMs(pageNumber: number): number {
  if (pageNumber <= 2) return 0;
  if (pageNumber <= 25) return 600;
  return 1200;
}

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
  const [state, setState] = useState<State>(() => {
    if (enabled && bookId) {
      const hit = peekCachedBook(bookId);
      if (hit) return makeReadyState(hit, true);
    }
    return INITIAL;
  });
  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const activeRunKeyRef = useRef<string | null>(null);

  // Keep latest metadata/url in refs so async title/author/signed-URL refreshes
  // never abort and restart an in-flight PDF conversion from page 1.
  const latestMetaRef = useRef({ url, title, author, metadataLanguage, ocr, ocrLanguage });
  latestMetaRef.current = { url, title, author, metadataLanguage, ocr, ocrLanguage };

  const run = useCallback(
    async (force: boolean) => {
      const current = latestMetaRef.current;
      if (!enabled || !bookId || !current.url) return;

      const runKey = `${bookId}:${enabled ? 1 : 0}:${current.ocr ? 1 : 0}:${current.ocrLanguage || ""}`;
      if (!force && activeRunKeyRef.current === runKey) return;
      activeRunKeyRef.current = runKey;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const runId = ++runIdRef.current;

      // 0) Instant synchronous in-memory LRU cache hit (zero spinner flash)
      if (!force) {
        const memCached = peekCachedBook(bookId);
        if (memCached) {
          setState(makeReadyState(memCached, true));
          return;
        }
      }

      setState({
        ...INITIAL,
        status: "extracting",
        stageLabel: force ? "Reprocessing PDF…" : "Opening Flowing Text…",
      });

      let remoteAlreadyReady = false;

      if (force) {
        await clearCachedBook(bookId);
      } else {
        // 1) Fast offline IndexedDB cache hit
        const cached = await loadCachedBook(bookId);
        if (cached && runId === runIdRef.current) {
          setState(makeReadyState(cached, true));
          return;
        }

        // 2) Check persisted backend /api/pdf/documents/:bookId/status (fast timeout + backoff)
        try {
          const remoteStatus = await fetchPdfDocumentStatus(bookId, controller.signal);
          if (remoteStatus?.ready && !controller.signal.aborted && runId === runIdRef.current) {
            remoteAlreadyReady = true;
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
                const hydrated = manifestToReflowBook(
                  doc.manifest,
                  blocks,
                  latestMetaRef.current.title,
                  latestMetaRef.current.author,
                );
                void saveCachedBook(hydrated);
                setState(makeReadyState(hydrated, true, doc.manifest.versionNumber));
                return;
              }
            }
          }
        } catch {
          /* fall through smoothly to local progressive extraction */
        }
      }

      // 3) Progressive streaming extraction on client so page 1 renders fast WITHOUT
      // competing against a simultaneous duplicate server PDF download + OCR job.
      try {
        let lastPaint = 0;
        for await (const step of extractReflowBook(current.url, {
          bookId,
          title: current.title,
          author: current.author,
          metadataLanguage: current.metadataLanguage,
          ocr: current.ocr,
          ocrLanguage: current.ocrLanguage,
          signal: controller.signal,
        })) {
          if (controller.signal.aborted || runId !== runIdRef.current) return;

          const now = performance.now();
          const minInterval = getStreamingPaintIntervalMs(step.page);
          const shouldPaint = step.done || minInterval === 0 || now - lastPaint >= minInterval;
          if (!shouldPaint) continue;
          lastPaint = now;

          const stageLabel = step.done
            ? "Ready"
            : step.book.meta.scanned
              ? `Recognizing scanned text (page ${step.page}/${step.totalPages})…`
              : `Converting pages (${step.page}/${step.totalPages})…`;

          setState({
            book: step.done ? step.book : { ...step.book, blocks: step.book.blocks.slice() },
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

          if (step.done) {
            void saveCachedBook(step.book);
            // Queue background server persistence ONLY after local extraction finishes
            // so the two never fight for bandwidth/CPU during book open.
            if (!remoteAlreadyReady || force) {
              void startPdfProcessingJob(
                {
                  bookId,
                  sourceUrl: latestMetaRef.current.url || current.url,
                  title: latestMetaRef.current.title,
                  author: latestMetaRef.current.author,
                  ocrLanguage: latestMetaRef.current.ocrLanguage,
                  forceReprocess: force,
                },
                controller.signal,
              ).catch(() => {
                /* local cache already holds the complete book */
              });
            }
          }
        }
      } catch (err) {
        if (controller.signal.aborted || runId !== runIdRef.current) return;
        activeRunKeyRef.current = null;
        console.error("[Bookshelf] reflow extraction failed:", err);
        const msg = err instanceof Error ? err.message : "";
        const friendly = /password/i.test(msg)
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
    [bookId, enabled, ocr, ocrLanguage],
  );

  const hasUrl = Boolean(url);
  useEffect(() => {
    if (!enabled || !bookId || !hasUrl) {
      activeRunKeyRef.current = null;
      return;
    }
    void run(false);
    return () => {
      abortRef.current?.abort();
      activeRunKeyRef.current = null;
    };
  }, [run, bookId, enabled, hasUrl]);

  const reprocess = useCallback(() => {
    activeRunKeyRef.current = null;
    void run(true);
  }, [run]);

  return { ...state, reprocess };
}
