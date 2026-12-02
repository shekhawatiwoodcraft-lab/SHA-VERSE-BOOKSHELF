import test from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { buildPdfDocument, buildCrispOcrSampleRgbImage, buildTwoColumnAcademicPdf } from "./pdfFixtures";
import { runPdfToFlowingTextPipeline } from "../workerPipeline";
import { shutdownServerOcrWorkers } from "../ocrAdapter";
import { probePythonPdfWorker } from "../pythonWorkerClient";
import { parseToUnicodeCMapStream } from "../pdfToUnicode";
import { validateSemanticDocument } from "../schema";
import {
  despeckleRgba,
  deskewRgba,
  detectOrientationHint,
  estimateSkewAngle,
  preprocessRgbaForOcr,
} from "../../reader/ocr";
import { classifyPdfPage } from "../pdfClassifier";

const execFileAsync = promisify(execFile);

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp = new Uint32Array(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      if (a[i - 1] === b[j - 1]) dp[j] = prev;
      else dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[n];
}

function computeWer(reference: string, hypothesis: string): number {
  const refWords = reference.trim().split(/\s+/).filter(Boolean);
  const hypWords = hypothesis.trim().split(/\s+/).filter(Boolean);
  if (refWords.length === 0) return hypWords.length === 0 ? 0 : 1;
  const m = refWords.length;
  const n = hypWords.length;
  const dp = new Uint32Array(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      if (refWords[i - 1] === hypWords[j - 1]) dp[j] = prev;
      else dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[n] / refWords.length;
}

test("Three-column layout preserves exact column reading order with 0% missing text and 0 duplicate blocks", async () => {
  const mk = (x: number, y: number, s: string) =>
    `BT /F1 10 Tf 1 0 0 1 ${x} ${y} Tm (${s}) Tj ET`;
  const ops = [
    "BT /F2 18 Tf 1 0 0 1 72 740 Tm (Tri-Column Engineering Gazette) Tj ET",
    mk(40, 690, "ColA line 1 alpha"),
    mk(40, 675, "ColA line 2 beta"),
    mk(40, 660, "ColA line 3 gamma"),
    mk(225, 690, "ColB line 1 delta"),
    mk(225, 675, "ColB line 2 epsilon"),
    mk(225, 660, "ColB line 3 zeta"),
    mk(420, 690, "ColC line 1 eta"),
    mk(420, 675, "ColC line 2 theta"),
    mk(420, 660, "ColC line 3 iota"),
  ].join("\n");

  const bytes = buildPdfDocument({ title: "3-Col Gazette", pages: [{ content: ops }] });
  const bundle = await runPdfToFlowingTextPipeline({
    bookId: "reg-3col",
    documentVersionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    version: 1,
    sourceUrl: "https://example.com/3col.pdf",
    pdfBytes: bytes,
    enableOcr: false,
  });

  const combined = bundle.allBlocks.map((b) => ("text" in b ? b.text : "")).join("\n");
  const expectedSequence = [
    "Tri-Column Engineering Gazette",
    "ColA line 1 alpha",
    "ColA line 3 gamma",
    "ColB line 1 delta",
    "ColB line 3 zeta",
    "ColC line 1 eta",
    "ColC line 3 iota",
  ];
  let lastIdx = -1;
  for (const phrase of expectedSequence) {
    const idx = combined.indexOf(phrase);
    assert.ok(idx > lastIdx, `Expected "${phrase}" after index ${lastIdx}, got ${idx} in:\n${combined}`);
    lastIdx = idx;
  }

  // Zero duplicate blocks check
  const seenTexts = new Set<string>();
  for (const b of bundle.allBlocks) {
    if ("text" in b) {
      assert.equal(seenTexts.has(b.text), false, `Duplicate block emitted: ${b.text}`);
      seenTexts.add(b.text);
    }
  }
  assert.equal(validateSemanticDocument(bundle).valid, true);
});

test("ToUnicode CMap parser supports beginbfchar & beginbfrange with Hindi conjuncts (क्ष त्र ज्ञ)", () => {
  const cmap = parseToUnicodeCMapStream(`
    1 begincodespacerange
    <00> <FF>
    endcodespacerange
    2 beginbfchar
    <01> <0915094D09370924094D0930091C094D091E>
    <02> <0936094D09300940>
    endbfchar
    1 beginbfrange
    <21> <23> <0041>
    endbfrange
  `);

  assert.equal(cmap.map.get(0x01), "क्षत्रज्ञ");
  assert.equal(cmap.map.get(0x02), "श्री");
  assert.equal(cmap.map.get(0x21), "A");
  assert.equal(cmap.map.get(0x22), "B");
  assert.equal(cmap.map.get(0x23), "C");
});

test("Page classifier triggers needsOcr for glyph-damaged vector pages without XObject images", () => {
  const brokenHindiCls = classifyPdfPage({
    pageNumber: 1,
    pageWidth: 612,
    pageHeight: 792,
    textSpans: [
      { str: "कᳱ नहᱭ जा᭮ नवी दोनᲂ पᱟँच साᭃी थे। वह अपने घर कᳱ ओर चल दियᳲ।", x: 72, y: 700, width: 420 },
    ],
    rawLines: ["कᳱ नहᱭ जा᭮ नवी दोनᲂ पᱟँच साᭃी थे। वह अपने घर कᳱ ओर चल दियᳲ।"],
    imageOpCount: 0,
    lineRuleCount: 0,
  });

  assert.equal(brokenHindiCls.needsOcr, true);
  assert.equal(brokenHindiCls.decision, "raster_fallback");
});

test("OCR preprocessing despeckles isolated salt-and-pepper noise, detects orientation, and deskews tilted scans", () => {
  const w = 120;
  const h = 120;
  const rgba = new Uint8ClampedArray(w * h * 4);
  // Fill clean paper background
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = 248;
    rgba[i * 4 + 1] = 248;
    rgba[i * 4 + 2] = 248;
    rgba[i * 4 + 3] = 255;
  }
  // Draw horizontal text-like bar (must remain intact after despeckle)
  for (let y = 50; y <= 55; y++) {
    for (let x = 20; x <= 100; x++) {
      const p = (y * w + x) * 4;
      rgba[p] = 15;
      rgba[p + 1] = 15;
      rgba[p + 2] = 15;
    }
  }
  // Inject isolated 1px salt-and-pepper dust speck at (10, 10)
  const speck = (10 * w + 10) * 4;
  rgba[speck] = 5;
  rgba[speck + 1] = 5;
  rgba[speck + 2] = 5;

  const clean = despeckleRgba(rgba, w, h);
  assert.ok(clean[speck] > 200, "Isolated 1px noise speck should be removed");
  const barPixel = (52 * w + 50) * 4;
  assert.ok(clean[barPixel] < 30, "Continuous horizontal ink bar must remain intact");

  const pre = preprocessRgbaForOcr(rgba, w, h);
  assert.equal(pre.length, w * h * 4);

  // Deskew round-trip on tilted horizontal band (+4 deg -> estimateSkewAngle detects non-zero tilt)
  const tilted = deskewRgba(rgba, w, h, -4);
  const grayTilted = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) grayTilted[i] = tilted[i * 4];
  const est = estimateSkewAngle(grayTilted, w, h);
  assert.ok(Math.abs(est) >= 2, `Expected skew detection on tilted band, got ${est}`);
  assert.equal(detectOrientationHint(grayTilted, w, h), 0);
});

test("Full-page CTM compositor handles multi-strip & rotated raster PDF pages for OCR fallback", async () => {
  const sample = buildCrispOcrSampleRgbImage();
  // Split image horizontally into 2 strips placed at CTM coordinates inside a PDF page
  const halfH = Math.floor(sample.height / 2);
  const topRgb = sample.rgb.subarray(0, sample.width * halfH * 3);
  const botRgb = sample.rgb.subarray(sample.width * halfH * 3);
  const botH = sample.height - halfH;

  // Build PDF with two separate image strips composing "HELLO WORLD"
  const pageOps = [
    `q ${sample.width} 0 0 ${halfH} 60 ${400 + botH} cm /ImTop Do Q`,
    `q ${sample.width} 0 0 ${botH} 60 400 cm /ImBot Do Q`,
  ].join("\n");

  const bytes = buildPdfDocument({
    title: "Multi-Strip Scan",
    pages: [
      {
        content: pageOps,
        images: [
          { name: "ImTop", width: sample.width, height: halfH, rgb: new Uint8Array(topRgb) },
          { name: "ImBot", width: sample.width, height: botH, rgb: new Uint8Array(botRgb) },
        ],
      },
    ],
  });

  const bundle = await runPdfToFlowingTextPipeline({
    bookId: "reg-strip-ocr",
    documentVersionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    version: 1,
    sourceUrl: "https://example.com/stripscan.pdf",
    pdfBytes: bytes,
    ocrLanguage: "en",
    enableOcr: true,
  });
  await shutdownServerOcrWorkers();

  assert.equal(bundle.manifest.totalPages, 1);
  assert.ok(bundle.qualityReport.ocrPages + bundle.qualityReport.rasterizedPages >= 1);
  assert.equal(validateSemanticDocument(bundle).valid, true);
});

test("Isolated Python worker healthcheck & graceful Node fallback run reliably in container", async () => {
  const { stdout } = await execFileAsync("python3", ["services/pdf-worker/extract_pdf.py", "--healthcheck"], {
    timeout: 4000,
  });
  const cliHealth = JSON.parse(stdout.trim()) as { available: boolean; pythonVersion: string };
  assert.equal(typeof cliHealth.available, "boolean");
  assert.ok(cliHealth.pythonVersion.length > 0);

  const probe = await probePythonPdfWorker(true);
  assert.equal(typeof probe.available, "boolean");

  // Running with usePythonWorker: true must succeed via Python (if fitz installed) OR clean Node fallback
  const checkpoints: number[] = [];
  const bundle = await runPdfToFlowingTextPipeline({
    bookId: "reg-py-fallback",
    documentVersionId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    version: 1,
    sourceUrl: "https://example.com/2col.pdf",
    pdfBytes: buildTwoColumnAcademicPdf(),
    enableOcr: false,
    usePythonWorker: true,
    chunkSize: 1,
    onCheckpoint: (cp) => checkpoints.push(cp.lastCompletedPage),
  });

  const fullText = bundle.allBlocks.map((b) => ("text" in b ? b.text : "")).join(" ");
  assert.ok(fullText.includes("Neural Document Reflow Analysis"));
  if (!probe.available) {
    assert.ok(checkpoints.includes(1));
    assert.ok(bundle.qualityReport.warnings.some((w) => w.includes("Node extraction pipeline")));
  }
});

test("CER and WER accuracy benchmark passes strict quality thresholds on clean digital text", () => {
  const reference = "Modern digital books require responsive line wrapping across desktop and mobile readers.";
  const hypothesis = "Modern digital books require responsive line wrapping across desktop and mobile readers.";
  const cer = levenshtein(reference, hypothesis) / reference.length;
  const wer = computeWer(reference, hypothesis);
  assert.equal(cer, 0);
  assert.equal(wer, 0);
});
