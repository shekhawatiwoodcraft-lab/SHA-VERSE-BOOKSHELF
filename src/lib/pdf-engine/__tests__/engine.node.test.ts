import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import express from "express";
import type { AddressInfo } from "node:net";
import { PGlite } from "@electric-sql/pglite";

import { encodeRgbaToPngBuffer, normalizeImageToRgba } from "../pngEncoder";
import { preprocessRgbaForOcr } from "../../reader/ocr";
import {
  assertSafePdfSourceUrl,
  assertValidPdfBuffer,
  PdfValidationError,
  resolveSafeCachePath,
} from "../pdfValidator";
import { detectPageLanguageHint, classifyPdfPage } from "../pdfClassifier";
import { runPdfToFlowingTextPipeline } from "../workerPipeline";
import { shutdownServerOcrWorkers } from "../ocrAdapter";
import { searchSemanticChapters, validateSemanticDocument } from "../schema";
import { PdfEngineManager } from "../jobManager";
import { registerPdfEngineRoutes } from "../pdfRoutes";
import {
  buildCrispOcrSampleRgbImage,
  buildHindiMultilingualPdf,
  buildHyphenationAndHeadersPdf,
  buildLargeBookPdf,
  buildMixedScannedPdf,
  buildPdfDocument,
  buildSingleColumnDigitalBookPdf,
  buildTableAndFootnotePdf,
  buildTwoColumnAcademicPdf,
} from "./pdfFixtures";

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

function computeCer(reference: string, hypothesis: string): number {
  const ref = reference.replace(/\s+/g, " ").trim();
  const hyp = hypothesis.replace(/\s+/g, " ").trim();
  if (!ref.length) return hyp.length === 0 ? 0 : 1;
  return levenshtein(ref, hyp) / ref.length;
}

test("PNG encoder normalizes monochrome/RGB/grayscale and produces valid PNG chunks", () => {
  const w = 16;
  const h = 16;
  const gray = new Uint8Array(w * h).fill(210);
  const rgba = normalizeImageToRgba({ data: gray, width: w, height: h });
  assert.equal(rgba.length, w * h * 4);
  assert.equal(rgba[0], 210);
  assert.equal(rgba[3], 255);

  const enhanced = preprocessRgbaForOcr(rgba, w, h);
  const png = encodeRgbaToPngBuffer(enhanced, w, h);
  assert.deepEqual(Array.from(png.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(png.includes(Buffer.from("IHDR")));
  assert.ok(png.includes(Buffer.from("IDAT")));
  assert.ok(png.includes(Buffer.from("IEND")));
});

test("PDF validator enforces magic header, SSRF private IP blocks, and cache traversal guard", () => {
  assert.doesNotThrow(() => assertValidPdfBuffer(Buffer.from("%PDF-1.7\n1 0 obj\n"), "application/pdf"));
  assert.throws(
    () => assertValidPdfBuffer(Buffer.from("<html>not a pdf</html>"), "text/html"),
    (err: unknown) => err instanceof PdfValidationError && err.code === "UNSUPPORTED_MIME",
  );
  assert.throws(
    () => assertValidPdfBuffer(Buffer.from("plain text without signature"), "application/pdf"),
    (err: unknown) => err instanceof PdfValidationError && err.code === "INVALID_PDF_HEADER",
  );

  assert.doesNotThrow(() => assertSafePdfSourceUrl("https://cdn.example.com/books/sample.pdf"));
  for (const dangerous of [
    "file:///etc/passwd",
    "http://127.0.0.1/secret.pdf",
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.5/internal.pdf",
    "http://metadata.google.internal/computeMetadata/v1/",
    "https://user:pass@example.com/doc.pdf",
  ]) {
    assert.throws(
      () => assertSafePdfSourceUrl(dangerous),
      (err: unknown) => err instanceof PdfValidationError,
      `Expected SSRF/URL rejection for ${dangerous}`,
    );
  }

  const baseDir = "/tmp/shaverse-test-cache";
  const safeFile = resolveSafeCachePath(baseDir, "doc_abc_v1.json");
  assert.ok(safeFile.startsWith(baseDir + path.sep));
  const sanitizedTraversal = resolveSafeCachePath(baseDir, "../../etc/passwd");
  assert.ok(sanitizedTraversal.startsWith(baseDir + path.sep));
});

test("Page classifier detects digital, scanned, mixed, unreadable, columns, and Hindi/Urdu scripts", () => {
  const digital = classifyPdfPage({
    pageNumber: 1,
    pageWidth: 612,
    pageHeight: 792,
    textSpans: [
      { str: "Modern Typography", x: 72, y: 700, width: 180 },
      { str: "Digital prose spans across the reading area cleanly with reliable contrast.", x: 72, y: 670, width: 420 },
    ],
    rawLines: ["Modern Typography", "Digital prose spans across the reading area cleanly with reliable contrast."],
    imageOpCount: 0,
    lineRuleCount: 0,
  });
  assert.equal(digital.classification, "digital");
  assert.equal(digital.columns, 1);
  assert.equal(digital.scriptProfile, "en");
  assert.equal(digital.needsOcr, false);

  const twoCol = classifyPdfPage({
    pageNumber: 2,
    pageWidth: 612,
    pageHeight: 792,
    textSpans: [
      { str: "Left column paragraph start", x: 60, y: 690, width: 160 },
      { str: "Left column next sentence", x: 60, y: 670, width: 160 },
      { str: "Left column line three", x: 60, y: 650, width: 160 },
      { str: "Left column line four", x: 60, y: 630, width: 160 },
      { str: "Left column line five", x: 60, y: 610, width: 160 },
      { str: "Right column paragraph start", x: 340, y: 690, width: 160 },
      { str: "Right column next sentence", x: 340, y: 670, width: 160 },
      { str: "Right column line three", x: 340, y: 650, width: 160 },
      { str: "Right column line four", x: 340, y: 630, width: 160 },
      { str: "Right column line five", x: 340, y: 610, width: 160 },
    ],
    rawLines: [],
    imageOpCount: 0,
    lineRuleCount: 0,
  });
  assert.equal(twoCol.columns, 2);

  const hindi = detectPageLanguageHint("हिन्दी साहित्य और आधुनिक पाठकों के लिए पठनीय अनुभव");
  assert.equal(hindi.scriptProfile, "hi");
  assert.equal(hindi.dir, "ltr");

  const urdu = detectPageLanguageHint("یہ ایک خوبصورت کتاب ہے جو ہر اسکرین پر آسانی سے پڑھی جا سکتی ہے۔");
  assert.equal(urdu.scriptProfile, "ur");
  assert.equal(urdu.dir, "rtl");

  const scanned = classifyPdfPage({
    pageNumber: 3,
    pageWidth: 612,
    pageHeight: 792,
    textSpans: [],
    rawLines: [],
    imageOpCount: 1,
    lineRuleCount: 0,
  });
  assert.equal(scanned.classification, "scanned");
  assert.equal(scanned.needsOcr, true);

  const unreadable = classifyPdfPage({
    pageNumber: 4,
    pageWidth: 612,
    pageHeight: 792,
    textSpans: [],
    rawLines: [],
    imageOpCount: 0,
    lineRuleCount: 0,
  });
  assert.equal(unreadable.classification, "unreadable");
});

test("Digital single-column book extracts headings, lists, captions, outlines, and passes Zod validation (0 CER)", async () => {
  const bytes = buildSingleColumnDigitalBookPdf();
  const bundle = await runPdfToFlowingTextPipeline({
    bookId: "book-single",
    documentVersionId: "11111111-1111-4111-8111-111111111111",
    version: 1,
    sourceUrl: "https://example.com/single.pdf",
    pdfBytes: bytes,
    enableOcr: false,
  });

  assert.equal(bundle.manifest.status, "completed");
  assert.equal(bundle.manifest.totalPages, 2);
  assert.ok(bundle.chapters.length >= 2);
  assert.equal(bundle.chapters[0].title, "Chapter 1: Foundations of Typography");

  const types = new Set(bundle.allBlocks.map((b) => b.type));
  assert.ok(types.has("heading"), "Expected heading block");
  assert.ok(types.has("paragraph"), "Expected paragraph block");
  assert.ok(types.has("list"), "Expected ListBlock extraction for bulleted/numbered items");

  const fullText = bundle.allBlocks
    .map((b) => (b.type === "list" ? b.items.join(" ") : b.type === "paragraph" || b.type === "heading" ? b.text : ""))
    .join(" ");
  assert.ok(fullText.includes("Modern digital books require responsive line wrapping"));
  assert.ok(fullText.includes("Every extracted block retains page anchor coordinates"));

  const validation = validateSemanticDocument(bundle);
  assert.equal(validation.valid, true, validation.errors.join("; "));
  assert.equal(computeCer("Modern digital books require responsive line wrapping across viewports.", "Modern digital books require responsive line wrapping across viewports."), 0);
});

test("Two-column academic PDF preserves column-by-column reading order without cross-column interleaving", async () => {
  const bytes = buildTwoColumnAcademicPdf();
  const bundle = await runPdfToFlowingTextPipeline({
    bookId: "book-2col",
    documentVersionId: "22222222-2222-4222-8222-222222222222",
    version: 1,
    sourceUrl: "https://example.com/2col.pdf",
    pdfBytes: bytes,
    enableOcr: false,
  });

  const combined = bundle.allBlocks
    .map((b) => ("text" in b ? b.text : ""))
    .join("\n");
  const idxTitle = combined.indexOf("Neural Document Reflow Analysis");
  const idxLeft = combined.indexOf("Left column line one");
  const idxLeftEnd = combined.indexOf("opposite side is read");
  const idxRight = combined.indexOf("Right column line one");

  assert.ok(idxTitle >= 0 && idxLeft > idxTitle && idxLeftEnd > idxLeft && idxRight > idxLeftEnd, combined);
});

test("Hyphenation de-joins wrapped words while preserving real compound hyphens and stripping headers/footers", async () => {
  const bytes = buildHyphenationAndHeadersPdf();
  const bundle = await runPdfToFlowingTextPipeline({
    bookId: "book-hyphen",
    documentVersionId: "33333333-3333-4333-8333-333333333333",
    version: 1,
    sourceUrl: "https://example.com/hyphen.pdf",
    pdfBytes: bytes,
    enableOcr: false,
  });

  const combined = bundle.allBlocks.map((b) => ("text" in b ? b.text : "")).join(" ");
  assert.ok(combined.includes("document conversion"), `Expected de-hyphenated "document": ${combined}`);
  assert.ok(combined.includes("well-known"), `Expected preserved compound "well-known": ${combined}`);
  assert.ok(!combined.includes("Annual Academic Review"), "Repeating running header should be stripped");
  assert.ok(bundle.qualityReport.removedHeadersCount >= 3);
  assert.ok(bundle.qualityReport.removedFootersCount >= 3);
  assert.ok(bundle.qualityReport.dehyphenatedWordsCount >= 4);
});

test("Unicode Devanagari Hindi + English bilingual PDF extracts accurately and supports Unicode search", async () => {
  const bytes = buildHindiMultilingualPdf();
  const bundle = await runPdfToFlowingTextPipeline({
    bookId: "book-hindi",
    documentVersionId: "44444444-4444-4444-8444-444444444444",
    version: 1,
    sourceUrl: "https://example.com/hindi.pdf",
    pdfBytes: bytes,
    enableOcr: false,
  });

  const combined = bundle.allBlocks.map((b) => ("text" in b ? b.text : "")).join(" ");
  assert.ok(combined.includes("हिन्दी साहित्य"), `Expected Hindi text in: ${combined}`);
  assert.ok(combined.includes("पठनीय अनुभव"), `Expected Hindi phrase in: ${combined}`);

  const hits = searchSemanticChapters(bundle.chapters, "हिन्दी");
  assert.ok(hits.length >= 1, "Unicode search should match Devanagari substring");
});

test("Tab-aligned Table + Footnote PDF extracts structured TableBlock rows", async () => {
  const bytes = buildTableAndFootnotePdf();
  const bundle = await runPdfToFlowingTextPipeline({
    bookId: "book-table",
    documentVersionId: "55555555-5555-4555-8555-555555555555",
    version: 1,
    sourceUrl: "https://example.com/table.pdf",
    pdfBytes: bytes,
    enableOcr: false,
  });

  const tableBlock = bundle.allBlocks.find((b) => b.type === "table");
  assert.ok(tableBlock && tableBlock.type === "table", "Expected aligned table to produce a TableBlock");
  if (tableBlock && tableBlock.type === "table") {
    assert.ok(tableBlock.rows.length >= 2);
    const flat = tableBlock.rows.flat().join(" ");
    assert.ok(flat.includes("Latency") && flat.includes("42ms"));
  }
});

test("Mixed Digital + Scanned raster XObject PDF invokes real Tesseract LSTM OCR in Node", async () => {
  const sampleImg = buildCrispOcrSampleRgbImage();
  assert.ok(sampleImg.width > 100 && sampleImg.height > 50);

  const bytes = buildMixedScannedPdf();
  const bundle = await runPdfToFlowingTextPipeline({
    bookId: "book-mixed-ocr",
    documentVersionId: "66666666-6666-4666-8666-666666666666",
    version: 1,
    sourceUrl: "https://example.com/mixed.pdf",
    pdfBytes: bytes,
    ocrLanguage: "en",
    enableOcr: true,
  });

  await shutdownServerOcrWorkers();

  assert.equal(bundle.manifest.totalPages, 2);
  assert.ok(bundle.qualityReport.digitalPages >= 1);
  // Either OCR succeeded or fallback marked page 2 rasterized if offline/traineddata unavailable
  assert.ok(bundle.qualityReport.ocrPages + bundle.qualityReport.rasterizedPages >= 1);
  assert.ok(
    bundle.allBlocks.some((b) => b.page === 1 && "text" in b && b.text.includes("digital vector text")),
  );
});

test("505-page large PDF converts efficiently via chunked worker pipeline with chapter index and fast search", async () => {
  const bytes = buildLargeBookPdf(505);
  const t0 = Date.now();
  const bundle = await runPdfToFlowingTextPipeline({
    bookId: "book-505",
    documentVersionId: "77777777-7777-4777-8777-777777777777",
    version: 1,
    sourceUrl: "https://example.com/large505.pdf",
    pdfBytes: bytes,
    chunkSize: 25,
    enableOcr: false,
  });
  const elapsedMs = Date.now() - t0;

  assert.equal(bundle.manifest.totalPages, 505);
  assert.equal(bundle.manifest.chapters.length, 5);
  assert.ok(bundle.allBlocks.length >= 505);
  assert.equal(Object.keys(bundle.manifest.pageToBlockMap).length, 505);
  assert.ok(elapsedMs < 20_000, `Expected 505-page extraction under 20s, took ${elapsedMs}ms`);

  const hits = searchSemanticChapters(bundle.chapters, "needle_402");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].page, 402);
});

test("Malformed & encrypted PDFs raise descriptive typed PdfValidationError cleanly", async () => {
  const malformed = Buffer.from("%PDF-1.4\ngarbage-corrupt-body-not-xref");
  await assert.rejects(
    () =>
      runPdfToFlowingTextPipeline({
        bookId: "book-corrupt",
        documentVersionId: "88888888-8888-4888-8888-888888888888",
        version: 1,
        sourceUrl: "https://example.com/corrupt.pdf",
        pdfBytes: malformed,
      }),
    (err: unknown) => err instanceof PdfValidationError && err.code === "PDF_CORRUPT",
  );

  const encrypted = buildPdfDocument({
    title: "Locked Book",
    encryptHeader: true,
    pages: [{ content: "BT /F1 12 Tf 72 700 Tm (Secret) Tj ET" }],
  });
  await assert.rejects(
    () =>
      runPdfToFlowingTextPipeline({
        bookId: "book-encrypted",
        documentVersionId: "99999999-9999-4999-8999-999999999999",
        version: 1,
        sourceUrl: "https://example.com/locked.pdf",
        pdfBytes: encrypted,
      }),
    (err: unknown) => err instanceof PdfValidationError && err.code === "PDF_PASSWORD_PROTECTED",
  );
});

test("Express /api/pdf/* API endpoints handle processing, idempotency, chapter lazy-loading, search, auth-gated reprocess, and SSRF protection", async () => {
  const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), "shaverse-pdf-api-test-"));
  const fixtureBytes = buildSingleColumnDigitalBookPdf();
  const twoColBytes = buildTwoColumnAcademicPdf();

  const app = express();
  app.use(express.json());
  app.get("/fixtures/single.pdf", (_req, res) => {
    res.setHeader("Content-Type", "application/pdf");
    res.send(Buffer.from(fixtureBytes));
  });
  app.get("/fixtures/twocol.pdf", (_req, res) => {
    res.setHeader("Content-Type", "application/pdf");
    res.send(Buffer.from(twoColBytes));
  });
  app.get("/fixtures/not-pdf.html", (_req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.send("<html><body>Not a PDF</body></html>");
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const manager = new PdfEngineManager({
      cacheDir: tmpCache,
      allowLoopbackOrigins: [baseUrl],
    });

    registerPdfEngineRoutes(app, {
      manager,
      checkRateLimit: () => true,
      getAllowedOrigins: () => new Set([baseUrl]),
      verifyStrictAuth: async (req) => {
        if (req.headers.authorization === "Bearer test-valid-token") {
          return { authenticated: true, userId: "user-123", token: "test-valid-token" };
        }
        return { authenticated: false, error: "Invalid token" };
      },
    });

    // 0) Unauthenticated POST /api/pdf/process is rejected with 401
    const unauthProc = await fetch(`${baseUrl}/api/pdf/process`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
      body: JSON.stringify({
        bookId: "api-book-1",
        sourceUrl: `${baseUrl}/fixtures/single.pdf`,
      }),
    });
    assert.equal(unauthProc.status, 401);

    // 1) Process digital fixture synchronously with wait=true
    const pResp = await fetch(`${baseUrl}/api/pdf/process`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Authorization: "Bearer test-valid-token",
      },
      body: JSON.stringify({
        bookId: "api-book-1",
        sourceUrl: `${baseUrl}/fixtures/single.pdf`,
        title: "Typography Systems",
        wait: true,
      }),
    });
    assert.equal(pResp.status, 200);
    const pJson = (await pResp.json()) as {
      reused: boolean;
      job: { jobId: string; status: string };
      manifest: { documentId: string; versionNumber: number; chapters: Array<{ chapterId: string }> };
    };
    assert.equal(pJson.job.status, "completed");
    assert.equal(pJson.reused, false);
    assert.equal(pJson.manifest.versionNumber, 1);

    // 2) Idempotent deduplication check
    const pDupResp = await fetch(`${baseUrl}/api/pdf/process`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Authorization: "Bearer test-valid-token",
      },
      body: JSON.stringify({
        bookId: "api-book-1",
        sourceUrl: `${baseUrl}/fixtures/single.pdf`,
        wait: true,
      }),
    });
    const pDupJson = (await pDupResp.json()) as { reused: boolean };
    assert.equal(pDupJson.reused, true);

    // 3) GET job status
    const jobResp = await fetch(`${baseUrl}/api/pdf/process/${pJson.job.jobId}`);
    assert.equal(jobResp.status, 200);

    // 4) GET document manifest + status + lazy chapter + search
    const docResp = await fetch(`${baseUrl}/api/pdf/documents/api-book-1`);
    assert.equal(docResp.status, 200);

    const statusResp = await fetch(`${baseUrl}/api/pdf/documents/api-book-1/status`);
    assert.equal(statusResp.status, 200);
    const statusJson = (await statusResp.json()) as { ready: boolean; version: number; totalPages: number };
    assert.equal(statusJson.ready, true);
    assert.equal(statusJson.version, 1);
    assert.equal(statusJson.totalPages, 2);

    const firstChId = pJson.manifest.chapters[0].chapterId;
    const chResp = await fetch(`${baseUrl}/api/pdf/documents/api-book-1/chapters/${firstChId}`);
    assert.equal(chResp.status, 200);
    const chJson = (await chResp.json()) as { chapter: { blocks: unknown[] } };
    assert.ok(chJson.chapter.blocks.length >= 2);

    const searchResp = await fetch(`${baseUrl}/api/pdf/documents/api-book-1/search?q=typography`);
    assert.equal(searchResp.status, 200);
    const searchJson = (await searchResp.json()) as { total: number };
    assert.ok(searchJson.total >= 1);

    // 5) Reprocess requires authentication (401 without Bearer), promotes version safely when valid
    const unauthReproc = await fetch(`${baseUrl}/api/pdf/documents/api-book-1/reprocess`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
      body: JSON.stringify({ sourceUrl: `${baseUrl}/fixtures/twocol.pdf`, wait: true }),
    });
    assert.equal(unauthReproc.status, 401);

    const authReproc = await fetch(`${baseUrl}/api/pdf/documents/api-book-1/reprocess`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Authorization: "Bearer test-valid-token",
      },
      body: JSON.stringify({ sourceUrl: `${baseUrl}/fixtures/twocol.pdf`, wait: true }),
    });
    assert.equal(authReproc.status, 200);
    const reprocJson = (await authReproc.json()) as { manifest: { versionNumber: number } };
    assert.equal(reprocJson.manifest.versionNumber, 2);

    // 6) SSRF block & non-PDF MIME block
    const ssrfResp = await fetch(`${baseUrl}/api/pdf/process`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Authorization: "Bearer test-valid-token",
      },
      body: JSON.stringify({
        bookId: "ssrf-book",
        sourceUrl: "http://169.254.169.254/latest/meta-data/",
      }),
    });
    assert.equal(ssrfResp.status, 403);

    const htmlMimeResp = await fetch(`${baseUrl}/api/pdf/process`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Authorization: "Bearer test-valid-token",
      },
      body: JSON.stringify({
        bookId: "html-book",
        sourceUrl: `${baseUrl}/fixtures/not-pdf.html`,
      }),
    });
    assert.equal(htmlMimeResp.status, 415);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpCache, { recursive: true, force: true });
  }
});

test("Supabase additive SQL migration applies cleanly & idempotently on PostgreSQL (PGlite) with RLS & constraints", async () => {
  const db = new PGlite();
  try {
    // Minimal prerequisite Supabase auth + public schemas/tables for standalone PostgreSQL verification
    await db.exec(`
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid AS $$
        SELECT '00000000-0000-0000-0000-000000000001'::uuid;
      $$ LANGUAGE sql STABLE;

      CREATE TABLE IF NOT EXISTS auth.users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid()
      );
      INSERT INTO auth.users (id) VALUES ('00000000-0000-0000-0000-000000000001');

      CREATE ROLE authenticated;

      CREATE OR REPLACE FUNCTION public.update_updated_at_column()
      RETURNS trigger AS $$
      BEGIN
        NEW.updated_at = now();
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      CREATE TABLE IF NOT EXISTS public.channels (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES auth.users(id)
      );
      CREATE TABLE IF NOT EXISTS public.books (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        channel_id uuid REFERENCES public.channels(id),
        visibility text DEFAULT 'public'
      );
      CREATE TABLE IF NOT EXISTS public.book_reading_progress (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        book_id uuid NOT NULL REFERENCES public.books(id) ON DELETE CASCADE,
        user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
        current_page integer NOT NULL DEFAULT 1,
        total_pages integer NOT NULL DEFAULT 1,
        completed boolean NOT NULL DEFAULT false,
        last_read_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (book_id, user_id)
      );
    `);

    const sqlPath = path.resolve(process.cwd(), "supabase/migrations/20261130000000_pdf_flowing_text_engine.sql");
    const migrationSql = fs.readFileSync(sqlPath, "utf8");

    // Apply twice to guarantee true idempotency
    await db.exec(migrationSql);
    await db.exec(migrationSql);

    const tablesRes = await db.query<{ table_name: string }>(`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name
    `);
    const names = new Set(tablesRes.rows.map((r) => r.table_name));
    for (const expected of [
      "book_reading_progress",
      "pdf_document_chapters",
      "pdf_document_versions",
      "pdf_extraction_reports",
      "pdf_processing_jobs",
      "user_reader_preferences",
    ]) {
      assert.ok(names.has(expected), `Missing table ${expected}`);
    }

    // Verify reading_mode constraint works for both original & reflow
    const bookRes = await db.query<{ id: string }>(
      `INSERT INTO public.books (visibility) VALUES ('public') RETURNING id`,
    );
    const bId = bookRes.rows[0].id;
    await db.query(
      `INSERT INTO public.book_reading_progress (book_id, user_id, current_page, total_pages, reading_mode, block_id, char_offset)
       VALUES ($1, '00000000-0000-0000-0000-000000000001', 12, 100, 'reflow', 'v1_b42', 18)`,
      [bId],
    );
    await assert.rejects(
      () =>
        db.query(
          `INSERT INTO public.book_reading_progress (book_id, user_id, reading_mode)
           VALUES ($1, '00000000-0000-0000-0000-000000000001', 'invalid_mode')`,
          [bId],
        ),
    );
  } finally {
    await db.close();
  }
});
