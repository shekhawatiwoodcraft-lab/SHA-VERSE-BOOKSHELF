import { useState, useEffect, useRef, useCallback } from "react";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { Loader2, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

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

export interface PDFOutlineItem {
  title: string;
  pageNumber: number;
  items?: PDFOutlineItem[];
}

interface PDFViewerProps {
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
  className,
}: PDFViewerProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isPageLoading, setIsPageLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const [retryCount, setRetryCount] = useState(0);
  const [pageEdgeColors, setPageEdgeColors] = useState<PdfEdgeColors>(DEFAULT_PDF_EDGE_COLORS);
  const pageAnalysisCacheRef = useRef<Map<number, PdfPageAnalysis>>(new Map());
  const renderIdRef = useRef(0);
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);
  const touchRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const onTotalPagesChangeRef = useRef(onTotalPagesChange);
  const onOutlineExtractedRef = useRef(onOutlineExtracted);
  onTotalPagesChangeRef.current = onTotalPagesChange;
  onOutlineExtractedRef.current = onOutlineExtracted;

  // Update container width & height on resize using ResizeObserver for reliability
  useEffect(() => {
    if (isLoading) return;

    const container = containerRef.current;
    if (!container) return;

    const measureContainer = () => {
      const nextWidth = getEffectiveContainerWidth(container, 0);
      const nextHeight = Math.floor(container.clientHeight || container.getBoundingClientRect().height || 0);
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
        if (width > 0 || height > 0) {
          setContainerSize((prev) => {
            const nextWidth = width > 0 ? width : getEffectiveContainerWidth(container, prev.width);
            const nextHeight = height > 0 ? height : prev.height;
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
  }, [isLoading]);

  // Load PDF document
  useEffect(() => {
    let isMounted = true;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    let loadedPdf: pdfjsLib.PDFDocumentProxy | null = null;

    const loadPDF = async () => {
      try {
        setIsLoading(true);
        setIsPageLoading(false);
        setPdfDoc(null);
        setError(null);
        setRetryCount(0);
        setContainerSize({ width: 0, height: 0 });
        setPageEdgeColors(DEFAULT_PDF_EDGE_COLORS);
        pageAnalysisCacheRef.current.clear();

        // Use PDF.js native URL loading so the worker streams the file in
        // small HTTP-range chunks instead of buffering the whole file in memory.
        // This prevents WebView freezes on large (>50MB) PDFs on mobile.
        loadingTask = pdfjsLib.getDocument({
          url,
          cMapUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjsLib.version}/cmaps/`,
          cMapPacked: true,
          // Stream + range requests: chunked progressive load
          disableStream: false,
          disableAutoFetch: true, // only fetch ranges as pages are rendered
          rangeChunkSize: 262144, // 256 KB chunks
          withCredentials: false,
        });

        const pdf = await loadingTask.promise;

        if (!isMounted) {
          void pdf.destroy();
          return;
        }

        loadedPdf = pdf;
        setPdfDoc(pdf);
        onTotalPagesChangeRef.current(pdf.numPages);
        // Unblock page 1 rendering immediately; extract TOC/outline in background.
        setIsLoading(false);

        if (onOutlineExtractedRef.current) {
          void (async () => {
            try {
              const outline = await pdf.getOutline();
              if (!isMounted || !outline || !onOutlineExtractedRef.current) return;
              const processedOutline = await processOutline(pdf, outline);
              if (isMounted) {
                onOutlineExtractedRef.current(processedOutline);
              }
            } catch (outlineError) {
              console.warn("Could not extract PDF outline:", outlineError);
            }
          })();
        }
      } catch (err) {
        if (!isMounted) return;
        console.error("[PDFViewer] Error loading PDF:", err);
        setError("Failed to load PDF. Please try again.");
        setIsLoading(false);
      }
    };

    loadPDF();

    return () => {
      isMounted = false;
      renderTaskRef.current?.cancel();
      if (loadedPdf) {
        void loadedPdf.destroy();
      } else if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [url]);

  // Process PDF outline to extract page numbers
  const processOutline = async (
    pdf: pdfjsLib.PDFDocumentProxy,
    outline: NonNullable<Awaited<ReturnType<pdfjsLib.PDFDocumentProxy["getOutline"]>>>
  ): Promise<PDFOutlineItem[]> => {
    const result: PDFOutlineItem[] = [];

    for (const item of outline) {
      let pageNumber = 1;

      try {
        if (item.dest) {
          const dest = typeof item.dest === "string" 
            ? await pdf.getDestination(item.dest) 
            : item.dest;
          
          if (dest && dest[0]) {
            const pageRef = dest[0] as Parameters<pdfjsLib.PDFDocumentProxy["getPageIndex"]>[0];
            const pageIndex = await pdf.getPageIndex(pageRef);
            pageNumber = pageIndex + 1;
          }
        }
      } catch (e) {
        console.warn("Could not get page number for outline item:", item.title);
      }

      const outlineItem: PDFOutlineItem = {
        title: item.title,
        pageNumber,
      };

      if (item.items && item.items.length > 0) {
        outlineItem.items = await processOutline(pdf, item.items);
      }

      result.push(outlineItem);
    }

    return result;
  };

  // Render current page
  const renderPage = useCallback(async () => {
    if (isLoading || !pdfDoc || !canvasRef.current) {
      return;
    }

    const effectiveContainerWidth = getEffectiveContainerWidth(
      containerRef.current,
      containerSize.width
    );
    const renderId = ++renderIdRef.current;

    try {
      setIsPageLoading(true);
      setError(null);

      // Cancel any existing render task
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }

      const page = await pdfDoc.getPage(currentPage);
      if (renderId !== renderIdRef.current) return;
      const canvas = canvasRef.current;
      if (!canvas) return;

      const context = canvas.getContext("2d");

      if (!context) {
        setError("Failed to render page.");
        return;
      }

      const originalViewport = page.getViewport({ scale: 1 });

      // Analyze page margins & paper edge colors once per page (cached in memory)
      // so fitMode === "width" can trim blank outer paper margins cleanly and match
      // top/bottom sheet color seamlessly without ever cutting off text or covers.
      let analysis = pageAnalysisCacheRef.current.get(currentPage);
      if (!analysis) {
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
            renderTaskRef.current = probeTask;
            await probeTask.promise;
            if (renderId !== renderIdRef.current) return;
            const imgData = probeCtx.getImageData(0, 0, probeCanvas.width, probeCanvas.height);
            analysis = analyzePdfBitmapRgba(imgData.data, probeCanvas.width, probeCanvas.height);
          }
        } catch (probeErr: unknown) {
          if (probeErr instanceof Error && probeErr.name === "RenderingCancelledException") {
            return;
          }
        }
        if (!analysis) {
          analysis = {
            cropBox: DEFAULT_PDF_CROP_BOX,
            edgeColors: DEFAULT_PDF_EDGE_COLORS,
          };
        }
        pageAnalysisCacheRef.current.set(currentPage, analysis);
      }

      if (renderId !== renderIdRef.current) return;
      setPageEdgeColors(analysis.edgeColors);

      const activeCropBox =
        fitMode === "width" ? analysis.cropBox : DEFAULT_PDF_CROP_BOX;
      const croppedDimensions = computeCroppedPageDimensions(
        originalViewport.width,
        originalViewport.height,
        activeCropBox,
      );

      // Calculate scale according to fitMode ("page" fits both width & height; "width" fits cropped width)
      const containerEl = containerRef.current;
      const effectiveContainerHeight =
        containerSize.height > 0
          ? containerSize.height
          : containerEl && containerEl.clientHeight > 0
            ? containerEl.clientHeight
            : window.innerHeight - 120;
      const metrics = computePdfCanvasMetrics({
        containerWidth: effectiveContainerWidth,
        containerHeight: effectiveContainerHeight,
        pageWidth: croppedDimensions.width,
        pageHeight: croppedDimensions.height,
        fitMode,
        scale,
      });

      const fullScaledWidth = originalViewport.width * metrics.responsiveScale;
      const fullScaledHeight = originalViewport.height * metrics.responsiveScale;
      const offsetX = -activeCropBox.x * fullScaledWidth;
      const offsetY = -activeCropBox.y * fullScaledHeight;
      const viewport = page.getViewport({
        scale: metrics.responsiveScale,
        offsetX,
        offsetY,
      });

      // Set crisp cropped canvas dimensions
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2.5);
      const canvasCssWidth = metrics.renderedWidth;
      const canvasCssHeight = metrics.renderedHeight;
      canvas.width = Math.max(1, Math.round(canvasCssWidth * pixelRatio));
      canvas.height = Math.max(1, Math.round(canvasCssHeight * pixelRatio));
      canvas.style.width = `${canvasCssWidth}px`;
      canvas.style.height = `${canvasCssHeight}px`;

      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.scale(pixelRatio, pixelRatio);

      // Render page with explicit paper background so transparent PDFs stay seamless
      const renderContext = {
        canvasContext: context,
        viewport: viewport,
        canvas: canvas,
        background: "rgb(255, 255, 255)",
      };

      const mainTask = page.render(renderContext);
      renderTaskRef.current = mainTask;
      await mainTask.promise;
      if (renderId !== renderIdRef.current) return;
      setError(null);
    } catch (err: unknown) {
      if (!(err instanceof Error && err.name === "RenderingCancelledException")) {
        console.error("[PDFViewer] Error rendering page:", err);
        if (renderId === renderIdRef.current) {
          setError("Failed to render page.");
        }
      }
    } finally {
      if (renderId === renderIdRef.current) {
        setIsPageLoading(false);
      }
    }
  }, [pdfDoc, currentPage, containerSize.width, containerSize.height, scale, fitMode, isLoading]);

  // Render page when dependencies change
  useEffect(() => {
    if (isLoading) return;

    const frame = window.requestAnimationFrame(() => {
      void renderPage();
    });

    return () => window.cancelAnimationFrame(frame);
  }, [renderPage, isLoading, retryCount]);

  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
      containerRef.current.scrollLeft = 0;
    }
  }, [currentPage]);

  useEffect(() => {
    return () => {
      renderTaskRef.current?.cancel();
    };
  }, []);

  // Keyboard navigation
  useEffect(() => {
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
  }, [pdfDoc, currentPage, onPageChange]);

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
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-background/40 backdrop-blur-[1px] z-10">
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

export default PDFViewer;
