import test from "node:test";
import assert from "node:assert/strict";
import {
  BLUE_DAILY_STATUS_SECONDS,
  GOLD_DAILY_STATUS_SECONDS,
  addOneCalendarMonth,
  computeCumulativeDailyUsage,
  formatRemainingQuota,
  getDailyStatusAllowanceSeconds,
  getIstDateKey,
  getIstDayBoundsMs,
  getNextIstMidnightIso,
  validateProfileStatusInput,
  validateStatusMediaFile,
  MAX_STATUS_IMAGE_BYTES,
  MAX_STATUS_VIDEO_BYTES,
} from "./dailyStatusRules";

test("IST calendar day key and day bounds match Asia/Kolkata (+05:30)", () => {
  // 2026-12-18 18:29:59 UTC == 2026-12-18 23:59:59 IST
  const beforeMidnight = Date.parse("2026-12-18T18:29:59Z");
  assert.equal(getIstDateKey(beforeMidnight), "2026-12-18");

  // 2026-12-18 18:30:00 UTC == 2026-12-19 00:00:00 IST
  const atMidnight = Date.parse("2026-12-18T18:30:00Z");
  assert.equal(getIstDateKey(atMidnight), "2026-12-19");

  const bounds = getIstDayBoundsMs("2026-12-19");
  assert.equal(bounds.startMs, atMidnight);
  assert.equal(bounds.endMs, atMidnight + 86_400_000);
  assert.equal(getNextIstMidnightIso(beforeMidnight), "2026-12-18T18:30:00.000Z");
});

test("addOneCalendarMonth handles standard dates and month-end / leap-year clamping", () => {
  assert.equal(
    addOneCalendarMonth("2026-12-18T10:15:00.000Z"),
    "2027-01-18T10:15:00.000Z",
  );
  // Non-leap year clamping
  assert.equal(
    addOneCalendarMonth("2027-01-31T08:00:00.000Z"),
    "2027-02-28T08:00:00.000Z",
  );
  // Leap year clamping (2028)
  assert.equal(
    addOneCalendarMonth("2028-01-31T08:00:00.000Z"),
    "2028-02-29T08:00:00.000Z",
  );
  // March 31 -> April 30
  assert.equal(
    addOneCalendarMonth("2026-03-31T12:00:00.000Z"),
    "2026-04-30T12:00:00.000Z",
  );
});

test("cumulative daily status usage never resets on status replacement and caps strictly at 6h / 12h", () => {
  assert.equal(getDailyStatusAllowanceSeconds("blue"), BLUE_DAILY_STATUS_SECONDS);
  assert.equal(getDailyStatusAllowanceSeconds("gold"), GOLD_DAILY_STATUS_SECONDS);
  assert.equal(getDailyStatusAllowanceSeconds("none"), 0);

  // User already displayed a status for 2 hours (7,200s), replaced it, now runs another 1 hour (3,600s)
  const resBlue = computeCumulativeDailyUsage({
    usageDateIst: "2026-12-19",
    allowanceSeconds: BLUE_DAILY_STATUS_SECONDS,
    usedSecondsBefore: 7200,
    activeStartedAtIso: "2026-12-19T05:00:00.000Z",
    subscriptionExpiresAtIso: "2027-01-19T00:00:00.000Z",
    nowMs: Date.parse("2026-12-19T06:00:00.000Z"),
  });
  assert.equal(resBlue.elapsedSessionSeconds, 3600);
  assert.equal(resBlue.usedSeconds, 10800);
  assert.equal(resBlue.remainingSeconds, 10800);
  assert.equal(resBlue.isQuotaExhausted, false);
  assert.equal(resBlue.shouldCloseActiveStatus, false);

  // Exceeding remaining allowance closes status at cap
  const exhausted = computeCumulativeDailyUsage({
    usageDateIst: "2026-12-19",
    allowanceSeconds: BLUE_DAILY_STATUS_SECONDS,
    usedSecondsBefore: 18000,
    activeStartedAtIso: "2026-12-19T04:00:00.000Z",
    subscriptionExpiresAtIso: "2027-01-19T00:00:00.000Z",
    nowMs: Date.parse("2026-12-19T06:30:00.000Z"),
  });
  assert.equal(exhausted.usedSeconds, BLUE_DAILY_STATUS_SECONDS);
  assert.equal(exhausted.remainingSeconds, 0);
  assert.equal(exhausted.isQuotaExhausted, true);
  assert.equal(exhausted.shouldCloseActiveStatus, true);
  assert.equal(exhausted.closeReason, "quota_exhausted");
});

test("midnight IST rollover splits previous day interval and resets next day allowance", () => {
  const rollover = computeCumulativeDailyUsage({
    usageDateIst: "2026-12-18",
    allowanceSeconds: BLUE_DAILY_STATUS_SECONDS,
    usedSecondsBefore: 3600,
    // Started 23:00 IST (17:30 UTC), now 01:00 IST on 19 Dec (19:30 UTC)
    activeStartedAtIso: "2026-12-18T17:30:00.000Z",
    subscriptionExpiresAtIso: "2027-01-18T00:00:00.000Z",
    nowMs: Date.parse("2026-12-18T19:30:00.000Z"),
  });
  assert.equal(rollover.crossedMidnightIst, true);
  assert.equal(rollover.elapsedSessionSeconds, 3600);
  assert.equal(rollover.usedSeconds, 7200);
  assert.equal(rollover.remainingSeconds, BLUE_DAILY_STATUS_SECONDS);
  assert.equal(rollover.closeReason, "midnight_reset");
});

test("subscription expiry immediately stops active status even if daily quota remains", () => {
  const expired = computeCumulativeDailyUsage({
    usageDateIst: "2026-12-19",
    allowanceSeconds: GOLD_DAILY_STATUS_SECONDS,
    usedSecondsBefore: 600,
    activeStartedAtIso: "2026-12-19T04:00:00.000Z",
    subscriptionExpiresAtIso: "2026-12-19T04:30:00.000Z",
    nowMs: Date.parse("2026-12-19T05:00:00.000Z"),
  });
  assert.equal(expired.isSubscriptionExpired, true);
  assert.equal(expired.elapsedSessionSeconds, 1800);
  assert.equal(expired.shouldCloseActiveStatus, true);
  assert.equal(expired.closeReason, "subscription_expired");
});

test("validateProfileStatusInput and formatRemainingQuota reject unsafe URLs and format cleanly", () => {
  assert.equal(
    validateProfileStatusInput({ mediaType: "text", textContent: "a" }).ok,
    false,
  );
  assert.equal(
    validateProfileStatusInput({
      mediaType: "image",
      mediaUrl: "javascript:alert(1)",
    }).ok,
    false,
  );
  const valid = validateProfileStatusInput({
    mediaType: "text",
    textContent: "New chapter out tonight!",
    caption: "Read on my channel",
    linkUrl: "https://shaverse.app/book/123",
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.data.linkUrl, "https://shaverse.app/book/123");
  }

  assert.equal(formatRemainingQuota(0), "0m left (resets midnight IST)");
  assert.equal(formatRemainingQuota(3900), "1h 5m left");
  assert.equal(formatRemainingQuota(125), "2m 5s left");
});

test("validateStatusMediaFile validates gallery images and videos with size and MIME guards", () => {
  assert.deepEqual(
    validateStatusMediaFile({ type: "image/jpeg", size: 2 * 1024 * 1024, name: "photo.jpg" }),
    { ok: true, mediaType: "image" },
  );
  assert.deepEqual(
    validateStatusMediaFile({ type: "video/mp4", size: 10 * 1024 * 1024, name: "clip.mp4" }),
    { ok: true, mediaType: "video" },
  );
  assert.equal(
    validateStatusMediaFile({ type: "image/png", size: MAX_STATUS_IMAGE_BYTES + 1 }).ok,
    false,
  );
  assert.equal(
    validateStatusMediaFile({ type: "video/mp4", size: MAX_STATUS_VIDEO_BYTES + 1 }).ok,
    false,
  );
  assert.equal(
    validateStatusMediaFile({ type: "application/pdf", size: 1024 }).ok,
    false,
  );
  assert.equal(
    validateStatusMediaFile({ type: "image/jpeg", size: 0 }).ok,
    false,
  );
});

