import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, CheckCheck, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAuth } from "@/contexts/AuthContext";
import { useAppOwner } from "@/hooks/useAppOwner";
import { useLibraryWorkspace } from "@/hooks/useLibraryWorkspace";
import { NotificationItem } from "./NotificationItem";
import type { RichNotificationRecord } from "@/lib/notifications/types";

export function NotificationBell() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { isAppOwner } = useAppOwner();
  const ws = useLibraryWorkspace();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | "unread">("all");

  const visibleNotifications = useMemo(() => {
    const list = (ws.notifications as RichNotificationRecord[]).filter(
      (n) => isAppOwner || n.category !== "admin_verification",
    );
    if (filter === "unread") {
      return list.filter((n) => !n.is_read);
    }
    return list;
  }, [ws.notifications, isAppOwner, filter]);

  const unreadCount = useMemo(
    () =>
      ws.notifications.filter(
        (n) => !n.is_read && (isAppOwner || n.category !== "admin_verification"),
      ).length,
    [ws.notifications, isAppOwner],
  );

  if (!user) return null;

  const badgeLabel = unreadCount > 99 ? "99+" : String(unreadCount);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={
            unreadCount > 0
              ? `Notifications (${unreadCount} unread)`
              : "Notifications"
          }
          title="Notifications"
          data-testid="notification-bell-btn"
          className="relative rounded-full w-10 h-10 sm:w-9 sm:h-9 text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
        >
          <Bell className="w-5 h-5" />
          {unreadCount > 0 && (
            <span
              data-testid="notification-bell-badge"
              className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold flex items-center justify-center leading-none border-2 border-background"
            >
              {badgeLabel}
            </span>
          )}
        </Button>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={8}
        data-testid="notification-center-popover"
        className="w-[calc(100vw-1.5rem)] max-w-[390px] p-0 overflow-hidden shadow-xl border-border/80"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border/70 bg-card">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-foreground">Notifications</h2>
            <p className="text-[11px] text-muted-foreground">
              {unreadCount > 0 ? `${unreadCount} unread` : "All caught up"}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {unreadCount > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 px-2 text-xs gap-1"
                onClick={() => ws.markAllNotificationsRead.mutate()}
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Read all
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Notification settings"
              title="Notification settings"
              className="h-8 w-8"
              onClick={() => {
                setOpen(false);
                navigate("/settings?section=notifications");
              }}
            >
              <Settings2 className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex items-center gap-1 px-3 py-2 border-b border-border/60 bg-muted/30">
          <button
            type="button"
            onClick={() => setFilter("all")}
            className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
              filter === "all"
                ? "bg-background text-foreground shadow-sm border border-border/60"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setFilter("unread")}
            className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
              filter === "unread"
                ? "bg-background text-foreground shadow-sm border border-border/60"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Unread{unreadCount > 0 ? ` (${unreadCount})` : ""}
          </button>
        </div>

        {/* Feed */}
        <div className="max-h-[60vh] sm:max-h-[420px] overflow-y-auto p-2.5 space-y-2">
          {visibleNotifications.slice(0, 20).map((n) => (
            <NotificationItem
              key={n.id}
              compact
              notification={n}
              onOpen={(url) => {
                setOpen(false);
                navigate(url);
              }}
              onMarkRead={(id) => ws.markNotificationRead.mutate(id)}
              onDelete={(id) => ws.deleteNotification.mutate(id)}
            />
          ))}

          {visibleNotifications.length === 0 && (
            <div className="py-10 px-4 text-center space-y-1.5">
              <Bell className="w-7 h-7 text-muted-foreground/60 mx-auto" />
              <p className="text-sm font-medium text-foreground">
                {filter === "unread" ? "No unread notifications" : "No notifications yet"}
              </p>
              <p className="text-xs text-muted-foreground">
                New books, subscribers, comments, ticks, and official updates appear here live.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-3 py-2.5 border-t border-border/70 bg-muted/20">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-xs h-8"
            onClick={() => {
              setOpen(false);
              navigate("/dashboard?tab=notifications");
            }}
          >
            View Full History
          </Button>
          <Button
            type="button"
            variant="link"
            size="sm"
            className="text-xs h-8 px-2"
            onClick={() => {
              setOpen(false);
              navigate("/settings?section=notifications");
            }}
          >
            Push Settings
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
