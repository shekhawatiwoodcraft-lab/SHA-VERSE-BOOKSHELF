export type NotificationCategory =
  | "new_user"
  | "new_channel"
  | "new_subscriber"
  | "new_book"
  | "blue_tick"
  | "gold_tick"
  | "admin_status"
  | "subscribed_status"
  | "comment"
  | "reply"
  | "like"
  | "milestone"
  | "goal"
  | "reading_reminder"
  | "reading"
  | "loan"
  | "security"
  | "announcement"
  | "policy"
  | "payment"
  | "subscription"
  | "verification"
  | "admin_verification"
  | "logo_status"
  | "promotion"
  | "refund"
  | "admin_overdue"
  | "subscriber"
  | "publication"
  | "account"
  | "system";

export type NotificationPriority = "low" | "normal" | "high" | "critical";

export type PushPlatform = "android" | "ios" | "web" | "pwa";

export type NotificationPrefGroup =
  | "new_user"
  | "channel_updates"
  | "new_books"
  | "new_subscribers"
  | "verification_ticks"
  | "admin_announcements"
  | "admin_statuses"
  | "comments_replies"
  | "likes"
  | "reading_reminders"
  | "security_alerts"
  | "marketing";

export interface ChannelPreferencePair {
  push: boolean;
  inApp: boolean;
}

export interface NotificationPreferences {
  new_user: ChannelPreferencePair;
  channel_updates: ChannelPreferencePair;
  new_books: ChannelPreferencePair;
  new_subscribers: ChannelPreferencePair;
  verification_ticks: ChannelPreferencePair;
  admin_announcements: ChannelPreferencePair;
  admin_statuses: ChannelPreferencePair;
  comments_replies: ChannelPreferencePair;
  likes: ChannelPreferencePair;
  reading_reminders: ChannelPreferencePair;
  security_alerts: ChannelPreferencePair;
  marketing: ChannelPreferencePair;
  hide_preview_on_lock_screen: boolean;
  quiet_hours_enabled: boolean;
  quiet_hours_start: string; // "HH:MM" 24h format
  quiet_hours_end: string; // "HH:MM" 24h format
  quiet_hours_timezone: string;
}

export interface RichNotificationRecord {
  id: string;
  user_id: string;
  title: string;
  message: string;
  category: NotificationCategory | string;
  priority?: NotificationPriority;
  is_read: boolean;
  action_url: string | null;
  sender_id?: string | null;
  sender_name?: string | null;
  sender_avatar_url?: string | null;
  channel_id?: string | null;
  channel_name?: string | null;
  image_url?: string | null;
  group_key?: string | null;
  group_count?: number;
  event_key?: string | null;
  metadata?: Record<string, unknown> | null;
  expires_at?: string | null;
  created_at: string;
  updated_at?: string | null;
}

export interface AndroidNotificationChannelDef {
  id: string;
  name: string;
  description: string;
  importance: 2 | 3 | 4 | 5;
  priority: NotificationPriority;
  lockscreenVisibility: "private" | "public";
  sound: "default" | "silent";
}

export interface WebPushSubscriptionPayload {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface DevicePushStatusResponse {
  vapidPublicKey: string | null;
  channels: {
    fcm: boolean;
    apns: boolean;
    webpush: boolean;
  };
  missingRequirements: string[];
}

export interface PushDispatchPayload {
  notificationId: string;
  title: string;
  body: string;
  category: string;
  priority: NotificationPriority;
  androidChannelId: string;
  actionUrl: string;
  icon?: string | null;
  image?: string | null;
  tag?: string | null;
  renotify?: boolean;
  badgeCount?: number;
  privacyHidden?: boolean;
  createdAt: string;
  data: Record<string, string>;
}

export const ANDROID_NOTIFICATION_CHANNELS: readonly AndroidNotificationChannelDef[] = [
  {
    id: "security_alerts",
    name: "Security & Account Alerts",
    description: "New logins, password changes, policy notices, and urgent payment updates.",
    importance: 5,
    priority: "critical",
    lockscreenVisibility: "private",
    sound: "default",
  },
  {
    id: "admin_statuses",
    name: "Admin Statuses & Announcements",
    description: "Official Sha-Verse announcements and App Admin logo statuses.",
    importance: 4,
    priority: "high",
    lockscreenVisibility: "public",
    sound: "default",
  },
  {
    id: "books_and_channels",
    name: "New Books & Channels",
    description: "New book releases, subscribed channels, and Blue/Golden Tick updates.",
    importance: 4,
    priority: "normal",
    lockscreenVisibility: "public",
    sound: "default",
  },
  {
    id: "community_activity",
    name: "Comments, Replies & Subscribers",
    description: "New subscribers, comments, replies, and follower milestones.",
    importance: 3,
    priority: "normal",
    lockscreenVisibility: "public",
    sound: "default",
  },
  {
    id: "reading_reminders",
    name: "Reading Goals & Reminders",
    description: "Opt-in reading goals, milestones, and daily reminders.",
    importance: 3,
    priority: "low",
    lockscreenVisibility: "public",
    sound: "silent",
  },
  {
    id: "likes_routine",
    name: "Likes & Routine Activity",
    description: "Book likes and low-priority social activity.",
    importance: 2,
    priority: "low",
    lockscreenVisibility: "public",
    sound: "silent",
  },
] as const;

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  new_user: { push: false, inApp: true },
  channel_updates: { push: true, inApp: true },
  new_books: { push: true, inApp: true },
  new_subscribers: { push: true, inApp: true },
  verification_ticks: { push: true, inApp: true },
  admin_announcements: { push: true, inApp: true },
  admin_statuses: { push: true, inApp: true },
  comments_replies: { push: true, inApp: true },
  likes: { push: false, inApp: true },
  reading_reminders: { push: false, inApp: true },
  security_alerts: { push: true, inApp: true },
  marketing: { push: false, inApp: false },
  hide_preview_on_lock_screen: false,
  quiet_hours_enabled: false,
  quiet_hours_start: "22:30",
  quiet_hours_end: "07:00",
  quiet_hours_timezone: "Asia/Kolkata",
};

export const NOTIFICATION_PREF_GROUP_META: ReadonlyArray<{
  key: NotificationPrefGroup;
  label: string;
  description: string;
  lockedPush?: boolean;
}> = [
  {
    key: "security_alerts",
    label: "Account Security & Payments",
    description: "New sign-ins, password changes, policy updates, payment failures, and tick expiry.",
  },
  {
    key: "new_books",
    label: "New Books",
    description: "Alerts when a new book is uploaded or added to a subscribed channel.",
  },
  {
    key: "channel_updates",
    label: "Channel Updates & Statuses",
    description: "New channels created and statuses uploaded by channels you subscribe to.",
  },
  {
    key: "new_subscribers",
    label: "New Subscribers & Milestones",
    description: "Grouped alerts when readers subscribe to your author channel.",
  },
  {
    key: "verification_ticks",
    label: "Blue & Golden Tick Activity",
    description: "Tick purchases, approvals, renewals, and expiration notices.",
  },
  {
    key: "admin_statuses",
    label: "App Admin Logo Statuses",
    description: "New image, video, or text statuses posted on the official Sha-Verse app logo.",
  },
  {
    key: "admin_announcements",
    label: "Admin Announcements",
    description: "Official platform updates and important notices from the Sha-Verse team.",
  },
  {
    key: "comments_replies",
    label: "Comments & Replies",
    description: "New comments on books and replies to your comments.",
  },
  {
    key: "likes",
    label: "Likes & Interactions",
    description: "Low-priority notifications for book likes and routine reactions.",
  },
  {
    key: "new_user",
    label: "New User Activity",
    description: "Community/admin alerts when a new reader joins Sha-Verse.",
  },
  {
    key: "reading_reminders",
    label: "Reading Goals & Reminders",
    description: "Opt-in reminders for reading goals, streaks, and unfinished books.",
  },
  {
    key: "marketing",
    label: "Marketing & Promotions",
    description: "Optional promotional offers, header highlights, and featured collections.",
  },
];
