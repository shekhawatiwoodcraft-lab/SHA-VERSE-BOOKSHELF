import test from "node:test";
import assert from "node:assert/strict";
import { buildStatusRingSegments } from "./statusRing";
import {
  getPersistedViewedStatusIds,
  getStatusIdentityKey,
  isStatusSyncedForIdentity,
  mergeServerViewedStatuses,
  persistViewedStatus,
} from "./viewedStorage";

function withMockLocalStorage(fn: () => void) {
  const store = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
  };
  try {
    fn();
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
  }
}

test("persists seen statuses across days (1-24h and 1-31d) and keeps ring muted until a new status is uploaded", () => {
  withMockLocalStorage(() => {
    const day0 = Date.parse("2026-12-01T10:00:00.000Z");
    const day1 = Date.parse("2026-12-02T11:00:00.000Z"); // Next day!
    const day20 = Date.parse("2026-12-21T10:00:00.000Z");
    const day32 = Date.parse("2027-01-02T12:00:00.000Z");

    const promo24h = { id: "promo-24h", expires_at: new Date(day0 + 24 * 3600_000).toISOString() };
    const promo31d = { id: "promo-31d", expires_at: new Date(day0 + 31 * 24 * 3600_000).toISOString() };
    const anonKey = getStatusIdentityKey(null);

    // Day 0: user views the 31d status (e.g. non-login user)
    persistViewedStatus({
      identityKey: anonKey,
      statusId: promo31d.id,
      expiresAt: promo31d.expires_at,
      synced: true,
      nowMs: day0,
    });

    // Day 1 (next day): even if server returns [] (e.g. rotated ephemeral secret / offline), seen ring stays muted
    const day1Merged = mergeServerViewedStatuses({
      identityKey: anonKey,
      serverIds: [],
      activePromotions: [promo31d],
      nowMs: day1,
    });
    assert.equal(day1Merged.has(promo31d.id), true);
    const day1Ring = buildStatusRingSegments([promo31d], day1Merged);
    assert.equal(day1Ring.hasUnviewed, false);
    assert.equal(day1Ring.segments[0]?.viewed, true);
    assert.equal(isStatusSyncedForIdentity(anonKey, promo31d.id, day1), true);

    // Day 20: 31d status STILL stays seen/muted
    const day20Ids = getPersistedViewedStatusIds(anonKey, [promo31d], day20);
    assert.equal(day20Ids.has(promo31d.id), true);
    assert.equal(buildStatusRingSegments([promo31d], day20Ids).hasUnviewed, false);

    // Day 20: Admin uploads a NEW 24h status -> ring turns colourful/animated for new status while old remains seen
    const withNewRing = buildStatusRingSegments([promo31d, promo24h], day20Ids);
    assert.equal(withNewRing.hasUnviewed, true);
    assert.equal(withNewRing.segments[0]?.viewed, true);
    assert.equal(withNewRing.segments[1]?.viewed, false);

    // Day 32: expired 31d status is pruned cleanly
    const day32Ids = getPersistedViewedStatusIds(anonKey, [], day32);
    assert.equal(day32Ids.has(promo31d.id), false);
  });
});

test("keeps seen status cache strictly isolated per logged-in user and anonymous device", () => {
  withMockLocalStorage(() => {
    const now = Date.parse("2026-12-01T10:00:00.000Z");
    const expiresAt = new Date(now + 12 * 3600_000).toISOString();

    const aliceKey = getStatusIdentityKey("alice-uuid");
    const bobKey = getStatusIdentityKey("bob-uuid");
    const anonKey = getStatusIdentityKey(null);

    persistViewedStatus({
      identityKey: aliceKey,
      statusId: "status-1",
      expiresAt,
      synced: true,
      nowMs: now,
    });

    assert.equal(getPersistedViewedStatusIds(aliceKey, undefined, now).has("status-1"), true);
    assert.equal(getPersistedViewedStatusIds(bobKey, undefined, now).has("status-1"), false);
    assert.equal(getPersistedViewedStatusIds(anonKey, undefined, now).has("status-1"), false);
  });
});

test("tracks offline-viewed statuses as seen locally while synced=false until server confirms", () => {
  withMockLocalStorage(() => {
    const now = Date.parse("2026-12-01T10:00:00.000Z");
    const expiresAt = new Date(now + 24 * 3600_000).toISOString();
    const userKey = getStatusIdentityKey("user-1");

    // Viewed offline -> ring turns muted immediately, synced=false so next online open still registers DB count
    persistViewedStatus({
      identityKey: userKey,
      statusId: "status-offline",
      expiresAt,
      synced: false,
      nowMs: now,
    });
    assert.equal(getPersistedViewedStatusIds(userKey, undefined, now).has("status-offline"), true);
    assert.equal(isStatusSyncedForIdentity(userKey, "status-offline", now), false);

    // Server confirms later -> synced flips to true permanently
    persistViewedStatus({
      identityKey: userKey,
      statusId: "status-offline",
      expiresAt,
      synced: true,
      nowMs: now + 5000,
    });
    assert.equal(isStatusSyncedForIdentity(userKey, "status-offline", now + 5000), true);
  });
});
