import test from "node:test";
import assert from "node:assert/strict";

import {
  computeAdaptivePageRenderScale,
  computeImageResourceFingerprint,
  computeVisualRegionClip,
  dedupeOcrTextAgainstPageText,
  detectVectorGraphicClusters,
  interleaveVisualBlocksWithText,
  isCtmRotatedOrFlipped,
  linkCaptionsToVisuals,
  mergeVisualCandidates,
  parseVisualCaption,
  transformUnitSquareToBbox,
  type VectorGraphicOpBox,
  type VisualRegionCandidate,
} from "./visualPreservation";
import { shouldSkipExtractedPageImage } from "./extractHeuristics";
import type { Block, ImageBlock } from "./types";

test("parseVisualCaption recognizes English, Hindi, and Urdu/Arabic figure, diagram, chart, and table captions", () => {
  const fig = parseVisualCaption("Figure 1.2 — Cross-section of a volcanic vent.");
  assert.equal(fig?.label, "Figure 1.2");
  assert.equal(fig?.kind, "figure");

  const diag = parseVisualCaption("Diagram 4: Circuit flow from source to load");
  assert.equal(diag?.label, "Diagram 4");
  assert.equal(diag?.kind, "diagram");

  const chart = parseVisualCaption("Chart 3 — Quarterly growth rate");
  assert.equal(chart?.label, "Chart 3");
  assert.equal(chart?.kind, "chart");

  const hi = parseVisualCaption("चित्र 2: सौर मंडल की संरचना");
  assert.equal(hi?.label, "चित्र 2");
  assert.equal(hi?.kind, "figure");

  const tbl = parseVisualCaption("Table 5: Summary of observations");
  assert.equal(tbl?.label, "Table 5");
  assert.equal(tbl?.kind, "table-image");

  const ur = parseVisualCaption("شکل 1: پانی کا چکر");
  assert.equal(ur?.label, "شکل 1");
  assert.equal(ur?.kind, "figure");

  assert.equal(parseVisualCaption("A normal narrative paragraph with no label."), null);
});

test("transformUnitSquareToBbox and isCtmRotatedOrFlipped handle upright, rotated, and mirrored CTMs", () => {
  const upright = [200, 0, 0, 120, 50, 400];
  assert.deepEqual(transformUnitSquareToBbox(upright), [50, 400, 200, 120]);
  assert.equal(isCtmRotatedOrFlipped(upright), false);

  // 90-degree rotation
  const rotated = [0, 200, -120, 0, 250, 400];
  assert.deepEqual(transformUnitSquareToBbox(rotated), [130, 400, 120, 200]);
  assert.equal(isCtmRotatedOrFlipped(rotated), true);

  // Vertically flipped image
  const flipped = [200, 0, 0, -120, 50, 520];
  assert.deepEqual(transformUnitSquareToBbox(flipped), [50, 400, 200, 120]);
  assert.equal(isCtmRotatedOrFlipped(flipped), true);
});

test("computeImageResourceFingerprint distinguishes different images of identical dimensions and deduplicates identical bytes", () => {
  const w = 80;
  const h = 60;
  const imgA = new Uint8ClampedArray(w * h * 4);
  const imgACopy = new Uint8ClampedArray(w * h * 4);
  const imgB = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < imgA.length; i += 4) {
    imgA[i] = 200;
    imgA[i + 1] = 40;
    imgA[i + 2] = 40;
    imgA[i + 3] = 255;

    imgACopy[i] = 200;
    imgACopy[i + 1] = 40;
    imgACopy[i + 2] = 40;
    imgACopy[i + 3] = 255;

    imgB[i] = 40;
    imgB[i + 1] = 80;
    imgB[i + 2] = 210;
    imgB[i + 3] = 255;
  }

  const keyA = computeImageResourceFingerprint(imgA, w, h);
  const keyACopy = computeImageResourceFingerprint(imgACopy, w, h);
  const keyB = computeImageResourceFingerprint(imgB, w, h);

  assert.equal(keyA, keyACopy);
  assert.notEqual(keyA, keyB);
});

test("detectVectorGraphicClusters groups bar charts and diagrams while ignoring thin rules and full-page frames", () => {
  const ops: VectorGraphicOpBox[] = [
    // Full-page border frame (must be ignored)
    { bbox: [10, 10, 580, 780], segmentCount: 4, filled: false },
    // Single thin divider line (must be ignored)
    { bbox: [50, 720, 500, 1], segmentCount: 1, filled: false },
    // Bar chart cluster (4 filled bars + axes)
    { bbox: [80, 400, 220, 1], segmentCount: 1, filled: false },
    { bbox: [80, 400, 1, 140], segmentCount: 1, filled: false },
    { bbox: [100, 400, 28, 80], segmentCount: 4, filled: true },
    { bbox: [140, 400, 28, 120], segmentCount: 4, filled: true },
    { bbox: [180, 400, 28, 95], segmentCount: 4, filled: true },
    // Vector flowchart diagram lower down
    { bbox: [120, 150, 90, 45], segmentCount: 4, filled: false },
    { bbox: [250, 150, 90, 45], segmentCount: 4, filled: false },
    { bbox: [210, 172, 40, 2], segmentCount: 2, filled: false },
    { bbox: [185, 90, 90, 40], segmentCount: 4, filled: false },
    { bbox: [230, 130, 2, 20], segmentCount: 2, filled: false },
  ];

  const clusters = detectVectorGraphicClusters(ops, 600, 800);
  assert.equal(clusters.length, 2);
  const kinds = clusters.map((c) => c.visualKind).sort();
  assert.deepEqual(kinds, ["chart", "diagram"]);
  assert.ok(clusters.every((c) => c.needsRegionRender));
});

test("mergeVisualCandidates merges overlapping vector annotations onto raster figures and sorts top-to-bottom", () => {
  const cands: VisualRegionCandidate[] = [
    {
      id: "r1",
      source: "raster-xobject",
      name: "Im1",
      bbox: [100, 500, 220, 150],
      needsRegionRender: false,
      visualKind: "image",
    },
    // Vector arrows/axes overlapping the raster image
    {
      id: "v1",
      source: "vector-cluster",
      bbox: [85, 485, 250, 175],
      needsRegionRender: true,
      visualKind: "chart",
      opCount: 8,
    },
    // Separate figure lower on the page
    {
      id: "r2",
      source: "raster-xobject",
      name: "Im2",
      bbox: [100, 120, 200, 140],
      needsRegionRender: false,
      visualKind: "image",
    },
  ];

  const merged = mergeVisualCandidates(cands, 24);
  assert.equal(merged.length, 2);
  // First (top) merged candidate keeps combined bbox & upgrades to region crop + chart kind
  assert.equal(merged[0].needsRegionRender, true);
  assert.equal(merged[0].visualKind, "chart");
  assert.equal(merged[0].bbox[0], 85);
  assert.equal(merged[1].name, "Im2");
});

test("computeVisualRegionClip maps bottom-up PDF coordinates to top-down canvas pixels safely", () => {
  const clip = computeVisualRegionClip({
    bbox: [100, 200, 200, 100], // top is y=300 on an 800pt tall page -> 500pt from top
    pageWidth: 600,
    pageHeight: 800,
    canvasWidth: 1200,
    canvasHeight: 1600,
    paddingPt: 0,
  });
  assert.deepEqual(clip, { sx: 200, sy: 1000, sw: 400, sh: 200 });

  const scale = computeAdaptivePageRenderScale(600, 800, 1400);
  assert.ok(scale >= 1.5 && scale <= 2.4);
});

test("interleaveVisualBlocksWithText places images between the exact surrounding paragraphs (single & two column)", () => {
  const textBlocks: Block[] = [
    { id: "p1", page: 1, type: "paragraph", text: "Intro paragraph above figure.", dir: "ltr", bbox: [50, 680, 500, 60] },
    { id: "p2", page: 1, type: "paragraph", text: "Explanation paragraph below figure.", dir: "ltr", bbox: [50, 280, 500, 60] },
  ];
  const visuals: ImageBlock[] = [
    { id: "img1", page: 1, type: "image", width: 300, height: 200, alt: "Mid fig", bbox: [120, 420, 300, 200] },
  ];

  const ordered = interleaveVisualBlocksWithText(textBlocks, visuals, 600);
  assert.deepEqual(ordered.map((b) => b.id), ["p1", "img1", "p2"]);

  // Two-column layout: right-column figure stays inside right column
  const twoColText: Block[] = [
    { id: "l1", page: 2, type: "paragraph", text: "Left col top.", dir: "ltr", bbox: [40, 650, 230, 80] },
    { id: "l2", page: 2, type: "paragraph", text: "Left col bottom.", dir: "ltr", bbox: [40, 420, 230, 80] },
    { id: "r1", page: 2, type: "paragraph", text: "Right col top.", dir: "ltr", bbox: [320, 650, 230, 80] },
    { id: "r2", page: 2, type: "paragraph", text: "Right col bottom.", dir: "ltr", bbox: [320, 320, 230, 80] },
  ];
  const rightFig: ImageBlock[] = [
    { id: "rimg", page: 2, type: "image", width: 200, height: 120, alt: "Right fig", bbox: [330, 470, 200, 120] },
  ];
  const twoColOrdered = interleaveVisualBlocksWithText(twoColText, rightFig, 600);
  assert.deepEqual(twoColOrdered.map((b) => b.id), ["l1", "l2", "r1", "rimg", "r2"]);
});

test("linkCaptionsToVisuals attaches captions to adjacent image and table blocks without duplicating them", () => {
  const blocks: Block[] = [
    { id: "p1", page: 1, type: "paragraph", text: "Intro.", dir: "ltr" },
    { id: "img1", page: 1, type: "image", width: 400, height: 240, alt: "Illustration from page 1" },
    { id: "cap1", page: 1, type: "paragraph", text: "Diagram 1: Water cycle stages", dir: "ltr", small: true, subtype: "caption" },
    { id: "tcap", page: 1, type: "paragraph", text: "Table 1: Annual rainfall", dir: "ltr", small: true, subtype: "caption" },
    { id: "tbl1", page: 1, type: "table", rows: [["Year", "mm"], ["2025", "850"]] },
  ];

  const linked = linkCaptionsToVisuals(blocks);
  assert.equal(linked.length, 3);
  const img = linked[1] as ImageBlock;
  assert.equal(img.caption, "Diagram 1: Water cycle stages");
  assert.equal(img.figureLabel, "Diagram 1");
  assert.equal(img.visualKind, "diagram");

  const tbl = linked[2];
  assert.equal(tbl.type, "table");
  if (tbl.type === "table") {
    assert.equal(tbl.caption, "Table 1: Annual rainfall");
  }
});

test("dedupeOcrTextAgainstPageText prevents duplicating page prose while keeping unique embedded image text", () => {
  const pageText =
    "Photosynthesis is the process used by plants to convert light energy into chemical energy.";

  // Duplicate overlay text -> dropped
  const dup = dedupeOcrTextAgainstPageText(
    "Photosynthesis is the process used by plants to convert light energy",
    pageText,
  );
  assert.equal(dup.text, "");

  // Unique diagram labels -> kept!
  const diagramLabels = dedupeOcrTextAgainstPageText(
    "Chloroplast Thylakoid Membrane ATP Synthase NADPH",
    pageText,
  );
  assert.equal(diagramLabels.text, "Chloroplast Thylakoid Membrane ATP Synthase NADPH");
  assert.ok(diagramLabels.keptRatio >= 0.9);

  // Unique Hindi embedded text -> kept!
  const hindiImg = dedupeOcrTextAgainstPageText(
    "प्रकाशीय अभिक्रिया और क्लोरोफिल",
    pageText,
  );
  assert.equal(hindiImg.text, "प्रकाशीय अभिक्रिया और क्लोरोफिल");
});

test("shouldSkipExtractedPageImage keeps large textbook diagrams (~55% page area) while skipping full-page scans", () => {
  // Large 55% page diagram on digital page -> KEPT
  assert.equal(
    shouldSkipExtractedPageImage({
      hasUsableText: true,
      hasInvisibleOcrText: false,
      pageWidth: 600,
      pageHeight: 800,
      paintedWidth: 440,
      paintedHeight: 600, // 264000 / 480000 = 0.55
      rawWidth: 1100,
      rawHeight: 1500,
    }),
    false,
  );

  // Full-page background scan (~90%) -> SKIPPED
  assert.equal(
    shouldSkipExtractedPageImage({
      hasUsableText: true,
      hasInvisibleOcrText: false,
      pageWidth: 600,
      pageHeight: 800,
      paintedWidth: 580,
      paintedHeight: 770,
      rawWidth: 1400,
      rawHeight: 1900,
    }),
    true,
  );
});
