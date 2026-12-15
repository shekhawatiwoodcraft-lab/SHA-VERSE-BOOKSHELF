import test from "node:test";
import assert from "node:assert/strict";
import {
  buildLines,
  filterRunningEdges,
  isCrossPageContinuation,
  mergeParagraphContinuation,
  shouldKeepHyphenOnJoin,
  type EdgeFilterStats,
  type GroupContext,
  type Line,
} from "./layoutEngine";
import { verifyAndRepairBookIntegrity } from "./integrity";
import { maybeConvertLegacyHindi } from "./legacyHindi";
import { assessPageText, isGarbageLine } from "./quality";
import { normalizeReaderTextCore, repairSmallCaps } from "./sanitize";
import { FLOW_ALGORITHM_VERSION, type Block, type ParagraphBlock } from "./types";
import { buildPdfDocument } from "../pdf-engine/__tests__/pdfFixtures";
import { runPdfToFlowingTextPipeline } from "../pdf-engine/workerPipeline";
import { validateSemanticDocument } from "../pdf-engine/schema";

test("Hyphen reconstruction strips soft wraps while preserving compounds, numbers, ranges, and Devanagari", () => {
  assert.equal(shouldKeepHyphenOnJoin("com-", "puter"), false);
  assert.equal(shouldKeepHyphenOnJoin("docu\u00AD", "ment"), false);
  assert.equal(shouldKeepHyphenOnJoin("well-", "known"), true);
  assert.equal(shouldKeepHyphenOnJoin("decision-", "making"), true);
  assert.equal(shouldKeepHyphenOnJoin("COVID-", "19"), true);
  assert.equal(shouldKeepHyphenOnJoin("20-", "year"), true);
  assert.equal(shouldKeepHyphenOnJoin("1990-", "1995"), true);
  assert.equal(shouldKeepHyphenOnJoin("X-", "ray"), true);
  assert.equal(shouldKeepHyphenOnJoin("माता-", "पिता"), true);
});

test("Cross-page paragraph continuation merges text and reconciles bold/italic runs across 2 and 3 pages", () => {
  const ctx: GroupContext = { bodySize: 12, bodySamples: [12], dehyphenatedCount: 0 };

  const p1: ParagraphBlock = {
    id: "p1",
    page: 1,
    type: "paragraph",
    dir: "ltr",
    text: "This important principle continues across",
    runs: [
      { text: "This " },
      { text: "important principle", bold: true },
      { text: " continues across" },
    ],
  };

  const p2: ParagraphBlock = {
    id: "p2",
    page: 2,
    type: "paragraph",
    dir: "ltr",
    text: "multiple pages with empha-",
    runs: [{ text: "multiple pages with " }, { text: "empha-", italic: true }],
  };

  const p3: ParagraphBlock = {
    id: "p3",
    page: 3,
    type: "paragraph",
    dir: "ltr",
    text: "sis preserved cleanly.",
    runs: [{ text: "sis", italic: true }, { text: " preserved cleanly." }],
  };

  assert.equal(isCrossPageContinuation(p1, p2), true);
  mergeParagraphContinuation(p1, p2, ctx);
  assert.equal(p1.text, "This important principle continues across multiple pages with empha-");

  assert.equal(isCrossPageContinuation(p1, p3), true);
  mergeParagraphContinuation(p1, p3, ctx);
  assert.equal(
    p1.text,
    "This important principle continues across multiple pages with emphasis preserved cleanly.",
  );
  assert.equal(ctx.dehyphenatedCount, 1);

  assert.ok(p1.runs && p1.runs.length >= 3);
  assert.equal(p1.runs.map((r) => r.text).join(""), p1.text);
  assert.equal(p1.runs.some((r) => r.bold && r.text === "important principle"), true);
  assert.equal(p1.runs.some((r) => r.italic && r.text === "emphasis"), true);
});

test("verifyAndRepairBookIntegrity repairs divergent stale runs so hidden continuation text cannot occur", () => {
  const brokenBlock: ParagraphBlock = {
    id: "b1",
    page: 1,
    type: "paragraph",
    dir: "ltr",
    text: "First page ending cleanly and second page continuation.",
    runs: [{ text: "First page ", bold: true }, { text: "ending cleanly" }],
  };

  const summary = verifyAndRepairBookIntegrity({
    blocks: [brokenBlock],
    rawCharCount: 55,
    normalizedCharCount: 55,
    legacyHindiPagesConverted: [],
    puaGlyphsMapped: 0,
    puaGlyphsUnmapped: 0,
    removedSegments: [],
  });

  assert.equal(brokenBlock.runs, undefined);
  assert.equal(summary.runsConsistencyPassed, false);
  assert.equal(summary.runsMismatchesRepaired, 1);
  assert.ok(summary.warnings.some((w) => w.code === "RUNS_MISMATCH"));
});

test("Legacy Hindi KrutiDev conversion converts accurately and NEVER corrupts English prose", () => {
  const kruti = maybeConvertLegacyHindi("dks gS esa vkSj fdrkc", "KrutiDev-010");
  assert.equal(kruti.converted, true);
  assert.match(kruti.text, /को/);
  assert.match(kruti.text, /है/);
  assert.match(kruti.text, /में/);
  assert.match(kruti.text, /और/);
  assert.match(kruti.text, /किताब/);

  const englishSentence =
    "This chapter explains how digital books preserve the original meaning without distorting any word.";
  const untouched = maybeConvertLegacyHindi(englishSentence);
  assert.equal(untouched.converted, false);
  assert.equal(untouched.text, englishSentence);

  const krutiLines = buildLines([
    { str: "fdrkc", transform: [12, 0, 0, 12, 72, 700], width: 32, fontName: "F5 KrutiDev010" },
    { str: "esa", transform: [12, 0, 0, 12, 112, 700], width: 20, fontName: "F5 KrutiDev010" },
    { str: "gSA", transform: [12, 0, 0, 12, 138, 700], width: 20, fontName: "F5 KrutiDev010" },
  ]);
  assert.equal(krutiLines.length, 1);
  assert.equal(krutiLines[0].legacyHindiConverted, true);
  assert.match(krutiLines[0].text, /किताब में है।/);
});

test("Small-caps, drop-caps, genuine adjacent repeats, acronyms, PUA symbols, and years work cleanly", () => {
  assert.equal(repairSmallCaps("A PPENDIX"), "APPENDIX");
  assert.equal(repairSmallCaps("I NTRODUCTION"), "INTRODUCTION");
  assert.equal(repairSmallCaps("A JOURNEY BEGINS"), "A JOURNEY BEGINS");

  // Drop-cap "A" (18pt) separated by normal word space from "TALE" (12pt) stays "A TALE"
  const dropCapLine = buildLines([
    { str: "A", transform: [18, 0, 0, 18, 72, 700], width: 12, fontName: "F1" },
    { str: "TALE", transform: [12, 0, 0, 12, 88, 700], width: 32, fontName: "F1" },
  ]);
  assert.equal(dropCapLine[0].text, "A TALE");

  // Adjacent genuine repeat words separated in X remain intact
  const repeatLine = buildLines([
    { str: "no", transform: [12, 0, 0, 12, 72, 700], width: 14, fontName: "F1" },
    { str: "no", transform: [12, 0, 0, 12, 92, 700], width: 14, fontName: "F1" },
  ]);
  assert.equal(repeatLine[0].text, "no no");

  // Tech acronyms & short interjections survive quality filter
  assert.equal(isGarbageLine("NASA built HTTP and HTML tools for AI sync via Ctrl."), false);
  assert.equal(isGarbageLine("Oh, ha, he is ok!"), false);
  assert.equal(assessPageText(["NASA built HTTP APIs with AI and JSON support."]).unusable, false);

  // Known Wingdings PUA bullet maps cleanly instead of causing glyph-damage false alarm
  const puaNorm = normalizeReaderTextCore("\uF0B7 First point\uF0FC", { trimEdges: true });
  assert.equal(puaNorm.text, "• First point✓");
  assert.equal(puaNorm.puaMapped, 2);
  assert.equal(puaNorm.puaUnmapped, 0);

  // Edge filter keeps standalone years & single-occurrence Roman chapter numbers while auditing removed folios
  const stats: EdgeFilterStats = { removedHeaders: 0, removedFooters: 0, removedRecords: [] };
  const counts = new Map<string, number>();
  const mk = (text: string, y: number): Line => ({
    text,
    x: 280,
    right: 320,
    y,
    size: 11,
    bold: false,
    italic: false,
    itemXs: [280],
  });
  const kept = filterRunningEdges(
    [mk("1984", 755), mk("IV", 745), mk("Page 3", 30)],
    800,
    11,
    counts,
    undefined,
    stats,
    { pageNumber: 3 },
  );
  assert.equal(kept.some((l) => l.text === "1984"), true);
  assert.equal(kept.some((l) => l.text === "IV"), true);
  assert.equal(kept.some((l) => l.text === "Page 3"), false);
  assert.equal(stats.removedRecords?.length, 1);
  assert.equal(stats.removedRecords?.[0].text, "Page 3");
});

test("Backend PDF pipeline merges cross-page styled paragraph continuation and passes integrity validation", async () => {
  const bytes = buildPdfDocument({
    title: "Flow Accuracy Test",
    pages: [
      {
        content: [
          "BT /F2 18 Tf 1 0 0 1 72 730 Tm (Chapter 1: Flowing Continuity) Tj ET",
          "BT /F1 12 Tf 1 0 0 1 72 680 Tm (This sentence starts on page one with ) Tj /F2 12 Tf (bold emphasis) Tj /F1 12 Tf ( and continues across the boundary) Tj ET",
        ].join("\n"),
      },
      {
        content: [
          "BT /F1 12 Tf 1 0 0 1 72 720 Tm (directly onto page two with ) Tj /F3 12 Tf (italic detail) Tj /F1 12 Tf ( until finished cleanly.) Tj ET",
        ].join("\n"),
      },
    ],
  });

  const bundle = await runPdfToFlowingTextPipeline({
    bookId: "pure-flow-e2e-cont",
    documentVersionId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    version: 1,
    sourceUrl: "https://example.com/cont.pdf",
    pdfBytes: bytes,
    enableOcr: false,
  });

  assert.equal(validateSemanticDocument(bundle).valid, true);
  assert.equal(bundle.qualityReport.algorithmVersion, FLOW_ALGORITHM_VERSION);
  assert.ok(bundle.qualityReport.integrity);
  assert.equal(bundle.qualityReport.integrity.runsConsistencyPassed, true);
  assert.ok(bundle.qualityReport.integrity.retentionRatio >= 0.85);

  const paras = bundle.allBlocks.filter((b): b is ParagraphBlock => b.type === "paragraph");
  const merged = paras.find((p) => p.text.includes("bold emphasis") && p.text.includes("italic detail"));
  assert.ok(merged, `Expected cross-page continuation paragraph, got: ${JSON.stringify(paras)}`);
  assert.ok(merged.runs && merged.runs.some((r) => r.bold && r.text.includes("bold emphasis")));
  assert.ok(merged.runs && merged.runs.some((r) => r.italic && r.text.includes("italic detail")));
  assert.equal(merged.runs.map((r) => r.text).join(""), merged.text);
});

test("Multilingual script repair handles visual Devanagari i-matra and Urdu presentation forms cleanly", () => {
  // Visual-order Devanagari pre-base chhoti i-matra (`िक` -> `कि`)
  const fixedHindi = normalizeReaderTextCore("यह िकताब बहुत अच्छी है।", { trimEdges: true }).text;
  assert.equal(fixedHindi, "यह किताब बहुत अच्छी है।");

  // Already-logical Devanagari remains completely unchanged
  const validHindi = "सुदेश की किताब और प्रेमचंद की कहानियाँ।";
  assert.equal(normalizeReaderTextCore(validHindi, { trimEdges: true }).text, validHindi);

  // Split PDF run where `ि` arrives just before consonant cluster without stray space
  const splitMatra = buildLines([
    { str: "\u093F", transform: [12, 0, 0, 12, 72, 700], width: 4, fontName: "F1" },
    { str: "क", transform: [12, 0, 0, 12, 77, 700], width: 8, fontName: "F1" },
    { str: "ताब", transform: [12, 0, 0, 12, 85, 700], width: 18, fontName: "F1" },
  ]);
  assert.equal(splitMatra[0].text, "किताब");

  // Disconnected Arabic/Urdu presentation forms normalize cleanly to joining Arabic script
  const urduForms = normalizeReaderTextCore("\uFE91\uFE98\uFE8E\uFE8F", { trimEdges: true }).text;
  assert.equal(urduForms, "بتاب");
});

test("Corrupt embedded hidden Tr=3 OCR layer is rejected cleanly instead of rendering broken words", async () => {
  const bytes = buildPdfDocument({
    title: "Scanned Archive Test",
    pages: [
      {
        content: [
          "BT 3 Tr /F1 12 Tf 1 0 0 1 72 680 Tm (According to SQme scholars in cour\\357\\277\\275e of time Pei:sia 8t_h century.) Tj ET",
          "BT 3 Tr /F1 12 Tf 1 0 0 1 72 660 Tm (Towards th'e dose it was lransl\\357\\277\\275ted for he fact that hve ring.) Tj ET",
        ].join("\n"),
      },
    ],
  });

  const bundle = await runPdfToFlowingTextPipeline({
    bookId: "pure-flow-dirty-tr3",
    documentVersionId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    version: 1,
    sourceUrl: "https://example.com/dirty-tr3.pdf",
    pdfBytes: bytes,
    enableOcr: false,
  });

  assert.equal(validateSemanticDocument(bundle).valid, true);
  assert.ok(bundle.qualityReport.rasterizedPages >= 1 || bundle.qualityReport.ocrPages >= 1);
  assert.equal(bundle.qualityReport.digitalPages, 0);
});
