import test from "node:test";
import assert from "node:assert/strict";
import {
  renderVerificationEmail,
  type VerificationEmailTemplateKey,
} from "./emailTemplates";

const ALL_TEMPLATE_KEYS: VerificationEmailTemplateKey[] = [
  "payment_received_verification_pending",
  "admin_new_verification_request_alert",
  "verification_approved",
  "verification_rejected",
  "promotion_request_submitted",
  "promotion_approved_scheduled",
  "promotion_activated",
  "promotion_completed_expired",
  "promotion_rejected",
  "subscription_expiring_soon",
  "subscription_expired",
];

test("all 11 transactional verification & promotion email templates render valid subject, html, and text", () => {
  for (const key of ALL_TEMPLATE_KEYS) {
    const rendered = renderVerificationEmail(key, {
      userName: "Aarav",
      channelName: "Aarav Reads",
      planName: "Golden Verified Tick",
      amountInr: 950,
      receiptNumber: "SV-202612-0001",
      paymentReference: "UTR88392019",
      expiresAt: "2027-01-18T00:00:00Z",
      promoTitle: "Winter Poetry Launch",
      durationHours: 12,
      queuePosition: 2,
      scheduledStartAt: "2026-12-18T18:00:00Z",
      scheduledEndAt: "2026-12-19T06:00:00Z",
      reason: "Bank statement mismatch on UTR reference.",
      actionUrl: "https://sha-verse.com/settings",
    });

    assert.equal(rendered.templateKey, key);
    assert.ok(rendered.subject.length > 10, `${key} subject should be descriptive`);
    assert.ok(rendered.html.includes("Sha-Verse: Bookshelf"), `${key} html missing header`);
    assert.ok(rendered.text.length > 20, `${key} plain text missing content`);
  }
});

test("email HTML wrapper strictly escapes script injection payloads and strips javascript: URLs", () => {
  const rendered = renderVerificationEmail("verification_rejected", {
    userName: '<script>alert("xss")</script>',
    channelName: "Bad <img onerror=alert(1)> Channel",
    reason: '<b>Invalid UTR</b> & "mismatch"',
    actionUrl: "javascript:alert(1)",
  });

  assert.equal(rendered.html.includes("<script>"), false);
  assert.equal(rendered.html.includes("&lt;script&gt;"), true);
  assert.equal(rendered.html.includes("&lt;b&gt;Invalid UTR&lt;/b&gt;"), true);
  assert.equal(rendered.html.includes("javascript:alert"), false);
});
