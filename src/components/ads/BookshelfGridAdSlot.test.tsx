import React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import BookshelfGridAdSlot from "./BookshelfGridAdSlot";

const mockPlatform = vi.hoisted(() => ({
  native: false,
  androidNativeAds: false,
  loadRejects: false,
}));

vi.mock("@/lib/ads/nativeAdMob", () => ({
  isNative: () => mockPlatform.native,
}));

vi.mock("@/lib/ads/native/bridge", () => ({
  isNativeAdsSupported: () => mockPlatform.androidNativeAds,
  ShaNativeAd: {
    initialize: vi.fn(async () => {}),
    load: vi.fn(async () => {
      if (mockPlatform.loadRejects) {
        throw new Error('"ShaNativeAd" plugin is not implemented on android.');
      }
    }),
    setBounds: vi.fn(async () => {}),
    destroy: vi.fn(async () => {}),
    addListener: vi.fn(async () => ({ remove: vi.fn(async () => {}) })),
  },
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock("@/lib/ads/adAnalytics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ads/adAnalytics")>();
  return {
    ...actual,
    recordAdImpression: vi.fn(),
    recordAdClick: vi.fn(),
  };
});

describe("BookshelfGridAdSlot", () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    container?.remove();
    container = null;
    root = null;
    mockPlatform.native = false;
    mockPlatform.androidNativeAds = false;
    mockPlatform.loadRejects = false;
  });

  it("renders SponsoredBookCard directly on web without an outer wrapper div", async () => {
    mockPlatform.native = false;
    mockPlatform.androidNativeAds = false;

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<BookshelfGridAdSlot slotKey="recent-ad-book-4" className="min-w-0" />);
    });

    expect(container.textContent).toContain("Sponsored");
    expect(container.childElementCount).toBe(1);
    expect(container.firstElementChild?.className).toContain("min-w-0");
  });

  it("renders zero DOM nodes on Android when ShaNativeAd fails or has not filled", async () => {
    mockPlatform.native = true;
    mockPlatform.androidNativeAds = true;
    mockPlatform.loadRejects = true;

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<BookshelfGridAdSlot slotKey="recent-ad-book-4" className="min-w-0" />);
    });

    // Critical: no empty <div className="min-w-0"> wrapper may remain in CSS Grid
    expect(container.innerHTML).toBe("");
    expect(container.childElementCount).toBe(0);
  });
});
