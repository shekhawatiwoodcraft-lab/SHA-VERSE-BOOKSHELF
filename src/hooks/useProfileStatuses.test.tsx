import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getProfileStatusViewedStorageKey,
  getProfileStatusViewerKey,
  useProfileStatusesDirectory,
} from "./useProfileStatuses";
import { ProfileStatusAvatar } from "@/components/verification/ProfileStatusAvatar";

const ACTIVE_STATUS_ID = "88888888-8888-4888-8888-888888888888";
const ACTIVE_STATUS = {
  id: ACTIVE_STATUS_ID,
  user_id: "creator-9999",
  channel_id: "channel-9999",
  plan_slug: "blue" as const,
  media_type: "text" as const,
  media_url: null,
  text_content: "Hello readers",
  background_color: "#111827",
  caption: null,
  link_url: null,
  started_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  channel_name: "Creator",
  verification_tier: "blue" as const,
  is_permanent_admin: false,
};

let currentUser: { id: string; email: string } | null = null;
let currentToken: string | null = null;
const serverViewedByUser = new Map<string, Set<string>>();

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: currentUser,
    session: currentToken ? { access_token: currentToken } : null,
  }),
}));

vi.mock("@/lib/navigation", () => ({
  useRegisterBackOverlay: () => undefined,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: vi.fn(async (fnName: string) => {
      if (fnName === "get_active_profile_statuses_directory") {
        return { data: [ACTIVE_STATUS], error: null };
      }
      if (fnName === "get_my_viewed_profile_status_ids") {
        const set = currentUser ? serverViewedByUser.get(currentUser.id) : undefined;
        return { data: Array.from(set ?? []), error: null };
      }
      if (fnName === "record_profile_status_view") {
        return { data: { success: true }, error: null };
      }
      return { data: null, error: null };
    }),
    from: vi.fn(() => ({
      select: () => ({
        eq: () => Promise.resolve({ data: [], error: null }),
      }),
      upsert: () => Promise.resolve({ error: null }),
    })),
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        getPublicUrl: () => ({ data: { publicUrl: "" } }),
      }),
    },
  },
}));

describe("useProfileStatusesDirectory per-viewer isolation", () => {
  let container: HTMLDivElement;
  let root: Root;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    window.localStorage.clear();
    serverViewedByUser.clear();
    currentUser = { id: "user-A", email: "a@example.com" };
    currentToken = "token-A";

    fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const authHeader = (init?.headers as Record<string, string> | undefined)?.Authorization || "";
      const uid = authHeader === "Bearer token-A" ? "user-A" : authHeader === "Bearer token-B" ? "user-B" : null;

      if (url.includes("/api/verification/statuses/directory")) {
        return new Response(JSON.stringify({ statuses: [ACTIVE_STATUS] }), { status: 200 });
      }
      if (url.includes("/api/verification/statuses/viewed")) {
        if (!uid) return new Response("{}", { status: 401 });
        return new Response(
          JSON.stringify({
            viewerUserId: uid,
            viewedIds: Array.from(serverViewedByUser.get(uid) ?? []),
          }),
          { status: 200 },
        );
      }
      if (url.endsWith(`/api/verification/statuses/${ACTIVE_STATUS_ID}/view`) && init?.method === "POST") {
        if (!uid) return new Response("{}", { status: 401 });
        const set = serverViewedByUser.get(uid) ?? new Set<string>();
        set.add(ACTIVE_STATUS_ID);
        serverViewedByUser.set(uid, set);
        return new Response(JSON.stringify({ success: true, viewerUserId: uid }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    });

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    document.body.innerHTML = "";
    fetchSpy.mockRestore();
  });

  it("uses distinct storage keys per account and purges legacy global key", () => {
    expect(getProfileStatusViewedStorageKey(getProfileStatusViewerKey("user-A"))).not.toBe(
      getProfileStatusViewedStorageKey(getProfileStatusViewerKey("user-B")),
    );
    expect(getProfileStatusViewedStorageKey(getProfileStatusViewerKey(null))).not.toBe(
      getProfileStatusViewedStorageKey(getProfileStatusViewerKey("user-A")),
    );

    window.localStorage.setItem("shaverse_viewed_profile_statuses_v1", JSON.stringify([ACTIVE_STATUS_ID]));
    const Probe = () => {
      const { isViewed } = useProfileStatusesDirectory();
      return <span data-testid="seen">{String(isViewed(ACTIVE_STATUS_ID))}</span>;
    };
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    act(() => {
      root.render(
        <QueryClientProvider client={qc}>
          <Probe />
        </QueryClientProvider>,
      );
    });
    expect(window.localStorage.getItem("shaverse_viewed_profile_statuses_v1")).toBeNull();
    expect(container.querySelector('[data-testid="seen"]')?.textContent).toBe("false");
  });

  it("keeps the ring green for User B after User A views the exact same status on the same browser", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const renderAvatar = async (key: string) => {
      await act(async () => {
        root.render(
          <QueryClientProvider client={qc}>
            <ProfileStatusAvatar key={key} userId="creator-9999" channelId="channel-9999">
              <span>Creator Avatar</span>
            </ProfileStatusAvatar>
          </QueryClientProvider>,
        );
      });
      // Let React Query promises flush
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
    };

    // User A starts with green unseen ring
    await renderAvatar("A-1");
    let trigger = container.querySelector<HTMLElement>('[role="button"][aria-label="View active status"]');
    expect(trigger?.className).toContain("bg-[#25D366]");

    // User A clicks to view status -> becomes muted gray for User A
    await act(async () => {
      trigger?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(trigger?.className).toContain("bg-muted-foreground/45");
    expect(trigger?.className).not.toContain("bg-[#25D366]");

    // Switch same browser session to User B (who has NOT viewed it)
    currentUser = { id: "user-B", email: "b@example.com" };
    currentToken = "token-B";
    await renderAvatar("B-1");

    trigger = container.querySelector<HTMLElement>('[role="button"][aria-label="View active status"]');
    expect(trigger?.className).toContain("bg-[#25D366]");
    expect(trigger?.className).not.toContain("bg-muted-foreground/45");

    // Verify User A's localStorage key is populated while User B's is untouched
    expect(window.localStorage.getItem(getProfileStatusViewedStorageKey("user:user-A"))).toContain(ACTIVE_STATUS_ID);
    expect(window.localStorage.getItem(getProfileStatusViewedStorageKey("user:user-B"))).not.toContain(ACTIVE_STATUS_ID);

    // Switch back to User A -> still muted gray!
    currentUser = { id: "user-A", email: "a@example.com" };
    currentToken = "token-A";
    await renderAvatar("A-2");

    trigger = container.querySelector<HTMLElement>('[role="button"][aria-label="View active status"]');
    expect(trigger?.className).toContain("bg-muted-foreground/45");
    expect(trigger?.className).not.toContain("bg-[#25D366]");
  });
});
