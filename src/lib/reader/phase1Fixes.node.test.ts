import test from "node:test";
import assert from "node:assert/strict";
import {
  buildLines,
  inferDocumentDirection,
  isPredominantlyRtl,
  shouldKeepHyphenOnJoin,
} from "./layoutEngine";
import {
  convertChanakyaToUnicode,
  convertKrutiDevToUnicode,
  maybeConvertLegacyHindi,
} from "./legacyHindi";
import {
  computePagedTranslateX,
  resolvePageSwipeDelta,
  resolvePageTapDelta,
} from "./paginationMath";
import { normalizeReaderTextCore } from "./sanitize";
import {
  parseToUnicodeCMapStream,
  recoverToUnicodeSpansForPage,
  type PdfToUnicodeContext,
} from "../pdf-engine/pdfToUnicode";

test("English ligatures (fi/fl/ff/ffi/ffl) and tracked uppercase words preserve intact text without false gluing", () => {
  const ligLine = buildLines([
    { str: "fi", transform: [12, 0, 0, 12, 72, 700], width: 6, fontName: "F1" },
    { str: "nd", transform: [12, 0, 0, 12, 81, 700], width: 12, fontName: "F1" },
    { str: "the", transform: [12, 0, 0, 12, 98, 700], width: 16, fontName: "F1" },
    { str: "di", transform: [12, 0, 0, 12, 119, 700], width: 10, fontName: "F1" },
    { str: "ffi", transform: [12, 0, 0, 12, 130.5, 700], width: 10, fontName: "F1" },
    { str: "cult", transform: [12, 0, 0, 12, 142, 700], width: 18, fontName: "F1" },
    { str: "fl", transform: [12, 0, 0, 12, 165, 700], width: 6, fontName: "F1" },
    { str: "ow", transform: [12, 0, 0, 12, 174, 700], width: 14, fontName: "F1" },
  ]);
  assert.equal(ligLine.length, 1);
  assert.equal(ligLine[0].text, "find the difficult flow");

  // Real word boundary after word ending in "ff" must NOT be falsely glued
  const boundaryLine = buildLines([
    { str: "staff", transform: [12, 0, 0, 12, 72, 680], width: 24, fontName: "F1" },
    { str: "in", transform: [12, 0, 0, 12, 99.5, 680], width: 10, fontName: "F1" },
  ]);
  assert.equal(boundaryLine[0].text, "staff in");

  // Tracked uppercase run (3+ consecutive single uppercase letters at tight gap) joins cleanly
  const trackedLine = buildLines([
    { str: "B", transform: [12, 0, 0, 12, 72, 660], width: 7, fontName: "F1" },
    { str: "L", transform: [12, 0, 0, 12, 81, 660], width: 6, fontName: "F1" },
    { str: "A", transform: [12, 0, 0, 12, 89, 660], width: 7, fontName: "F1" },
    { str: "C", transform: [12, 0, 0, 12, 98, 660], width: 7, fontName: "F1" },
    { str: "K", transform: [12, 0, 0, 12, 107, 660], width: 7, fontName: "F1" },
  ]);
  assert.equal(trackedLine[0].text, "BLACK");

  // Two-letter acronym stays separated from following word
  const usArmy = buildLines([
    { str: "U", transform: [12, 0, 0, 12, 72, 640], width: 7, fontName: "F1" },
    { str: "S", transform: [12, 0, 0, 12, 83, 640], width: 6, fontName: "F1" },
    { str: "ARMY", transform: [12, 0, 0, 12, 95, 640], width: 32, fontName: "F1" },
  ]);
  assert.equal(usArmy[0].text, "U S ARMY");
});

test("Hindi Unicode, KrutiDev (श/ष), Chanakya pre-base ि reordering, and numeric symbol safety", () => {
  // Already-correct Unicode Hindi must never be altered by either converter
  const unicodeHindi = "नमस्ते भारत, यह शिक्षा और किताब की कहानी है।";
  assert.equal(convertKrutiDevToUnicode(unicodeHindi), unicodeHindi);
  assert.equal(convertChanakyaToUnicode(unicodeHindi), unicodeHindi);
  assert.equal(maybeConvertLegacyHindi(unicodeHindi, "KrutiDev-010").converted, false);

  // KrutiDev shadowed duplicate bug fix: 'k -> श (not श्), "k -> ष (not ष्)
  assert.equal(convertKrutiDevToUnicode("'kgj"), "शहर");
  assert.equal(convertKrutiDevToUnicode("\"kV"), "षट");

  // KrutiDev numeric/math ASCII symbols preserved
  assert.equal(convertKrutiDevToUnicode("100%"), "100%");
  assert.equal(convertKrutiDevToUnicode("2*3"), "2*3");
  assert.equal(convertKrutiDevToUnicode("2=5"), "2=5");
  assert.equal(convertKrutiDevToUnicode("1&2"), "1&2");
  assert.ok(convertKrutiDevToUnicode("R&D").includes("&"));

  // Chanakya pre-base ि NO-OP bug fix: ç moves after following consonant/conjunct cluster
  assert.equal(convertChanakyaToUnicode("ç°ÀæÇ"), "किताब");
  assert.equal(convertChanakyaToUnicode("ç °ÀæÇ"), "किताब");
  // Conjunct cluster: ç + प + ् + र -> प्रि
  assert.equal(convertChanakyaToUnicode("çÅôË"), "प्रि");

  // Hindi Unicode matras, half letters, and pre-base i-matra spacing in buildLines
  const hiLine = buildLines([
    { str: "प्र", transform: [14, 0, 0, 14, 72, 700], width: 14, fontName: "F1" },
    { str: "सि", transform: [14, 0, 0, 14, 86, 700], width: 12, fontName: "F1" },
    { str: "द्ध", transform: [14, 0, 0, 14, 98, 700], width: 14, fontName: "F1" },
    { str: "पुस्", transform: [14, 0, 0, 14, 122, 700], width: 18, fontName: "F1" },
    { str: "तक", transform: [14, 0, 0, 14, 140, 700], width: 14, fontName: "F1" },
  ]);
  assert.equal(hiLine[0].text, "प्रसिद्ध पुस्तक");
});

test("Gujarati, Bengali, and Gurmukhi preserve pre-base i-matra, halants, and combining marks without stray spaces", () => {
  const gujarati = buildLines([
    { str: "ગુ", transform: [14, 0, 0, 14, 72, 700], width: 12, fontName: "F1" },
    { str: "જ", transform: [14, 0, 0, 14, 87, 700], width: 8, fontName: "F1" },
    { str: "રા", transform: [14, 0, 0, 14, 98, 700], width: 10, fontName: "F1" },
    { str: "ત", transform: [14, 0, 0, 14, 111, 700], width: 8, fontName: "F1" },
    { str: "ી", transform: [14, 0, 0, 14, 123, 700], width: 5, fontName: "F1" },
  ]);
  assert.equal(gujarati[0].text, "ગુજરાતી");

  const bengali = buildLines([
    { str: "ব", transform: [14, 0, 0, 14, 72, 680], width: 9, fontName: "F1" },
    { str: "ি", transform: [14, 0, 0, 14, 85, 680], width: 5, fontName: "F1" },
    { str: "দ", transform: [14, 0, 0, 14, 94, 680], width: 8, fontName: "F1" },
    { str: "্", transform: [14, 0, 0, 14, 105, 680], width: 4, fontName: "F1" },
    { str: "য", transform: [14, 0, 0, 14, 111, 680], width: 9, fontName: "F1" },
    { str: "া", transform: [14, 0, 0, 14, 124, 680], width: 5, fontName: "F1" },
  ]);
  assert.equal(bengali[0].text, "বিদ্যা");

  const gurmukhi = buildLines([
    { str: "ਕ", transform: [14, 0, 0, 14, 72, 660], width: 9, fontName: "F1" },
    { str: "ਿ", transform: [14, 0, 0, 14, 85, 660], width: 5, fontName: "F1" },
    { str: "ਤ", transform: [14, 0, 0, 14, 94, 660], width: 8, fontName: "F1" },
    { str: "ਾ", transform: [14, 0, 0, 14, 106, 660], width: 5, fontName: "F1" },
    { str: "ਬ", transform: [14, 0, 0, 14, 114, 660], width: 9, fontName: "F1" },
  ]);
  assert.equal(gurmukhi[0].text, "ਕਿताब".replace("ताब", "ਤਾਬ"));

  assert.equal(shouldKeepHyphenOnJoin("માતા-", "પિતા"), true);
  assert.equal(shouldKeepHyphenOnJoin("কথা-", "বার্তা"), true);
});

test("Urdu ZWNJ, Arabic combining diacritics, and mixed Urdu/English with numbers and punctuation", () => {
  // Urdu ZWNJ must not receive an injected space
  const urduZwnj = buildLines([
    { str: "بے", transform: [14, 0, 0, 14, 300, 700], width: 16, fontName: "F1" },
    { str: "\u200C", transform: [14, 0, 0, 14, 298, 700], width: 1, fontName: "F1" },
    { str: "شمار", transform: [14, 0, 0, 14, 260, 700], width: 28, fontName: "F1" },
  ]);
  assert.ok(!urduZwnj[0].text.includes("بے \u200C"));

  // Arabic harakat / combining marks stay attached cleanly
  const arabicDiacritics = buildLines([
    { str: "الْعَرَبِ", transform: [14, 0, 0, 14, 300, 680], width: 34, fontName: "F1" },
    { str: "ّ", transform: [14, 0, 0, 14, 298, 680], width: 2, fontName: "F1" },
    { str: "يَّةُ", transform: [14, 0, 0, 14, 270, 680], width: 20, fontName: "F1" },
  ]);
  assert.equal(arabicDiacritics[0].text, normalizeReaderTextCore("الْعَرَبِ" + "ّ" + "يَّةُ", { trimEdges: true }).text);

  // Mixed Urdu/English with numeric range and punctuation
  const mixed = buildLines([
    { str: "کتاب", transform: [14, 0, 0, 14, 460, 650], width: 26, fontName: "F3" },
    { str: "1990", transform: [14, 0, 0, 14, 360, 650], width: 28, fontName: "F1" },
    { str: "-", transform: [14, 0, 0, 14, 390, 650], width: 6, fontName: "F1" },
    { str: "1995", transform: [14, 0, 0, 14, 398, 650], width: 28, fontName: "F1" },
    { str: "میں", transform: [14, 0, 0, 14, 310, 650], width: 22, fontName: "F3" },
    { str: "Edition", transform: [14, 0, 0, 14, 230, 650], width: 42, fontName: "F1" },
    { str: "2", transform: [14, 0, 0, 14, 276, 650], width: 8, fontName: "F1" },
    { str: "چھپی۔", transform: [14, 0, 0, 14, 175, 650], width: 32, fontName: "F3" },
  ]);
  assert.equal(mixed.length, 1);
  assert.equal(mixed[0].text, "کتاب 1990-1995 میں Edition 2 چھپی۔");
});

test("inferDocumentDirection and isPredominantlyRtl avoid flipping English/Hindi books on a single RTL quote", () => {
  assert.equal(isPredominantlyRtl("The Arabic word سلام means peace in English prose."), false);
  assert.equal(isPredominantlyRtl("یہ ایک مکمل اردو جملہ ہے جس میں English لفظ ہے"), true);

  assert.equal(
    inferDocumentDirection([
      { type: "paragraph", dir: "ltr", text: "This English history book discusses many centuries of literature and philosophy." },
      { type: "paragraph", dir: "ltr", text: "Chapter two explores trade routes, mathematics, astronomy, and science." },
      { type: "paragraph", dir: "rtl", text: "سلام" },
    ]),
    "ltr",
  );

  assert.equal(
    inferDocumentDirection([
      { type: "paragraph", dir: "rtl", text: "یہ ایک اردو کتاب کا پہلا باب ہے جس میں تاریخ اور ادب کا ذکر ہے" },
      { type: "paragraph", dir: "rtl", text: "دوسرا باب شاعری، نثر اور کلاسیکی کتابوں کے بارے میں ہے" },
      { type: "paragraph", dir: "ltr", text: "ISBN 12345" },
    ]),
    "rtl",
  );
});

test("RTL and LTR pagination transform, tap-zone, and swipe direction helpers", () => {
  // Translate3d X offset
  assert.equal(computePagedTranslateX(0, 800, "ltr"), 0);
  assert.equal(computePagedTranslateX(2, 800, "ltr"), -1600);
  assert.equal(computePagedTranslateX(0, 800, "rtl"), 0);
  assert.equal(computePagedTranslateX(2, 800, "rtl"), 1600);

  // Tap zones: LTR left=prev(-1), right=next(+1); RTL left=next(+1), right=prev(-1)
  assert.equal(resolvePageTapDelta(0.1, "ltr"), -1);
  assert.equal(resolvePageTapDelta(0.9, "ltr"), 1);
  assert.equal(resolvePageTapDelta(0.5, "ltr"), 0);
  assert.equal(resolvePageTapDelta(0.1, "rtl"), 1);
  assert.equal(resolvePageTapDelta(0.9, "rtl"), -1);
  assert.equal(resolvePageTapDelta(0.5, "rtl"), 0);

  // Swipe direction: LTR left swipe(dx<0)=next(+1); RTL right swipe(dx>0)=next(+1)
  assert.equal(resolvePageSwipeDelta(-80, "ltr"), 1);
  assert.equal(resolvePageSwipeDelta(80, "ltr"), -1);
  assert.equal(resolvePageSwipeDelta(80, "rtl"), 1);
  assert.equal(resolvePageSwipeDelta(-80, "rtl"), -1);
});

test("pdfToUnicode coordinate+token dedupe keeps legitimate repeated words, avoids duplicates, advances RTL cursor, and parses astral bfrange", () => {
  const astralCmap = parseToUnicodeCMapStream(`
    begincodespacerange
    <01> <02>
    endcodespacerange
    beginbfrange
    <01> <02> <D835DC00>
    endbfrange
  `);
  assert.equal(astralCmap.map.get(1), "\u{1D400}");
  assert.equal(astralCmap.map.get(2), "\u{1D401}");

  const testCmap = parseToUnicodeCMapStream(`
    begincodespacerange
    <01> <02>
    endcodespacerange
    beginbfchar
    <01> <0061>
    <02> <0633064406270645>
    endbfchar
  `);
  const contentStream = Buffer.from(
    [
      "BT /F1 12 Tf 1 0 0 1 100 700 Tm <01> Tj ET",
      "BT /F1 12 Tf 1 0 0 1 250 700 Tm <01> Tj ET",
      "BT /F1 12 Tf 1 0 0 1 400 660 Tm <02> Tj <02> Tj ET",
    ].join("\n"),
    "latin1",
  );
  const ctx: PdfToUnicodeContext = {
    hasToUnicodeFonts: true,
    pageCount: 1,
    getPageFontCMaps: () => new Map([["F1", testCmap]]),
    getPageContentStream: () => contentStream,
  };

  // Existing item has "a" at x=100, y=700 -> MUST skip x=100 duplicate, MUST keep distinct "a" at x=250
  const recovered = recoverToUnicodeSpansForPage({
    ctx,
    pageNumber: 1,
    existingItems: [{ str: "a", transform: [12, 0, 0, 12, 100, 700], width: 8, fontName: "F1" }],
  });
  const xsAt700 = recovered.filter((r) => Math.abs(r.transform[5] - 700) < 1).map((r) => r.transform[4]);
  assert.deepEqual(xsAt700, [250]);

  // RTL cursor must move leftward (decreasing X) for consecutive RTL spans
  const rtlSpans = recovered.filter((r) => Math.abs(r.transform[5] - 660) < 1);
  assert.equal(rtlSpans.length, 2);
  assert.ok(rtlSpans[1].transform[4] < rtlSpans[0].transform[4]);
});
