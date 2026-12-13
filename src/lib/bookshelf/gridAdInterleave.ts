export type BookshelfGridEntry<T extends { id: string }> =
  | { kind: "book"; book: T; key: string }
  | { kind: "ad"; afterBookId: string; slotKey: string; key: string };

export interface BuildBookshelfGridEntriesOptions {
  every?: number;
  keyPrefix?: string;
  includeAds?: boolean;
}

/**
 * Pure interleaving logic for the Bookshelf book grid.
 * Inserts a native/sponsored ad slot marker after every `every` books,
 * never trailing after the final item and respecting `includeAds`.
 */
export function buildBookshelfGridEntries<T extends { id: string }>(
  items: readonly T[],
  options: BuildBookshelfGridEntriesOptions = {},
): BookshelfGridEntry<T>[] {
  const every = Math.max(1, Math.floor(options.every ?? 4));
  const keyPrefix = options.keyPrefix ?? "ad";
  const includeAds = options.includeAds ?? true;

  const entries: BookshelfGridEntry<T>[] = [];
  for (let idx = 0; idx < items.length; idx += 1) {
    const book = items[idx];
    entries.push({
      kind: "book",
      book,
      key: book.id,
    });

    const isInterval = (idx + 1) % every === 0;
    const isLast = idx === items.length - 1;
    if (includeAds && isInterval && !isLast) {
      const slotKey = `${keyPrefix}-${book.id}`;
      entries.push({
        kind: "ad",
        afterBookId: book.id,
        slotKey,
        key: slotKey,
      });
    }
  }

  return entries;
}
