import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import {
  decodeBookTextBuffer,
  detectBookFormat,
  extractDocxReflow,
  extractHtmlReflow,
  extractMarkdownReflow,
  extractTxtReflow,
  isFlowOnlyFormat,
} from "./universalFormats";
import { diagnoseBookReadingQuality } from "./readingDiagnostics";
import { resolveOcrLanguage } from "./ocr";
import { FLOW_ALGORITHM_VERSION, REFLOW_MODEL_VERSION, type ReflowBook } from "./types";

test("detectBookFormat identifies PDF, EPUB, DOCX, TXT, MD, HTML safely across signed URLs", () => {
  assert.equal(detectBookFormat("https://cdn.example.com/books/novel.pdf?token=abc"), "pdf");
  assert.equal(detectBookFormat("https://cdn.example.com/books/classic.epub?sig=1"), "epub");
  assert.equal(detectBookFormat("https://cdn.example.com/books/notes.docx#page=1"), "docx");
  assert.equal(detectBookFormat("books/story.txt"), "txt");
  assert.equal(detectBookFormat("books/guide.md"), "md");
  assert.equal(detectBookFormat("books/book.html"), "html");
  assert.equal(detectBookFormat("books/book.xhtml"), "html");
  assert.equal(detectBookFormat("https://example.com/storage/v1/object/public/books/x"), "pdf");
  assert.equal(detectBookFormat("https://example.com/file.bin"), "unknown");

  assert.equal(isFlowOnlyFormat("docx"), true);
  assert.equal(isFlowOnlyFormat("txt"), true);
  assert.equal(isFlowOnlyFormat("md"), true);
  assert.equal(isFlowOnlyFormat("html"), true);
  assert.equal(isFlowOnlyFormat("pdf"), false);
  assert.equal(isFlowOnlyFormat("epub"), false);
});

test("decodeBookTextBuffer decodes UTF-8, UTF-8 BOM, UTF-16LE BOM, and UTF-16BE BOM", () => {
  const sample = "किताब — Book — کتاب";
  const utf8 = new TextEncoder().encode(sample);
  assert.equal(decodeBookTextBuffer(utf8), sample);

  const utf8Bom = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]);
  assert.equal(decodeBookTextBuffer(utf8Bom), sample);

  // UTF-16LE for "Hi"
  const utf16Le = new Uint8Array([0xff, 0xfe, 0x48, 0x00, 0x69, 0x00]);
  assert.equal(decodeBookTextBuffer(utf16Le), "Hi");

  // UTF-16BE for "Hi"
  const utf16Be = new Uint8Array([0xfe, 0xff, 0x00, 0x48, 0x00, 0x69]);
  assert.equal(decodeBookTextBuffer(utf16Be), "Hi");
});

test("extractTxtReflow preserves wrapped words, Hindi matras, Urdu RTL, and headings", () => {
  const txt = [
    "Chapter 1: Dawn",
    "",
    "The rapid river flowed across the com-\nputer valley cleanly.",
    "",
    "यह हिन्दी पुस्तक की बिल्कुल सही पंक्ति है।",
  ].join("\n");

  const book = extractTxtReflow({ bookId: "t1", text: txt, title: "Dawn" });
  assert.equal(book.version, REFLOW_MODEL_VERSION);
  assert.equal(book.blocks[0].type, "heading");
  assert.equal(book.blocks[1].type, "paragraph");
  if (book.blocks[1].type === "paragraph") {
    assert.ok(book.blocks[1].text.includes("computer valley"));
  }
  if (book.blocks[2].type === "paragraph") {
    assert.equal(book.blocks[2].text, "यह हिन्दी पुस्तक की बिल्कुल सही पंक्ति है।");
  }
  assert.equal(diagnoseBookReadingQuality(book).status, "verified");

  const urduTxt = extractTxtReflow({
    bookId: "t2",
    text: "یہ اردو زبان کی ایک خوبصورت اور مکمل کتاب ہے جو درست سمت میں کھلتی ہے۔",
  });
  assert.equal(urduTxt.meta.dir, "rtl");
});

test("extractMarkdownReflow parses headings, blockquotes, lists, and paragraphs cleanly", () => {
  const md = [
    "# Main Title",
    "",
    "Intro paragraph with **bold** words.",
    "",
    "> A timeless quote",
    "",
    "- Item one",
    "- Item two",
  ].join("\n");

  const book = extractMarkdownReflow({ bookId: "m1", text: md });
  assert.equal(book.blocks[0].type, "heading");
  assert.equal(book.blocks[1].type, "paragraph");
  if (book.blocks[1].type === "paragraph") {
    assert.equal(book.blocks[1].text, "Intro paragraph with bold words.");
  }
  assert.equal(book.blocks[2].type, "paragraph");
  if (book.blocks[2].type === "paragraph") {
    assert.equal(book.blocks[2].quote, true);
  }
  assert.equal(book.blocks[3].type, "list");
  if (book.blocks[3].type === "list") {
    assert.deepEqual(book.blocks[3].items, ["Item one", "Item two"]);
  }
});

test("extractHtmlReflow strips script/style safely and decodes entities into semantic blocks", () => {
  const html = `
    <html><head><style>body{color:red}</style><script>alert(1)</script></head>
    <body>
      <h1>Hello &amp; Welcome</h1>
      <p>Clean <strong>book</strong> text with zero scripts.</p>
      <p>مرحبا بكم في الكتاب العربي الجديد.</p>
    </body></html>
  `;
  const book = extractHtmlReflow({ bookId: "h1", html });
  const joined = book.blocks
    .filter((b) => b.type === "heading" || b.type === "paragraph")
    .map((b) => b.text)
    .join(" ");

  assert.ok(!joined.includes("alert("));
  assert.ok(!joined.includes("color:red"));
  assert.ok(joined.includes("Hello & Welcome"));
  assert.ok(joined.includes("Clean book text with zero scripts."));
  const rtlBlock = book.blocks[2];
  assert.equal(rtlBlock.type === "paragraph" && rtlBlock.dir, "rtl");
});

test("extractDocxReflow parses zipped word/document.xml with heading, bold/italic runs, Hindi/Urdu, and table", async () => {
  const zip = new JSZip();
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p>
          <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
          <w:r><w:t>Universal Chapter</w:t></w:r>
        </w:p>
        <w:p>
          <w:r><w:rPr><w:b/></w:rPr><w:t>Bold</w:t></w:r>
          <w:r><w:t> and </w:t></w:r>
          <w:r><w:rPr><w:i/></w:rPr><w:t>italic</w:t></w:r>
          <w:r><w:t> text.</w:t></w:r>
        </w:p>
        <w:p>
          <w:pPr><w:bidi/></w:pPr>
          <w:r><w:t>یہ اردو پیراگراف بالکل درست ہے۔</w:t></w:r>
        </w:p>
        <w:tbl>
          <w:tr>
            <w:tc><w:p><w:r><w:t>Col A</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>Col B</w:t></w:r></w:p></w:tc>
          </w:tr>
        </w:tbl>
      </w:body>
    </w:document>`;
  zip.file("word/document.xml", xml);
  const buffer = await zip.generateAsync({ type: "uint8array" });

  const book = await extractDocxReflow({ bookId: "d1", data: buffer, title: "Docx Test" });
  assert.equal(book.blocks[0].type, "heading");
  assert.equal(book.blocks[1].type, "paragraph");
  if (book.blocks[1].type === "paragraph") {
    assert.equal(book.blocks[1].text, "Bold and italic text.");
    assert.ok(book.blocks[1].runs?.some((r) => r.bold));
    assert.ok(book.blocks[1].runs?.some((r) => r.italic));
  }
  assert.equal(book.blocks[2].type === "paragraph" && book.blocks[2].dir, "rtl");
  assert.equal(book.blocks[3].type, "table");
  if (book.blocks[3].type === "table") {
    assert.deepEqual(book.blocks[3].rows, [["Col A", "Col B"]]);
  }
  assert.equal(diagnoseBookReadingQuality(book).status, "verified");
});

test("diagnoseBookReadingQuality reports verified, needs_review, and image_fallback accurately", () => {
  const verifiedBook: ReflowBook = {
    version: REFLOW_MODEL_VERSION,
    bookId: "v1",
    meta: {
      totalPages: 4,
      scanned: false,
      dir: "ltr",
      qualityReport: {
        algorithmVersion: FLOW_ALGORITHM_VERSION,
        digitalPages: 4,
        ocrPages: 0,
        rasterizedPages: 0,
        removedHeadersCount: 0,
        removedFootersCount: 0,
        dehyphenatedWordsCount: 0,
        avgConfidence: 1,
        lowConfidencePages: [],
        warnings: [],
        integrity: {
          algorithmVersion: FLOW_ALGORITHM_VERSION,
          rawCharCount: 4000,
          normalizedCharCount: 3980,
          reconstructedCharCount: 3950,
          retentionRatio: 0.988,
          runsConsistencyPassed: true,
          runsMismatchesRepaired: 0,
          legacyHindiPagesConverted: [],
          puaGlyphsMapped: 0,
          puaGlyphsUnmapped: 0,
          removedSegments: [],
          warnings: [],
        },
      },
    },
    blocks: [{ id: "b1", page: 1, type: "paragraph", text: "Clean digital text." }],
    chapters: [],
  };
  const vDiag = diagnoseBookReadingQuality(verifiedBook);
  assert.equal(vDiag.status, "verified");
  assert.equal(vDiag.stats.retentionPercent, 99);

  const reviewBook: ReflowBook = {
    ...verifiedBook,
    bookId: "r1",
    meta: {
      totalPages: 10,
      scanned: true,
      ocrPages: 2,
      rasterizedPages: 1,
      dir: "ltr",
      qualityReport: {
        algorithmVersion: FLOW_ALGORITHM_VERSION,
        digitalPages: 7,
        ocrPages: 2,
        rasterizedPages: 1,
        removedHeadersCount: 2,
        removedFootersCount: 2,
        dehyphenatedWordsCount: 1,
        avgConfidence: 0.84,
        lowConfidencePages: [4],
        legacyHindiPages: [6],
        warnings: [],
        pageClassifications: [
          { page: 4, classification: "scanned", decision: "ocr", columns: 1, hasImages: true, hasTables: false, scriptProfile: "hi", confidence: 0.65 },
          { page: 9, classification: "unreadable", decision: "raster_fallback", columns: 1, hasImages: true, hasTables: false, scriptProfile: "ur", confidence: 0.4 },
        ],
        integrity: {
          algorithmVersion: FLOW_ALGORITHM_VERSION,
          rawCharCount: 5000,
          normalizedCharCount: 2800,
          reconstructedCharCount: 2700,
          retentionRatio: 0.54,
          runsConsistencyPassed: false,
          runsMismatchesRepaired: 2,
          legacyHindiPagesConverted: [6],
          puaGlyphsMapped: 0,
          puaGlyphsUnmapped: 3,
          removedSegments: [],
          warnings: [
            { code: "SCRIPT_MATRA_WARNING", page: 6, message: "Low matra density", severity: "warning" },
          ],
        },
      },
    },
  };
  const rDiag = diagnoseBookReadingQuality(reviewBook);
  assert.equal(rDiag.status, "needs_review");
  assert.equal(rDiag.pageStatuses[4], "needs_review");
  assert.equal(rDiag.pageStatuses[6], "needs_review");
  assert.equal(rDiag.pageStatuses[9], "image_fallback");
  const categories = new Set(rDiag.rootCauses.map((c) => c.category));
  assert.ok(categories.has("ocr"));
  assert.ok(categories.has("font"));
  assert.ok(categories.has("unicode"));
  assert.ok(categories.has("extraction"));
  assert.ok(categories.has("paragraph"));

  const fallbackBook: ReflowBook = {
    ...verifiedBook,
    bookId: "f1",
    meta: {
      totalPages: 4,
      scanned: true,
      ocrPages: 0,
      rasterizedPages: 3,
      dir: "rtl",
      qualityReport: {
        algorithmVersion: FLOW_ALGORITHM_VERSION,
        digitalPages: 1,
        ocrPages: 0,
        rasterizedPages: 3,
        removedHeadersCount: 0,
        removedFootersCount: 0,
        dehyphenatedWordsCount: 0,
        avgConfidence: 0.45,
        lowConfidencePages: [1, 2, 3],
        warnings: [],
      },
    },
  };
  assert.equal(diagnoseBookReadingQuality(fallbackBook).status, "image_fallback");
});

test("resolveOcrLanguage maps extended multilingual script names accurately", () => {
  assert.equal(resolveOcrLanguage("farsi"), "urd+eng");
  assert.equal(resolveOcrLanguage("persian"), "urd+eng");
  assert.equal(resolveOcrLanguage("kn"), "kan+eng");
  assert.equal(resolveOcrLanguage("malayalam"), "mal+eng");
  assert.equal(resolveOcrLanguage("odia"), "ori+eng");
  assert.equal(resolveOcrLanguage("italian"), "ita+eng");
  assert.equal(resolveOcrLanguage("pt"), "por+eng");
  assert.equal(resolveOcrLanguage("russian"), "rus+eng");
  assert.equal(resolveOcrLanguage("hindi"), "hin+eng");
  assert.equal(resolveOcrLanguage("urdu"), "urd+eng");
  assert.equal(resolveOcrLanguage("arabic"), "ara+eng");
});
