import test from "node:test";
import assert from "node:assert/strict";
import {
  DISCOVER_BOOKS_PAGE_SIZE,
  TRENDING_BOOKS_LIMIT,
  computePaginationState,
  filterAuthors,
  sortAuthorsByPopularity,
  sortDiscoverBooks,
  rankTrendingBooks,
} from "./trending";
import {
  getFavoriteAuthorsStorageKey,
  parseStoredFavoriteIds,
  toggleFavoriteId,
} from "./favoriteAuthors";

test("Discover pagination enforces 10 books per page across 50 books", () => {
  assert.equal(DISCOVER_BOOKS_PAGE_SIZE, 10);

  const page1 = computePaginationState({
    page: 0,
    itemsCount: 10,
    pageSize: DISCOVER_BOOKS_PAGE_SIZE,
    totalCount: 50,
  });
  assert.equal(page1.currentPage, 1);
  assert.equal(page1.totalPages, 5);
  assert.equal(page1.hasPrevious, false);
  assert.equal(page1.hasNext, true);
  assert.equal(page1.label, "Page (1)");
  assert.equal(page1.shouldRender, true);

  const page3 = computePaginationState({
    page: 2,
    itemsCount: 10,
    pageSize: DISCOVER_BOOKS_PAGE_SIZE,
    totalCount: 50,
  });
  assert.equal(page3.hasPrevious, true);
  assert.equal(page3.hasNext, true);
  assert.equal(page3.label, "Page (3)");

  const page5 = computePaginationState({
    page: 4,
    itemsCount: 10,
    pageSize: DISCOVER_BOOKS_PAGE_SIZE,
    totalCount: 50,
  });
  assert.equal(page5.hasPrevious, true);
  assert.equal(page5.hasNext, false);
  assert.equal(page5.label, "Page (5)");
});

test("Pagination handles exact multiples, fallback without totalCount, and empty state", () => {
  const exactTen = computePaginationState({
    page: 0,
    itemsCount: 10,
    pageSize: 10,
    totalCount: 10,
  });
  assert.equal(exactTen.hasNext, false);

  const unknownTotalFull = computePaginationState({
    page: 0,
    itemsCount: 10,
    pageSize: 10,
    totalCount: null,
  });
  assert.equal(unknownTotalFull.hasNext, true);

  const unknownTotalPartial = computePaginationState({
    page: 1,
    itemsCount: 4,
    pageSize: 10,
    totalCount: null,
  });
  assert.equal(unknownTotalPartial.hasPrevious, true);
  assert.equal(unknownTotalPartial.hasNext, false);

  const emptyFirstPage = computePaginationState({
    page: 0,
    itemsCount: 0,
    pageSize: 10,
    totalCount: 0,
  });
  assert.equal(emptyFirstPage.shouldRender, false);
});

test("Discover sorting puts newest uploads first and Trending cap is strictly 10", () => {
  assert.equal(TRENDING_BOOKS_LIMIT, 10);

  const fiftyBooks = Array.from({ length: 50 }, (_, idx) => ({
    id: `book-${String(idx + 1).padStart(2, "0")}`,
    created_at: new Date(Date.UTC(2026, 0, idx + 1)).toISOString(),
    views_count: idx * 10,
    likes_count: idx * 3,
  }));

  const sortedRecent = sortDiscoverBooks(fiftyBooks);
  assert.equal(sortedRecent[0].id, "book-50");
  assert.equal(sortedRecent.slice(0, DISCOVER_BOOKS_PAGE_SIZE).length, 10);
  assert.equal(sortedRecent.slice(10, 20)[0].id, "book-40");

  const topTrending = rankTrendingBooks(fiftyBooks).slice(0, TRENDING_BOOKS_LIMIT);
  assert.equal(topTrending.length, 10);
  assert.equal(topTrending[0].id, "book-50");
  assert.equal(topTrending[9].id, "book-41");
});

test("Popular authors sorts ALL authors by subscribers DESC with stable tie-breakers", () => {
  const authors = [
    { id: "a3", name: "Zara", subscribers_count: 10, created_at: "2026-01-01T00:00:00Z" },
    { id: "a1", name: "Aarav", subscribers_count: 500, created_at: "2025-06-01T00:00:00Z" },
    { id: "a2", name: "Meera", subscribers_count: 120, created_at: "2026-02-01T00:00:00Z" },
    { id: "a4", name: "Anaya", subscribers_count: 10, created_at: "2026-01-01T00:00:00Z" },
    { id: "a5", name: "Kabir", subscribers_count: 0, created_at: "2026-03-01T00:00:00Z" },
  ];

  const sorted = sortAuthorsByPopularity(authors);
  assert.equal(sorted.length, 5);
  assert.deepEqual(
    sorted.map((a) => a.id),
    ["a1", "a2", "a4", "a3", "a5"],
  );
});

test("Author filter supports search query and favorites-only mode", () => {
  const authors = [
    { id: "c1", name: "History Hub", description: "World history books", subscribers_count: 30 },
    { id: "c2", name: "Poetry Corner", description: "Hindi and Urdu poems", subscribers_count: 50 },
    { id: "c3", name: "Science Lab", description: "Physics & history of science", subscribers_count: 10 },
  ];

  const bySearch = filterAuthors(authors, { search: "history" });
  assert.deepEqual(bySearch.map((a) => a.id), ["c1", "c3"]);

  const byFavorites = filterAuthors(authors, {
    favoritesOnly: true,
    favoriteIds: new Set(["c2"]),
  });
  assert.deepEqual(byFavorites.map((a) => a.id), ["c2"]);

  const combined = filterAuthors(authors, {
    search: "poetry",
    favoritesOnly: true,
    favoriteIds: ["c2"],
  });
  assert.deepEqual(combined.map((a) => a.id), ["c2"]);
});

test("Favorite authors helpers isolate per-user storage keys and toggle cleanly", () => {
  const keyA = getFavoriteAuthorsStorageKey("user-a");
  const keyB = getFavoriteAuthorsStorageKey("user-b");
  assert.notEqual(keyA, keyB);

  const first = toggleFavoriteId([], "ch-1");
  assert.equal(first.added, true);
  assert.deepEqual(first.nextIds, ["ch-1"]);

  const second = toggleFavoriteId(first.nextIds, "ch-2");
  assert.equal(second.added, true);
  assert.deepEqual(second.nextIds, ["ch-2", "ch-1"]);

  const removed = toggleFavoriteId(second.nextIds, "ch-1");
  assert.equal(removed.added, false);
  assert.deepEqual(removed.nextIds, ["ch-2"]);

  assert.deepEqual(parseStoredFavoriteIds(JSON.stringify(["ch-1", "ch-1", "", "ch-2"])), ["ch-1", "ch-2"]);
  assert.deepEqual(parseStoredFavoriteIds("not-json"), []);
});

test("Trending includes high-likes books with lower views in strict descending order", () => {
  const candidates = [
    { id: "b-low", views_count: 5, likes_count: 1, created_at: "2026-01-01T00:00:00Z" },
    { id: "b-likes", views_count: 20, likes_count: 300, created_at: "2026-01-02T00:00:00Z" },
    { id: "b-views", views_count: 400, likes_count: 10, created_at: "2026-01-03T00:00:00Z" },
    { id: "b-mid", views_count: 100, likes_count: 40, created_at: "2026-01-04T00:00:00Z" },
  ];

  const ranked = rankTrendingBooks(candidates).slice(0, TRENDING_BOOKS_LIMIT);
  // Scores: b-likes = 620, b-views = 420, b-mid = 180, b-low = 7
  assert.deepEqual(
    ranked.map((b) => b.id),
    ["b-likes", "b-views", "b-mid", "b-low"],
  );
});

test("Popular authors re-sorts immediately into descending order when subscriber counts update", () => {
  const initial = [
    { id: "a1", name: "Alpha", subscribers_count: 50, created_at: "2026-01-01T00:00:00Z" },
    { id: "a2", name: "Beta", subscribers_count: 20, created_at: "2026-01-02T00:00:00Z" },
    { id: "a3", name: "Gamma", subscribers_count: 5, created_at: "2026-01-03T00:00:00Z" },
  ];
  assert.deepEqual(
    sortAuthorsByPopularity(initial).map((a) => a.id),
    ["a1", "a2", "a3"],
  );

  // Live update boosts Gamma to top and Beta above Alpha
  const updated = initial.map((a) => {
    if (a.id === "a3") return { ...a, subscribers_count: 120 };
    if (a.id === "a2") return { ...a, subscribers_count: 75 };
    return a;
  });
  assert.deepEqual(
    sortAuthorsByPopularity(updated).map((a) => a.id),
    ["a3", "a2", "a1"],
  );
});

