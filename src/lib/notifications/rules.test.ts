import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAuthRedirectWithNext,
  buildNotificationEventKey,
  buildPushPayloadWithPrivacy,
  computePushRetryDelayMs,
  formatGroupedNotificationMessage,
  isPermanentInvalidTokenError,
  isWithinQuietHours,
  mapCategoryToPrefGroup,
  normalizeNotificationPreferences,
  resolveAndroidChannelId,
  resolveNotificationPriority,
  resolveSafePostLoginRedirect,
  sanitizeNotificationActionUrl,
  shouldDeliverNotification,
} from "./rules";
import { DEFAULT_NOTIFICATION_PREFERENCES } from "./types";

test("sanitizeNotificationActionUrl accepts safe relative paths and blocks dangerous redirects", () => {
  assert.equal(sanitizeNotificationActionUrl("/bookshelf/book/123"), "/bookshelf/book/123");
  assert.equal(sanitizeNotificationActionUrl("/bookshelf/channel/abc?tab=books"), "/bookshelf/channel/abc?tab=books");
  assert.equal(sanitizeNotificationActionUrl("https://evil.example/steal"), "/bookshelf");
  assert.equal(sanitizeNotificationActionUrl("//evil.example/steal"), "/bookshelf");
  assert.equal(sanitizeNotificationActionUrl("javascript:alert(1)"), "/bookshelf");
  assert.equal(sanitizeNotificationActionUrl("data:text/html,hi"), "/bookshelf");
  assert.equal(sanitizeNotificationActionUrl("/\\evil.com"), "/bookshelf");
  assert.equal(sanitizeNotificationActionUrl(""), "/bookshelf");
});

test("category maps cleanly to preference group, priority, and Android channel", () => {
  assert.equal(mapCategoryToPrefGroup("new_book"), "new_books");
  assert.equal(mapCategoryToPrefGroup("blue_tick"), "verification_ticks");
  assert.equal(mapCategoryToPrefGroup("gold_tick"), "verification_ticks");
  assert.equal(mapCategoryToPrefGroup("admin_status"), "admin_statuses");
  assert.equal(mapCategoryToPrefGroup("security"), "security_alerts");
  assert.equal(mapCategoryToPrefGroup("reply"), "comments_replies");

  assert.equal(resolveNotificationPriority("security"), "critical");
  assert.equal(resolveNotificationPriority("payment"), "critical");
  assert.equal(resolveNotificationPriority("admin_status"), "high");
  assert.equal(resolveNotificationPriority("new_book"), "normal");
  assert.equal(resolveNotificationPriority("like"), "low");

  assert.equal(resolveAndroidChannelId("security"), "security_alerts");
  assert.equal(resolveAndroidChannelId("admin_status"), "admin_statuses");
  assert.equal(resolveAndroidChannelId("new_book"), "books_and_channels");
  assert.equal(resolveAndroidChannelId("new_subscriber"), "community_activity");
  assert.equal(resolveAndroidChannelId("reading_reminder"), "reading_reminders");
  assert.equal(resolveAndroidChannelId("like"), "likes_routine");
});

test("shouldDeliverNotification suppresses self-actions, respects preferences and quiet hours, and keeps critical alerts active", () => {
  assert.deepEqual(
    shouldDeliverNotification({
      category: "comment",
      recipientUserId: "u1",
      actorUserId: "u1",
    }),
    { allowInApp: false, allowPush: false, reason: "self_action_suppressed" },
  );

  const prefs = normalizeNotificationPreferences({
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    quiet_hours_enabled: true,
    quiet_hours_start: "22:00",
    quiet_hours_end: "07:00",
    quiet_hours_timezone: "UTC",
  });

  // 23:00 UTC is inside quiet hours
  const lateNight = new Date("2026-12-25T23:00:00Z");
  assert.deepEqual(
    shouldDeliverNotification({
      category: "new_book",
      recipientUserId: "u2",
      actorUserId: "u1",
      preferences: prefs,
      now: lateNight,
    }),
    { allowInApp: true, allowPush: false, reason: "quiet_hours_active" },
  );

  // Security alert bypasses quiet hours
  assert.deepEqual(
    shouldDeliverNotification({
      category: "security",
      recipientUserId: "u2",
      actorUserId: "system",
      preferences: prefs,
      now: lateNight,
    }),
    { allowInApp: true, allowPush: true },
  );

  assert.equal(isWithinQuietHours(prefs, new Date("2026-12-25T12:00:00Z")), false);
  assert.equal(isWithinQuietHours(prefs, new Date("2026-12-25T06:30:00Z")), true);
});

test("formatGroupedNotificationMessage aggregates repetitive events smartly", () => {
  const subs = formatGroupedNotificationMessage({
    category: "new_subscriber",
    count: 5,
    channelName: "Classic Urdu",
    fallbackTitle: "New subscriber",
    fallbackMessage: "Amina subscribed.",
  });
  assert.equal(subs.title, "5 new subscribers");
  assert.equal(subs.message, "5 new subscribers subscribed to Classic Urdu.");

  const books = formatGroupedNotificationMessage({
    category: "new_book",
    count: 20,
    channelName: "Public Library",
    fallbackTitle: "New book",
    fallbackMessage: "Book uploaded.",
  });
  assert.equal(books.title, "20 new books in Public Library");
  assert.match(books.message, /20 new books/);

  const single = formatGroupedNotificationMessage({
    category: "new_book",
    count: 1,
    channelName: "Public Library",
    fallbackTitle: "Pride and Prejudice",
    fallbackMessage: "Uploaded by Admin.",
  });
  assert.equal(single.title, "Pride and Prejudice");
});

test("buildPushPayloadWithPrivacy redacts sensitive content on lock screen when enabled", () => {
  const redacted = buildPushPayloadWithPrivacy({
    notificationId: "n1",
    title: "New login from Mumbai",
    message: "Your account was signed in on Android Chrome.",
    category: "security",
    actionUrl: "/settings?section=security",
    imageUrl: "https://example.com/sensitive.png",
    hidePreviewOnLockScreen: true,
  });
  assert.equal(redacted.privacyHidden, true);
  assert.equal(redacted.title, "Sha-Verse: Bookshelf");
  assert.equal(redacted.image, null);
  assert.equal(redacted.actionUrl, "/settings?section=security");

  const normal = buildPushPayloadWithPrivacy({
    notificationId: "n2",
    title: "New Book: Gitanjali",
    message: "Uploaded to Indian Classics",
    category: "new_book",
    actionUrl: "/bookshelf/book/abc",
    imageUrl: "https://example.com/cover.jpg",
    hidePreviewOnLockScreen: false,
  });
  assert.equal(normal.privacyHidden, false);
  assert.equal(normal.title, "New Book: Gitanjali");
  assert.equal(normal.image, "https://example.com/cover.jpg");
});

test("idempotency key, retry schedule, invalid token detection, and auth redirect preservation", () => {
  assert.equal(
    buildNotificationEventKey({ category: "new_book", entityId: "Book-1", recipientId: "User-2" }),
    "new_book:book-1:user-2",
  );
  assert.equal(computePushRetryDelayMs(1), 60_000);
  assert.equal(computePushRetryDelayMs(2), 5 * 60_000);
  assert.equal(computePushRetryDelayMs(99), 3 * 60 * 60_000);

  assert.equal(isPermanentInvalidTokenError(410), true);
  assert.equal(isPermanentInvalidTokenError(404, "UNREGISTERED"), true);
  assert.equal(isPermanentInvalidTokenError(500, "INTERNAL"), false);

  assert.equal(
    buildAuthRedirectWithNext("/bookshelf/book/42", "?from=push", "#comments"),
    "/auth?next=%2Fbookshelf%2Fbook%2F42%3Ffrom%3Dpush%23comments",
  );
  assert.equal(
    resolveSafePostLoginRedirect("?next=%2Fbookshelf%2Fbook%2F42%3Ffrom%3Dpush"),
    "/bookshelf/book/42?from=push",
  );
  assert.equal(resolveSafePostLoginRedirect("?next=https%3A%2F%2Fevil.com"), "/bookshelf");
});
