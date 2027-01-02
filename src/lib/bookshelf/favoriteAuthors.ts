import {
  DISCOVER_BOOKS_PAGE_SIZE,
  TRENDING_BOOKS_LIMIT,
  computePaginationState,
  filterAuthors,
  sortAuthorsByPopularity,
} from "./trending";

export const FAVORITE_AUTHORS_STORAGE_PREFIX = "shaverse:favorite-authors:";

export function getFavoriteAuthorsStorageKey(userId: string): string {
  return `${FAVORITE_AUTHORS_STORAGE_PREFIX}${userId}`;
}

export function toggleFavoriteId(currentIds: readonly string[], channelId: string): {
  nextIds: string[];
  added: boolean;
} {
  const normalized = channelId.trim();
  if (!normalized) {
    return { nextIds: [...currentIds], added: false };
  }
  const set = new Set(currentIds);
  if (set.has(normalized)) {
    set.delete(normalized);
    return { nextIds: Array.from(set), added: false };
  }
  return { nextIds: [normalized, ...Array.from(set)], added: true };
}

export function parseStoredFavoriteIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const unique = new Set<string>();
    for (const item of parsed) {
      if (typeof item === "string" && item.trim()) {
        unique.add(item.trim());
      }
    }
    return Array.from(unique);
  } catch {
    return [];
  }
}

export {
  DISCOVER_BOOKS_PAGE_SIZE,
  TRENDING_BOOKS_LIMIT,
  computePaginationState,
  filterAuthors,
  sortAuthorsByPopularity,
};
