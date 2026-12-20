import test from "node:test";
import assert from "node:assert/strict";
import {
  inferBookOcrLanguage,
  isMostlyBlankPageRgba,
  sanitizeAndFilterFlowingBlocks,
  shouldSkipExtractedPageImage,
} from "./extractHeuristics";
import { preprocessRgbaForOcr } from "./ocr";
import { buildLines } from "./layoutEngine";
import type { Block } from "./types";

test("inferBookOcrLanguage picks eng for Latin/English books instead of hallucinating eng+hin", () => {
  assert.equal(
    inferBookOcrLanguage({
      title: "The Vandal Of Europe",
      author: "Wilhelm Mühlon",
      sampleTexts: ["The diary of an inner witness in Germany during the first months of the war."],
    }),
    "eng",
  );
  assert.equal(inferBookOcrLanguage({ metadataLanguage: "en-US", title: "Book" }), "eng");
  assert.equal(inferBookOcrLanguage({ title: "गोदान", author: "प्रेमचंद" }), "hin+eng");
  assert.equal(inferBookOcrLanguage({ sampleTexts: ["یہ ایک اردو کتاب کا صفحہ ہے۔"] }), "urd+eng");
  assert.equal(inferBookOcrLanguage({ ocrLanguage: "hin+eng", title: "English Title" }), "hin+eng");
  // Scanned Urdu PDF with Latin filename and generic DB default "English" metadata
  assert.equal(
    inferBookOcrLanguage({
      metadataLanguage: "English",
      title: "TAKMEEL_UL_HAJAH_VOL_01",
      sampleTexts: [],
    }),
    "urd+eng",
  );
  assert.equal(
    inferBookOcrLanguage({
      metadataLanguage: "en",
      title: "Suno Kahani",
      sampleTexts: [],
    }),
    "hin+eng",
  );
  assert.equal(
    inferBookOcrLanguage({
      metadataLanguage: "English",
      title: "Tafsir Ibn Kathir",
      sampleTexts: [],
    }),
    "ara+eng",
  );
});

test("shouldSkipExtractedPageImage drops background scans on OCR/text pages while keeping small textbook diagrams", () => {
  // Archive.org searchable scan PDF with Tr=3 invisible OCR text
  assert.equal(
    shouldSkipExtractedPageImage({
      hasUsableText: true,
      hasInvisibleOcrText: true,
      pageWidth: 600,
      pageHeight: 900,
      paintedWidth: 590,
      paintedHeight: 880,
      rawWidth: 1600,
      rawHeight: 2400,
    }),
    true,
  );

  // Full-page scan XObject behind extracted text (even without explicit Tr=3 detection)
  assert.equal(
    shouldSkipExtractedPageImage({
      hasUsableText: true,
      hasInvisibleOcrText: false,
      pageWidth: 600,
      pageHeight: 900,
      paintedWidth: 580,
      paintedHeight: 860,
      rawWidth: 1400,
      rawHeight: 2100,
    }),
    true,
  );

  // Small inline illustration inside a digital textbook page must be preserved
  assert.equal(
    shouldSkipExtractedPageImage({
      hasUsableText: true,
      hasInvisibleOcrText: false,
      pageWidth: 600,
      pageHeight: 900,
      paintedWidth: 260,
      paintedHeight: 190,
      rawWidth: 640,
      rawHeight: 480,
    }),
    false,
  );

  // Scanned page WITHOUT usable text must still keep its page image
  assert.equal(
    shouldSkipExtractedPageImage({
      hasUsableText: false,
      hasInvisibleOcrText: false,
      pageWidth: 600,
      pageHeight: 900,
      paintedWidth: 590,
      paintedHeight: 880,
      rawWidth: 1400,
      rawHeight: 2100,
    }),
    false,
  );
});

test("isMostlyBlankPageRgba & preprocessRgbaForOcr do not amplify yellowed endpaper grain into OCR speckles", () => {
  const w = 120;
  const h = 160;
  const flyleaf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      // Outer 5% dark tape strip, inner area yellowed blank paper with slight grain +-4
      const isOuterTape = x < 4;
      const base = isOuterTape ? 30 : 222 + ((x + y) % 5);
      flyleaf[idx] = base;
      flyleaf[idx + 1] = isOuterTape ? 30 : 210 + ((x * 3 + y) % 5);
      flyleaf[idx + 2] = isOuterTape ? 30 : 182 + ((x + y * 2) % 5);
      flyleaf[idx + 3] = 255;
    }
  }
  assert.equal(isMostlyBlankPageRgba(flyleaf, w, h), true);

  // Plain low-contrast noisy paper block (no ink) normalizes cleanly to white instead of stretching grain
  const purePaper = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 0; i < 64 * 64; i++) {
    const v = 220 + (i % 6);
    purePaper[i * 4] = v;
    purePaper[i * 4 + 1] = v;
    purePaper[i * 4 + 2] = v;
    purePaper[i * 4 + 3] = 255;
  }
  const normalized = preprocessRgbaForOcr(purePaper, 64, 64);
  assert.equal(normalized[0], 255);
  assert.equal(normalized[4], 255);
});

test("sanitizeAndFilterFlowingBlocks drops OCR gibberish and duplicate fullPage scan images on text pages", () => {
  const blocks: Block[] = [
    { id: "b1", page: 1, type: "image", width: 800, height: 1200, alt: "Cover", fullPage: true },
    { id: "b2", page: 5, type: "paragraph", text: "| p - | . ही... i 3 : . = x 3 Ex ASE आ", dir: "ltr" },
    { id: "b3", page: 5, type: "paragraph", text: ". 1 --", dir: "ltr" },
    { id: "b4", page: 5, type: "paragraph", text: "= + ull) mw ही - L oy — =n", dir: "ltr" },
    { id: "b5", page: 5, type: "paragraph", text: "जा — os —- -y 1 नस =", dir: "ltr" },
    { id: "b6", page: 5, type: "paragraph", text: "1 4 h", dir: "ltr" },
    { id: "b7", page: 5, type: "paragraph", text: "2 os BE", dir: "ltr" },
    {
      id: "b8",
      page: 12,
      type: "paragraph",
      text: "Although the government maintained outward calm, many citizens doubted the official communiques.",
      dir: "ltr",
    },
    { id: "b9", page: 12, type: "image", width: 1400, height: 2100, alt: "Scan 12", fullPage: true },
  ];

  const filtered = sanitizeAndFilterFlowingBlocks(blocks);
  assert.deepEqual(
    filtered.map((b) => b.id),
    ["b1", "b8"],
  );
});

test("buildLines keeps tightly kerned scanned glyphs together without splitting letters inside a word", () => {
  const lines = buildLines([
    { str: "Lo", transform: [12, 0, 0, 12, 100, 700], width: 14, fontName: "F1" },
    // 2.4pt kerning gap = 0.20 * 12pt (previously split at 0.18 -> "Lo yal")
    { str: "yal", transform: [12, 0, 0, 12, 116.4, 700], width: 16, fontName: "F1" },
    // 4.2pt word space = 0.35 * 12pt -> still inserts real word space
    { str: "witness", transform: [12, 0, 0, 12, 136.6, 700], width: 42, fontName: "F1" },
  ]);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, "Loyal witness");
});
