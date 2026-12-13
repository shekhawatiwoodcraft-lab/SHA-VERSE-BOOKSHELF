import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildBookshelfGridEntries } from "./gridAdInterleave";

const makeBooks = (count: number) =>
  Array.from({ length: count }, (_, idx) => ({ id: `book-${idx + 1}` }));

describe("buildBookshelfGridEntries", () => {
  it("inserts an ad slot after every 4th book when more books follow", () => {
    const entries = buildBookshelfGridEntries(makeBooks(6), {
      every: 4,
      keyPrefix: "recent-ad",
      includeAds: true,
    });

    assert.deepEqual(
      entries.map((entry) => (entry.kind === "book" ? entry.book.id : `AD:${entry.slotKey}`)),
      ["book-1", "book-2", "book-3", "book-4", "AD:recent-ad-book-4", "book-5", "book-6"],
    );
  });

  it("does not append a trailing ad slot when item count is an exact multiple", () => {
    const entries = buildBookshelfGridEntries(makeBooks(4), {
      every: 4,
      keyPrefix: "recent-ad",
      includeAds: true,
    });

    assert.equal(entries.length, 4);
    assert.ok(entries.every((entry) => entry.kind === "book"));
  });

  it("inserts multiple ad slots at 4 and 8 for 9+ books", () => {
    const entries = buildBookshelfGridEntries(makeBooks(9), {
      every: 4,
      keyPrefix: "trend-ad",
      includeAds: true,
    });

    const ads = entries.filter((entry) => entry.kind === "ad");
    assert.equal(ads.length, 2);
    assert.equal(ads[0].slotKey, "trend-ad-book-4");
    assert.equal(ads[1].slotKey, "trend-ad-book-8");
  });

  it("omits ad slots completely when includeAds is false", () => {
    const entries = buildBookshelfGridEntries(makeBooks(10), {
      every: 4,
      keyPrefix: "saved-ad",
      includeAds: false,
    });

    assert.equal(entries.length, 10);
    assert.ok(entries.every((entry) => entry.kind === "book"));
  });
});
