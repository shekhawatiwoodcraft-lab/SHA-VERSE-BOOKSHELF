import {
  BadgeCheck,
  Bell,
  BookOpen,
  Check,
  Crown,
  Heart,
  Megaphone,
  MessageSquare,
  ShieldAlert,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { RichNotificationRecord } from "@/lib/notifications/types";
import {
  formatNotificationRelativeTime,
  sanitizeNotificationActionUrl,
} from "@/lib/notifications/rules";

export interface NotificationItemProps {
  notification: RichNotificationRecord;
  compact?: boolean;
  onOpen: (actionUrl: string, notification: RichNotificationRecord) => void;
  onMarkRead?: (id: string) => void;
  onDelete?: (id: string) => void;
}

function getCategoryMeta(category: string): {
  label: string;
  Icon: typeof Bell;
  toneClass: string;
} {
  const norm = String(category || "").toLowerCase();
  switch (norm) {
    case "new_book":
    case "publication":
      return {
        label: "New Book",
        Icon: BookOpen,
        toneClass: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25",
      };
    case "new_subscriber":
    case "subscriber":
    case "milestone":
      return {
        label: "Subscriber",
        Icon: Users,
        toneClass: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
      };
    case "new_user":
      return {
        label: "New Member",
        Icon: UserPlus,
        toneClass: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/25",
      };
    case "new_channel":
    case "subscribed_status":
      return {
        label: "Channel",
        Icon: Sparkles,
        toneClass: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/25",
      };
    case "blue_tick":
    case "verification":
    case "admin_verification":
      return {
        label: "Blue Tick",
        Icon: BadgeCheck,
        toneClass: "bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/30",
      };
    case "gold_tick":
      return {
        label: "Golden Tick",
        Icon: Crown,
        toneClass: "bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/35",
      };
    case "admin_status":
    case "logo_status":
      return {
        label: "Admin Status",
        Icon: Sparkles,
        toneClass: "bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/25",
      };
    case "announcement":
    case "policy":
    case "promotion":
      return {
        label: norm === "policy" ? "Policy" : norm === "promotion" ? "Featured" : "Official",
        Icon: Megaphone,
        toneClass: "bg-primary/15 text-primary border-primary/25",
      };
    case "comment":
    case "reply":
      return {
        label: norm === "reply" ? "Reply" : "Comment",
        Icon: MessageSquare,
        toneClass: "bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/25",
      };
    case "like":
      return {
        label: "Like",
        Icon: Heart,
        toneClass: "bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/25",
      };
    case "security":
    case "account":
    case "payment":
    case "refund":
      return {
        label: norm === "payment" || norm === "refund" ? "Billing" : "Security",
        Icon: ShieldAlert,
        toneClass: "bg-destructive/15 text-destructive border-destructive/30",
      };
    default:
      return {
        label: "Update",
        Icon: Bell,
        toneClass: "bg-muted text-muted-foreground border-border",
      };
  }
}

export function NotificationItem({
  notification,
  compact = false,
  onOpen,
  onMarkRead,
  onDelete,
}: NotificationItemProps) {
  const { label, Icon, toneClass } = getCategoryMeta(notification.category);
  const safeUrl = sanitizeNotificationActionUrl(
    notification.action_url || "/dashboard?tab=notifications",
  );
  const relativeTime = formatNotificationRelativeTime(notification.created_at);
  const isCritical = notification.priority === "critical";
  const groupCount =
    typeof notification.group_count === "number" && notification.group_count > 1
      ? notification.group_count
      : 0;
  const senderInitial = (notification.sender_name || notification.title || "S")
    .trim()
    .charAt(0)
    .toUpperCase();

  const handleOpen = () => {
    if (!notification.is_read && onMarkRead) {
      onMarkRead(notification.id);
    }
    onOpen(safeUrl, notification);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={handleOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleOpen();
        }
      }}
      data-testid="notification-item"
      className={cn(
        "group relative flex items-start gap-3 rounded-xl border text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
        compact ? "p-2.5" : "p-3.5 sm:p-4",
        !notification.is_read
          ? "border-primary/35 bg-primary/5 hover:bg-primary/10"
          : "border-border/70 bg-card hover:bg-muted/50",
        isCritical && !notification.is_read && "border-destructive/45 bg-destructive/5",
      )}
    >
      {/* Sender Avatar + Category Dot */}
      <div className="relative shrink-0 mt-0.5">
        <Avatar className={cn(compact ? "w-9 h-9" : "w-10 h-10", "border border-border/60")}>
          {notification.sender_avatar_url && (
            <AvatarImage
              src={notification.sender_avatar_url}
              alt={notification.sender_name || notification.title}
              className="object-cover"
            />
          )}
          <AvatarFallback className="bg-muted text-foreground text-xs font-semibold">
            {senderInitial}
          </AvatarFallback>
        </Avatar>
        <span
          className={cn(
            "absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full border shadow-sm",
            toneClass,
          )}
          aria-hidden="true"
        >
          <Icon className="w-2.5 h-2.5" />
        </span>
      </div>

      {/* Main Content */}
      <div className="flex-1 min-w-0 space-y-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
            {!notification.is_read && (
              <span
                className={cn(
                  "h-2 w-2 rounded-full shrink-0",
                  isCritical ? "bg-destructive" : "bg-primary",
                )}
                aria-label="Unread"
              />
            )}
            <p className={cn("font-semibold leading-snug text-foreground", compact ? "text-xs" : "text-sm")}>
              {notification.title}
            </p>
            {groupCount > 0 && (
              <span className="inline-flex items-center rounded-md border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                {groupCount}x
              </span>
            )}
          </div>
          {relativeTime && (
            <span className="shrink-0 text-[10px] sm:text-[11px] text-muted-foreground whitespace-nowrap">
              {relativeTime}
            </span>
          )}
        </div>

        <p
          className={cn(
            "text-muted-foreground leading-relaxed",
            compact ? "text-[11px] line-clamp-2" : "text-xs sm:text-sm line-clamp-3",
          )}
        >
          {notification.message}
        </p>

        <div className="flex items-center flex-wrap gap-x-2 gap-y-1 pt-0.5">
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium",
              toneClass,
            )}
          >
            {label}
          </span>
          {notification.channel_name && (
            <span className="text-[11px] text-muted-foreground truncate max-w-[160px]">
              {notification.channel_name}
            </span>
          )}
          {notification.sender_name && !notification.channel_name && (
            <span className="text-[11px] text-muted-foreground truncate max-w-[160px]">
              {notification.sender_name}
            </span>
          )}
        </div>
      </div>

      {/* Book cover / Status media preview */}
      {notification.image_url && (
        <img
          src={notification.image_url}
          alt=""
          loading="lazy"
          className={cn(
            "shrink-0 rounded-md object-cover border border-border/60 bg-muted",
            compact ? "w-10 h-12" : "w-12 h-16",
          )}
        />
      )}

      {/* Subtle hover / touch actions */}
      {(onMarkRead || onDelete) && (
        <div
          className="flex flex-col gap-1 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          {!notification.is_read && onMarkRead && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Mark notification as read"
              title="Mark as read"
              className="h-8 w-8 text-muted-foreground hover:text-primary"
              onClick={() => onMarkRead(notification.id)}
            >
              <Check className="w-3.5 h-3.5" />
            </Button>
          )}
          {onDelete && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Delete notification"
              title="Delete"
              className="h-8 w-8 text-muted-foreground hover:text-destructive"
              onClick={() => onDelete(notification.id)}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
