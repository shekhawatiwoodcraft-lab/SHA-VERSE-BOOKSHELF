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

