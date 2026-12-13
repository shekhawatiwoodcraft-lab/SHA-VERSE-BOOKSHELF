import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzePdfBitmapRgba,
  computeCroppedPageDimensions,
  computePaperBackdropCss,
  computePdfCanvasMetrics,
  computeReaderViewportInsets,
  DEFAULT_PDF_CROP_BOX,
  getDefaultPdfFitMode,
} from "./pdfLayout";

function makeSolidBitmap(
  width: number,
  height: number,
  bg: [number, number, number] = [255, 255, 255],
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    data[o] = bg[0];
    data[o + 1] = bg[1];
    data[o + 2] = bg[2];
    data[o + 3] = 255;
  }
  return data;
}

function paintRect(
  data: Uint8ClampedArray,
  width: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgb: [number, number, number],
) {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const o = (y * width + x) * 4;
      data[o] = rgb[0];
      data[o + 1] = rgb[1];
      data[o + 2] = rgb[2];
      data[o + 3] = 255;
    }
  }
}

test("getDefaultPdfFitMode picks width across mobile, tablet, and desktop", () => {
  assert.equal(getDefaultPdfFitMode(390), "width");
  assert.equal(getDefaultPdfFitMode(767), "width");
  assert.equal(getDefaultPdfFitMode(768), "width");
  assert.equal(getDefaultPdfFitMode(1440), "width");
});

test("computePdfCanvasMetrics fills full container width without side gaps in width mode at 1x", () => {
  const metrics = computePdfCanvasMetrics({
    containerWidth: 390,
    containerHeight: 580,
    pageWidth: 600,
    pageHeight: 900,
    fitMode: "width",
    scale: 1,
  });

  assert.equal(metrics.availableWidth, 390);
  assert.equal(metrics.renderedWidth, 390);
  assert.equal(metrics.overflowsHorizontally, false);
  assert.equal(metrics.renderedHeight, 585);

  const desktopMetrics = computePdfCanvasMetrics({
    containerWidth: 1425,
    containerHeight: 720,
    pageWidth: 600,
    pageHeight: 900,
    fitMode: "width",
    scale: 1,
  });
  assert.equal(desktopMetrics.availableWidth, 1425);
  assert.equal(desktopMetrics.renderedWidth, 1425);
  assert.equal(desktopMetrics.overflowsHorizontally, false);
  assert.equal(desktopMetrics.overflowsVertically, true);

  // Taller page overflows vertically so user can scroll up/down while left/right stays inside screen
  const tallMetrics = computePdfCanvasMetrics({
    containerWidth: 390,
    containerHeight: 460,
    pageWidth: 600,
    pageHeight: 1000,
    fitMode: "width",
    scale: 1,
  });
  assert.equal(tallMetrics.overflowsHorizontally, false);
  assert.equal(tallMetrics.overflowsVertically, true);
});

test("computePdfCanvasMetrics allows scaled zoom > 1x while reporting both overflow axes", () => {
  const zoomed = computePdfCanvasMetrics({
    containerWidth: 390,
    containerHeight: 580,
    pageWidth: 600,
    pageHeight: 900,
    fitMode: "width",
    scale: 1.5,
  });

  assert.equal(zoomed.renderedWidth, 585);
  assert.equal(zoomed.overflowsHorizontally, true);
  assert.equal(zoomed.overflowsVertically, true);
});

test("computeReaderViewportInsets matches measured chrome bounds and collapses to 0px when hidden", () => {
  const visible = computeReaderViewportInsets({
    showControls: true,
    isMobile: true,
    headerHeight: 56,
    footerHeight: 68,
    footerVisible: true,
    showNativeReaderAd: false,
    nativeAdHeight: 0,
  });
  assert.equal(visible.top, "56px");
  assert.equal(visible.bottom, "68px");

  const withAd = computeReaderViewportInsets({
    showControls: true,
    isMobile: true,
    headerHeight: 56,
    footerHeight: 68,
    footerVisible: true,
    showNativeReaderAd: true,
    nativeAdHeight: 145,
  });
  assert.equal(withAd.bottom, "calc(68px + 145px)");
  assert.equal(withAd.nativeAdBottom, "68px");

  const immersive = computeReaderViewportInsets({
    showControls: false,
    isMobile: true,
    headerHeight: 56,
    footerHeight: 68,
    footerVisible: false,
    showNativeReaderAd: false,
    nativeAdHeight: 0,
  });
  assert.equal(immersive.top, "0px");
  assert.equal(immersive.bottom, "0px");
});

test("analyzePdfBitmapRgba trims generous white margins cleanly while protecting all ink", () => {
  const w = 100;
  const h = 140;
  const data = makeSolidBitmap(w, h, [255, 255, 255]);
  // Ink spans x=[15..84], y=[18..120] (~15% margins on each side)
  paintRect(data, w, 15, 18, 84, 120, [25, 25, 25]);

  const analysis = analyzePdfBitmapRgba(data, w, h);
  assert.equal(analysis.edgeColors.hasUniformPaper, true);
  assert.equal(analysis.edgeColors.uniform, "rgb(255, 255, 255)");

  // Crop box must be strictly inside [0, 1] and include all ink [0.15..0.85, 18/140..121/140]
  assert.ok(analysis.cropBox.width < 0.85, "expected trimmed width < 0.85");
  assert.ok(analysis.cropBox.x <= 0.15, "must not clip left ink");
  assert.ok(analysis.cropBox.x + analysis.cropBox.width >= 0.85, "must not clip right ink");
  assert.ok(analysis.cropBox.y <= 18 / h, "must not clip top ink");
  assert.ok(analysis.cropBox.y + analysis.cropBox.height >= 121 / h, "must not clip bottom ink");

  // Applying cropped dimensions enlarges text scale while keeping full width 390px
  const cropped = computeCroppedPageDimensions(612, 792, analysis.cropBox);
  const metrics = computePdfCanvasMetrics({
    containerWidth: 390,
    containerHeight: 660,
    pageWidth: cropped.width,
    pageHeight: cropped.height,
    fitMode: "width",
    scale: 1,
  });
  assert.equal(metrics.renderedWidth, 390);
  assert.ok(metrics.responsiveScale > 390 / 612, "trimmed margins increase legible text scale");
});

test("analyzePdfBitmapRgba clamps sparse title pages so typography never over-zooms", () => {
  const w = 100;
  const h = 140;
  const data = makeSolidBitmap(w, h, [255, 255, 255]);
  // Short centered chapter title occupying only 20% width & 8% height
  paintRect(data, w, 40, 62, 59, 72, [20, 20, 20]);

  const analysis = analyzePdfBitmapRgba(data, w, h);
  assert.ok(analysis.cropBox.width >= 0.639, "sparse page width clamped >= 0.64");
  assert.ok(analysis.cropBox.height >= 0.639, "sparse page height clamped >= 0.64");
  assert.ok(analysis.cropBox.x <= 0.4 && analysis.cropBox.x + analysis.cropBox.width >= 0.6);
});

test("analyzePdfBitmapRgba preserves full-bleed covers and multi-color edges uncropped", () => {
  const w = 100;
  const h = 140;
  const data = makeSolidBitmap(w, h, [255, 255, 255]);
  // Paint colorful diagonal cover bands across borders
  paintRect(data, w, 0, 0, 99, 69, [30, 80, 170]);
  paintRect(data, w, 0, 70, 99, 139, [210, 140, 40]);

  const analysis = analyzePdfBitmapRgba(data, w, h);
  assert.equal(analysis.edgeColors.hasUniformPaper, false);
  assert.deepEqual(analysis.cropBox, DEFAULT_PDF_CROP_BOX);
  assert.match(computePaperBackdropCss(analysis.edgeColors), /^linear-gradient/);
});

test("analyzePdfBitmapRgba handles tinted scanned paper & blank pages gracefully", () => {
  const w = 100;
  const h = 140;
  const warmScan: [number, number, number] = [242, 232, 210];
  const blank = makeSolidBitmap(w, h, warmScan);
  const blankRes = analyzePdfBitmapRgba(blank, w, h);
  assert.deepEqual(blankRes.cropBox, DEFAULT_PDF_CROP_BOX);
  assert.equal(blankRes.edgeColors.uniform, "rgb(242, 232, 210)");
  assert.equal(computePaperBackdropCss(blankRes.edgeColors), "rgb(242, 232, 210)");

  paintRect(blank, w, 16, 20, 82, 118, [45, 35, 25]);
  const textScanRes = analyzePdfBitmapRgba(blank, w, h);
  assert.equal(textScanRes.edgeColors.hasUniformPaper, true);
  assert.ok(textScanRes.cropBox.width < 0.8);
});
