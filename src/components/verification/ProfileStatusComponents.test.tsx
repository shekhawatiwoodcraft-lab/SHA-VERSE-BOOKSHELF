import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProfileStatusAvatar } from "./ProfileStatusAvatar";
import { ProfileStatusViewer } from "./ProfileStatusViewer";
import { ManageProfileStatusDialog } from "./ManageProfileStatusDialog";
import type { ProfileStatusDirectoryEntry } from "@/hooks/useProfileStatuses";

const SAMPLE_STATUS: ProfileStatusDirectoryEntry = {
  id: "status-1111",
  user_id: "owner-1111",
  channel_id: "channel-1111",
  plan_slug: "blue",
  media_type: "text",
  media_url: null,
  text_content: "DFSDF",
  background_color: "linear-gradient(135deg, #f97316 0%, #db2777 100%)",
  caption: "New update",
  link_url: null,
  started_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 3600_000).toISOString(),
  channel_name: "GORDEN",
  verification_tier: "blue",
  is_permanent_admin: false,
};

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "owner-1111", email: "owner@example.com" },
    session: { access_token: "tok" },
  }),
}));

vi.mock("@/lib/navigation", () => ({
  useRegisterBackOverlay: () => undefined,
}));

vi.mock("@/hooks/useProfileStatuses", async () => {
  const ReactMod = await import("react");
  const listeners = new Set<() => void>();
  const viewed = new Set<string>();
  return {
    __resetViewed: () => {
      viewed.clear();
      listeners.forEach((fn) => fn());
    },
    uploadProfileStatusMedia: vi.fn(async () => ({
      url: "https://example.supabase.co/storage/v1/object/public/avatars/owner-1111/statuses/test.jpg",
      mediaType: "image" as const,
    })),
    useProfileStatusesDirectory: () => {
      const [, setTick] = ReactMod.useState(0);
      ReactMod.useEffect(() => {
        const fn = () => setTick((t) => t + 1);
        listeners.add(fn);
        return () => {
          listeners.delete(fn);
        };
      }, []);
      return {
        statuses: [SAMPLE_STATUS],
        getStatusFor: () => SAMPLE_STATUS,
        isViewed: (id?: string | null) => Boolean(id && viewed.has(id)),
        markViewed: (id: string) => {
          viewed.add(id);
          listeners.forEach((fn) => fn());
        },
        refetch: vi.fn(),
      };
    },
    useMyProfileStatus: () => ({
      summary: {
        eligible: true,
        is_official_app_admin: false,
        plan_slug: "blue",
        usage_date_ist: "2026-12-19",
        allowance_seconds: 21600,
        used_seconds: 600,
        remaining_seconds: 21000,
        is_running: true,
        next_reset_at: new Date(Date.now() + 3600_000).toISOString(),
        active_status: null,
        history: [],
        server_time: new Date().toISOString(),
      },
      isLoading: false,
      publishStatus: { mutateAsync: vi.fn(), isPending: false },
      removeStatus: { mutateAsync: vi.fn(), isPending: false },
      reportStatus: { mutateAsync: vi.fn(), isPending: false },
      refetch: vi.fn(),
    }),
  };
});

describe("Profile & Channel Status UX upgrades", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const mod = (await import("@/hooks/useProfileStatuses")) as unknown as {
      __resetViewed?: () => void;
    };
    mod.__resetViewed?.();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    document.body.innerHTML = "";
  });

  const renderWithQc = async (ui: React.ReactElement) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
    });
  };

  it("shows WhatsApp-style green ring when unseen and updates all mounted avatars to muted once viewed", async () => {
    await renderWithQc(
      <div>
        <ProfileStatusAvatar userId="owner-1111" channelId="channel-1111">
          <span>Avatar 1</span>
        </ProfileStatusAvatar>
        <ProfileStatusAvatar userId="owner-1111" channelId="channel-1111">
          <span>Avatar 2</span>
        </ProfileStatusAvatar>
      </div>,
    );

    const triggers = container.querySelectorAll<HTMLElement>('[role="button"][aria-label="View active status"]');
    expect(triggers).toHaveLength(2);
    expect(triggers[0].className).toContain("bg-[#25D366]");
    expect(triggers[1].className).toContain("bg-[#25D366]");

    await act(async () => {
      triggers[0].click();
    });

    expect(triggers[0].className).toContain("bg-muted-foreground/45");
    expect(triggers[1].className).toContain("bg-muted-foreground/45");
    expect(triggers[0].className).not.toContain("bg-[#25D366]");
  });

  it("renders ProfileStatusViewer full-screen with exactly one close button and hides default Radix close button", async () => {
    await renderWithQc(
      <ProfileStatusViewer status={SAMPLE_STATUS} open={true} onOpenChange={vi.fn()} />,
    );

    const dialog = document.body.querySelector<HTMLElement>('[data-testid="profile-status-viewer"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.className).toContain("w-screen");
    expect(dialog?.className).toContain("h-[100dvh]");
    expect(dialog?.className).toContain("rounded-none");
    expect(dialog?.className).toContain("[&>button.absolute]:hidden");

    const closeBtns = document.body.querySelectorAll('[data-testid="close-status-viewer"]');
    expect(closeBtns).toHaveLength(1);
    expect(document.body.textContent).toContain("DFSDF");
  });

  it("renders ManageProfileStatusDialog full-screen with gallery Image/Video picker and Text mode", async () => {
    await renderWithQc(<ManageProfileStatusDialog open={true} onOpenChange={vi.fn()} />);

    const dialog = document.body.querySelector<HTMLElement>('[data-testid="manage-profile-status-dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.className).toContain("w-screen");
    expect(dialog?.className).toContain("h-[100dvh]");
    expect(dialog?.className).toContain("rounded-none");
    expect(dialog?.className).toContain("[&>button.absolute]:hidden");
    expect(document.body.querySelectorAll('[data-testid="close-status-creator"]')).toHaveLength(1);

    const fileInput = document.body.querySelector<HTMLInputElement>('[data-testid="status-gallery-input"]');
    expect(fileInput).not.toBeNull();
    expect(fileInput?.getAttribute("accept")).toBe("image/*");
    expect(document.body.querySelector('[data-testid="select-status-from-gallery"]')).not.toBeNull();

    const buttons = Array.from(document.body.querySelectorAll("button"));
    const videoTab = buttons.find((b) => b.textContent?.trim() === "Video");
    const textTab = buttons.find((b) => b.textContent?.trim() === "Text");
    expect(videoTab).toBeTruthy();
    expect(textTab).toBeTruthy();

    await act(async () => {
      videoTab?.click();
    });
    expect(fileInput?.getAttribute("accept")).toBe("video/*");
    expect(document.body.textContent).toContain("Select Video from Gallery");

    await act(async () => {
      textTab?.click();
    });
    expect(document.body.querySelector('textarea[placeholder="Write your status update..."]')).not.toBeNull();

    expect(document.body.textContent).not.toContain("Image URL");
    expect(document.body.textContent).not.toContain("Video URL");
  });
});
