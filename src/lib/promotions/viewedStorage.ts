import { isStatusActive } from "./statusDuration";

const VIEWED_STORAGE_PREFIX = "sv_viewed_statuses_v2:";
const MAX_PERSISTED_ENTRIES_PER_IDENTITY = 200;

export interface PersistedViewedEntry {
  expiresAt?: string;
  viewedAt: number;
  synced: boolean;
}

export type PersistedViewedMap = Record<string, PersistedViewedEntry>;

export function getStatusIdentityKey(userId?: string | null): string {
  const trimmed = typeof userId === "string" ? userId.trim() : "";
  return trimmed ? `user:${trimmed}` : "anon";
}

function getStorageKey(identityKey: string): string {
  return `${VIEWED_STORAGE_PREFIX}${identityKey}`;
}

function pruneExpiredEntries(
  rawMap: PersistedViewedMap,
  nowMs = Date.now(),
): { map: PersistedViewedMap; changed: boolean } {
  const next: PersistedViewedMap = {};
  let changed = false;

  const entries = Object.entries(rawMap);
  for (const [statusId, entry] of entries) {
    if (!statusId || !entry || typeof entry !== "object") {
      changed = true;
      continue;
    }
    if (entry.expiresAt && !isStatusActive(entry.expiresAt, nowMs)) {
      changed = true;
      continue;
    }
    next[statusId] = {
      ...(typeof entry.expiresAt === "string" && entry.expiresAt ? { expiresAt: entry.expiresAt } : {}),
      viewedAt: typeof entry.viewedAt === "number" && Number.isFinite(entry.viewedAt) ? entry.viewedAt : nowMs,
      synced: Boolean(entry.synced),
    };
  }

  const prunedEntries = Object.entries(next);
  if (prunedEntries.length > MAX_PERSISTED_ENTRIES_PER_IDENTITY) {
    prunedEntries.sort((a, b) => b[1].viewedAt - a[1].viewedAt);
    const trimmed = prunedEntries.slice(0, MAX_PERSISTED_ENTRIES_PER_IDENTITY);
    return { map: Object.fromEntries(trimmed), changed: true };
  }

  return { map: next, changed };
}

export function readPersistedViewedMap(
  identityKey: string,
  nowMs = Date.now(),
): PersistedViewedMap {
  if (typeof window === "undefined" || !identityKey) return {};
  try {
    const raw = window.localStorage.getItem(getStorageKey(identityKey));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const { map, changed } = pruneExpiredEntries(parsed as PersistedViewedMap, nowMs);
    if (changed) {
      writePersistedViewedMap(identityKey, map);
    }
    return map;
  } catch {
    return {};
  }
}

function writePersistedViewedMap(identityKey: string, map: PersistedViewedMap): void {
  if (typeof window === "undefined" || !identityKey) return;
  try {
    const keys = Object.keys(map);
    if (keys.length === 0) {
      window.localStorage.removeItem(getStorageKey(identityKey));
      return;
    }
    window.localStorage.setItem(getStorageKey(identityKey), JSON.stringify(map));
  } catch {
    // Ignore storage quota / privacy-mode errors
  }
}

export function getPersistedViewedStatusIds(
  identityKey: string,
  activePromotions?: ReadonlyArray<{ id: string; expires_at?: string }>,
  nowMs = Date.now(),
): Set<string> {
  const map = readPersistedViewedMap(identityKey, nowMs);
  if (!activePromotions || activePromotions.length === 0) {
    return new Set(Object.keys(map));
  }

  const activeById = new Map<string, string | undefined>();
  for (const promo of activePromotions) {
    if (!promo?.id) continue;
    if (!promo.expires_at || isStatusActive(promo.expires_at, nowMs)) {
      activeById.set(promo.id, promo.expires_at);
    }
  }

  const result = new Set<string>();
  let updatedExpiresAt = false;
  for (const [statusId, entry] of Object.entries(map)) {
    if (activeById.has(statusId)) {
      result.add(statusId);
      const promoExpires = activeById.get(statusId);
      if (promoExpires && entry.expiresAt !== promoExpires) {
        map[statusId] = { ...entry, expiresAt: promoExpires };
        updatedExpiresAt = true;
      }
    } else if (!entry.expiresAt || isStatusActive(entry.expiresAt, nowMs)) {
      result.add(statusId);
    }
  }

  if (updatedExpiresAt) {
    writePersistedViewedMap(identityKey, map);
  }

  return result;
}

export function isStatusSyncedForIdentity(
  identityKey: string,
  statusId: string,
  nowMs = Date.now(),
): boolean {
  if (!identityKey || !statusId) return false;
  const map = readPersistedViewedMap(identityKey, nowMs);
  return Boolean(map[statusId]?.synced);
}

export function persistViewedStatus(params: {
  identityKey: string;
  statusId: string;
  expiresAt?: string;
  synced: boolean;
  nowMs?: number;
}): void {
  const { identityKey, statusId, expiresAt, synced, nowMs = Date.now() } = params;
  if (!identityKey || !statusId) return;
  if (expiresAt && !isStatusActive(expiresAt, nowMs)) return;

  const current = readPersistedViewedMap(identityKey, nowMs);
  const existing = current[statusId];
  current[statusId] = {
    expiresAt: expiresAt || existing?.expiresAt,
    viewedAt: existing?.viewedAt ?? nowMs,
    synced: Boolean(existing?.synced || synced),
  };

  const { map } = pruneExpiredEntries(current, nowMs);
  writePersistedViewedMap(identityKey, map);
}

export function mergeServerViewedStatuses(params: {
  identityKey: string;
  serverIds: readonly string[];
  activePromotions?: ReadonlyArray<{ id: string; expires_at?: string }>;
  nowMs?: number;
}): Set<string> {
  const { identityKey, serverIds, activePromotions, nowMs = Date.now() } = params;
  if (!identityKey) return new Set(serverIds);

  const expiryLookup = new Map<string, string>();
  if (activePromotions) {
    for (const promo of activePromotions) {
      if (promo?.id && promo.expires_at) {
        expiryLookup.set(promo.id, promo.expires_at);
      }
    }
  }

  const current = readPersistedViewedMap(identityKey, nowMs);
  let dirty = false;

  for (const id of serverIds) {
    if (!id) continue;
    const promoExpiry = expiryLookup.get(id);
    if (promoExpiry && !isStatusActive(promoExpiry, nowMs)) {
      continue;
    }
    const existing = current[id];
    if (!existing || !existing.synced || (promoExpiry && existing.expiresAt !== promoExpiry)) {
      current[id] = {
        expiresAt: promoExpiry || existing?.expiresAt,
        viewedAt: existing?.viewedAt ?? nowMs,
        synced: true,
      };
      dirty = true;
    }
  }

  const { map, changed } = pruneExpiredEntries(current, nowMs);
  if (dirty || changed) {
    writePersistedViewedMap(identityKey, map);
  }

  return new Set(Object.keys(map));
}
