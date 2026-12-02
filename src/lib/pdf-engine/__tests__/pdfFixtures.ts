import zlib from "node:zlib";

export interface BuiltPdfStreamPage {
  content: string;
  images?: Array<{
    name: string;
    width: number;
    height: number;
    rgb: Uint8Array;
  }>;
  fonts?: string[];
}

export interface PdfOutlineSpec {
  title: string;
  pageIndex: number; // 0-based
}

/**
 * Minimal pure-Node PDF-1.4 binary builder producing spec-compliant cross-reference tables,
 * outlines, custom ToUnicode CMap fonts (for Devanagari Hindi / Urdu Unicode extraction),
 * and embedded raster RGB Image XObjects (for real Tesseract LSTM OCR extraction tests).
 */
export function buildPdfDocument(params: {
  pages: BuiltPdfStreamPage[];
  title?: string;
  author?: string;
  outlines?: PdfOutlineSpec[];
  toUnicodeMap?: Array<{ code: number; unicodeHex: string }>;
  encryptHeader?: boolean;
}): Uint8Array {
  const { pages, title, author, outlines = [], toUnicodeMap, encryptHeader = false } = params;
  const objects: Array<{ id: number; body: Buffer }> = [];
  let nextId = 1;
  const allocId = () => nextId++;

  const catalogId = allocId();
  const pagesId = allocId();
  const f1Id = allocId(); // Helvetica
  const f2Id = allocId(); // Helvetica-Bold
  const f3Id = allocId(); // Helvetica-Oblique

  let unicodeFontId: number | null = null;
  let unicodeCmapId: number | null = null;
  if (toUnicodeMap && toUnicodeMap.length > 0) {
    unicodeCmapId = allocId();
    unicodeFontId = allocId();
  }

  let infoId: number | null = null;
  if (title || author) {
    infoId = allocId();
  }

  let outlinesRootId: number | null = null;
  const outlineObjIds: number[] = [];
  if (outlines.length > 0) {
    outlinesRootId = allocId();
    for (let i = 0; i < outlines.length; i++) {
      outlineObjIds.push(allocId());
    }
  }

  let encryptObjId: number | null = null;
  if (encryptHeader) {
    encryptObjId = allocId();
  }

  const pageIds: number[] = [];
  const pageContentIds: number[] = [];
  const pageImageIds: Array<Array<{ name: string; id: number; width: number; height: number; rgb: Uint8Array }>> = [];

  for (const p of pages) {
    const pId = allocId();
    const cId = allocId();
    pageIds.push(pId);
    pageContentIds.push(cId);
    const imgs: Array<{ name: string; id: number; width: number; height: number; rgb: Uint8Array }> = [];
    for (const im of p.images ?? []) {
      imgs.push({ ...im, id: allocId() });
    }
    pageImageIds.push(imgs);
  }

  const escapePdfString = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");

  // 1. Catalog
  const outlineRef = outlinesRootId ? ` /Outlines ${outlinesRootId} 0 R` : "";
  objects.push({
    id: catalogId,
    body: Buffer.from(`<< /Type /Catalog /Pages ${pagesId} 0 R${outlineRef} >>`, "latin1"),
  });

  // 2. Pages
  objects.push({
    id: pagesId,
    body: Buffer.from(
      `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`,
      "latin1",
    ),
  });

  // 3. Standard Type1 fonts
  objects.push({
    id: f1Id,
    body: Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>", "latin1"),
  });
  objects.push({
    id: f2Id,
    body: Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>", "latin1"),
  });
  objects.push({
    id: f3Id,
    body: Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>", "latin1"),
  });

  // Optional Unicode CMap + custom font F4 for Hindi/Devanagari & multilingual text
  if (unicodeFontId && unicodeCmapId && toUnicodeMap) {
    const cmapEntries = toUnicodeMap
      .map((entry) => `<${entry.code.toString(16).padStart(2, "0")}> <${entry.unicodeHex}>`)
      .join("\n");
    const cmapStream = Buffer.from(
      `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Shaverse-Unicode def
/CMapType 2 def
1 begincodespacerange
<00> <FF>
endcodespacerange
${toUnicodeMap.length} beginbfchar
${cmapEntries}
endbfchar
endcmap
CMapName currentdict /CMap defineresource pop
end
end`,
      "latin1",
    );
    objects.push({
      id: unicodeCmapId,
      body: Buffer.concat([
        Buffer.from(`<< /Length ${cmapStream.length} >>\nstream\n`, "latin1"),
        cmapStream,
        Buffer.from("\nendstream", "latin1"),
      ]),
    });
    objects.push({
      id: unicodeFontId,
      body: Buffer.from(
        `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /FirstChar 1 /LastChar 250 /Widths [${new Array(250).fill(500).join(" ")}] /ToUnicode ${unicodeCmapId} 0 R >>`,
        "latin1",
      ),
    });
  }

  // Info
  if (infoId) {
    const parts: string[] = [];
    if (title) parts.push(`/Title (${escapePdfString(title)})`);
    if (author) parts.push(`/Author (${escapePdfString(author)})`);
    objects.push({
      id: infoId,
      body: Buffer.from(`<< ${parts.join(" ")} >>`, "latin1"),
    });
  }

  // Outlines
  if (outlinesRootId && outlines.length > 0) {
    objects.push({
      id: outlinesRootId,
      body: Buffer.from(
        `<< /Type /Outlines /First ${outlineObjIds[0]} 0 R /Last ${outlineObjIds[outlineObjIds.length - 1]} 0 R /Count ${outlines.length} >>`,
        "latin1",
      ),
    });
    for (let i = 0; i < outlines.length; i++) {
      const o = outlines[i];
      const prev = i > 0 ? `/Prev ${outlineObjIds[i - 1]} 0 R ` : "";
      const next = i < outlines.length - 1 ? `/Next ${outlineObjIds[i + 1]} 0 R ` : "";
      const destPageId = pageIds[Math.max(0, Math.min(pageIds.length - 1, o.pageIndex))];
      objects.push({
        id: outlineObjIds[i],
        body: Buffer.from(
          `<< /Title (${escapePdfString(o.title)}) /Parent ${outlinesRootId} 0 R ${prev}${next}/Dest [${destPageId} 0 R /Fit] >>`,
          "latin1",
        ),
      });
    }
  }

  // Standard Encryption marker (causes PasswordException in pdfjs)
  if (encryptObjId) {
    const oHex = "28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A";
    const uHex = "28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697B";
    objects.push({
      id: encryptObjId,
      body: Buffer.from(
        `<< /Filter /Standard /V 1 /R 2 /O <${oHex}> /U <${uHex}> /P -4 >>`,
        "latin1",
      ),
    });
  }

  // Page objects, content streams, and raster images
  for (let idx = 0; idx < pages.length; idx++) {
    const p = pages[idx];
    const pId = pageIds[idx];
    const cId = pageContentIds[idx];
    const imgs = pageImageIds[idx];

    const fontRes = unicodeFontId
      ? `/F1 ${f1Id} 0 R /F2 ${f2Id} 0 R /F3 ${f3Id} 0 R /F4 ${unicodeFontId} 0 R`
      : `/F1 ${f1Id} 0 R /F2 ${f2Id} 0 R /F3 ${f3Id} 0 R`;
    const xObjRes =
      imgs.length > 0
        ? ` /XObject << ${imgs.map((im) => `/${im.name} ${im.id} 0 R`).join(" ")} >>`
        : "";

    objects.push({
      id: pId,
      body: Buffer.from(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << ${fontRes} >>${xObjRes} >> /Contents ${cId} 0 R >>`,
        "latin1",
      ),
    });

    const compressed = zlib.deflateSync(Buffer.from(p.content, "latin1"));
    objects.push({
      id: cId,
      body: Buffer.concat([
        Buffer.from(`<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`, "latin1"),
        compressed,
        Buffer.from("\nendstream", "latin1"),
      ]),
    });

    for (const im of imgs) {
      const zippedRgb = zlib.deflateSync(Buffer.from(im.rgb));
      objects.push({
        id: im.id,
        body: Buffer.concat([
          Buffer.from(
            `<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${zippedRgb.length} >>\nstream\n`,
            "latin1",
          ),
          zippedRgb,
          Buffer.from("\nendstream", "latin1"),
        ]),
      });
    }
  }

  objects.sort((a, b) => a.id - b.id);

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n", "latin1")];
  const offsets: number[] = [0];
  let cursor = chunks[0].length;

  for (const obj of objects) {
    offsets[obj.id] = cursor;
    const header = Buffer.from(`${obj.id} 0 obj\n`, "latin1");
    const footer = Buffer.from("\nendobj\n", "latin1");
    chunks.push(header, obj.body, footer);
    cursor += header.length + obj.body.length + footer.length;
  }

  const xrefOffset = cursor;
  const maxObjId = objects.length;
  const xrefLines = [`xref\n0 ${maxObjId + 1}\n`, "0000000000 65535 f \n"];
  for (let i = 1; i <= maxObjId; i++) {
    xrefLines.push(`${String(offsets[i] || 0).padStart(10, "0")} 00000 n \n`);
  }

  const infoPart = infoId ? ` /Info ${infoId} 0 R` : "";
  const encryptPart = encryptObjId ? ` /Encrypt ${encryptObjId} 0 R` : "";
  const trailer = `trailer\n<< /Size ${maxObjId + 1} /Root ${catalogId} 0 R${infoPart}${encryptPart} >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  chunks.push(Buffer.from(xrefLines.join("") + trailer, "latin1"));
  return new Uint8Array(Buffer.concat(chunks));
}

function pdfTextOp(font: "F1" | "F2" | "F3", size: number, x: number, y: number, text: string): string {
  const esc = text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  return `BT /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${esc}) Tj ET`;
}

export function buildSingleColumnDigitalBookPdf(): Uint8Array {
  const ops1 = [
    pdfTextOp("F2", 22, 72, 720, "Chapter 1: Foundations of Typography"),
    pdfTextOp("F1", 12, 72, 680, "Modern digital books require responsive line wrapping across viewports."),
    pdfTextOp("F1", 12, 72, 664, "Readers switch comfortably between desktop monitors and compact handheld screens."),
    pdfTextOp("F1", 12, 72, 636, "- Crisp paragraph margins preserve natural reading rhythm."),
    pdfTextOp("F1", 12, 72, 620, "- Structural headings build an automatic chapter index."),
    pdfTextOp("F1", 12, 72, 592, "1. Validate the source PDF stream safely."),
    pdfTextOp("F1", 12, 72, 576, "2. Extract semantic blocks without visual fragmentation."),
    pdfTextOp("F3", 12, 72, 548, "Figure 1.1: Visual demonstration of clean typography."),
  ].join("\n");

  const ops2 = [
    pdfTextOp("F2", 20, 72, 720, "Chapter 2: Semantic Structure"),
    pdfTextOp("F1", 12, 72, 680, "Every extracted block retains page anchor coordinates for instant synchronization."),
  ].join("\n");

  return buildPdfDocument({
    title: "Typography Systems",
    author: "A. Designer",
    outlines: [
      { title: "Chapter 1: Foundations of Typography", pageIndex: 0 },
      { title: "Chapter 2: Semantic Structure", pageIndex: 1 },
    ],
    pages: [{ content: ops1 }, { content: ops2 }],
  });
}

export function buildTwoColumnAcademicPdf(): Uint8Array {
  const ops = [
    pdfTextOp("F2", 20, 72, 735, "Neural Document Reflow Analysis"),
    pdfTextOp("F1", 11, 60, 690, "Left column line one begins the"),
    pdfTextOp("F1", 11, 60, 675, "introduction before anything on"),
    pdfTextOp("F1", 11, 60, 660, "the opposite side is read."),
    pdfTextOp("F1", 11, 330, 690, "Right column line one continues"),
    pdfTextOp("F1", 11, 330, 675, "only after the entire left column"),
    pdfTextOp("F1", 11, 330, 660, "finishes cleanly."),
  ].join("\n");

  return buildPdfDocument({
    title: "Two Column Academic Paper",
    pages: [{ content: ops }],
  });
}

export function buildHyphenationAndHeadersPdf(): Uint8Array {
  const pages: BuiltPdfStreamPage[] = [];
  for (let i = 1; i <= 4; i++) {
    const ops = [
      pdfTextOp("F1", 10, 72, 765, "6 Annual Academic Review"), // repeating running header
      pdfTextOp("F1", 12, 72, 700, `Page ${i} discusses reliable docu-`),
      pdfTextOp("F1", 12, 72, 684, "ment conversion alongside well-"),
      pdfTextOp("F1", 12, 72, 668, "known engineering benchmarks."),
      pdfTextOp("F1", 10, 300, 28, `${i}`), // repeating bottom page folio
    ].join("\n");
    pages.push({ content: ops });
  }
  return buildPdfDocument({ title: "Academic Journal", pages });
}

export function buildHindiMultilingualPdf(): Uint8Array {
  // Map single-byte glyph indices 1..2 -> whole Devanagari tokens via ToUnicode CMap
  // \x01 -> "हिन्दी साहित्य" , \x02 -> "पठनीय अनुभव"
  const toUnicodeHex = (str: string) => {
    let hex = "";
    for (let i = 0; i < str.length; i++) {
      hex += str.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0");
    }
    return hex;
  };
  const ops = [
    pdfTextOp("F2", 18, 72, 720, "Hindi Literature"),
    "BT /F4 14 Tf 1 0 0 1 72 680 Tm <01> Tj ET",
    "BT /F4 14 Tf 1 0 0 1 72 660 Tm <02> Tj ET",
    pdfTextOp("F1", 12, 72, 632, "Bilingual English and Hindi prose flows naturally across readers."),
  ].join("\n");

  return buildPdfDocument({
    title: "Hindi & English Anthology",
    toUnicodeMap: [
      { code: 1, unicodeHex: toUnicodeHex("हिन्दी साहित्य") },
      { code: 2, unicodeHex: toUnicodeHex("पठनीय अनुभव") },
    ],
    pages: [{ content: ops }],
  });
}

export function buildTableAndFootnotePdf(): Uint8Array {
  const ops = [
    pdfTextOp("F2", 16, 72, 720, "Quarterly Benchmark Metrics"),
    pdfTextOp("F2", 11, 72, 680, "Metric"),
    pdfTextOp("F2", 11, 240, 680, "Digital"),
    pdfTextOp("F2", 11, 390, 680, "Scanned"),
    pdfTextOp("F1", 11, 72, 662, "Latency"),
    pdfTextOp("F1", 11, 240, 662, "42ms"),
    pdfTextOp("F1", 11, 390, 662, "610ms"),
    pdfTextOp("F1", 11, 72, 644, "Accuracy"),
    pdfTextOp("F1", 11, 240, 644, "99.4%"),
    pdfTextOp("F1", 11, 390, 644, "96.2%"),
    pdfTextOp("F1", 9, 72, 72, "1 Benchmarks recorded on local CPU worker pool."),
  ].join("\n");

  return buildPdfDocument({
    title: "Benchmark Report",
    pages: [{ content: ops }],
  });
}

/**
 * Generates crisp black-on-white block-pixel word bitmap "HELLO WORLD" (high contrast for Tesseract LSTM OCR).
 */
export function buildCrispOcrSampleRgbImage(): { width: number; height: number; rgb: Uint8Array } {
  const glyphs: Record<string, string[]> = {
    H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
    R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  };

  const text = "HELLO WORLD";
  const scale = 6;
  const margin = 40;
  const charAdvance = 7 * scale;
  const width = margin * 2 + text.length * charAdvance;
  const height = margin * 2 + 7 * scale;
  const rgb = new Uint8Array(width * height * 3);
  rgb.fill(245); // off-white scanned paper background

  for (let ci = 0; ci < text.length; ci++) {
    const pattern = glyphs[text[ci]] || glyphs[" "];
    const startX = margin + ci * charAdvance;
    for (let gy = 0; gy < 7; gy++) {
      for (let gx = 0; gx < 5; gx++) {
        if (pattern[gy][gx] !== "1") continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const px = startX + gx * scale + sx;
            const py = margin + gy * scale + sy;
            const idx = (py * width + px) * 3;
            rgb[idx] = 18;
            rgb[idx + 1] = 18;
            rgb[idx + 2] = 18;
          }
        }
      }
    }
  }
  return { width, height, rgb };
}

export function buildMixedScannedPdf(): Uint8Array {
  const sampleImg = buildCrispOcrSampleRgbImage();
  const page1Ops = [
    pdfTextOp("F2", 18, 72, 720, "Digital Cover & Preface"),
    pdfTextOp("F1", 12, 72, 684, "Page one is crisp digital vector text."),
  ].join("\n");

  const page2Ops = "q 468 0 0 140 72 520 cm /Im0 Do Q";
  return buildPdfDocument({
    title: "Mixed Digital & Scanned Book",
    pages: [
      { content: page1Ops },
      {
        content: page2Ops,
        images: [{ name: "Im0", width: sampleImg.width, height: sampleImg.height, rgb: sampleImg.rgb }],
      },
    ],
  });
}

export function buildLargeBookPdf(totalPages = 505): Uint8Array {
  const pages: BuiltPdfStreamPage[] = [];
  const chapterStarts = [0, 100, 200, 300, 400];
  for (let p = 1; p <= totalPages; p++) {
    const ops: string[] = [pdfTextOp("F1", 10, 72, 765, "The Grand Reference Volume")];
    const chIdx = chapterStarts.indexOf(p - 1);
    if (chIdx >= 0) {
      ops.push(pdfTextOp("F2", 20, 72, 710, `Part ${chIdx + 1}: Large Volume Section`));
    }
    ops.push(
      pdfTextOp(
        "F1",
        12,
        72,
        660,
        `Narrative paragraph on page ${p} demonstrating scalable chunked extraction and search needle_${p}.`,
      ),
    );
    ops.push(pdfTextOp("F1", 10, 300, 28, `${p}`));
    pages.push({ content: ops.join("\n") });
  }

  return buildPdfDocument({
    title: "Large Volume 505 Pages",
    author: "Scale Engine",
    outlines: chapterStarts.map((idx, ci) => ({
      title: `Part ${ci + 1}: Large Volume Section`,
      pageIndex: idx,
    })),
    pages,
  });
}
