import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import {
  clearCachedUniversalBook,
  computeFastSourceHash,
  decodeBookTextBuffer,
  detectBookFormat,
  extractDocxReflow,
  extractHtmlReflow,
  extractMarkdownReflow,
  extractTxtReflow,
  isFlowOnlyFormat,
  loadCachedUniversalBook,
  peekCachedUniversalBook,
  saveCachedUniversalBook,
} from "./universalFormats";
import { countNonWhitespaceChars, verifyAndRepairBookIntegrity } from "./integrity";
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

test("Phase 2A: TXT and Markdown retain exact non-whitespace retention <= 100% with tables, ordered lists, and inline runs", () => {
  const txt = [
    "Title Line",
    "",
    "Word one   word two\t\tword three",
    "यह हिन्दी वाक्य सुरक्षित है।",
  ].join("\n");
  const txtBook = extractTxtReflow({ bookId: "p2a-txt", text: txt });
  const txtIntegrity = txtBook.meta.qualityReport?.integrity;
  assert.ok(txtIntegrity);
  assert.equal(txtIntegrity.retentionBasis, "exact");
  assert.ok(txtIntegrity.retentionRatio > 0 && txtIntegrity.retentionRatio <= 1);
  assert.equal(diagnoseBookReadingQuality(txtBook).stats.retentionBasis, "exact");

  const md = [
    "# Guide",
    "",
    "Paragraph with **bold** and *italic* phrasing.",
    "",
    "1. First step",
    "2. Second step",
    "",
    "| Name | Lang |",
    "| --- | --- |",
    "| Kitab | Urdu |",
    "| Pustak | Hindi |",
  ].join("\n");
  const mdBook = extractMarkdownReflow({ bookId: "p2a-md", text: md });
  const mdIntegrity = mdBook.meta.qualityReport?.integrity;
  assert.ok(mdIntegrity);
  assert.equal(mdIntegrity.retentionBasis, "exact");
  assert.ok(mdIntegrity.retentionRatio > 0 && mdIntegrity.retentionRatio <= 1);

  const para = mdBook.blocks.find((b) => b.type === "paragraph");
  assert.ok(para && para.type === "paragraph");
  assert.ok(para.runs?.some((r) => r.bold && r.text.includes("bold")));
  assert.ok(para.runs?.some((r) => r.italic && r.text.includes("italic")));

  const ol = mdBook.blocks.find((b) => b.type === "list");
  assert.ok(ol && ol.type === "list");
  assert.equal(ol.ordered, true);
  assert.deepEqual(ol.items, ["First step", "Second step"]);

  const tbl = mdBook.blocks.find((b) => b.type === "table");
  assert.ok(tbl && tbl.type === "table");
  assert.deepEqual(tbl.rows, [
    ["Name", "Lang"],
    ["Kitab", "Urdu"],
    ["Pustak", "Hindi"],
  ]);
});

test("Phase 2A: HTML preserves ordered/unordered lists, tables, inline runs, and reports unavailable retention honestly", () => {
  const html = `
    <html>
      <head><style>.x{display:none}</style><script>window.x=1</script></head>
      <body>
        <h2>Structure Test</h2>
        <p>Keep <strong>strong</strong>, <em>em</em>, and <u>underlined</u> intact.</p>
        <ul><li>Alpha</li><li>Beta</li></ul>
        <ol><li>One</li><li>Two</li></ol>
        <table>
          <tr><th>Col 1</th><th>Col 2</th></tr>
          <tr><td>Hindi</td><td>हिन्दी</td></tr>
        </table>
      </body>
    </html>`;
  const book = extractHtmlReflow({ bookId: "p2a-html", html });
  const para = book.blocks.find((b) => b.type === "paragraph");
  assert.ok(para && para.type === "paragraph");
  assert.ok(para.runs?.some((r) => r.bold && r.text.includes("strong")));
  assert.ok(para.runs?.some((r) => r.italic && r.text.includes("em")));
  assert.ok(para.runs?.some((r) => r.underline && r.text.includes("underlined")));

  const lists = book.blocks.filter((b) => b.type === "list");
  assert.equal(lists.length, 2);
  if (lists[0].type === "list") {
    assert.equal(lists[0].ordered, false);
    assert.deepEqual(lists[0].items, ["Alpha", "Beta"]);
  }
  if (lists[1].type === "list") {
    assert.equal(lists[1].ordered, true);
    assert.deepEqual(lists[1].items, ["One", "Two"]);
  }

  const tbl = book.blocks.find((b) => b.type === "table");
  assert.ok(tbl && tbl.type === "table");
  assert.deepEqual(tbl.rows, [
    ["Col 1", "Col 2"],
    ["Hindi", "हिन्दी"],
  ]);

  const diag = diagnoseBookReadingQuality(book);
  assert.equal(diag.stats.retentionBasis, "unavailable");
  assert.equal(diag.stats.retentionPercent, null);
  assert.ok(!diag.rootCauses.some((c) => c.title.includes("retention")));
});

test("Phase 2A: DOCX preserves ordered/unordered lists via numbering.xml, underline runs, Hindi matras, and unavailable retention", async () => {
  const zip = new JSZip();
  const numberingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:abstractNum w:abstractNumId="1">
        <w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl>
      </w:abstractNum>
      <w:abstractNum w:abstractNumId="2">
        <w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl>
      </w:abstractNum>
      <w:num w:numId="10"><w:abstractNumId w:val="1"/></w:num>
      <w:num w:numId="20"><w:abstractNumId w:val="2"/></w:num>
    </w:numbering>`;
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p>
          <w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>Underlined</w:t></w:r>
          <w:r><w:t> हिन्दी पुस्तक।</w:t></w:r>
        </w:p>
        <w:p>
          <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="10"/></w:numPr></w:pPr>
          <w:r><w:t>Bullet A</w:t></w:r>
        </w:p>
        <w:p>
          <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="10"/></w:numPr></w:pPr>
          <w:r><w:t>Bullet B</w:t></w:r>
        </w:p>
        <w:p>
          <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="20"/></w:numPr></w:pPr>
          <w:r><w:t>Step 1</w:t></w:r>
        </w:p>
        <w:p>
          <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="20"/></w:numPr></w:pPr>
          <w:r><w:t>Step 2</w:t></w:r>
        </w:p>
      </w:body>
    </w:document>`;
  zip.file("word/numbering.xml", numberingXml);
  zip.file("word/document.xml", documentXml);
  const buffer = await zip.generateAsync({ type: "uint8array" });

  const book = await extractDocxReflow({ bookId: "p2a-docx", data: buffer, title: "Lists" });
  const p = book.blocks[0];
  assert.ok(p && p.type === "paragraph");
  assert.ok(p.runs?.some((r) => r.underline && r.text.includes("Underlined")));
  assert.ok(p.text.includes("हिन्दी पुस्तक।"));

  const lists = book.blocks.filter((b) => b.type === "list");
  assert.equal(lists.length, 2);
  if (lists[0].type === "list") {
    assert.equal(lists[0].ordered, false);
    assert.deepEqual(lists[0].items, ["Bullet A", "Bullet B"]);
  }
  if (lists[1].type === "list") {
    assert.equal(lists[1].ordered, true);
    assert.deepEqual(lists[1].items, ["Step 1", "Step 2"]);
  }

  const diag = diagnoseBookReadingQuality(book);
  assert.equal(diag.stats.retentionBasis, "unavailable");
  assert.equal(diag.stats.retentionPercent, null);
});

test("Phase 2A: countNonWhitespaceChars and verifyAndRepairBookIntegrity clamp retentionRatio <= 1 and skip false omission warnings", () => {
  assert.equal(countNonWhitespaceChars("  a  b\tc\n "), 3);

  const summaryClamped = verifyAndRepairBookIntegrity({
    blocks: [{ id: "b1", page: 1, type: "paragraph", text: "Hello World" }],
    rawCharCount: 5,
    normalizedCharCount: 10,
    legacyHindiPagesConverted: [],
    puaGlyphsMapped: 0,
    puaGlyphsUnmapped: 0,
    removedSegments: [],
  });
  assert.equal(summaryClamped.retentionRatio, 1);
  assert.equal(summaryClamped.retentionBasis, "exact");

  const summaryUnavailable = verifyAndRepairBookIntegrity({
    blocks: [{ id: "b1", page: 1, type: "paragraph", text: "Sample text without raw count." }],
    rawCharCount: 0,
    normalizedCharCount: 25,
    legacyHindiPagesConverted: [],
    puaGlyphsMapped: 0,
    puaGlyphsUnmapped: 0,
    removedSegments: [],
  });
  assert.equal(summaryUnavailable.retentionRatio, 0);
  assert.equal(summaryUnavailable.retentionBasis, "unavailable");
  assert.ok(!summaryUnavailable.warnings.some((w) => w.code === "POTENTIAL_TEXT_OMISSION"));

  const ocrBook: ReflowBook = {
    version: REFLOW_MODEL_VERSION,
    bookId: "p2a-ocr-est",
    meta: {
      totalPages: 2,
      scanned: true,
      ocrPages: 1,
      dir: "ltr",
      qualityReport: {
        algorithmVersion: FLOW_ALGORITHM_VERSION,
        digitalPages: 1,
        ocrPages: 1,
        rasterizedPages: 0,
        removedHeadersCount: 0,
        removedFootersCount: 0,
        dehyphenatedWordsCount: 0,
        avgConfidence: 0.9,
        lowConfidencePages: [],
        warnings: [],
        integrity: {
          algorithmVersion: FLOW_ALGORITHM_VERSION,
          rawCharCount: 1000,
          normalizedCharCount: 950,
          reconstructedCharCount: 940,
          retentionRatio: 0.94,
          retentionBasis: "exact",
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
    blocks: [{ id: "b1", page: 1, type: "paragraph", text: "OCR text" }],
    chapters: [],
  };
  const ocrDiag = diagnoseBookReadingQuality(ocrBook);
  assert.equal(ocrDiag.stats.retentionBasis, "estimated");
  assert.equal(ocrDiag.stats.retentionPercent, 94);
});

test("Phase 2A: universal cache hits on matching hash/url, invalidates on changed content hash, and clears cleanly", async () => {
  const bytesA = new TextEncoder().encode("Version A book content");
  const bytesB = new TextEncoder().encode("Version B updated book content");
  const hashA = computeFastSourceHash(bytesA);
  const hashB = computeFastSourceHash(bytesB);
  assert.notEqual(hashA, hashB);

  const bookA = extractTxtReflow({ bookId: "p2a-cache-1", text: "Version A book content" });
  await saveCachedUniversalBook({
    book: bookA,
    url: "https://example.com/books/a.txt",
    sourceHash: hashA,
  });

  assert.equal(peekCachedUniversalBook("p2a-cache-1", { sourceHash: hashA })?.bookId, "p2a-cache-1");
  assert.equal(
    (await loadCachedUniversalBook({ bookId: "p2a-cache-1", sourceHash: hashA }))?.bookId,
    "p2a-cache-1",
  );
  assert.equal(
    peekCachedUniversalBook("p2a-cache-1", { url: "https://example.com/books/a.txt" })?.bookId,
    "p2a-cache-1",
  );
  assert.equal(peekCachedUniversalBook("p2a-cache-1", { sourceHash: hashB }), null);
  assert.equal(
    await loadCachedUniversalBook({ bookId: "p2a-cache-1", sourceHash: hashB }),
    null,
  );
  assert.equal(
    peekCachedUniversalBook("p2a-cache-1", { url: "https://example.com/books/b.txt" }),
    null,
  );

  await clearCachedUniversalBook("p2a-cache-1");
  assert.equal(peekCachedUniversalBook("p2a-cache-1", { sourceHash: hashA }), null);
});
