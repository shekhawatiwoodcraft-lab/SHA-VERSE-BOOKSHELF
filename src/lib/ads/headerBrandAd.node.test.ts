import test from "node:test";
import assert from "node:assert/strict";
import {
  computeHeaderAdExpiresAt,
  isHeaderAdActive,
  pickActiveHeaderAd,
  sanitizeHeaderAdUrl,
  validateHeaderAdInput,
  type BookshelfHeaderAd,
} from "./headerBrandAd";

const baseAd: BookshelfHeaderAd = {
  id: "ad-1",
  owner_id: "owner-1",
  ad_mode: "text",
  headline: "Kindle Fest",
  tagline: "Flat 50% off",
  badge_label: "Ad",
  image_url: null,
  link_url: "https://example.com/sale",
  accent_gradient: "linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)",
  is_active: true,
  expires_at: null,
  views_count: 0,
  clicks_count: 0,
  created_at: "2026-12-09T00:00:00.000Z",
  updated_at: "2026-12-09T00:00:00.000Z",
};

test("sanitizeHeaderAdUrl allows http, https, and app-relative paths while rejecting unsafe schemes", () => {
  assert.equal(sanitizeHeaderAdUrl("https://example.com/offer"), "https://example.com/offer");
  assert.equal(sanitizeHeaderAdUrl("http://example.com/offer"), "http://example.com/offer");
  assert.equal(sanitizeHeaderAdUrl("/bookshelf/book/123"), "/bookshelf/book/123");
  assert.equal(sanitizeHeaderAdUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeHeaderAdUrl("data:text/html,<script>alert(1)</script>"), null);
  assert.equal(sanitizeHeaderAdUrl("//evil.example.com"), null);
  assert.equal(sanitizeHeaderAdUrl("   "), null);
});

test("isHeaderAdActive enforces active flag and expiration timestamp", () => {
  const now = Date.parse("2026-12-09T12:00:00.000Z");
  assert.equal(isHeaderAdActive(baseAd, now), true);
  assert.equal(isHeaderAdActive({ ...baseAd, is_active: false }, now), false);
  assert.equal(
    isHeaderAdActive({ ...baseAd, expires_at: "2026-12-09T11:59:59.000Z" }, now),
    false,
  );
  assert.equal(
    isHeaderAdActive({ ...baseAd, expires_at: "2026-12-09T12:05:00.000Z" }, now),
    true,
  );
});

test("pickActiveHeaderAd selects the most recently updated active non-expired ad", () => {
  const now = Date.parse("2026-12-09T12:00:00.000Z");
  const ads: BookshelfHeaderAd[] = [
    {
      ...baseAd,
      id: "expired",
      expires_at: "2026-12-09T10:00:00.000Z",
      updated_at: "2026-12-09T11:59:00.000Z",
    },
    {
      ...baseAd,
      id: "older-active",
      headline: "Older",
      updated_at: "2026-12-09T09:00:00.000Z",
    },
    {
      ...baseAd,
      id: "newer-active",
      headline: "Newer",
      updated_at: "2026-12-09T11:30:00.000Z",
    },
  ];
  const picked = pickActiveHeaderAd(ads, now);
  assert.equal(picked?.id, "newer-active");
  assert.equal(pickActiveHeaderAd([], now), null);
});

test("computeHeaderAdExpiresAt handles permanent vs scheduled durations", () => {
  const now = Date.parse("2026-12-09T12:00:00.000Z");
  assert.equal(computeHeaderAdExpiresAt(null, now), null);
  assert.equal(computeHeaderAdExpiresAt(0, now), null);
  assert.equal(computeHeaderAdExpiresAt(24, now), "2026-12-10T12:00:00.000Z");
});

test("validateHeaderAdInput catches missing fields and unsafe URLs", () => {
  assert.equal(
    validateHeaderAdInput({ ad_mode: "text", headline: "Summer Sale" }).valid,
    true,
  );
  assert.equal(
    validateHeaderAdInput({ ad_mode: "text", headline: "   " }).valid,
    false,
  );
  assert.equal(
    validateHeaderAdInput({ ad_mode: "image", headline: "", image_url: "" }).valid,
    false,
  );
  assert.equal(
    validateHeaderAdInput({
      ad_mode: "text",
      headline: "Promo",
      link_url: "javascript:alert(1)",
    }).valid,
    false,
  );
});
