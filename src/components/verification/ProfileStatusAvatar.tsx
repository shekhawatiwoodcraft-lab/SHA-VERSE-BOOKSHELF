import { useState, type ReactNode } from "react";
import { useProfileStatusesDirectory } from "@/hooks/useProfileStatuses";
import { ProfileStatusViewer } from "@/components/verification/ProfileStatusViewer";
import { ManageProfileStatusDialog } from "@/components/verification/ManageProfileStatusDialog";
import { cn } from "@/lib/utils";

interface ProfileStatusAvatarProps {
  userId?: string | null;
  channelId?: string | null;
  children: ReactNode;
  className?: string;
  /** When true, clicking opens the status viewer if active (prevents parent card navigation) */
  interactive?: boolean;
  /** Allow owner to jump straight into Manage Status from viewer */
  allowManage?: boolean;
}

/**
 * Wraps any user or channel avatar with a live status indicator ring ONLY when that specific
 * user/channel has an active, non-expired, quota-valid status. Never interacts with App Logo Status.
 */
export function ProfileStatusAvatar({
  userId,
  channelId,
  children,
  className,
  interactive = true,
  allowManage = false,
}: ProfileStatusAvatarProps) {
  const { getStatusFor, isViewed, markViewed } = useProfileStatusesDirectory();
  const [viewerOpen, setViewerOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);

  const activeStatus = getStatusFor({ userId, channelId });
  const viewed = isViewed(activeStatus?.id);

  if (!activeStatus) {
    return <div className={cn("relative inline-flex shrink-0", className)}>{children}</div>;
  }

  // WhatsApp-style green ring for ALL unseen active statuses; muted gray once viewed
  const ringClass = viewed
    ? "bg-muted-foreground/45"
    : "bg-[#25D366] ring-1 ring-[#25D366]/40";

  const handleClick = (e: React.MouseEvent) => {
    if (!interactive) return;
    e.preventDefault();
    e.stopPropagation();
    markViewed(activeStatus.id);
    setViewerOpen(true);
  };

  return (
    <>
      <div
        role={interactive ? "button" : undefined}
        tabIndex={interactive ? 0 : undefined}
        aria-label={interactive ? "View active status" : undefined}
        onClick={handleClick}
        onKeyDown={
          interactive
            ? (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  markViewed(activeStatus.id);
                  setViewerOpen(true);
                }
              }
            : undefined
        }
        className={cn(
          "relative inline-flex shrink-0 rounded-full p-[2.5px] transition-transform",
          ringClass,
          interactive && "cursor-pointer hover:scale-[1.04] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
          className,
        )}
      >
        <div className="rounded-full bg-background p-[1.5px] inline-flex">{children}</div>
      </div>

      {viewerOpen && (
        <ProfileStatusViewer
          status={activeStatus}
          open={viewerOpen}
          onOpenChange={setViewerOpen}
          onRequestManage={allowManage ? () => setManageOpen(true) : undefined}
        />
      )}

      {allowManage && manageOpen && (
        <ManageProfileStatusDialog open={manageOpen} onOpenChange={setManageOpen} />
      )}
    </>
  );
}
