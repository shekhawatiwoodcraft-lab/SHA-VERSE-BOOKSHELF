/**
 * Offline multi-layer cache for the extracted reflowable model + reader annotations.
 *
 * Layer 1: Synchronous in-memory LRU cache (0ms hit during PDF <-> Flow switching).
 * Layer 2: IndexedDB (structured clone) so image Blobs survive without base64.
 *
 * Entries are validated against REFLOW_MODEL_VERSION, FLOW_ALGORITHM_VERSION,
 * and optional `sourceIdentity` (stable URL/version + extraction config fingerprint)
 * so updated PDFs NEVER display stale Flowing Text. Corrupted entries self-heal.
 */
import { get, set, del, keys } from "idb-keyval";
import type { Highlight, ReadingAnchor, ReflowBook } from "./types";
import { FLOW_ALGORITHM_VERSION, REFLOW_MODEL_VERSION } from "./types";

const BOOK_PREFIX = "shaverse:reflow:";
const ANCHOR_PREFIX = "shaverse:reflow-anchor:";
const HIGHLIGHT_PREFIX = "shaverse:reflow-highlights:";
const MAX_CACHED_BOOKS = 25;
const MAX_MEMORY_BOOKS = 4;

const bookKey = (bookId: string) => `${BOOK_PREFIX}${REFLOW_MODEL_VERSION}:${bookId}`;

export interface CachedEntry {
  book: ReflowBook;
  savedAt: number;
  algorithmVersion?: string;
  sourceIdentity?: string;
}

const memoryBookCache = new Map<string, CachedEntry>();

export const cacheStats = {
  memoryHits: 0,
  idbHits: 0,
  misses: 0,
  invalidations: 0,
  corruptRecoveries: 0,
};

function isValidBookShape(book: ReflowBook | undefined | null): book is ReflowBook {
  return Boolean(
    book &&
      book.version === REFLOW_MODEL_VERSION &&
      typeof book.bookId === "string" &&
      Array.isArray(book.blocks) &&
      book.blocks.length > 0 &&
      book.meta &&
      typeof book.meta.totalPages === "number" &&
      book.meta.totalPages >= 1,
  );
}

function isValidCachedEntry(
  entry: CachedEntry | undefined | null,
  expectedSourceIdentity?: string,
): entry is CachedEntry {
  if (!entry || !isValidBookShape(entry.book)) return false;
  if (entry.algorithmVersion && entry.algorithmVersion !== FLOW_ALGORITHM_VERSION) {
    return false;
  }
  if (
    expectedSourceIdentity &&
    entry.sourceIdentity &&
    entry.sourceIdentity !== expectedSourceIdentity
  ) {
    return false;
  }
  return true;
}

function touchMemoryCache(bookId: string, entry: CachedEntry): void {
  if (!isValidBookShape(entry.book)) return;
  if (memoryBookCache.has(bookId)) {
    memoryBookCache.delete(bookId);
  }
  memoryBookCache.set(bookId, entry);
  while (memoryBookCache.size > MAX_MEMORY_BOOKS) {
    const oldestKey = memoryBookCache.keys().next().value;
    if (oldestKey === undefined) break;
    memoryBookCache.delete(oldestKey);
  }
}

/**
 * Synchronous 0ms lookup from the in-memory LRU cache so switching between
 * Original PDF / Book Details / Flow Mode renders instantly without spinner flash.
 */
export function peekCachedBook(
  bookId: string,
  expectedSourceIdentity?: string,
): ReflowBook | null {
  const hit = memoryBookCache.get(bookId);
  if (!hit) return null;
  if (!isValidCachedEntry(hit, expectedSourceIdentity)) {
    cacheStats.invalidations += 1;
    memoryBookCache.delete(bookId);
    return null;
  }
  cacheStats.memoryHits += 1;
  touchMemoryCache(bookId, hit);
  return hit.book;
}

export async function loadCachedBook(
  bookId: string,
  expectedSourceIdentity?: string,
): Promise<ReflowBook | null> {
  const memHit = peekCachedBook(bookId, expectedSourceIdentity);
  if (memHit) return memHit;

  const key = bookKey(bookId);
  try {
    const entry = await get<CachedEntry>(key);
    if (!entry) {
      cacheStats.misses += 1;
      return null;
    }
    if (!isValidBookShape(entry.book)) {
      cacheStats.corruptRecoveries += 1;
      void del(key).catch(() => {});
      return null;
    }
    if (!isValidCachedEntry(entry, expectedSourceIdentity)) {
      cacheStats.invalidations += 1;
      return null;
    }
    cacheStats.idbHits += 1;
    touchMemoryCache(bookId, entry);
    return entry.book;
  } catch {
    cacheStats.misses += 1;
    return null;
  }
}

export async function saveCachedBook(
  book: ReflowBook,
  sourceIdentity?: string,
): Promise<void> {
  if (!isValidBookShape(book)) return;
  const entry: CachedEntry = {
    book,
    savedAt: Date.now(),
    algorithmVersion: FLOW_ALGORITHM_VERSION,
    ...(sourceIdentity ? { sourceIdentity } : {}),
  };
  touchMemoryCache(book.bookId, entry);
  try {
    await set(bookKey(book.bookId), entry);
    await trimCache();
  } catch {
    /* storage full / private mode — cache is a nice-to-have */
  }
}

export async function clearCachedBook(bookId: string): Promise<void> {
  memoryBookCache.delete(bookId);
  try {
    await del(bookKey(bookId));
  } catch {
    /* ignore */
  }
}

export function getCacheStats() {
  return {
    ...cacheStats,
    memorySize: memoryBookCache.size,
    maxMemoryBooks: MAX_MEMORY_BOOKS,
    maxCachedBooks: MAX_CACHED_BOOKS,
  };
}

async function trimCache() {
  try {
    const allKeys = (await keys()) as string[];
    const bookKeys = allKeys.filter((k) => typeof k === "string" && k.startsWith(BOOK_PREFIX));
    if (bookKeys.length <= MAX_CACHED_BOOKS) return;

    const entries = await Promise.all(
      bookKeys.map(async (k) => ({ key: k, savedAt: (await get<CachedEntry>(k))?.savedAt ?? 0 }))
    );
    entries
      .sort((a, b) => a.savedAt - b.savedAt)
      .slice(0, entries.length - MAX_CACHED_BOOKS)
      .forEach((entry) => void del(entry.key));
  } catch {
    /* ignore */
  }
}

/* ---------------------------------- position --------------------------------- */

export async function loadAnchor(bookId: string): Promise<ReadingAnchor | null> {
  try {
    return (await get<ReadingAnchor>(`${ANCHOR_PREFIX}${bookId}`)) ?? null;
  } catch {
    return null;
  }
}

export async function saveAnchor(bookId: string, anchor: ReadingAnchor): Promise<void> {
  try {
    await set(`${ANCHOR_PREFIX}${bookId}`, anchor);
  } catch {
    /* ignore */
  }
}

/* --------------------------------- highlights -------------------------------- */

export async function loadHighlights(bookId: string): Promise<Highlight[]> {
  try {
    return (await get<Highlight[]>(`${HIGHLIGHT_PREFIX}${bookId}`)) ?? [];
  } catch {
    return [];
  }
}

export async function saveHighlights(bookId: string, highlights: Highlight[]): Promise<void> {
  try {
    await set(`${HIGHLIGHT_PREFIX}${bookId}`, highlights);
  } catch {
    /* ignore */
  }
}
