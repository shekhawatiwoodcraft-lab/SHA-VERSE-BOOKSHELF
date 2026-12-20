import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsAccordionSection } from "./SettingsAccordionSection";
import { VerificationBadge } from "@/components/verification/VerificationBadge";
import { VerificationTickStorePanel } from "./VerificationTickStorePanel";

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "user-123", email: "creator@example.com" },
    session: { access_token: "test-token" },
    signOut: vi.fn(),
  }),
}));

vi.mock("@/hooks/useAppOwner", () => ({
  useAppOwner: () => ({ isAppOwner: false, isLoading: false }),
}));

vi.mock("@/hooks/useProfileStatuses", () => ({
  useMyProfileStatus: () => ({
    isLoading: false,
    summary: {
      migrationPending: false,
      eligible: false,
      is_official_app_admin: false,
      plan_slug: "none",
      usage_date_ist: "2026-12-19",
      allowance_seconds: 0,
      used_seconds: 0,
      remaining_seconds: 0,
      is_running: false,
      next_reset_at: "2026-12-19T18:30:00.000Z",
      active_status: null,
      history: [],
      server_time: "2026-12-19T05:00:00.000Z",
    },
    publishStatus: { isPending: false, mutateAsync: vi.fn() },
    removeStatus: { isPending: false, mutateAsync: vi.fn() },
    reportStatus: { isPending: false, mutateAsync: vi.fn() },
    refetch: vi.fn(),
  }),
  useProfileStatusesDirectory: () => ({
    statuses: [],
    getStatusFor: () => null,
    isViewed: () => false,
    markViewed: vi.fn(),
    refetch: vi.fn(),
  }),
}));

vi.mock("@/hooks/useVerificationSystem", () => ({
  lookupIfscDetails: vi.fn(async (code: string) => ({
    valid: true,
    ifsc: code,
    bankName: "HDFC Bank",
    branchName: "Connaught Place",
    city: "New Delhi",
    state: "Delhi",
    source: "ifsc_directory",
  })),
  useUserVerificationPortal: () => ({
    isLoading: false,
    portal: {
      migrationPending: false,
      v2MigrationPending: false,
      gatewayAvailability: { razorpay: false, bankTransfer: true },
      effective: {
        tier: "none",
        isPermanentAdmin: false,
        isActive: false,
        expiresAt: null,
        startedAt: null,
        remainingMs: 0,
      },
      privileges: {
        canRequestLogoStatus: false,
        canManageOwnProfileStatus: false,
        canManageAppLogoStatus: false,
        dailyStatusHours: 0,
        dailyStatusSeconds: 0,
        logoStatusHours: 0,
        monthlyQuota: 0,
        usedThisCycle: 0,
        remainingThisCycle: 0,
      },
      bankSettings: {
        id: 1,
        account_holder_name: "Sha-Verse Official",
        account_number: "998877665544",
        ifsc_code: "SBIN0000123",
        bank_name: "State Bank of India",
        branch_name: "Main Branch",
        upi_id: null,
        instructions: "Transfer exact amount and enter UTR.",
        updated_at: "2026-12-16T00:00:00Z",
      },
      purchases: [],
      subscriptions: [],
      promotions: [],
      queueSnapshot: [],
      activeLogoPromotions: [],
      requests: [],
      logoStatusRequests: [],
      savedBankProfiles: [
        {
          accountNumber: "50100123456789",
          accountHolderName: "Meera Nair",
          ifscCode: "HDFC0001234",
          bankName: "HDFC Bank",
          branchName: "Mumbai Fort",
        },
      ],
    },
    createRazorpayOrder: { isPending: false, mutateAsync: vi.fn() },
    verifyRazorpayPayment: { isPending: false, mutateAsync: vi.fn() },
    submitVerificationRequest: { isPending: false, mutateAsync: vi.fn() },
    cancelSubscription: { isPending: false, mutateAsync: vi.fn() },
    submitLogoStatusRequest: { isPending: false, mutateAsync: vi.fn() },
    refetch: vi.fn(),
  }),
}));

function SingleOpenAccordionHarness() {
  const [openKey, setOpenKey] = useState<"sec1" | "sec2" | null>(null);
  const [draftValue, setDraftValue] = useState("");
  return (
    <div>
      <SettingsAccordionSection
        testId="sec-1"
        title="Section One"
        isOpen={openKey === "sec1"}
        onToggle={() => setOpenKey((p) => (p === "sec1" ? null : "sec1"))}
      >
        <input
          data-testid="sec-1-input"
          value={draftValue}
          onChange={(e) => setDraftValue(e.target.value)}
        />
      </SettingsAccordionSection>
      <SettingsAccordionSection
        testId="sec-2"
        title="Section Two"
        isOpen={openKey === "sec2"}
        onToggle={() => setOpenKey((p) => (p === "sec2" ? null : "sec2"))}
      >
        <div data-testid="sec-2-body">Second Section Body</div>
      </SettingsAccordionSection>
    </div>
  );
}

describe("Verification & Single-Open Collapsible Settings UI", () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(async () => {
    await act(async () => {
      root?.unmount();
    });
    container?.remove();
    container = null;
    root = null;
  });

  it("keeps SettingsAccordionSection closed by default, enforces single-open rule, and preserves input state across close/reopen", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<SingleOpenAccordionHarness />);
    });

    const toggle1 = container.querySelector('[data-testid="sec-1-toggle"]') as HTMLButtonElement;
    const toggle2 = container.querySelector('[data-testid="sec-2-toggle"]') as HTMLButtonElement;
    const input1 = container.querySelector('[data-testid="sec-1-input"]') as HTMLInputElement;
    const region1 = input1.closest('[role="region"]') as HTMLElement;
    const region2 = container.querySelector('[data-testid="sec-2-body"]')?.closest('[role="region"]') as HTMLElement;

    expect(toggle1.getAttribute("aria-expanded")).toBe("false");
    expect(toggle2.getAttribute("aria-expanded")).toBe("false");
    expect(region1.hidden).toBe(true);
    expect(region2.hidden).toBe(true);

    // Open Section 1 and enter form value
    await act(async () => {
      toggle1.click();
    });
    expect(toggle1.getAttribute("aria-expanded")).toBe("true");
    expect(region1.hidden).toBe(false);

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(input1, "Preserved Value");
      input1.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input1.value).toBe("Preserved Value");

    // Open Section 2 -> Section 1 automatically closes (single-open behavior)
    await act(async () => {
      toggle2.click();
    });
    expect(toggle1.getAttribute("aria-expanded")).toBe("false");
    expect(toggle2.getAttribute("aria-expanded")).toBe("true");
    expect(region1.hidden).toBe(true);
    expect(region2.hidden).toBe(false);

    // Reopen Section 1 -> entered input value is still preserved
    await act(async () => {
      toggle1.click();
    });
    expect(toggle1.getAttribute("aria-expanded")).toBe("true");
    expect(toggle2.getAttribute("aria-expanded")).toBe("false");
    expect((container.querySelector('[data-testid="sec-1-input"]') as HTMLInputElement).value).toBe(
      "Preserved Value",
    );
  });

  it("renders Meta Blue and Golden VerificationBadges correctly and hides none", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <div>
          <VerificationBadge tier="blue" />
          <VerificationBadge tier="gold" isPermanentAdmin />
          <VerificationBadge tier="none" />
        </div>,
      );
    });

    expect(container.querySelector('[data-testid="verification-tick-blue"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="verification-tick-gold"]')).toBeTruthy();
    expect(container.querySelectorAll("svg").length).toBe(2);
  });

  it("keeps store sub-accordions closed by default, opens Checkout cleanly, and auto-fills bank details", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const qc = new QueryClient();

    await act(async () => {
      root!.render(
        <QueryClientProvider client={qc}>
          <MemoryRouter>
            <VerificationTickStorePanel />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    const checkoutToggle = container.querySelector('[data-testid="verif-sub-checkout-toggle"]') as HTMLButtonElement;
    const plansToggle = container.querySelector('[data-testid="verif-sub-plans-toggle"]') as HTMLButtonElement;
    expect(checkoutToggle.getAttribute("aria-expanded")).toBe("false");
    expect(plansToggle.getAttribute("aria-expanded")).toBe("false");

    await act(async () => {
      checkoutToggle.click();
    });
    expect(checkoutToggle.getAttribute("aria-expanded")).toBe("true");

    expect(container.textContent).toContain("₹750 / month");
    expect(container.textContent).toContain("₹950 / month");
    expect(container.textContent).toContain("6 hours");
    expect(container.textContent).toContain("12 hours");
    expect(container.textContent).toContain(
      "App Logo Status is exclusively controlled by the official App Admin.",
    );

    const submitBtn = container.querySelector(
      '[data-testid="submit-verification-payment-btn"]',
    ) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);

    const acctInput = container.querySelector(
      '[data-testid="payer-account-number-input"]',
    ) as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

    await act(async () => {
      setter.call(acctInput, "50100123456789");
      acctInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const holderInput = container.querySelector(
      '[data-testid="payer-account-name-input"]',
    ) as HTMLInputElement;
    const ifscInput = container.querySelector('[data-testid="payer-ifsc-input"]') as HTMLInputElement;
    const bankInput = container.querySelector(
      '[data-testid="payer-bank-name-input"]',
    ) as HTMLInputElement;

    expect(holderInput.value).toBe("Meera Nair");
    expect(ifscInput.value).toBe("HDFC0001234");
    expect(bankInput.value).toBe("HDFC Bank");
  });
});
