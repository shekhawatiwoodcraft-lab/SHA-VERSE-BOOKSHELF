import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import { PGlite } from "@electric-sql/pglite";

import { buildSingleColumnDigitalBookPdf } from "./pdfFixtures";
import { PdfEngineManager } from "../jobManager";
import { registerPdfEngineRoutes } from "../pdfRoutes";
import type { PdfAccessAuthorizer } from "../authService";
import { PdfStorageService, sanitizeStorageObjectPath } from "../storageService";
import { PdfValidationError } from "../pdfValidator";
import type { SemanticDocumentBundle } from "../schema";
import { SEMANTIC_SCHEMA_VERSION } from "../../reader/types";
import { resolveOcrLanguage } from "../../reader/ocr";

function makeValidBundle(bookId: string, versionNumber: number, sourceHash: string): SemanticDocumentBundle {
  const docId = `doc-${bookId}-v${versionNumber}`;
  const blocks = [
    {
      id: `v${versionNumber}_b0`,
      page: 1,
      type: "heading" as const,
      level: 1 as const,
      text: "Chapter 1: Foundations",
      dir: "ltr" as const,
    },
    {
      id: `v${versionNumber}_b1`,
      page: 1,
      type: "paragraph" as const,
      text: `Verified flowing text version ${versionNumber} content.`,
      dir: "ltr" as const,
    },
  ];
  const manifest = {
    documentId: docId,
    bookId,
    versionNumber,
    schemaVersion: SEMANTIC_SCHEMA_VERSION,
    status: "completed" as const,
    primaryLanguage: "en",
    direction: "ltr" as const,
    totalPages: 2,
    totalChapters: 1,
    totalBlocks: blocks.length,
    qualityReport: {
      digitalPages: 2,
      ocrPages: 0,
      rasterizedPages: 0,
      removedHeadersCount: 0,
      removedFootersCount: 0,
      dehyphenatedWordsCount: 0,
      avgConfidence: 1,
      lowConfidencePages: [],
      warnings: [],
    },
    chapters: [
      {
        chapterId: "ch_1",
        chapterOrder: 0,
        title: "Chapter 1: Foundations",
        level: 0,
        startPage: 1,
        endPage: 2,
        blockIndex: 0,
        blockCount: blocks.length,
      },
    ],
    pageToBlockMap: { "1": `v${versionNumber}_b0` },
  };

  return {
    manifest,
    chapters: [
      {
        documentId: docId,
        versionNumber,
        chapterId: "ch_1",
        chapterOrder: 0,
        title: "Chapter 1: Foundations",
        level: 0,
        startPage: 1,
        endPage: 2,
        blocks,
        charCount: 70,
        searchText: "Chapter 1 Foundations",
      },
    ],
    allBlocks: blocks,
    qualityReport: manifest.qualityReport,
    pageClassifications: [],
    sourceHash,
    sourceType: "digital",
    ocrUsed: false,
    title: "Test Foundations",
    createdAt: new Date().toISOString(),
  };
}

test("Part 3: Ownership & visibility authorization blocks non-owners (403) and unauthenticated private reads (401)", async () => {
  const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), "shaverse-p3-auth-"));
  const fixtureBytes = buildSingleColumnDigitalBookPdf();

  const app = express();
  app.use(express.json());
  app.get("/fixtures/book.pdf", (_req, res) => {
    res.setHeader("Content-Type", "application/pdf");
    res.send(Buffer.from(fixtureBytes));
  });

  const authorizer: PdfAccessAuthorizer = {
    async getBookAccess(bookId) {
      if (bookId === "private-book-1") {
        return {
          bookId,
          exists: true,
          visibility: "private",
          ownerUserId: "owner-user",
          channelId: "ch-1",
          bookUrl: null,
          verifiedByStore: true,
        };
      }
      return {
        bookId,
        exists: true,
        visibility: "public",
        ownerUserId: "owner-user",
        channelId: "ch-1",
        bookUrl: null,
        verifiedByStore: true,
      };
    },
  };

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
      authorizer,
      checkRateLimit: () => true,
      getAllowedOrigins: () => new Set([baseUrl]),
      verifyStrictAuth: async (req) => {
        if (req.headers.authorization === "Bearer owner-token") {
          return { authenticated: true, userId: "owner-user", token: "owner-token" };
        }
        if (req.headers.authorization === "Bearer intruder-token") {
          return { authenticated: true, userId: "intruder-user", token: "intruder-token" };
        }
        return { authenticated: false, error: "Invalid token" };
      },
    });

    // Non-owner cannot process owner's book -> 403
    const intruderProc = await fetch(`${baseUrl}/api/pdf/process`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Authorization: "Bearer intruder-token",
      },
      body: JSON.stringify({
        bookId: "private-book-1",
        sourceUrl: `${baseUrl}/fixtures/book.pdf`,
        wait: true,
      }),
    });
    assert.equal(intruderProc.status, 403);

    // Owner succeeds -> 200
    const ownerProc = await fetch(`${baseUrl}/api/pdf/process`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Authorization: "Bearer owner-token",
      },
      body: JSON.stringify({
        bookId: "private-book-1",
        sourceUrl: `${baseUrl}/fixtures/book.pdf`,
        wait: true,
      }),
    });
    assert.equal(ownerProc.status, 200);

    // Private book read requires owner auth (401 anon, 403 intruder, 200 owner)
    const anonPrivateRead = await fetch(`${baseUrl}/api/pdf/documents/private-book-1`);
    assert.equal(anonPrivateRead.status, 401);

    const intruderPrivateRead = await fetch(`${baseUrl}/api/pdf/documents/private-book-1`, {
      headers: { Authorization: "Bearer intruder-token" },
    });
    assert.equal(intruderPrivateRead.status, 403);

    const ownerPrivateRead = await fetch(`${baseUrl}/api/pdf/documents/private-book-1`, {
      headers: { Authorization: "Bearer owner-token" },
    });
    assert.equal(ownerPrivateRead.status, 200);

    // Non-owner cannot reprocess -> 403
    const intruderReproc = await fetch(`${baseUrl}/api/pdf/documents/private-book-1/reprocess`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Authorization: "Bearer intruder-token",
      },
      body: JSON.stringify({ sourceUrl: `${baseUrl}/fixtures/book.pdf` }),
    });
    assert.equal(intruderReproc.status, 403);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpCache, { recursive: true, force: true });
  }
});

test("Part 3: Job retries, checkpoints, SSE live events, cancellation, page limit, and atomic version safety", async () => {
  const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), "shaverse-p3-jobs-"));
  const fixtureBytes = buildSingleColumnDigitalBookPdf();

  let runMode: "flaky-then-ok" | "slow-cancel" | "always-fail" = "flaky-then-ok";
  let attemptCount = 0;

  const manager = new PdfEngineManager({
    cacheDir: tmpCache,
    maxRetries: 2,
    retryBaseDelayMs: 10,
    maxPages: 10,
    pipelineRunner: async (opts) => {
      attemptCount += 1;
      opts.onProgress?.({ stage: "analyzing", processedPages: 0, totalPages: 2, progress: 0.1 });
      opts.onCheckpoint?.({ lastCompletedPage: 1, totalPages: 2 });

      if (runMode === "flaky-then-ok" && attemptCount === 1) {
        throw new Error("Transient OCR upstream hiccup");
      }

      if (runMode === "always-fail") {
        throw new Error("Simulated persistent extraction failure");
      }

      if (runMode === "slow-cancel") {
        for (let step = 0; step < 30; step++) {
          if (opts.signal?.aborted) {
            throw new PdfValidationError("Aborted mid-chunk", 499, "JOB_CANCELLED");
          }
          await new Promise((r) => setTimeout(r, 15));
        }
      }

      opts.onProgress?.({ stage: "extracting", processedPages: 2, totalPages: 2, progress: 0.6 });
      opts.onCheckpoint?.({ lastCompletedPage: 2, totalPages: 2 });
      opts.onProgress?.({ stage: "completed", processedPages: 2, totalPages: 2, progress: 1 });
      return makeValidBundle(opts.bookId, opts.version, opts.sourceHash || "hash-1");
    },
  });

  const app = express();
  app.use(express.json());
  app.get("/fixtures/book.pdf", (_req, res) => {
    res.setHeader("Content-Type", "application/pdf");
    res.send(Buffer.from(fixtureBytes));
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    manager["allowLoopbackOrigins"] = [baseUrl];

    registerPdfEngineRoutes(app, {
      manager,
      checkRateLimit: () => true,
      getAllowedOrigins: () => new Set([baseUrl]),
      verifyStrictAuth: async (req) =>
        req.headers.authorization === "Bearer owner-token"
          ? { authenticated: true, userId: "owner-1", token: "owner-token" }
          : { authenticated: false, error: "Unauthorized" },
    });

    // 1) Transient error auto-retries once, records checkpoint, and publishes v1
    const firstRes = await fetch(`${baseUrl}/api/pdf/process`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Authorization: "Bearer owner-token",
      },
      body: JSON.stringify({
        bookId: "atomic-book",
        sourceUrl: `${baseUrl}/fixtures/book.pdf`,
        wait: true,
      }),
    });
    assert.equal(firstRes.status, 200);
    const firstJson = (await firstRes.json()) as {
      job: { status: string; retryCount: number; lastCheckpointPage: number };
      manifest: { versionNumber: number };
    };
    assert.equal(firstJson.job.status, "completed");
    assert.equal(firstJson.job.retryCount, 1);
    assert.equal(firstJson.job.lastCheckpointPage, 2);
    assert.equal(firstJson.manifest.versionNumber, 1);

    // 2) Failed reprocess MUST NOT replace active v1
    runMode = "always-fail";
    const failReproc = await fetch(`${baseUrl}/api/pdf/documents/atomic-book/reprocess`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Authorization: "Bearer owner-token",
      },
      body: JSON.stringify({ sourceUrl: `${baseUrl}/fixtures/book.pdf`, wait: true }),
    });
    const failJson = (await failReproc.json()) as { job: { status: string } };
    assert.equal(failJson.job.status, "failed");

    const activeManifest = await manager.fetchActiveManifest("atomic-book");
    assert.equal(activeManifest?.versionNumber, 1, "Failed reprocess must leave active v1 intact");

    // 3) Async slow job + SSE stream + cancellation
    runMode = "slow-cancel";
    const asyncReproc = await fetch(`${baseUrl}/api/pdf/documents/atomic-book/reprocess`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Authorization: "Bearer owner-token",
      },
      body: JSON.stringify({ sourceUrl: `${baseUrl}/fixtures/book.pdf`, wait: false }),
    });
    assert.equal(asyncReproc.status, 202);
    const { job: asyncJob } = (await asyncReproc.json()) as { job: { jobId: string } };

    // Open SSE stream before cancelling
    const ssePromise = fetch(`${baseUrl}/api/pdf/process/${asyncJob.jobId}/events`, {
      headers: { Authorization: "Bearer owner-token" },
    }).then((r) => r.text());

    await new Promise((r) => setTimeout(r, 35));
    const cancelRes = await fetch(`${baseUrl}/api/pdf/process/${asyncJob.jobId}/cancel`, {
      method: "POST",
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        Authorization: "Bearer owner-token",
      },
    });
    assert.equal(cancelRes.status, 200);
    const cancelJson = (await cancelRes.json()) as { job: { status: string; stage: string } };
    assert.equal(cancelJson.job.status, "cancelled");
    assert.equal(cancelJson.job.stage, "cancelled");

    const sseBody = await ssePromise;
    assert.ok(sseBody.includes("event: progress"), "SSE must emit initial/live progress event");
    assert.ok(sseBody.includes("event: done"), "SSE must emit terminal done event on cancellation");
    assert.ok(sseBody.includes("\"cancelled\""), "SSE payload must include cancelled state");

    // Active v1 STILL intact after cancellation
    const afterCancelManifest = await manager.fetchActiveManifest("atomic-book");
    assert.equal(afterCancelManifest?.versionNumber, 1);

    // 4) Real pipeline enforces page-count limit (maxPages = 1 on 2-page PDF -> failed with PDF_TOO_MANY_PAGES)
    const realLimitedManager = new PdfEngineManager({
      cacheDir: tmpCache,
      maxPages: 1,
      allowLoopbackOrigins: [baseUrl],
    });
    const limitRes = await realLimitedManager.enqueueProcess({
      bookId: "page-limit-book",
      pdfBytes: fixtureBytes,
      sourceUrl: `${baseUrl}/fixtures/book.pdf`,
      maxPages: 1,
      waitForCompletion: true,
    });
    assert.equal(limitRes.job.status, "failed");
    assert.equal(limitRes.job.errorCode, "PDF_TOO_MANY_PAGES");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpCache, { recursive: true, force: true });
  }
});

test("Part 3: PdfStorageService blocks path traversal, parses Storage refs without duplication, and signs private URLs", async () => {
  assert.throws(() => sanitizeStorageObjectPath("../etc/passwd"), /Invalid storage object path/);
  assert.throws(() => sanitizeStorageObjectPath("book-1/../../secret.json"), /Invalid storage object path/);

  const calls: Array<{ url: string; method: string }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.startsWith("http://127.0.0.1:")) {
      return origFetch(input, init);
    }
    calls.push({ url, method: init?.method || "GET" });
    if (url.includes("/storage/v1/object/sign/books/user1/files/book.pdf")) {
      return new Response(
        JSON.stringify({ signedURL: "/object/sign/books/user1/files/book.pdf?token=abc" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ Key: "ok" }), { status: 200 });
  }) as typeof fetch;

  try {
    const storage = new PdfStorageService({
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon",
      supabaseSecretKey: "service-role-secret",
    });

    const ref = storage.parseStorageObjectRef(
      "https://example.supabase.co/storage/v1/object/public/books/user1/files/book.pdf",
    );
    assert.deepEqual(ref, { bucket: "books", objectPath: "user1/files/book.pdf" });

    // Host mismatch must be rejected
    assert.equal(
      storage.parseStorageObjectRef("https://evil.example.com/storage/v1/object/public/books/a.pdf"),
      null,
    );

    const signed = await storage.createSignedUrl({
      bucket: "books",
      objectPath: "user1/files/book.pdf",
      expiresInSeconds: 600,
    });
    assert.equal(
      signed,
      "https://example.supabase.co/storage/v1/object/sign/books/user1/files/book.pdf?token=abc",
    );
    assert.ok(calls.some((c) => c.method === "POST" && c.url.includes("/object/sign/")));

    // Also test GET /api/pdf/documents/:documentId/source-url route returning signed URL cleanly
    const app = express();
    const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), "shaverse-p3-srcurl-"));
    try {
      const manager = new PdfEngineManager({
        cacheDir: tmpCache,
        storageService: storage,
      });
      const authorizer: PdfAccessAuthorizer = {
        async getBookAccess(bookId) {
          return {
            bookId,
            exists: true,
            visibility: "private",
            ownerUserId: "owner-1",
            channelId: "ch-1",
            bookUrl: "https://example.supabase.co/storage/v1/object/public/books/user1/files/book.pdf",
            verifiedByStore: true,
          };
        },
      };
      registerPdfEngineRoutes(app, {
        manager,
        authorizer,
        checkRateLimit: () => true,
        getAllowedOrigins: () => new Set(),
        verifyStrictAuth: async (req) =>
          req.headers.authorization === "Bearer owner-token"
            ? { authenticated: true, userId: "owner-1", token: "owner-token" }
            : { authenticated: false, error: "Unauthorized" },
      });

      const srv = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
      try {
        const port = (srv.address() as AddressInfo).port;
        const anonRes = await fetch(`http://127.0.0.1:${port}/api/pdf/documents/private-src-1/source-url`);
        assert.equal(anonRes.status, 401);

        const ownerRes = await fetch(`http://127.0.0.1:${port}/api/pdf/documents/private-src-1/source-url`, {
          headers: { Authorization: "Bearer owner-token" },
        });
        assert.equal(ownerRes.status, 200);
        const ownerJson = (await ownerRes.json()) as { url: string; signed: boolean };
        assert.equal(ownerJson.signed, true);
        assert.equal(
          ownerJson.url,
          "https://example.supabase.co/storage/v1/object/sign/books/user1/files/book.pdf?token=abc",
        );
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
      }
    } finally {
      fs.rmSync(tmpCache, { recursive: true, force: true });
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("Part 3 SQL Migration applies idempotently on PostgreSQL (PGlite) with atomic version publish RPC, active constraints & storage policies", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE SCHEMA IF NOT EXISTS storage;
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid AS $$
        SELECT '00000000-0000-0000-0000-000000000001'::uuid;
      $$ LANGUAGE sql STABLE;

      CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
      INSERT INTO auth.users (id) VALUES ('00000000-0000-0000-0000-000000000001');

      CREATE ROLE authenticated;
      CREATE ROLE service_role;

      CREATE TABLE IF NOT EXISTS storage.buckets (
        id text PRIMARY KEY,
        name text NOT NULL,
        public boolean DEFAULT false,
        file_size_limit bigint,
        allowed_mime_types text[]
      );
      CREATE TABLE IF NOT EXISTS storage.objects (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        bucket_id text,
        name text
      );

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

    const mig1 = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20261130000000_pdf_flowing_text_engine.sql"),
      "utf8",
    );
    const mig2 = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20261201000000_pdf_engine_part3_backend_storage.sql"),
      "utf8",
    );

    await db.exec(mig1);
    await db.exec(mig2);
    // Re-apply mig2 to guarantee idempotency
    await db.exec(mig2);

    const bucketRes = await db.query<{ id: string; public: boolean }>(
      `SELECT id, public FROM storage.buckets WHERE id = 'pdf-artifacts'`,
    );
    assert.equal(bucketRes.rows.length, 1);
    assert.equal(bucketRes.rows[0].public, false);

    // Insert owned channel + book
    const chRes = await db.query<{ id: string }>(
      `INSERT INTO public.channels (user_id) VALUES ('00000000-0000-0000-0000-000000000001') RETURNING id`,
    );
    const bookRes = await db.query<{ id: string }>(
      `INSERT INTO public.books (channel_id, visibility) VALUES ($1, 'public') RETURNING id`,
      [chRes.rows[0].id],
    );
    const bookId = bookRes.rows[0].id;

    // Create v1 with chapter -> publish succeeds
    const v1Res = await db.query<{ id: string }>(
      `INSERT INTO public.pdf_document_versions (book_id, version, source_hash, status, is_active)
       VALUES ($1, 1, 'hash1', 'processing', false) RETURNING id`,
      [bookId],
    );
    const v1Id = v1Res.rows[0].id;
    await db.query(
      `INSERT INTO public.pdf_document_chapters (document_version_id, book_id, chapter_id, chapter_index, title)
       VALUES ($1, $2, 'ch_1', 0, 'Chapter 1')`,
      [v1Id, bookId],
    );
    await db.query(`SELECT * FROM public.publish_pdf_document_version($1, $2)`, [v1Id, bookId]);

    // Create incomplete v2 (no chapters) -> publish fails cleanly leaving v1 active!
    const v2Res = await db.query<{ id: string }>(
      `INSERT INTO public.pdf_document_versions (book_id, version, source_hash, status, is_active)
       VALUES ($1, 2, 'hash2', 'processing', false) RETURNING id`,
      [bookId],
    );
    const v2Id = v2Res.rows[0].id;
    await assert.rejects(
      () => db.query(`SELECT * FROM public.publish_pdf_document_version($1, $2)`, [v2Id, bookId]),
      /incomplete_document_version_no_chapters/,
    );

    const activeCheck = await db.query<{ id: string; version: number }>(
      `SELECT id, version FROM public.pdf_document_versions WHERE book_id = $1 AND is_active = true`,
      [bookId],
    );
    assert.equal(activeCheck.rows.length, 1);
    assert.equal(activeCheck.rows[0].id, v1Id);

    // Add chapter to v2 -> publish promotes v2 and supersedes v1 atomically
    await db.query(
      `INSERT INTO public.pdf_document_chapters (document_version_id, book_id, chapter_id, chapter_index, title)
       VALUES ($1, $2, 'ch_1', 0, 'Chapter 1')`,
      [v2Id, bookId],
    );
    await db.query(`SELECT * FROM public.publish_pdf_document_version($1, $2)`, [v2Id, bookId]);

    const afterProm = await db.query<{ id: string; version: number; status: string; is_active: boolean }>(
      `SELECT id, version, status, is_active FROM public.pdf_document_versions WHERE book_id = $1 ORDER BY version`,
      [bookId],
    );
    assert.equal(afterProm.rows[0].status, "superseded");
    assert.equal(afterProm.rows[0].is_active, false);
    assert.equal(afterProm.rows[1].status, "completed");
    assert.equal(afterProm.rows[1].is_active, true);

    // Stage constraint accepts Part 3 stages & partial unique active job index works
    await db.query(
      `INSERT INTO public.pdf_processing_jobs (book_id, source_url, source_hash, status, stage)
       VALUES ($1, 'https://example.com/a.pdf', 'hash-job', 'processing', 'validating_pdf')`,
      [bookId],
    );
    await assert.rejects(() =>
      db.query(
        `INSERT INTO public.pdf_processing_jobs (book_id, source_url, source_hash, status, stage)
         VALUES ($1, 'https://example.com/a.pdf', 'hash-job', 'queued', 'queued')`,
        [bookId],
      ),
    );
  } finally {
    await db.close();
  }
});

test("OCR language resolver rejects 'und' and invalid tags so Tesseract never fetches und.traineddata.gz", () => {
  assert.equal(resolveOcrLanguage("und"), "eng+hin");
  assert.equal(resolveOcrLanguage("UND"), "eng+hin");
  assert.equal(resolveOcrLanguage("unknown"), "eng+hin");
  assert.equal(resolveOcrLanguage(""), "eng+hin");
  assert.equal(resolveOcrLanguage("und+eng"), "eng");
  assert.equal(resolveOcrLanguage("hi"), "hin+eng");
  assert.equal(resolveOcrLanguage("en-US"), "eng");
  assert.equal(resolveOcrLanguage("not-a-real-lang"), "eng+hin");
});
