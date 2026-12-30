import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

import {
  normalizePdfSourceIdentity,
  buildPdfCacheIdentity,
  buildRenderedCanvasKey,
  shouldReuseCachedPageCanvas,
  touchLruEntry,
  resolveNearestBlockIndexForPage,
  PdfSessionRegistry,
  type SharedPdfProxyLike,
} from "./pdfSession";
import {
  peekCachedBook,
  loadCachedBook,
  saveCachedBook,
  clearCachedBook,
  getCacheStats,
} from "./cache";
import { FLOW_ALGORITHM_VERSION, REFLOW_MODEL_VERSION, type Block, type ReflowBook } from "./types";

function makeFakePdf(numPages = 12) {
  let destroyCalls = 0;
  const pdf: SharedPdfProxyLike = {
    numPages,
    destroy: () => {
      destroyCalls += 1;
    },
  };
  return {
    pdf,
    getDestroyCalls: () => destroyCalls,
  };
}

function makeFakeReflowBook(bookId: string, totalPages = 5): ReflowBook {
  const blocks: Block[] = Array.from({ length: totalPages }, (_, i) => ({
    id: `b-${i + 1}`,
    type: "paragraph",
    text: `Page ${i + 1} sample content for cache verification.`,
    page: i + 1,
    confidence: 1,
  })) as Block[];
  return {
    version: REFLOW_MODEL_VERSION,
    bookId,
    meta: {
      title: `Book ${bookId}`,
      totalPages,
      extractedAt: Date.now(),
      direction: "ltr",
      language: "en",
    } as ReflowBook["meta"],
    blocks,
    toc: [],
  } as ReflowBook;
}

test("normalizePdfSourceIdentity strips volatile signed tokens while preserving path and version params", () => {
  const signedA =
    "https://cdn.example.com/storage/books/u1/novel.pdf?v=3&token=abc123&expires=9999&X-Amz-Signature=deadbeef";
  const signedB =
    "https://cdn.example.com/storage/books/u1/novel.pdf?token=xyz999&X-Amz-Date=20261230&v=3&sig=zzz";
  const updatedVersion =
    "https://cdn.example.com/storage/books/u1/novel.pdf?v=4&token=xyz999";

  assert.equal(normalizePdfSourceIdentity(signedA), normalizePdfSourceIdentity(signedB));
  assert.notEqual(normalizePdfSourceIdentity(signedA), normalizePdfSourceIdentity(updatedVersion));
  assert.equal(
    normalizePdfSourceIdentity("blob:https://app.local/550e8400"),
    "blob:https://app.local/550e8400",
  );
  assert.equal(normalizePdfSourceIdentity(""), "");
  assert.equal(normalizePdfSourceIdentity(null), "");
});

test("buildPdfCacheIdentity stays stable across token refresh and invalidates on any real change", () => {
  const base = buildPdfCacheIdentity({
    bookId: "book-1",
    url: "https://cdn.example.com/a.pdf?updated_at=2026-01-01&token=t1",
    ocr: false,
    ocrLanguage: "auto",
  });
  const refreshedToken = buildPdfCacheIdentity({
    bookId: "book-1",
    url: "https://cdn.example.com/a.pdf?updated_at=2026-01-01&token=t2&expires=123",
    ocr: false,
    ocrLanguage: "auto",
  });
  const differentVersion = buildPdfCacheIdentity({
    bookId: "book-1",
    url: "https://cdn.example.com/a.pdf?updated_at=2026-02-01&token=t2",
    ocr: false,
    ocrLanguage: "auto",
  });
  const differentAlgo = buildPdfCacheIdentity({
    bookId: "book-1",
    url: "https://cdn.example.com/a.pdf?updated_at=2026-01-01&token=t2",
    algorithmVersion: `${FLOW_ALGORITHM_VERSION}-next`,
    ocr: false,
    ocrLanguage: "auto",
  });
  const differentModel = buildPdfCacheIdentity({
    bookId: "book-1",
    url: "https://cdn.example.com/a.pdf?updated_at=2026-01-01&token=t2",
    modelVersion: REFLOW_MODEL_VERSION + 1,
    ocr: false,
    ocrLanguage: "auto",
  });
  const differentOcr = buildPdfCacheIdentity({
    bookId: "book-1",
    url: "https://cdn.example.com/a.pdf?updated_at=2026-01-01&token=t2",
    ocr: true,
    ocrLanguage: "hin",
  });

  assert.equal(base, refreshedToken);
  assert.notEqual(base, differentVersion);
  assert.notEqual(base, differentAlgo);
  assert.notEqual(base, differentModel);
  assert.notEqual(base, differentOcr);
});

test("buildRenderedCanvasKey and shouldReuseCachedPageCanvas enforce exact dimensions, fitMode, and rounded scale", () => {
  const key = buildRenderedCanvasKey({
    page: 4,
    pixelWidth: 900,
    pixelHeight: 1200,
    fitMode: "page",
    scale: 1.004,
  });
  assert.equal(key, "4|900x1200|page|1");

  const entry = {
    key,
    page: 4,
    pixelWidth: 900,
    pixelHeight: 1200,
    fitMode: "page" as const,
    scale: 1.004,
    canvas: { id: "c4" },
    edgeColors: { top: "#fff", bottom: "#fff", left: "#fff", right: "#fff" },
    createdAt: Date.now(),
  };

  assert.equal(
    shouldReuseCachedPageCanvas(entry, {
      page: 4,
      pixelWidth: 900,
      pixelHeight: 1200,
      fitMode: "page",
      scale: 1.0,
    }),
    true,
  );
  assert.equal(
    shouldReuseCachedPageCanvas(entry, {
      page: 4,
      pixelWidth: 900,
      pixelHeight: 1200,
      fitMode: "width",
      scale: 1.0,
    }),
    false,
  );
  assert.equal(
    shouldReuseCachedPageCanvas(entry, {
      page: 5,
      pixelWidth: 900,
      pixelHeight: 1200,
      fitMode: "page",
      scale: 1.0,
    }),
    false,
  );
  assert.equal(shouldReuseCachedPageCanvas(undefined, { page: 4, pixelWidth: 900, pixelHeight: 1200, fitMode: "page", scale: 1 }), false);
});

test("touchLruEntry promotes accessed keys and invokes onEvict for least-recently-used entry", () => {
  const evicted: string[] = [];
  const map = new Map<string, number>();
  touchLruEntry(map, "a", 1, 2, (k) => evicted.push(k));
  touchLruEntry(map, "b", 2, 2, (k) => evicted.push(k));
  // Touch "a" so "b" becomes LRU
  touchLruEntry(map, "a", 10, 2, (k) => evicted.push(k));
  touchLruEntry(map, "c", 3, 2, (k) => evicted.push(k));

  assert.deepEqual(evicted, ["b"]);
  assert.deepEqual(Array.from(map.keys()), ["a", "c"]);
  assert.equal(map.get("a"), 10);
});

test("PdfSessionRegistry reuses warm sessions, deduplicates concurrent loads, and respects ref-counts", async () => {
  const fakeDocs: Array<ReturnType<typeof makeFakePdf>> = [];
  const registry = new PdfSessionRegistry<SharedPdfProxyLike, { label: string }>({
    maxIdleSessions: 2,
    maxRenderedPagesPerSession: 3,
    destroyDelayMs: 0,
    loadDocument: async () => {
      await new Promise((r) => setTimeout(r, 15));
      const doc = makeFakePdf(20);
      fakeDocs.push(doc);
      return doc.pdf;
    },
  });

  // Two concurrent acquires (simulating PDFViewer + Flow extract starting together)
  const [a1, a2] = await Promise.all([
    registry.acquire({
      bookId: "b1",
      url: "https://cdn.example.com/b1.pdf?token=aaa",
    }),
    registry.acquire({
      bookId: "b1",
      url: "https://cdn.example.com/b1.pdf?token=bbb",
    }),
  ]);

  assert.equal(registry.stats.loadsStarted, 1);
  assert.equal(registry.stats.inFlightDedupeHits, 1);
  assert.equal(a1.session.pdf, a2.session.pdf);
  assert.equal(a1.session.refCount, 2);

  // Release first handle — session must remain alive while refCount > 0
  a1.release();
  a1.release(); // idempotent release must not double-decrement
  assert.equal(a1.session.refCount, 1);
  assert.equal(fakeDocs[0].getDestroyCalls(), 0);

  // Warm reuse after switching modes back
  const a3 = await registry.acquire({
    bookId: "b1",
    url: "https://cdn.example.com/b1.pdf?token=ccc",
  });
  assert.equal(a3.reused, true);
  assert.equal(registry.stats.sessionHits, 1);
  assert.equal(a3.session.refCount, 2);

  a2.release();
  a3.release();
  assert.equal(a3.session.refCount, 0);
  // maxIdleSessions=2 keeps it warm
  assert.equal(fakeDocs[0].getDestroyCalls(), 0);
  assert.equal(registry.getActiveCount(), 1);

  registry.disposeAll();
  assert.equal(fakeDocs[0].getDestroyCalls(), 1);
  assert.equal(registry.getActiveCount(), 0);
});

test("PdfSessionRegistry evicts idle sessions beyond maxIdleSessions and invalidates stale URL versions", async () => {
  const docsByUrl = new Map<string, ReturnType<typeof makeFakePdf>>();
  const registry = new PdfSessionRegistry<SharedPdfProxyLike, { label: string }>({
    maxIdleSessions: 2,
    maxRenderedPagesPerSession: 2,
    destroyDelayMs: 0,
    loadDocument: async (url) => {
      const doc = makeFakePdf(10);
      docsByUrl.set(url, doc);
      return doc.pdf;
    },
  });

  const s1 = await registry.acquire({ bookId: "k1", url: "https://cdn.example.com/1.pdf?v=1" });
  s1.release();
  await new Promise((r) => setTimeout(r, 5));

  const s2 = await registry.acquire({ bookId: "k2", url: "https://cdn.example.com/2.pdf?v=1" });
  s2.release();
  await new Promise((r) => setTimeout(r, 5));

  const s3 = await registry.acquire({ bookId: "k3", url: "https://cdn.example.com/3.pdf?v=1" });
  s3.release();

  // k1 should have been evicted because maxIdleSessions = 2
  assert.equal(docsByUrl.get("https://cdn.example.com/1.pdf?v=1")?.getDestroyCalls(), 1);
  assert.equal(docsByUrl.get("https://cdn.example.com/2.pdf?v=1")?.getDestroyCalls(), 0);
  assert.equal(docsByUrl.get("https://cdn.example.com/3.pdf?v=1")?.getDestroyCalls(), 0);

  // Invalidating k2 with a new keepUrl destroys old k2 v=1 session immediately
  registry.invalidateBook("k2", "https://cdn.example.com/2.pdf?v=2");
  assert.equal(docsByUrl.get("https://cdn.example.com/2.pdf?v=1")?.getDestroyCalls(), 1);
  assert.equal(registry.getActiveCount(), 1);

  registry.disposeAll();
});

test("PdfSessionRegistry rendered-page canvas LRU evicts oldest page and triggers onCanvasEvict", async () => {
  const evictedLabels: string[] = [];
  const registry = new PdfSessionRegistry<SharedPdfProxyLike, { label: string }>({
    maxIdleSessions: 2,
    maxRenderedPagesPerSession: 2,
    destroyDelayMs: 0,
    onCanvasEvict: (entry) => evictedLabels.push((entry.canvas as { label: string }).label),
    loadDocument: async () => makeFakePdf(5).pdf,
  });

  const acq = await registry.acquire({ bookId: "c1", url: "https://cdn.example.com/c1.pdf" });
  const makeEntry = (page: number) => ({
    key: buildRenderedCanvasKey({ page, pixelWidth: 600, pixelHeight: 800, fitMode: "page", scale: 1 }),
    page,
    pixelWidth: 600,
    pixelHeight: 800,
    fitMode: "page" as const,
    scale: 1,
    canvas: { label: `p${page}` },
    edgeColors: { top: "#fff", bottom: "#fff", left: "#fff", right: "#fff" },
    createdAt: Date.now(),
  });

  registry.saveRenderedPage(acq.session, makeEntry(1));
  registry.saveRenderedPage(acq.session, makeEntry(2));
  // Touch page 1 so page 2 becomes LRU
  const hit1 = registry.getRenderedPage(acq.session, {
    page: 1,
    pixelWidth: 600,
    pixelHeight: 800,
    fitMode: "page",
    scale: 1,
  });
  assert.equal(hit1?.canvas.label, "p1");

  registry.saveRenderedPage(acq.session, makeEntry(3));
  assert.deepEqual(evictedLabels, ["p2"]);
  assert.equal(
    registry.getRenderedPage(acq.session, { page: 2, pixelWidth: 600, pixelHeight: 800, fitMode: "page", scale: 1 }),
    null,
  );

  acq.release();
  registry.disposeAll();
  assert.deepEqual(evictedLabels, ["p2", "p1", "p3"]);
});

test("resolveNearestBlockIndexForPage matches exact, preceding, following, and empty cases", () => {
  const blocks: Array<Pick<Block, "page" | "type">> = [
    { page: 2, type: "paragraph" },
    { page: 2, type: "paragraph" },
    { page: 5, type: "paragraph" },
    { page: 9, type: "paragraph" },
  ];
  const pageStartIndex = new Map<number, number>([
    [2, 0],
    [5, 2],
    [9, 3],
  ]);

  assert.equal(resolveNearestBlockIndexForPage(blocks, pageStartIndex, 5), 2);
  assert.equal(resolveNearestBlockIndexForPage(blocks, pageStartIndex, 7), 2); // preceding page 5
  assert.equal(resolveNearestBlockIndexForPage(blocks, pageStartIndex, 1), 0); // following page 2
  assert.equal(resolveNearestBlockIndexForPage([], new Map(), 1), -1);
  assert.equal(resolveNearestBlockIndexForPage(blocks, pageStartIndex, 0), -1);
});

test("cache.ts memory LRU serves instant hits, respects sourceIdentity invalidation, and caps at 4 entries", async () => {
  const idA = buildPdfCacheIdentity({ bookId: "mem-a", url: "https://cdn.example.com/a.pdf?v=1" });
  const idANew = buildPdfCacheIdentity({ bookId: "mem-a", url: "https://cdn.example.com/a.pdf?v=2" });

  await saveCachedBook(makeFakeReflowBook("mem-a"), idA);
  assert.ok(peekCachedBook("mem-a", idA));
  assert.equal(peekCachedBook("mem-a", idANew), null); // invalidated by changed sourceIdentity

  // Re-save mem-a then add 4 more books to verify maxMemoryBooks = 4 eviction
  await saveCachedBook(makeFakeReflowBook("mem-a"), idA);
  await saveCachedBook(makeFakeReflowBook("mem-b"));
  await saveCachedBook(makeFakeReflowBook("mem-c"));
  await saveCachedBook(makeFakeReflowBook("mem-d"));
  await saveCachedBook(makeFakeReflowBook("mem-e"));

  assert.equal(peekCachedBook("mem-a", idA), null);
  assert.ok(peekCachedBook("mem-e"));

  const stats = getCacheStats();
  assert.equal(stats.memorySize, 4);
  assert.ok(stats.memoryHits >= 2);
  assert.ok(stats.invalidations >= 1);

  const loaded = await loadCachedBook("mem-e");
  assert.equal(loaded?.bookId, "mem-e");

  for (const id of ["mem-a", "mem-b", "mem-c", "mem-d", "mem-e"]) {
    await clearCachedBook(id);
  }
});

test("micro-benchmark: warm session hit + memory cache hit + position sync vs cold simulated load", async () => {
  const registry = new PdfSessionRegistry<SharedPdfProxyLike, { id: number }>({
    maxIdleSessions: 2,
    destroyDelayMs: 0,
    loadDocument: async () => {
      await new Promise((r) => setTimeout(r, 25)); // simulated cold PDF fetch + xref parse
      return makeFakePdf(50).pdf;
    },
  });

  const tColdStart = performance.now();
  const cold = await registry.acquire({
    bookId: "bench-1",
    url: "https://cdn.example.com/bench.pdf?v=1&token=one",
  });
  const coldSessionMs = performance.now() - tColdStart;

  const tWarmStart = performance.now();
  const warm = await registry.acquire({
    bookId: "bench-1",
    url: "https://cdn.example.com/bench.pdf?v=1&token=two",
  });
  const warmSessionMs = performance.now() - tWarmStart;

  assert.equal(warm.reused, true);
  assert.ok(warmSessionMs < coldSessionMs);

  const benchBook = makeFakeReflowBook("bench-1", 50);
  const benchIdentity = buildPdfCacheIdentity({
    bookId: "bench-1",
    url: "https://cdn.example.com/bench.pdf?v=1&token=one",
  });
  await saveCachedBook(benchBook, benchIdentity);

  const tCacheStart = performance.now();
  for (let i = 0; i < 1000; i++) {
    peekCachedBook("bench-1", benchIdentity);
  }
  const avgMemoryHitMs = (performance.now() - tCacheStart) / 1000;

  const pageStartIndex = new Map<number, number>();
  benchBook.blocks.forEach((b, idx) => {
    if (!pageStartIndex.has(b.page)) pageStartIndex.set(b.page, idx);
  });
  const tSyncStart = performance.now();
  for (let p = 1; p <= 50; p++) {
    resolveNearestBlockIndexForPage(benchBook.blocks, pageStartIndex, p);
  }
  const totalSync50PagesMs = performance.now() - tSyncStart;

  console.log(
    `[BENCH] coldSession=${coldSessionMs.toFixed(2)}ms warmSession=${warmSessionMs.toFixed(3)}ms avgMemoryCacheHit=${avgMemoryHitMs.toFixed(5)}ms sync50Pages=${totalSync50PagesMs.toFixed(3)}ms`,
  );

  cold.release();
  warm.release();
  registry.disposeAll();
  await clearCachedBook("bench-1");
});
