import { memo, useState, useEffect, useRef, useCallback } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { Loader2, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { isDarkReaderTheme, type ReaderTheme } from "@/lib/reader/settings";
import {
  analyzePdfBitmapRgba,
  computeCroppedPageDimensions,
  computePaperBackdropCss,
  computePdfCanvasMetrics,
  DEFAULT_PDF_CROP_BOX,
  DEFAULT_PDF_EDGE_COLORS,
  type PdfEdgeColors,
  type PdfPageAnalysis,
} from "@/lib/reader/pdfLayout";
import {
  acquirePdfSession,
  buildRenderedCanvasKey,
  getPdfSessionRegistrySync,
  getSessionPdfOutline,
  type ManagedPdfSession,
} from "@/lib/reader/pdfSession";

export interface PDFOutlineItem {
  title: string;
  pageNumber: number;
  items?: PDFOutlineItem[];
}

interface PDFViewerProps {
  bookId?: string;
  url: string;
  currentPage: number;
  onPageChange: (page: number) => void;
  onTotalPagesChange: (totalPages: number) => void;
  onOutlineExtracted?: (outline: PDFOutlineItem[]) => void;
  onTap?: () => void;
  onScaleChange?: (scale: number) => void;
  fitMode?: "page" | "width";
  readerTheme?: ReaderTheme;
  brightness?: number;
  warmth?: number;
  isDarkMode?: boolean;
  scale?: number;
  /** When false (Flow Mode active), keeps document session warm while pausing prefetch & key listeners. */
  active?: boolean;
  className?: string;
}

const getEffectiveContainerWidth = (
  container: HTMLDivElement | null,
  measuredWidth: number
) => {
  if (measuredWidth > 0) return measuredWidth;

  const clientWidth = Math.floor(container?.clientWidth ?? 0);
  if (clientWidth > 0) return clientWidth;

  const containerWidth = Math.floor(container?.getBoundingClientRect().width ?? 0);
  if (containerWidth > 0) return containerWidth;

  const parentWidth = Math.floor(
    container?.parentElement?.clientWidth ?? container?.parentElement?.getBoundingClientRect().width ?? 0
  );
  if (parentWidth > 0) return parentWidth;

  if (typeof window !== "undefined" && window.innerWidth > 0) {
    return Math.max(window.innerWidth, 320);
  }

  return 800;
};

const PDFViewer = ({
  bookId,
  url,
  currentPage,
  onPageChange,
  onTotalPagesChange,
  onOutlineExtracted,
  onTap,
  onScaleChange,
  fitMode = "page",
  readerTheme = "light",
  brightness = 1,
  warmth = 0,
  isDarkMode = false,
  scale = 1.0,
  active = true,
  className,
}: PDFViewerProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<ManagedPdfSession<PDFDocumentProxy, HTMLCanvasElement> | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPageLoading, setIsPageLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const [retryCount, setRetryCount] = useState(0);
  const [pageEdgeColors, setPageEdgeColors] = useState<PdfEdgeColors>(DEFAULT_PDF_EDGE_COLORS);
  const localPageAnalysisRef = useRef<Map<number, PdfPageAnalysis>>(new Map());
  const renderIdRef = useRef(0);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const prefetchTaskRef = useRef<RenderTask | null>(null);
  const prefetchTimerRef = useRef<number | null>(null);
  const spinnerTimerRef = useRef<number | null>(null);
  const touchRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const onTotalPagesChangeRef = useRef(onTotalPagesChange);
  const onOutlineExtractedRef = useRef(onOutlineExtracted);
  const lastRenderedSigRef = useRef<string>("");
  const lastScrolledPageRef = useRef<number>(currentPage);
  const activeRef = useRef<boolean>(active);
  activeRef.current = active;
  onTotalPagesChangeRef.current = onTotalPagesChange;
  onOutlineExtractedRef.current = onOutlineExtracted;

  const cancelPrefetch = useCallback(() => {
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
    if (prefetchTaskRef.current) {
      prefetchTaskRef.current.cancel();
      prefetchTaskRef.current = null;
    }
  }, []);

  const clearSpinnerTimer = useCallback(() => {
    if (spinnerTimerRef.current !== null) {
      window.clearTimeout(spinnerTimerRef.current);
      spinnerTimerRef.current = null;
    }
  }, []);

  // Measure container reliably while active (preserving last good size while hidden)
  useEffect(() => {
    if (isLoading || !active) return;

    const container = containerRef.current;
    if (!container) return;

    const measureContainer = () => {
      const nextWidth = getEffectiveContainerWidth(container, 0);
      const nextHeight = Math.floor(container.clientHeight || container.getBoundingClientRect().height || 0);
      if (nextWidth < 50 && nextHeight < 50) return;
      setContainerSize((prev) =>
        prev.width === nextWidth && prev.height === nextHeight
          ? prev
          : { width: nextWidth, height: nextHeight }
      );
    };

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const width = Math.floor(container.clientWidth || entry.contentRect.width);
        const height = Math.floor(container.clientHeight || entry.contentRect.height);
        if (width >= 50 || height >= 50) {
          setContainerSize((prev) => {
            const nextWidth = width >= 50 ? width : getEffectiveContainerWidth(container, prev.width);
            const nextHeight = height >= 50 ? height : prev.height;
            if (prev.width === nextWidth && prev.height === nextHeight) return prev;
            return { width: nextWidth, height: nextHeight };
          });
          return;
        }
      }
      measureContainer();
    });

    observer.observe(container);
    const frame = requestAnimationFrame(measureContainer);
    window.addEventListener("resize", measureContainer);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", measureContainer);
    };
  }, [isLoading, active]);

  // Acquire shared PDF document session (reuses already-open proxy from Flow Mode or previous switch)
  useEffect(() => {
    let isMounted = true;
    const controller = new AbortController();
    let releaseSession: (() => void) | null = null;

    const loadPDF = async () => {
      try {
        setIsLoading(true);
        setIsPageLoading(false);
        setError(null);
        setRetryCount(0);
        lastRenderedSigRef.current = "";
        localPageAnalysisRef.current.clear();

        const acquired = await acquirePdfSession({
          bookId,
          url,
          signal: controller.signal,
        });

        if (!isMounted) {
          acquired.release();
          return;
        }

        releaseSession = acquired.release;
        sessionRef.current = acquired.session;
        setPdfDoc(acquired.session.pdf);
        onTotalPagesChangeRef.current(acquired.session.numPages);
        setIsLoading(false);

        if (onOutlineExtractedRef.current) {
          void getSessionPdfOutline(acquired.session).then((outline) => {
            if (isMounted && outline && outline.length > 0 && onOutlineExtractedRef.current) {
              onOutlineExtractedRef.current(outline);
            }
          });
        }
      } catch (err) {
        if (!isMounted || controller.signal.aborted) return;
        console.error("[PDFViewer] Error loading PDF:", err);
        setError("Failed to load PDF. Please try again.");
        setIsLoading(false);
      }
    };

    void loadPDF();

    return () => {
      isMounted = false;
      controller.abort();
      cancelPrefetch();
      clearSpinnerTimer();
      renderTaskRef.current?.cancel();
      renderTaskRef.current = null;
      sessionRef.current = null;
      // Release ref-count cleanly; registry keeps the session warm for instant switching
      releaseSession?.();
    };
  }, [bookId, url, cancelPrefetch, clearSpinnerTimer]);

  // Pause prefetch immediately when switched to Flow Mode so Flow gets 100% resources
  useEffect(() => {
    if (!active) {
      cancelPrefetch();
      clearSpinnerTimer();
    }
  }, [active, cancelPrefetch, clearSpinnerTimer]);

  const computePageLayout = useCallback(
    async (
      page: Awaited<ReturnType<PDFDocumentProxy["getPage"]>>,
      pageNumber: number,
      containerW: number,
      containerH: number,
      renderId?: number,
    ) => {
      const originalViewport = page.getViewport({ scale: 1 });
      const analysisMap = sessionRef.current?.pageAnalysisCache ?? localPageAnalysisRef.current;

      // Skip expensive probe bitmap render completely when fitMode === "page"
      // (cropBox and edgeColors are only used in edge-to-edge "width" mode).
      let analysis: PdfPageAnalysis | undefined = analysisMap.get(pageNumber);
      if (!analysis && fitMode === "width") {
        try {
          const probeWidth = 180;
          const probeScale = Math.max(0.15, Math.min(1, probeWidth / Math.max(originalViewport.width, 1)));
          const probeViewport = page.getViewport({ scale: probeScale });
          const probeCanvas = document.createElement("canvas");
          probeCanvas.width = Math.max(16, Math.round(probeViewport.width));
          probeCanvas.height = Math.max(16, Math.round(probeViewport.height));
          const probeCtx = probeCanvas.getContext("2d", { willReadFrequently: true });
          if (probeCtx) {
            const probeTask = page.render({
              canvasContext: probeCtx,
              viewport: probeViewport,
              canvas: probeCanvas,
              background: "rgb(255, 255, 255)",
            });
            if (renderId !== undefined) renderTaskRef.current = probeTask;
            await probeTask.promise;
            if (renderId !== undefined && renderId !== renderIdRef.current) return null;
            const imgData = probeCtx.getImageData(0, 0, probeCanvas.width, probeCanvas.height);
            analysis = analyzePdfBitmapRgba(imgData.data, probeCanvas.width, probeCanvas.height);
            probeCanvas.width = 0;
            probeCanvas.height = 0;
          }
        } catch (probeErr: unknown) {
          if (probeErr instanceof Error && probeErr.name === "RenderingCancelledException") {
            return null;
          }
        }
        if (!analysis) {
          analysis = {
            cropBox: DEFAULT_PDF_CROP_BOX,
            edgeColors: DEFAULT_PDF_EDGE_COLORS,
          };
        }
        analysisMap.set(pageNumber, analysis);
      }

      const safeAnalysis: PdfPageAnalysis = analysis ?? {
        cropBox: DEFAULT_PDF_CROP_BOX,
        edgeColors: DEFAULT_PDF_EDGE_COLORS,
      };
      const activeCropBox = fitMode === "width" ? safeAnalysis.cropBox : DEFAULT_PDF_CROP_BOX;
      const croppedDimensions = computeCroppedPageDimensions(
        originalViewport.width,
        originalViewport.height,
        activeCropBox,
      );

      const metrics = computePdfCanvasMetrics({
        containerWidth: containerW,
        containerHeight: containerH,
        pageWidth: croppedDimensions.width,
        pageHeight: croppedDimensions.height,
        fitMode,
        scale,
      });

      const fullScaledWidth = originalViewport.width * metrics.responsiveScale;
      const fullScaledHeight = originalViewport.height * metrics.responsiveScale;
      const offsetX = -activeCropBox.x * fullScaledWidth;
      const offsetY = -activeCropBox.y * fullScaledHeight;
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2.5);
      const pixelWidth = Math.max(1, Math.round(metrics.renderedWidth * pixelRatio));
      const pixelHeight = Math.max(1, Math.round(metrics.renderedHeight * pixelRatio));

      return {
        analysis: safeAnalysis,
        metrics,
        pixelRatio,
        pixelWidth,
        pixelHeight,
        offsetX,
        offsetY,
        viewport: page.getViewport({
          scale: metrics.responsiveScale,
          offsetX,
          offsetY,
        }),
      };
    },
    [fitMode, scale],
  );

  // Schedule idle prefetch of next & previous pages into bounded session LRU cache
  const scheduleNeighborPrefetch = useCallback(
    (basePage: number, containerW: number, containerH: number) => {
      cancelPrefetch();
      const session = sessionRef.current;
      const registry = getPdfSessionRegistrySync();
      if (!active || !session || session.destroyed || !registry) return;

      const candidates = [basePage + 1, basePage - 1].filter(
        (p) => p >= 1 && p <= session.numPages,
      );
      if (!candidates.length) return;

      prefetchTimerRef.current = window.setTimeout(() => {
        prefetchTimerRef.current = null;
        void (async () => {
          for (const targetPage of candidates) {
            if (!active || session.destroyed) return;
            try {
              const p = await session.pdf.getPage(targetPage);
              if (!active || session.destroyed) return;
              const layout = await computePageLayout(p, targetPage, containerW, containerH);
              if (!layout || !active || session.destroyed) return;

              const keyInput = {
                page: targetPage,
                pixelWidth: layout.pixelWidth,
                pixelHeight: layout.pixelHeight,
                fitMode,
                scale,
              };
              if (registry.getRenderedPage(session, keyInput)) continue;

              const offscreen = document.createElement("canvas");
              offscreen.width = layout.pixelWidth;
              offscreen.height = layout.pixelHeight;
              const offCtx = offscreen.getContext("2d");
              if (!offCtx) continue;
              offCtx.setTransform(1, 0, 0, 1, 0, 0);
              offCtx.scale(layout.pixelRatio, layout.pixelRatio);

              const task = p.render({
                canvasContext: offCtx,
                viewport: layout.viewport,
                canvas: offscreen,
                background: "rgb(255, 255, 255)",
              });
              prefetchTaskRef.current = task;
              await task.promise;
              prefetchTaskRef.current = null;

              if (!active || session.destroyed) {
                offscreen.width = 0;
                offscreen.height = 0;
                return;
              }
              registry.saveRenderedPage(session, {
                key: buildRenderedCanvasKey(keyInput),
                page: targetPage,
                pixelWidth: layout.pixelWidth,
                pixelHeight: layout.pixelHeight,
                fitMode,
                scale,
                canvas: offscreen,
                edgeColors: layout.analysis.edgeColors,
                createdAt: Date.now(),
              });
            } catch (err: unknown) {
              prefetchTaskRef.current = null;
              if (err instanceof Error && err.name === "RenderingCancelledException") {
                return;
              }
            }
          }
        })();
      }, 280);
    },
    [active, cancelPrefetch, computePageLayout, fitMode, scale],
  );

  // Render current page with instant LRU canvas blit cache + delayed spinner
  const renderPage = useCallback(async () => {
    if (isLoading || !pdfDoc || !canvasRef.current || !active) return;

    const effectiveContainerWidth = getEffectiveContainerWidth(
      containerRef.current,
      containerSize.width
    );
    const containerEl = containerRef.current;
    const effectiveContainerHeight =
      containerSize.height > 0
        ? containerSize.height
        : containerEl && containerEl.clientHeight > 0
          ? containerEl.clientHeight
          : window.innerHeight - 120;

    const renderId = ++renderIdRef.current;
    cancelPrefetch();
    clearSpinnerTimer();

    try {
      setError(null);
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }

      const session = sessionRef.current;
      const registry = getPdfSessionRegistrySync();

      // Delay spinner 120ms so cached or fast page turns paint with ZERO spinner flash
      spinnerTimerRef.current = window.setTimeout(() => {
        if (renderId === renderIdRef.current) setIsPageLoading(true);
      }, 120);

      const page = await pdfDoc.getPage(currentPage);
      if (renderId !== renderIdRef.current) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const context = canvas.getContext("2d");
      if (!context) {
        setError("Failed to render page.");
        return;
      }

      const layout = await computePageLayout(
        page,
        currentPage,
        effectiveContainerWidth,
        effectiveContainerHeight,
        renderId,
      );
      if (!layout || renderId !== renderIdRef.current) return;

      setPageEdgeColors(layout.analysis.edgeColors);

      const keyInput = {
        page: currentPage,
        pixelWidth: layout.pixelWidth,
        pixelHeight: layout.pixelHeight,
        fitMode,
        scale,
      };
      const renderSig = buildRenderedCanvasKey(keyInput);
      // Instant 0ms return when switching Flow -> PDF if the visible canvas already
      // holds the exact rendered page at matching dimensions, fitMode, and scale.
      if (
        lastRenderedSigRef.current === renderSig &&
        canvas.width === layout.pixelWidth &&
        canvas.height === layout.pixelHeight
      ) {
        clearSpinnerTimer();
        setIsPageLoading(false);
        setError(null);
        scheduleNeighborPrefetch(currentPage, effectiveContainerWidth, effectiveContainerHeight);
        return;
      }

      const cached =
        session && registry ? registry.getRenderedPage(session, keyInput) : null;

      // Resize canvas only right before painting so old frame stays visible until blit/render
      if (canvas.width !== layout.pixelWidth) canvas.width = layout.pixelWidth;
      if (canvas.height !== layout.pixelHeight) canvas.height = layout.pixelHeight;
      canvas.style.width = `${layout.metrics.renderedWidth}px`;
      canvas.style.height = `${layout.metrics.renderedHeight}px`;

      if (cached) {
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.drawImage(cached.canvas, 0, 0);
        lastRenderedSigRef.current = renderSig;
        clearSpinnerTimer();
        setIsPageLoading(false);
        setError(null);
        scheduleNeighborPrefetch(currentPage, effectiveContainerWidth, effectiveContainerHeight);
        return;
      }

      // Render into an offscreen cacheable canvas so returning to this page is 0ms blit
      const offscreen = document.createElement("canvas");
      offscreen.width = layout.pixelWidth;
      offscreen.height = layout.pixelHeight;
      const offCtx = offscreen.getContext("2d");
      if (!offCtx) return;
      offCtx.setTransform(1, 0, 0, 1, 0, 0);
      offCtx.scale(layout.pixelRatio, layout.pixelRatio);

      const mainTask = page.render({
        canvasContext: offCtx,
        viewport: layout.viewport,
        canvas: offscreen,
        background: "rgb(255, 255, 255)",
      });
      renderTaskRef.current = mainTask;
      await mainTask.promise;
      if (renderId !== renderIdRef.current) {
        offscreen.width = 0;
        offscreen.height = 0;
        return;
      }

      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(offscreen, 0, 0);
      lastRenderedSigRef.current = renderSig;

      if (session && registry) {
        registry.saveRenderedPage(session, {
          key: renderSig,
          page: currentPage,
          pixelWidth: layout.pixelWidth,
          pixelHeight: layout.pixelHeight,
          fitMode,
          scale,
          canvas: offscreen,
          edgeColors: layout.analysis.edgeColors,
          createdAt: Date.now(),
        });
      } else {
        offscreen.width = 0;
        offscreen.height = 0;
      }

      setError(null);
      scheduleNeighborPrefetch(currentPage, effectiveContainerWidth, effectiveContainerHeight);
    } catch (err: unknown) {
      if (!(err instanceof Error && err.name === "RenderingCancelledException")) {
        console.error("[PDFViewer] Error rendering page:", err);
        if (renderId === renderIdRef.current) {
          setError("Failed to render page.");
        }
      }
    } finally {
      clearSpinnerTimer();
      if (renderId === renderIdRef.current) {
        setIsPageLoading(false);
      }
    }
  }, [
    pdfDoc,
    currentPage,
    containerSize.width,
    containerSize.height,
    scale,
    fitMode,
    isLoading,
    active,
    cancelPrefetch,
    clearSpinnerTimer,
    computePageLayout,
    scheduleNeighborPrefetch,
  ]);

  useEffect(() => {
    if (isLoading || !active) return;
    const frame = window.requestAnimationFrame(() => {
      void renderPage();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [renderPage, isLoading, active, retryCount]);

  useEffect(() => {
    if (!active) return;
    if (lastScrolledPageRef.current !== currentPage) {
      lastScrolledPageRef.current = currentPage;
      if (containerRef.current) {
        containerRef.current.scrollTop = 0;
        containerRef.current.scrollLeft = 0;
      }
    }
  }, [currentPage, active]);

  useEffect(() => {
    return () => {
      cancelPrefetch();
      clearSpinnerTimer();
      renderTaskRef.current?.cancel();
    };
  }, [cancelPrefetch, clearSpinnerTimer]);

  // Keyboard navigation only while Original PDF Mode is actively displayed
  useEffect(() => {
    if (!active) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!pdfDoc) return;
      if (e.key === "ArrowLeft" && currentPage > 1) {
        onPageChange(currentPage - 1);
      } else if (e.key === "ArrowRight" && currentPage < pdfDoc.numPages) {
        onPageChange(currentPage + 1);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [pdfDoc, currentPage, onPageChange, active]);

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center w-full h-full min-h-[50vh] gap-4">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
        <p className="text-muted-foreground">Loading PDF...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center w-full h-full min-h-[50vh] gap-4">
        <AlertCircle className="w-12 h-12 text-destructive" />
        <p className="text-destructive">{error}</p>
        {pdfDoc && (
          <Button
            variant="outline"
            onClick={() => {
              setError(null);
              setRetryCount((count) => count + 1);
            }}
          >
            Retry page
          </Button>
        )}
      </div>
    );
  }

  const darkActive = isDarkMode || isDarkReaderTheme(readerTheme);
  const paperFilter = darkActive
    ? "invert(0.92) hue-rotate(180deg)"
    : readerTheme === "sepia"
      ? "sepia(0.28) brightness(0.97)"
      : readerTheme === "warm"
        ? "sepia(0.18) saturate(1.06)"
        : readerTheme === "cream"
          ? "sepia(0.08)"
          : undefined;
  const brightnessOverlayOpacity = Math.max(0, Math.min(0.5, 1 - brightness));
  const warmthOverlayOpacity = Math.max(0, Math.min(0.35, warmth));

  const isZoomed = scale > 1.02;
  const isWidthMode = fitMode === "width";
  const isEdgeToEdgeWidth = isWidthMode && !isZoomed;
  const paperBackdrop = computePaperBackdropCss(pageEdgeColors);

  return (
    <div className={cn("relative w-full h-full overflow-hidden", className)}>
      <div
        ref={containerRef}
        data-testid="pdf-scroll-container"
        data-fit-mode={fitMode}
        className={cn(
          "flex w-full h-full overscroll-contain select-none",
          isEdgeToEdgeWidth ? "overflow-y-auto overflow-x-hidden" : "overflow-auto"
        )}
        style={{
          WebkitOverflowScrolling: "touch",
          touchAction: isZoomed ? "pan-x pan-y pinch-zoom" : "pan-y pinch-zoom",
        }}
        onTouchStart={(e) => {
          if (e.touches.length !== 1) return;
          const t = e.touches[0];
          touchRef.current = { x: t.clientX, y: t.clientY, time: Date.now() };
        }}
        onTouchEnd={(e) => {
          const start = touchRef.current;
          touchRef.current = null;
          if (!start || scale > 1.05 || !pdfDoc) return;
          const t = e.changedTouches[0];
          if (!t) return;
          const dx = t.clientX - start.x;
          const dy = t.clientY - start.y;
          if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
            if (dx < 0 && currentPage < pdfDoc.numPages) onPageChange(currentPage + 1);
            else if (dx > 0 && currentPage > 1) onPageChange(currentPage - 1);
          }
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          if (!onScaleChange) return;
          onScaleChange(scale > 1.05 ? 1 : 1.75);
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (scale > 1.05 || !pdfDoc) {
            onTap?.();
            return;
          }
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = (e.clientX - rect.left) / Math.max(rect.width, 1);
          if (ratio < 0.22 && currentPage > 1) onPageChange(currentPage - 1);
          else if (ratio > 0.78 && currentPage < pdfDoc.numPages) onPageChange(currentPage + 1);
          else onTap?.();
        }}
      >
        <div
          data-testid="pdf-page-sheet"
          className={cn(
            "relative shrink-0 flex transition-[filter] duration-200",
            isWidthMode ? "min-h-full min-w-full p-0" : "m-auto p-1 sm:p-2"
          )}
          style={
            isWidthMode
              ? {
                  background: paperBackdrop,
                  filter: paperFilter,
                }
              : undefined
          }
        >
          <canvas
            ref={canvasRef}
            data-testid="pdf-viewer-canvas"
            className={cn(
              "block transition-[filter] duration-200",
              isWidthMode ? "m-auto rounded-none" : "bg-background rounded-none sm:rounded-md"
            )}
            style={{
              backgroundColor: isWidthMode ? pageEdgeColors.uniform : undefined,
              filter: isWidthMode ? undefined : paperFilter,
              boxShadow: isWidthMode
                ? "none"
                : "0 8px 24px -4px rgba(0,0,0,0.18), 0 2px 8px -2px rgba(0,0,0,0.10)",
            }}
          />
        </div>
      </div>
      {isPageLoading && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-background/25 z-10">
          <Loader2 className="w-6 h-6 animate-spin text-primary" />
        </div>
      )}
      {warmthOverlayOpacity > 0.005 && (
        <div
          aria-hidden
          className="pointer-events-none fixed inset-0 z-20"
          style={{
            backgroundColor: `rgba(255, 178, 82, ${warmthOverlayOpacity})`,
            mixBlendMode: darkActive ? "screen" : "multiply",
          }}
        />
      )}
      {brightnessOverlayOpacity > 0.005 && (
        <div
          aria-hidden
          className="pointer-events-none fixed inset-0 z-20"
          style={{
            backgroundColor: `rgba(0, 0, 0, ${brightnessOverlayOpacity})`,
          }}
        />
      )}
    </div>
  );
};

export default memo(PDFViewer);
