import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import {
  assertSafeZipEntryPath,
  buildOptimizedFilename,
  buildTempUploadObjectPath,
  detectBookFormat,
  evaluateAtomicReplacement,
  minifyCssSafe,
  minifyHtmlSafe,
  minifySvgSafe,
} from "../safety";
import { optimizePdfFile, probeGhostscript } from "../pdfOptimizer";
import { inspectEpubZipMimetypeHeader, optimizeEpubFile } from "../epubOptimizer";
import { BookOptimizationManager } from "../optimizationManager";
import type { PdfStorageService } from "../../pdf-engine/storageService";

/**
 * Builds a valid single-page PDF containing:
 * - Selectable text stream (`Sha-Verse Compression Test`)
 * - A PDF Outline bookmark
 * - A large uncompressed 600x400 RGB image stream (~720 KB)
 */
function buildSyntheticHeavyPdfBuffer(): Buffer {
  const width = 600;
  const height = 400;
  const rgbBytes = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 3;
      rgbBytes[idx] = (x * 2) % 255;
      rgbBytes[idx + 1] = (y * 3) % 255;
      rgbBytes[idx + 2] = ((x + y) * 5) % 255;
    }
  }

  const contentStream = Buffer.from(
    "q\n450 0 0 300 72 350 cm\n/Im1 Do\nQ\nBT\n/F1 18 Tf\n72 720 Td\n(Sha-Verse Atomic Compression Test) Tj\nET\n",
    "ascii",
  );

  const objects: Array<{ id: number; body: Buffer }> = [
    {
      id: 1,
      body: Buffer.from("<< /Type /Catalog /Pages 2 0 R /Outlines 6 0 R >>", "ascii"),
    },
    {
      id: 2,
      body: Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "ascii"),
    },
    {
      id: 3,
      body: Buffer.from(
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> /XObject << /Im1 5 0 R >> >> /Contents 8 0 R >>",
        "ascii",
      ),
    },
    {
      id: 4,
      body: Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", "ascii"),
    },
    {
      id: 5,
      body: Buffer.concat([
        Buffer.from(
          `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${rgbBytes.length} >>\nstream\n`,
          "ascii",
        ),
        rgbBytes,
        Buffer.from("\nendstream", "ascii"),
      ]),
    },
    {
      id: 6,
      body: Buffer.from("<< /Type /Outlines /First 7 0 R /Last 7 0 R /Count 1 >>", "ascii"),
    },
    {
      id: 7,
      body: Buffer.from(
        "<< /Title (Chapter 1) /Parent 6 0 R /Dest [3 0 R /Fit] >>",
        "ascii",
      ),
    },
    {
      id: 8,
      body: Buffer.concat([
        Buffer.from(`<< /Length ${contentStream.length} >>\nstream\n`, "ascii"),
        contentStream,
        Buffer.from("\nendstream", "ascii"),
      ]),
    },
  ];

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "binary")];
  const offsets: number[] = [0];
  let cursor = chunks[0].length;

  for (const obj of objects) {
    offsets.push(cursor);
    const header = Buffer.from(`${obj.id} 0 obj\n`, "ascii");
    const footer = Buffer.from("\nendobj\n", "ascii");
    chunks.push(header, obj.body, footer);
    cursor += header.length + obj.body.length + footer.length;
  }

  const xrefStart = cursor;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n`, "0000000000 65535 f \n"];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(Buffer.from(xrefLines.join("") + trailer, "ascii"));

  return Buffer.concat(chunks);
}

test("evaluateAtomicReplacement enforces >5% threshold and valid page counts", () => {
  const emptyOut = evaluateAtomicReplacement({
    originalSizeBytes: 1000,
    optimizedSizeBytes: 0,
    pageOrChapterCount: 5,
  });
  assert.equal(emptyOut.shouldReplace, false);
  assert.equal(emptyOut.reason, "INVALID_OUTPUT_EMPTY");

  const zeroPages = evaluateAtomicReplacement({
    originalSizeBytes: 1000,
    optimizedSizeBytes: 200,
    pageOrChapterCount: 0,
  });
  assert.equal(zeroPages.shouldReplace, false);
  assert.equal(zeroPages.reason, "INVALID_OUTPUT_STRUCTURE");

  const tooSmallSavings = evaluateAtomicReplacement({
    originalSizeBytes: 1000,
    optimizedSizeBytes: 950, // exactly 5.0% — must be strictly > 5%
    pageOrChapterCount: 10,
  });
  assert.equal(tooSmallSavings.shouldReplace, false);
  assert.equal(tooSmallSavings.reason, "BELOW_MIN_SAVINGS_THRESHOLD");

  const accepted = evaluateAtomicReplacement({
    originalSizeBytes: 1000,
    optimizedSizeBytes: 940, // 6% savings
    pageOrChapterCount: 10,
  });
  assert.equal(accepted.shouldReplace, true);
  assert.equal(accepted.reason, "SAVINGS_THRESHOLD_MET");
  assert.equal(accepted.savingsBytes, 60);
  assert.equal(accepted.savingsPercent, 6);
});

test("safety helpers validate archive paths, formats, and minify markup safely", () => {
  assert.equal(assertSafeZipEntryPath("OEBPS/chapters/ch1.xhtml"), "OEBPS/chapters/ch1.xhtml");
  assert.throws(() => assertSafeZipEntryPath("../etc/passwd"));
  assert.throws(() => assertSafeZipEntryPath("OEBPS/../../secret.txt"));
  assert.throws(() => assertSafeZipEntryPath("bad\\windows\\path.txt"));

  assert.equal(buildOptimizedFilename("My Great Book (1).pdf"), "optimized_My_Great_Book_1.pdf");
  assert.match(buildTempUploadObjectPath("user-123", "pdf"), /^user-123\/temp_uploads\/\d+_[a-f0-9]+\.pdf$/);

  assert.equal(detectBookFormat({ fileName: "sample.epub" }), "epub");
  assert.equal(detectBookFormat({ fileName: "comic.cbz" }), "cbz");
  assert.equal(detectBookFormat({ fileName: "comic.cbr" }), "cbr");
  assert.equal(
    detectBookFormat({ magicBytes: Buffer.from("%PDF-1.7\n...") }),
    "pdf",
  );

  const html =
    "<!-- big comment --><div>   <p>Hello    World</p>\n\n  <pre><code>  keep   spaces  </code></pre>  </div>";
  const minified = minifyHtmlSafe(html);
  assert.ok(!minified.includes("big comment"));
  assert.ok(minified.includes("<pre><code>  keep   spaces  </code></pre>"));

  const css = "/* banner */\nbody {\n  color: #111;\n  margin: 0px;\n}\n";
  assert.equal(minifyCssSafe(css), "body{color:#111;margin:0px}");

  const svg = "<!-- layer -->\n<svg   viewBox='0 0 10 10'>\n  <rect width='10' height='10'/>\n</svg>";
  assert.equal(minifySvgSafe(svg), "<svg viewBox='0 0 10 10'><rect width='10' height='10'/></svg>");
});

test("optimizePdfFile compresses real PDF via Ghostscript without damaging pages or original input", async (t) => {
  const gs = await probeGhostscript();
  if (!gs.available) {
    t.skip("Ghostscript not installed in this environment");
    return;
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "sv-pdf-test-"));
  try {
    const inputPath = path.join(workDir, "heavy_sample.pdf");
    const rawPdf = buildSyntheticHeavyPdfBuffer();
    fs.writeFileSync(inputPath, rawPdf);

    const res = await optimizePdfFile({
      inputPath,
      workDir,
      originalFileName: "heavy_sample.pdf",
      options: { colorDpi: 150, grayDpi: 150, monoDpi: 300, jpegQuality: 78 },
    });

    assert.equal(res.success, true);
    assert.equal(res.keptOriginal, false);
    assert.equal(res.pageOrChapterCount, 1);
    assert.ok(res.outputPath && fs.existsSync(res.outputPath));
    assert.equal(path.basename(res.outputPath), "optimized_heavy_sample.pdf");
    assert.ok(res.savingsPercent > 50, `Expected >50% PDF compression, got ${res.savingsPercent}%`);

    const optimizedBuf = fs.readFileSync(res.outputPath);
    assert.equal(optimizedBuf.subarray(0, 5).toString("ascii"), "%PDF-");
    // Input file remains completely untouched
    assert.equal(fs.readFileSync(inputPath).byteLength, rawPdf.byteLength);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test("optimizeEpubFile enforces strict OCF mimetype storage, shrinks size >5%, and blocks Zip-Slip", async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "sv-epub-test-"));
  try {
    const epubZip = new JSZip();
    // Intentionally store mimetype with DEFLATE in source to prove optimizer fixes entry #0 to STORE
    epubZip.file("mimetype", "application/epub+zip", { compression: "DEFLATE" });
    epubZip.file(
      "META-INF/container.xml",
      '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
      { compression: "STORE" },
    );
    epubZip.file(
      "OEBPS/content.opf",
      `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0">
        <manifest>
          <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
          <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
          <item id="css" href="main.css" media-type="text/css"/>
        </manifest>
        <spine><itemref idref="ch1"/><itemref idref="ch2"/></spine>
      </package>`,
      { compression: "STORE" },
    );

    const bloatedChapter = (num: number) =>
      `<?xml version="1.0" encoding="utf-8"?>
      <!-- ${"redundant-metadata-comment-".repeat(80)} -->
      <html xmlns="http://www.w3.org/1999/xhtml">
        <body>
          <h1>Chapter ${num}</h1>
          ${"          <p>Readable prose paragraph with clean spacing.</p>\n".repeat(40)}
          <pre><code>  preserved-code-indent  </code></pre>
        </body>
      </html>`;

    epubZip.file("OEBPS/ch1.xhtml", bloatedChapter(1), { compression: "STORE" });
    epubZip.file("OEBPS/ch2.xhtml", bloatedChapter(2), { compression: "STORE" });
    epubZip.file(
      "OEBPS/main.css",
      `/* ${"css-comment-".repeat(60)} */\nbody {\n  line-height: 1.6;\n  font-size: 16px;\n}\n`,
      { compression: "STORE" },
    );

    const rawEpub = await epubZip.generateAsync({ type: "nodebuffer", compression: "STORE" });
    const inputPath = path.join(workDir, "sample_novel.epub");
    fs.writeFileSync(inputPath, rawEpub);

    const res = await optimizeEpubFile({
      inputPath,
      workDir,
      originalFileName: "sample_novel.epub",
    });

    assert.equal(res.success, true);
    assert.equal(res.keptOriginal, false);
    assert.equal(res.pageOrChapterCount, 2);
    assert.ok(res.outputPath && fs.existsSync(res.outputPath));
    assert.ok(res.savingsPercent > 5);

    const outBuf = fs.readFileSync(res.outputPath);
    const header = inspectEpubZipMimetypeHeader(outBuf);
    assert.equal(header.valid, true);
    assert.equal(header.firstEntryName, "mimetype");
    assert.equal(header.compressionMethod, 0);
    assert.equal(header.mimetypeText, "application/epub+zip");

    const parsedOut = await JSZip.loadAsync(outBuf);
    const outCh1 = await parsedOut.file("OEBPS/ch1.xhtml")?.async("string");
    assert.ok(outCh1?.includes("<pre><code>  preserved-code-indent  </code></pre>"));

    // Zip-Slip path traversal inside malicious EPUB must fail safely and preserve original
    const maliciousZip = new JSZip();
    maliciousZip.file("mimetype", "application/epub+zip", { compression: "STORE" });
    maliciousZip.file("OEBPS/ch1.xhtml", "<html><body>Hi</body></html>");
    maliciousZip.file("OEBPS/placeholder_evil", "pwned");
    let badBuf = await maliciousZip.generateAsync({ type: "nodebuffer" });
    // Patch placeholder entry name directly in ZIP headers to genuine `../../../../etc/evil` (same length: 22 chars)
    badBuf = Buffer.from(
      badBuf.toString("latin1").replaceAll("OEBPS/placeholder_evil", "../../../../etc/evil"),
      "latin1",
    );
    const badPath = path.join(workDir, "malicious.epub");
    fs.writeFileSync(badPath, badBuf);

    const badRes = await optimizeEpubFile({
      inputPath: badPath,
      workDir,
      originalFileName: "malicious.epub",
    });
    assert.equal(badRes.success, false);
    assert.equal(badRes.keptOriginal, true);
    assert.equal(badRes.errorCode, "EPUB_OPTIMIZATION_FAILED");
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test("BookOptimizationManager deletes temp_uploads ONLY after DB commit and preserves original on corruption", async () => {
  const originalFetch = globalThis.fetch;
  const deletedPaths: string[] = [];
  const patchedBooks: Array<Record<string, unknown>> = [];

  const mockPdf = buildSyntheticHeavyPdfBuffer();

  const mockStorage = {
    parseStorageObjectRef: () => null,
    createSignedUrl: async ({ objectPath }: { objectPath: string }) =>
      `https://example.supabase.co/storage/v1/object/sign/books/${objectPath}`,
    deleteArtifacts: async (paths: string[]) => {
      deletedPaths.push(...paths);
    },
  } as unknown as PdfStorageService;

  let scenario: "dedup" | "corrupt" = "dedup";

  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("/storage/v1/object/sign/books/")) {
      return new Response(
        scenario === "corrupt" ? Buffer.from("NOT_A_PDF_CORRUPTED") : mockPdf,
        { status: 200 },
      );
    }
    if (u.includes("/rest/v1/book_storage_blobs?sha256=")) {
      if (scenario === "dedup") {
        return new Response(
          JSON.stringify([
            {
              sha256: "abc",
              object_path: "existing-owner/files/optimized_existing.pdf",
              public_url: "https://example.supabase.co/storage/v1/object/public/books/existing-owner/files/optimized_existing.pdf",
              size_bytes: 12000,
            },
          ]),
          { status: 200 },
        );
      }
      return new Response("[]", { status: 200 });
    }
    if (u.includes("/rest/v1/rpc/claim_or_register_book_blob")) {
      return new Response(
        JSON.stringify([
          {
            object_path: "existing-owner/files/optimized_existing.pdf",
            public_url: "https://example.supabase.co/storage/v1/object/public/books/existing-owner/files/optimized_existing.pdf",
            reused: true,
          },
        ]),
        { status: 200 },
      );
    }
    if (u.includes("/rest/v1/books?id=eq.")) {
      if (init?.method === "PATCH" && typeof init.body === "string") {
        patchedBooks.push(JSON.parse(init.body) as Record<string, unknown>);
      }
      return new Response("{}", { status: 200 });
    }
    if (u.includes("/rest/v1/book_optimization_jobs")) {
      return new Response("{}", { status: 201 });
    }
    return new Response("{}", { status: 200 });
  }) as typeof fetch;

  try {
    const manager = new BookOptimizationManager({
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon",
      supabaseSecretKey: "secret",
      storageService: mockStorage,
    });

    // Scenario 1: Deduplication reuses existing blob and cleans temp_uploads/ after DB commit
    scenario = "dedup";
    const dedupJob = await manager.enqueueOptimization({
      bookId: "11111111-1111-4111-8111-111111111111",
      userId: "user-abc",
      tempObjectPath: "user-abc/temp_uploads/raw_book.pdf",
      fileName: "raw_book.pdf",
      formatHint: "pdf",
      waitForCompletion: true,
    });
    assert.equal(dedupJob.status, "COMPLETED");
    assert.equal(dedupJob.deduplicated, true);
    assert.deepEqual(deletedPaths, ["user-abc/temp_uploads/raw_book.pdf"]);
    assert.ok(
      patchedBooks.some(
        (p) =>
          p.optimization_status === "COMPLETED" &&
          p.book_url === "https://example.supabase.co/storage/v1/object/public/books/existing-owner/files/optimized_existing.pdf",
      ),
    );

    // Scenario 2: Corrupt source fails safely WITHOUT deleting original file
    deletedPaths.length = 0;
    patchedBooks.length = 0;
    scenario = "corrupt";
    const failedJob = await manager.enqueueOptimization({
      bookId: "22222222-2222-4222-8222-222222222222",
      userId: "user-abc",
      tempObjectPath: "user-abc/temp_uploads/broken.pdf",
      fileName: "broken.pdf",
      formatHint: "pdf",
      waitForCompletion: true,
    });
    assert.equal(failedJob.status, "FAILED");
    assert.equal(failedJob.keptOriginal, true);
    assert.equal(deletedPaths.length, 0);
    assert.ok(patchedBooks.some((p) => p.optimization_status === "FAILED"));

    await manager.close();
  } finally {
    globalThis.fetch = originalFetch;
  }
});
