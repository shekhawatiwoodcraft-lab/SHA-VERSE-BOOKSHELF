export interface PdfCanvasMetricsInput {
  containerWidth: number;
  containerHeight: number;
  pageWidth: number;
  pageHeight: number;
  fitMode: "page" | "width";
  scale: number;
}

export interface PdfCanvasMetrics {
  availableWidth: number;
  availableHeight: number;
  fitScale: number;
  responsiveScale: number;
  renderedWidth: number;
  renderedHeight: number;
  overflowsHorizontally: boolean;
  overflowsVertically: boolean;
}

export function getDefaultPdfFitMode(_viewportWidth: number): "page" | "width" {
  return "width";
}

export function computePdfCanvasMetrics({
  containerWidth,
  containerHeight,
  pageWidth,
  pageHeight,
  fitMode,
  scale,
}: PdfCanvasMetricsInput): PdfCanvasMetrics {
  const safeContainerWidth = Math.max(containerWidth, 240);
  const safeContainerHeight = Math.max(containerHeight, 240);
  // Fill full reading width edge-to-edge in "width" mode across mobile, tablet, and desktop
  // (zero empty left/right gutters); keep compact framing padding only in "page" overview mode.
  const horizontalPad = fitMode === "width" ? 0 : safeContainerWidth < 640 ? 12 : 24;
  const verticalPad = fitMode === "width" ? 0 : safeContainerWidth < 640 ? 12 : 24;

  const availableWidth = Math.max(safeContainerWidth - horizontalPad, 220);
  const availableHeight = Math.max(safeContainerHeight - verticalPad, 200);

  const safePageWidth = Math.max(pageWidth, 1);
  const safePageHeight = Math.max(pageHeight, 1);
  const scaleByWidth = availableWidth / safePageWidth;
  const scaleByHeight = availableHeight / safePageHeight;

  const fitScale =
    fitMode === "width" ? scaleByWidth : Math.min(scaleByWidth, scaleByHeight);
  const responsiveScale = Math.max(0.1, fitScale) * Math.max(0.25, scale);

  const renderedWidth = Math.round(safePageWidth * responsiveScale);
  const renderedHeight = Math.round(safePageHeight * responsiveScale);

  return {
    availableWidth,
    availableHeight,
    fitScale,
    responsiveScale,
    renderedWidth,
    renderedHeight,
    overflowsHorizontally: renderedWidth > safeContainerWidth,
    overflowsVertically: renderedHeight > safeContainerHeight,
  };
}

export interface ReaderViewportInsetsInput {
  showControls: boolean;
  isMobile: boolean;
  headerHeight: number;
  footerHeight: number;
  footerVisible: boolean;
  showNativeReaderAd: boolean;
  nativeAdHeight: number;
}

export function computeReaderViewportInsets({
  showControls,
  isMobile,
  headerHeight,
  footerHeight,
  footerVisible,
  showNativeReaderAd,
  nativeAdHeight,
}: ReaderViewportInsetsInput): {
  top: string;
  bottom: string;
  nativeAdBottom: string;
} {
  const top = showControls
    ? headerHeight > 0
      ? `${Math.ceil(headerHeight)}px`
      : "calc(3.5rem + env(safe-area-inset-top, 0px))"
    : "0px";

  const footerCss = footerVisible
    ? footerHeight > 0
      ? `${Math.ceil(footerHeight)}px`
      : isMobile
        ? "calc(4.5rem + env(safe-area-inset-bottom, 0px))"
        : "calc(4.25rem + env(safe-area-inset-bottom, 0px))"
    : "0px";

  const nativeAdBottom = footerVisible
    ? footerHeight > 0
      ? `${Math.ceil(footerHeight)}px`
      : isMobile
        ? "calc(4.5rem + env(safe-area-inset-bottom, 0px))"
        : "calc(4.25rem + env(safe-area-inset-bottom, 0px))"
    : "env(safe-area-inset-bottom, 0px)";

  let bottom = footerCss;
  if (showNativeReaderAd) {
    const adCss = nativeAdHeight > 0 ? `${Math.ceil(nativeAdHeight)}px` : "9.5rem";
    bottom = footerVisible
      ? `calc(${footerCss} + ${adCss})`
      : `calc(${adCss} + env(safe-area-inset-bottom, 0px))`;
  }

  return { top, bottom, nativeAdBottom };
}

export interface PdfCropBox {
  /** Normalized left offset [0..1) of full page width */
  x: number;
  /** Normalized top offset [0..1) of full page height */
  y: number;
  /** Normalized visible width (0..1] of full page width */
  width: number;
  /** Normalized visible height (0..1] of full page height */
  height: number;
}

export interface PdfEdgeColors {
  top: string;
  bottom: string;
  uniform: string;
  hasUniformPaper: boolean;
}

export interface PdfPageAnalysis {
  cropBox: PdfCropBox;
  edgeColors: PdfEdgeColors;
}

export const DEFAULT_PDF_CROP_BOX: PdfCropBox = {
  x: 0,
  y: 0,
  width: 1,
  height: 1,
};

export const DEFAULT_PDF_EDGE_COLORS: PdfEdgeColors = {
  top: "rgb(255, 255, 255)",
  bottom: "rgb(255, 255, 255)",
  uniform: "rgb(255, 255, 255)",
  hasUniformPaper: true,
};

function readCompositedRgb(
  data: Uint8ClampedArray | Uint8Array,
  offset: number,
): [number, number, number] {
  const alpha = data[offset + 3] ?? 255;
  if (alpha >= 255) {
    return [data[offset], data[offset + 1], data[offset + 2]];
  }
  const factor = alpha / 255;
  const inv = 255 * (1 - factor);
  return [
    Math.round(data[offset] * factor + inv),
    Math.round(data[offset + 1] * factor + inv),
    Math.round(data[offset + 2] * factor + inv),
  ];
}

function medianColor(samples: Array<[number, number, number]>): [number, number, number] {
  if (samples.length === 0) return [255, 255, 255];
  const rs = samples.map((s) => s[0]).sort((a, b) => a - b);
  const gs = samples.map((s) => s[1]).sort((a, b) => a - b);
  const bs = samples.map((s) => s[2]).sort((a, b) => a - b);
  const mid = Math.floor(samples.length / 2);
  return [rs[mid], gs[mid], bs[mid]];
}

function formatRgb([r, g, b]: [number, number, number]): string {
  return `rgb(${r}, ${g}, ${b})`;
}

function clampWindowToUnit(center: number, span: number): [number, number] {
  const safeSpan = Math.min(1, Math.max(0.05, span));
  let start = center - safeSpan / 2;
  if (start < 0) start = 0;
  if (start + safeSpan > 1) start = 1 - safeSpan;
  return [start, start + safeSpan];
}

/**
 * Inspects a low-resolution rendered PDF page RGBA bitmap to:
 * 1) Sample its outer paper colors (top, bottom, overall border) so the edge-to-edge
 *    sheet matches the real PDF paper seamlessly from Header to Footer.
 * 2) Compute a safe outer-whitespace trim box that increases text size/coverage on
 *    narrow mobile viewports without clipping text, page numbers, covers, or images.
 */
export function analyzePdfBitmapRgba(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): PdfPageAnalysis {
  if (width < 16 || height < 16 || data.length < width * height * 4) {
    return {
      cropBox: DEFAULT_PDF_CROP_BOX,
      edgeColors: DEFAULT_PDF_EDGE_COLORS,
    };
  }

  const topSamples: Array<[number, number, number]> = [];
  const bottomSamples: Array<[number, number, number]> = [];
  const allBorderSamples: Array<[number, number, number]> = [];

  for (let x = 0; x < width; x++) {
    const topPx = readCompositedRgb(data, x * 4);
    const bottomPx = readCompositedRgb(data, ((height - 1) * width + x) * 4);
    topSamples.push(topPx);
    bottomSamples.push(bottomPx);
    allBorderSamples.push(topPx, bottomPx);
  }
  for (let y = 1; y < height - 1; y++) {
    const leftPx = readCompositedRgb(data, y * width * 4);
    const rightPx = readCompositedRgb(data, (y * width + (width - 1)) * 4);
    allBorderSamples.push(leftPx, rightPx);
  }

  const topRgb = medianColor(topSamples);
  const bottomRgb = medianColor(bottomSamples);
  const bgRgb = medianColor(allBorderSamples);

  const UNIFORM_DELTA = 42;
  let matchingBorderPixels = 0;
  for (const [r, g, b] of allBorderSamples) {
    const diff = Math.abs(r - bgRgb[0]) + Math.abs(g - bgRgb[1]) + Math.abs(b - bgRgb[2]);
    if (diff <= UNIFORM_DELTA) matchingBorderPixels++;
  }

  const hasUniformPaper = matchingBorderPixels / Math.max(allBorderSamples.length, 1) >= 0.85;
  const edgeColors: PdfEdgeColors = {
    top: formatRgb(topRgb),
    bottom: formatRgb(bottomRgb),
    uniform: formatRgb(bgRgb),
    hasUniformPaper,
  };

  if (!hasUniformPaper) {
    // Full-bleed covers, photos, or edge graphics: never auto-crop.
    return {
      cropBox: DEFAULT_PDF_CROP_BOX,
      edgeColors,
    };
  }

  const INK_DELTA = 36;
  const rowCounts = new Uint16Array(height);
  const colCounts = new Uint16Array(width);

  for (let y = 0; y < height; y++) {
    const rowBase = y * width * 4;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = readCompositedRgb(data, rowBase + x * 4);
      const diff = Math.abs(r - bgRgb[0]) + Math.abs(g - bgRgb[1]) + Math.abs(b - bgRgb[2]);
      if (diff > INK_DELTA) {
        rowCounts[y]++;
        colCounts[x]++;
      }
    }
  }

  const minRowInk = width >= 80 ? 2 : 1;
  const minColInk = height >= 80 ? 2 : 1;

  let minY = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    if (rowCounts[y] >= minRowInk) {
      if (minY === -1) minY = y;
      maxY = y;
    }
  }

  let minX = -1;
  let maxX = -1;
  for (let x = 0; x < width; x++) {
    if (colCounts[x] >= minColInk) {
      if (minX === -1) minX = x;
      maxX = x;
    }
  }

  if (minX === -1 || minY === -1 || maxX < minX || maxY < minY) {
    // Blank page
    return {
      cropBox: DEFAULT_PDF_CROP_BOX,
      edgeColors,
    };
  }

  const SAFE_PAD_X = 0.025;
  const SAFE_PAD_Y = 0.028;
  const MIN_CROP_WIDTH = 0.64;
  const MIN_CROP_HEIGHT = 0.64;

  let left = Math.max(0, minX / width - SAFE_PAD_X);
  let right = Math.min(1, (maxX + 1) / width + SAFE_PAD_X);
  let top = Math.max(0, minY / height - SAFE_PAD_Y);
  let bottom = Math.min(1, (maxY + 1) / height + SAFE_PAD_Y);

  if (right - left < MIN_CROP_WIDTH) {
    [left, right] = clampWindowToUnit((left + right) / 2, MIN_CROP_WIDTH);
  }
  if (bottom - top < MIN_CROP_HEIGHT) {
    [top, bottom] = clampWindowToUnit((top + bottom) / 2, MIN_CROP_HEIGHT);
  }

  const cropWidth = right - left;
  const cropHeight = bottom - top;
  if (cropWidth > 0.96 && cropHeight > 0.96) {
    return {
      cropBox: DEFAULT_PDF_CROP_BOX,
      edgeColors,
    };
  }

  return {
    cropBox: {
      x: left,
      y: top,
      width: cropWidth,
      height: cropHeight,
    },
    edgeColors,
  };
}

export function computeCroppedPageDimensions(
  pageWidth: number,
  pageHeight: number,
  cropBox: PdfCropBox,
): { width: number; height: number } {
  return {
    width: Math.max(1, pageWidth * cropBox.width),
    height: Math.max(1, pageHeight * cropBox.height),
  };
}

export function computePaperBackdropCss(edgeColors: PdfEdgeColors): string {
  if (edgeColors.top === edgeColors.bottom) {
    return edgeColors.uniform;
  }
  return `linear-gradient(to bottom, ${edgeColors.top} 50%, ${edgeColors.bottom} 50%)`;
}


