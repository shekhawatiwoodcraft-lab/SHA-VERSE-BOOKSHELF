import test from "node:test";
import assert from "node:assert/strict";
import {
  clearCachedBook,
  peekCachedBook,
  saveCachedBook,
} from "./cache";
import {
  countDirectionalChars,
  inferDocumentDirection,
  resolveDirectionFromCounts,
} from "./layoutEngine";
import { shouldYieldToUi } from "./extractHeuristics";
import { REFLOW_MODEL_VERSION, type ReflowBook } from "./types";

function makeDummyBook(bookId: string, text = "Hello world"): ReflowBook {
  return {
    version: REFLOW_MODEL_VERSION,
    bookId,
    meta: {
      title: `Book ${bookId}`,
      totalPages: 10,
      scanned: false,
      dir: "ltr",
    },
    blocks: [
      { id: "b1", page: 1, type: "paragraph", text },
      { id: "b2", page: 1, type: "pagebreak" },
    ],
    chapters: [],
  };
}

test("peekCachedBook provides synchronous 0ms memory hits with LRU eviction and clear", async () => {
  await saveCachedBook(makeDummyBook("speed-a"));
  await saveCachedBook(makeDummyBook("speed-b"));
  await saveCachedBook(makeDummyBook("speed-c"));
  await saveCachedBook(makeDummyBook("speed-d"));

  // Touch speed-a so speed-b becomes the oldest entry
  assert.equal(peekCachedBook("speed-a")?.bookId, "speed-a");

  await saveCachedBook(makeDummyBook("speed-e"));

  assert.equal(peekCachedBook("speed-b"), null, "oldest entry should be evicted from memory LRU");
  assert.equal(peekCachedBook("speed-a")?.bookId, "speed-a");
  assert.equal(peekCachedBook("speed-e")?.bookId, "speed-e");

  await clearCachedBook("speed-a");
  assert.equal(peekCachedBook("speed-a"), null);

  // Clean up test keys from memory cache
  await Promise.all([
    clearCachedBook("speed-c"),
    clearCachedBook("speed-d"),
    clearCachedBook("speed-e"),
  ]);
});

test("incremental directional counting matches inferDocumentDirection identically across mixed pages", () => {
  const pages = [
    [{ type: "paragraph", text: "Chapter 1: Introduction to classical literature and science." }],
    [{ type: "paragraph", text: "यह एक हिन्दी पुस्तक का उदाहरण है जिसमें सही मात्राएँ हैं।" }],
    [{ type: "paragraph", text: "یہ اردو زبان کا ایک مختصر اقتباس ہے۔" }],
    [{ type: "pagebreak" }],
    [{ type: "paragraph", text: "هذه فقرة عربية طويلة لقياس اتجاه النص بدقة كاملة في الكتاب." }],
    [{ type: "paragraph", text: "यह किताब मुख्य रूप से हिन्दी और English दोनों में है।" }],
  ];

  const allSoFar: Array<{ type: string; text?: string }> = [];
  let rtl = 0;
  let ltr = 0;

  for (const pageBlocks of pages) {
    allSoFar.push(...pageBlocks);
    const counts = countDirectionalChars(pageBlocks);
    rtl += counts.rtlChars;
    ltr += counts.ltrChars;
    assert.equal(
      resolveDirectionFromCounts(rtl, ltr),
      inferDocumentDirection(allSoFar),
      "incremental direction must match full-document direction after every page",
    );
  }
});

test("incremental directional counting stays fast on a 400-page book", () => {
  const rtlSample = "یہ ایک لمبا اردو پیراگراف ہے جس میں بہت سے الفاظ اور جملے شامل ہیں۔ ".repeat(6);
  const started = performance.now();
  let rtl = 0;
  let ltr = 0;

  for (let p = 0; p < 400; p++) {
    const pageBlocks = [{ type: "paragraph", text: rtlSample }];
    const counts = countDirectionalChars(pageBlocks);
    rtl += counts.rtlChars;
    ltr += counts.ltrChars;
    const dir = resolveDirectionFromCounts(rtl, ltr);
    assert.equal(dir, "rtl");
  }

  const elapsed = performance.now() - started;
  assert.ok(elapsed < 100, `expected 400-page incremental direction check < 100ms, got ${elapsed.toFixed(1)}ms`);
});

test("shouldYieldToUi yields on page 1 and respects time budget on subsequent pages", () => {
  assert.equal(shouldYieldToUi(1, 0), true);
  assert.equal(shouldYieldToUi(2, 5), false);
  assert.equal(shouldYieldToUi(15, 23.9), false);
  assert.equal(shouldYieldToUi(15, 24), true);
  assert.equal(shouldYieldToUi(120, 40), true);
});
