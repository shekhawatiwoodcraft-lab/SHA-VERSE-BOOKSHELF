import test from "node:test";
import assert from "node:assert/strict";
import { SEED_BOOK_URL } from "@/lib/constants/bookshelf";
import {
  computeReconnectDelayMs,
  getSafeReplacedStoragePath,
  mergeBookRecord,
  patchBookInList,
  patchChannelInBookList,
  patchChannelList,
  patchProfileInComments,
  patchPromotionInList,
  removeBookFromList,
  removePromotionFromList,
  resolveReaderSyncUpdate,
  sanitizePublicProfile,
  shouldApplyRecordVersion,
  upsertBookIntoFeed,
  upsertNotificationInList,
  upsertPromotionInList,
  type AppPromotionPatch,
  type BookPatch,
  type CommentLikeNode,
  type NotificationLikeRecord,
} from "./cachePatchers";

test("shouldApplyRecordVersion rejects strictly older timestamps and accepts newer/equal", () => {
  assert.equal(
    shouldApplyRecordVersion("2026-11-25T10:00:00.000Z", "2026-11-25T10:00:05.000Z"),
    false,
  );
  assert.equal(
    shouldApplyRecordVersion("2026-11-25T10:00:05.000Z", "2026-11-25T10:00:05.000Z"),
    true,
  );
  assert.equal(
    shouldApplyRecordVersion("2026-11-25T10:00:06.000Z", "2026-11-25T10:00:05.000Z"),
    true,
  );
  assert.equal(shouldApplyRecordVersion(null, "2026-11-25T10:00:05.000Z"), true);
});

test("sanitizePublicProfile strips private PII fields such as phone and birthdate", () => {
  const sanitized = sanitizePublicProfile({
    id: "u1",
    username: "reader1",
    display_name: "Alice",
    avatar_url: "https://cdn.example.com/a.webp",
    phone: "+15551234567",
    phone_number: "+15551234567",
    birthdate: "1995-01-01",
    is_deactivated: false,
    updated_at: "2026-11-25T12:00:00Z",
  });

  assert.deepEqual(sanitized, {
    id: "u1",
    username: "reader1",
    display_name: "Alice",
    avatar_url: "https://cdn.example.com/a.webp",
    is_deactivated: false,
    updated_at: "2026-11-25T12:00:00Z",
  });
  assert.equal("phone" in (sanitized as Record<string, unknown>), false);
  assert.equal("birthdate" in (sanitized as Record<string, unknown>), false);
});

test("book list patchers update in place, prevent duplicates, respect stale timestamps, and ignore seed books", () => {
  const initial: BookPatch[] = [
    {
      id: "b1",
      channel_id: "c1",
      title: "Original Title",
      author: "Author A",
      cover_url: "https://cdn.example.com/old.jpg",
      likes_count: 4,
      updated_at: "2026-11-25T10:00:05.000Z",
      channel: { id: "c1", name: "Studio", avatar_url: "old-av.jpg", user_id: "u1" },
    },
  ];

  // Stale update ignored
  const staleResult = patchBookInList(initial, {
    id: "b1",
    title: "Stale Title",
    updated_at: "2026-11-25T10:00:01.000Z",
  });
  assert.equal(staleResult, initial);
  assert.equal(staleResult?.[0].title, "Original Title");

  // Newer update preserves channel join when raw event omits join
  const updated = patchBookInList(initial, {
    id: "b1",
    title: "Updated Title",
    cover_url: "https://cdn.example.com/new.jpg",
    likes_count: 5,
    updated_at: "2026-11-25T10:00:09.000Z",
  });
  assert.equal(updated?.[0].title, "Updated Title");
  assert.equal(updated?.[0].cover_url, "https://cdn.example.com/new.jpg");
  assert.equal(updated?.[0].channel?.name, "Studio");

  // Idempotent upsert avoids duplicate rows
  const reUpserted = upsertBookIntoFeed(updated, {
    id: "b1",
    title: "Updated Title",
    updated_at: "2026-11-25T10:00:09.000Z",
  });
  assert.equal(reUpserted?.length, 1);

  // New upload prepends cleanly
  const withNew = upsertBookIntoFeed(reUpserted, {
    id: "b2",
    title: "Fresh Launch",
    author: "Author B",
    book_url: "https://storage.example.com/b2.pdf",
  });
  assert.deepEqual(
    withNew?.map((b) => b.id),
    ["b2", "b1"],
  );

  // Seed books are filtered out automatically
  const afterSeed = upsertBookIntoFeed(withNew, {
    id: "seed-1",
    title: "Demo",
    book_url: SEED_BOOK_URL,
  });
  assert.equal(afterSeed?.some((b) => b.id === "seed-1"), false);

  // Delete removes matching book cleanly
  const afterDelete = removeBookFromList(afterSeed, "b1");
  assert.deepEqual(
    afterDelete?.map((b) => b.id),
    ["b2"],
  );
});

test("channel & profile patches propagate to book feeds and nested comments", () => {
  const books: BookPatch[] = [
    {
      id: "b1",
      channel_id: "c1",
      title: "Book 1",
      channel: { id: "c1", name: "Old Name", avatar_url: "old.png", user_id: "u1", subscribers_count: 10 },
    },
  ];

  const patchedBooks = patchChannelInBookList(books, {
    id: "c1",
    name: "New Channel Name",
    avatar_url: "new.png",
    subscribers_count: 11,
  });
  assert.equal(patchedBooks?.[0].channel?.name, "New Channel Name");
  assert.equal(patchedBooks?.[0].channel?.avatar_url, "new.png");
  assert.equal(patchedBooks?.[0].channel?.subscribers_count, 11);

  const patchedChannels = patchChannelList(
    [{ id: "c1", name: "Old Name", avatar_url: "old.png", updated_at: "2026-11-25T10:00:00Z" }],
    { id: "c1", name: "New Channel Name", avatar_url: "new.png", updated_at: "2026-11-25T10:01:00Z" },
  );
  assert.equal(patchedChannels?.[0].avatar_url, "new.png");

  const comments: CommentLikeNode[] = [
    {
      id: "cm1",
      user_id: "u1",
      profile: { display_name: "Old User", avatar_url: "old-u.png" },
      replies: [
        {
          id: "cm2",
          user_id: "u2",
          profile: { display_name: "Other User", avatar_url: null },
        },
        {
          id: "cm3",
          user_id: "u1",
          profile: { display_name: "Old User", avatar_url: "old-u.png" },
        },
      ],
    },
  ];

  const patchedComments = patchProfileInComments(comments, {
    id: "u1",
    display_name: "Renamed User",
    avatar_url: "new-u.png",
  });
  assert.equal(patchedComments?.[0].profile?.display_name, "Renamed User");
  assert.equal(patchedComments?.[0].profile?.avatar_url, "new-u.png");
  assert.equal(patchedComments?.[0].replies?.[0].profile?.display_name, "Other User");
  assert.equal(patchedComments?.[0].replies?.[1].profile?.avatar_url, "new-u.png");
});

test("notifications deduplicate and merge cleanly", () => {
  const n1: NotificationLikeRecord = {
    id: "n1",
    user_id: "u1",
    title: "New Like",
    message: "Someone liked your book",
    category: "like",
    is_read: false,
    action_url: "/bookshelf/book/b1",
    created_at: "2026-11-25T10:00:00Z",
  };
  const added = upsertNotificationInList([], n1);
  assert.equal(added.length, 1);
  const updated = upsertNotificationInList(added, { ...n1, is_read: true });
  assert.equal(updated.length, 1);
  assert.equal(updated[0].is_read, true);
});

test("computeReconnectDelayMs enforces bounded exponential backoff with jitter", () => {
  const d0 = computeReconnectDelayMs(0, 0.5);
  const d1 = computeReconnectDelayMs(1, 0.5);
  const d5 = computeReconnectDelayMs(5, 0.5);
  const d20 = computeReconnectDelayMs(20, 1);

  assert.equal(d0, 1000);
  assert.equal(d1, 2000);
  assert.equal(d5, 30000);
  assert.equal(d20, 30000);
  assert.ok(computeReconnectDelayMs(2, 0) >= 3200);
  assert.ok(computeReconnectDelayMs(2, 1) <= 4800);
});

test("getSafeReplacedStoragePath blocks external URLs and other users' storage paths", () => {
  const userId = "user-123";
  const oldOwn = `https://proj.supabase.co/storage/v1/object/public/books/${userId}/covers/old.jpg`;
  const newOwn = `https://proj.supabase.co/storage/v1/object/public/books/${userId}/covers/new.jpg`;
  const otherUser = `https://proj.supabase.co/storage/v1/object/public/books/other-user/covers/old.jpg`;
  const externalOAuth = "https://lh3.googleusercontent.com/a/avatar";

  assert.equal(
    getSafeReplacedStoragePath({ oldUrl: oldOwn, newUrl: newOwn, bucket: "books", userId }),
    `${userId}/covers/old.jpg`,
  );
  assert.equal(
    getSafeReplacedStoragePath({ oldUrl: oldOwn, newUrl: oldOwn, bucket: "books", userId }),
    null,
  );
  assert.equal(
    getSafeReplacedStoragePath({ oldUrl: otherUser, newUrl: newOwn, bucket: "books", userId }),
    null,
  );
  assert.equal(
    getSafeReplacedStoragePath({ oldUrl: externalOAuth, newUrl: newOwn, bucket: "books", userId }),
    null,
  );
});

test("resolveReaderSyncUpdate preserves active reading session across metadata, file change, and deletion", () => {
  assert.deepEqual(
    resolveReaderSyncUpdate({
      activeBookId: "b1",
      pinnedBookUrl: "https://cdn.example.com/v1.pdf",
      incomingBook: { id: "b1", book_url: "https://cdn.example.com/v1.pdf" },
    }),
    { action: "metadata_only", preserveSession: true },
  );

  assert.deepEqual(
    resolveReaderSyncUpdate({
      activeBookId: "b1",
      pinnedBookUrl: "https://cdn.example.com/v1.pdf",
      incomingBook: { id: "b1", book_url: "https://cdn.example.com/v2.pdf" },
    }),
    {
      action: "file_replaced",
      preserveSession: true,
      remoteUrl: "https://cdn.example.com/v2.pdf",
    },
  );

  assert.deepEqual(
    resolveReaderSyncUpdate({
      activeBookId: "b1",
      pinnedBookUrl: "https://cdn.example.com/v1.pdf",
      deleted: true,
    }),
    { action: "book_deleted", preserveSession: true },
  );
});

test("promotion list patchers update views_count in place, maintain order, prune expired, and handle deletes", () => {
  const nowMs = Date.parse("2026-11-28T12:00:00.000Z");
  const activeExpiry = "2026-11-29T12:00:00.000Z";
  const expiredExpiry = "2026-11-28T11:00:00.000Z";

  const initial: AppPromotionPatch[] = [
    {
      id: "p1",
      media_type: "text",
      text_content: "Promo 1",
      views_count: 0,
      created_at: "2026-11-28T10:00:00.000Z",
      expires_at: activeExpiry,
    },
  ];

  // Live views_count increment patches in place without duplicating
  const afterView = patchPromotionInList(initial, { id: "p1", views_count: 3 }, nowMs);
  assert.equal(afterView?.length, 1);
  assert.equal(afterView?.[0].views_count, 3);
  assert.equal(afterView?.[0].text_content, "Promo 1");

  // Unchanged patch preserves array identity
  const noOp = patchPromotionInList(afterView, { id: "p1", views_count: 3 }, nowMs);
  assert.equal(noOp, afterView);

  // Upsert existing promotion updates without duplicating; upsert new promotion preserves chronological order
  const afterUpsertNew = upsertPromotionInList(
    afterView,
    {
      id: "p0",
      media_type: "image",
      views_count: 1,
      created_at: "2026-11-28T09:00:00.000Z",
      expires_at: activeExpiry,
    },
    nowMs,
  );
  assert.deepEqual(
    afterUpsertNew?.map((p) => p.id),
    ["p0", "p1"],
  );

  // Expired update prunes the status cleanly
  const afterExpired = patchPromotionInList(
    afterUpsertNew,
    { id: "p0", expires_at: expiredExpiry },
    nowMs,
  );
  assert.deepEqual(
    afterExpired?.map((p) => p.id),
    ["p1"],
  );

  // Explicit delete removes the status
  const afterDelete = removePromotionFromList(afterExpired, "p1");
  assert.deepEqual(afterDelete, []);
});
