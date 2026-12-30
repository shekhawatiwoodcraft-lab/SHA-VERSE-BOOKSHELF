/**
 * Drives PDF → flowing text extraction with:
 *   - Layer 1: Synchronous in-memory LRU cache (0ms instant switch)
 *   - Layer 2: Versioned IndexedDB cache validated against source URL/version + algorithm version
 *   - Layer 3: Persisted backend manifest hydration (when already converted server-side)
 *   - Layer 4: Progressive streaming extraction using the shared PDFDocumentProxy session
 *
 * Guarantees duplicate-job prevention, safe abort/race-condition protection when
 * switching books rapidly, and automatic invalidation when a PDF file is updated.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { extractReflowBook } from "@/lib/reader/extract";
import { clearCachedBook, loadCachedBook, peekCachedBook, saveCachedBook } from "@/lib/reader/cache";
import { buildPdfCacheIdentity, invalidatePdfSessionForBook } from "@/lib/reader/pdfSession";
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

export type ReflowCacheHitLayer = "memory" | "indexeddb" | "remote" | "none";

interface State {
  book: ReflowBook | null;
  status: "idle" | "cached" | "extracting" | "ready" | "error";
  stageLabel: string;
  progress: number;
  pagesDone: number;
  totalPages: number;
  error: string | null;
  fromCache: boolean;
  cacheHitLayer: ReflowCacheHitLayer;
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
  cacheHitLayer: "none",
  qualityReport: null,
  documentVersion: 1,
};

function makeReadyState(
  book: ReflowBook,
  fromCache: boolean,
  cacheHitLayer: ReflowCacheHitLayer,
  documentVersion?: number,
): State {
  return {
    book,
    status: "ready",
    stageLabel: "Ready",
    progress: 100,
    pagesDone: book.meta.totalPages,
    totalPages: book.meta.totalPages,
    error: null,
    fromCache,
    cacheHitLayer,
    qualityReport: book.meta.qualityReport ?? null,
    documentVersion: documentVersion ?? book.meta.documentVersion ?? 1,
  };
}

function getStreamingPaintIntervalMs(pageNumber: number): number {
  if (pageNumber <= 2) return 0;
  if (pageNumber <= 25) return 500;
  return 1100;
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
  const sourceIdentity = bookId
    ? buildPdfCacheIdentity({ bookId, url, ocr, ocrLanguage })
    : "";

  const [state, setState] = useState<State>(() => {
    if (enabled && bookId && url) {
      const hit = peekCachedBook(bookId, sourceIdentity);
      if (hit) return makeReadyState(hit, true, "memory");
    }
    return INITIAL;
  });

  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);
  const activeRunKeyRef = useRef<string | null>(null);

  // Keep latest metadata/url in refs so async title/author/signed-URL refreshes
  // never abort and restart an in-flight PDF conversion from page 1.
  const latestMetaRef = useRef({
    url,
    title,
    author,
    metadataLanguage,
    ocr,
    ocrLanguage,
    sourceIdentity,
  });
  latestMetaRef.current = {
    url,
    title,
    author,
    metadataLanguage,
    ocr,
    ocrLanguage,
    sourceIdentity,
  };

  const run = useCallback(
    async (force: boolean) => {
      const current = latestMetaRef.current;
      if (!enabled || !bookId || !current.url) return;

      const runKey = current.sourceIdentity;
      if (!force && activeRunKeyRef.current === runKey) return;
      activeRunKeyRef.current = runKey;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const runId = ++runIdRef.current;

      // 0) Instant synchronous in-memory LRU cache hit (zero spinner flash)
      if (!force) {
        const memCached = peekCachedBook(bookId, current.sourceIdentity);
        if (memCached) {
          setState(makeReadyState(memCached, true, "memory"));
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
        invalidatePdfSessionForBook(bookId);
      } else {
        // 1) Fast offline IndexedDB cache hit (validated against sourceIdentity & algorithm version)
        const cached = await loadCachedBook(bookId, current.sourceIdentity);
        if (cached && runId === runIdRef.current && !controller.signal.aborted) {
          setState(makeReadyState(cached, true, "indexeddb"));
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
              runId === runIdRef.current &&
              !controller.signal.aborted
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
                const remoteAlgo = doc.manifest.qualityReport?.algorithmVersion;
                const remoteHasImagePages = Boolean(
                  doc.manifest.qualityReport?.pageClassifications?.some((pc) => pc.hasImages),
                );
                const returnedAnyImageBlock = blocks.some((b) => b.type === "image");
                const isStaleTextOnlyRemote =
                  (remoteAlgo && remoteAlgo !== FLOW_ALGORITHM_VERSION) ||
                  (remoteHasImagePages && !returnedAnyImageBlock);

                if (!isStaleTextOnlyRemote) {
                  const hydrated = manifestToReflowBook(
                    doc.manifest,
                    blocks,
                    latestMetaRef.current.title,
                    latestMetaRef.current.author,
                  );
                  void saveCachedBook(hydrated, current.sourceIdentity);
                  setState(makeReadyState(hydrated, true, "remote", doc.manifest.versionNumber));
                  return;
                }
              }
            }
          }
        } catch {
          /* fall through smoothly to local progressive extraction */
        }
      }

      // 3) Progressive streaming extraction reusing the shared PDFDocumentProxy session
      // so page 1 renders fast WITHOUT downloading or parsing the PDF a second time.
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
            cacheHitLayer: "none",
            qualityReport: step.book.meta.qualityReport ?? null,
            documentVersion: step.book.meta.documentVersion ?? 1,
          });

          if (step.done) {
            void saveCachedBook(step.book, current.sourceIdentity);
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
    [bookId, enabled],
  );

  // Trigger on book/enable/sourceIdentity changes (ignores ephemeral signed-URL token refreshes)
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
  }, [run, bookId, enabled, hasUrl, sourceIdentity]);

  const reprocess = useCallback(() => {
    activeRunKeyRef.current = null;
    void run(true);
  }, [run]);

  return { ...state, reprocess };
}
