import { HIDE_SEED_BOOKS, SEED_BOOK_URL } from "@/lib/constants/bookshelf";
import { isStatusActive } from "@/lib/promotions/statusDuration";
import { extractStorageObjectPath } from "@/modules/bookshelf/lib/bookDeletion";

export interface PublicProfilePatch {
  id: string;
  username?: string;
  display_name?: string;
  bio?: string | null;
  avatar_url?: string | null;
  cover_url?: string | null;
  is_verified?: boolean;
  is_deactivated?: boolean;
  is_banned?: boolean;
  banned_at?: string | null;
  ban_reason?: string | null;
  updated_at?: string | null;
}

export interface ChannelPatch {
  id: string;
  user_id?: string;
  name?: string;
  description?: string | null;
  avatar_url?: string | null;
  banner_url?: string | null;
  subscribers_count?: number;
  channel_type?: string;
  updated_at?: string | null;
}

export interface BookPatch {
  id: string;
  channel_id?: string;
  title?: string;
  author?: string;
  description?: string | null;
  cover_url?: string | null;
  book_url?: string | null;
  pages?: number | null;
  category?: string | null;
  language?: string | null;
  tags?: string[] | null;
  visibility?: string | null;
  age_restriction?: string | null;
  comments_enabled?: boolean | null;
  ratings_enabled?: boolean | null;
  views_count?: number;
  likes_count?: number;
  downloads_count?: number;
  comments_count?: number;
  rating_avg?: number;
  rating_count?: number;
  created_at?: string;
  updated_at?: string | null;
  last_activity_at?: string | null;
  channel?: {
    id: string;
    name: string;
    avatar_url: string | null;
    user_id: string;
    subscribers_count?: number;
  };
}

export interface CommentLikeNode {
  id: string;
  user_id: string;
  likes_count?: number;
  profile?: {
    display_name?: string;
    avatar_url?: string | null;
  };
  replies?: CommentLikeNode[];
}

export interface NotificationLikeRecord {
  id: string;
  user_id: string;
  title: string;
  message: string;
  category: string;
  priority?: "low" | "normal" | "high" | "critical";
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

export interface AppPromotionPatch {
  id: string;
  owner_id?: string;
  media_url?: string;
  media_type?: "image" | "video" | "text";
  text_content?: string | null;
  background_color?: string | null;
  caption?: string | null;
  link_url?: string | null;
  views_count?: number;
  created_at?: string;
  expires_at?: string;
}

/**
 * Parses an ISO timestamp safely to epoch ms, returning null if invalid.
 */
export function parseTimestampMs(value?: string | null): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Conflict resolution / stale-event guard:
 * Rejects older incoming records when existing cached record carries a strictly newer timestamp.
 * Allows updates when timestamps are equal or either side lacks a timestamp.
 */
export function shouldApplyRecordVersion(
  incomingUpdatedAt?: string | null,
  existingUpdatedAt?: string | null,
): boolean {
  const incomingMs = parseTimestampMs(incomingUpdatedAt);
  const existingMs = parseTimestampMs(existingUpdatedAt);
  if (incomingMs === null || existingMs === null) return true;
  return incomingMs >= existingMs;
}

/**
 * Strict PII whitelist for Realtime `profiles` updates so private fields
 * (phone, phone_number, birthdate) are never cached or propagated into shared state.
 */
export function sanitizePublicProfile(
  raw: Record<string, unknown> | null | undefined,
): PublicProfilePatch | null {
  if (!raw || typeof raw.id !== "string" || !raw.id) return null;
  const patch: PublicProfilePatch = { id: raw.id };

  if (typeof raw.username === "string") patch.username = raw.username;
  if (typeof raw.display_name === "string") patch.display_name = raw.display_name;
  if (raw.bio === null || typeof raw.bio === "string") patch.bio = raw.bio;
  if (raw.avatar_url === null || typeof raw.avatar_url === "string") patch.avatar_url = raw.avatar_url;
  if (raw.cover_url === null || typeof raw.cover_url === "string") patch.cover_url = raw.cover_url;
  if (typeof raw.is_verified === "boolean") patch.is_verified = raw.is_verified;
  if (typeof raw.is_deactivated === "boolean") patch.is_deactivated = raw.is_deactivated;
  if (typeof raw.is_banned === "boolean") patch.is_banned = raw.is_banned;
  if (raw.banned_at === null || typeof raw.banned_at === "string") patch.banned_at = raw.banned_at;
  if (raw.ban_reason === null || typeof raw.ban_reason === "string") patch.ban_reason = raw.ban_reason;
  if (raw.updated_at === null || typeof raw.updated_at === "string") {
    patch.updated_at = raw.updated_at as string | null;
  }

  return patch;
}

export function isSeedBookRecord(row: { book_url?: string | null } | null | undefined): boolean {
  if (!HIDE_SEED_BOOKS || !row) return false;
  return row.book_url === SEED_BOOK_URL;
}

/**
 * Patches a single book object in place (returns new reference only when merged).
 */
export function mergeBookRecord<T extends BookPatch>(existing: T, incoming: BookPatch): T {
  const existingStamp = existing.updated_at ?? existing.last_activity_at;
  const incomingStamp = incoming.updated_at ?? incoming.last_activity_at;
  if (!shouldApplyRecordVersion(incomingStamp, existingStamp)) {
    return existing;
  }

  return {
    ...existing,
    ...incoming,
    // Never wipe already-joined channel metadata if raw realtime payload omits join
    channel: incoming.channel ?? existing.channel,
  };
}

/**
 * Patches an array of books if the target book ID exists. Returns same array ref if untouched.
 */
export function patchBookInList<T extends BookPatch>(
  list: T[] | undefined,
  incoming: BookPatch,
): T[] | undefined {
  if (!Array.isArray(list)) return list;
  let changed = false;
  const next = list.map((item) => {
    if (item.id !== incoming.id) return item;
    const merged = mergeBookRecord(item, incoming);
    if (merged !== item) changed = true;
    return merged;
  });
  return changed ? next : list;
}

/**
 * Upserts a newly inserted or updated book into a feed list cleanly without duplicates
 * and while preserving existing item identity / order when updated.
 */
export function upsertBookIntoFeed<T extends BookPatch>(
  list: T[] | undefined,
  incoming: T,
  options?: {
    matchesFilter?: boolean;
    prependIfNew?: boolean;
    maxLength?: number;
  },
): T[] | undefined {
  if (!Array.isArray(list)) return list;
  if (isSeedBookRecord(incoming)) {
    return removeBookFromList(list, incoming.id);
  }

  const matchesFilter = options?.matchesFilter ?? true;
  const existingIdx = list.findIndex((b) => b.id === incoming.id);

  if (!matchesFilter) {
    if (existingIdx === -1) return list;
    return list.filter((b) => b.id !== incoming.id);
  }

  if (existingIdx >= 0) {
    return patchBookInList(list, incoming);
  }

  if (options?.prependIfNew === false) return list;
  const next = [incoming, ...list];
  if (options?.maxLength && next.length > options.maxLength) {
    return next.slice(0, options.maxLength);
  }
  return next;
}

export function removeBookFromList<T extends { id: string }>(
  list: T[] | undefined,
  bookId: string,
): T[] | undefined {
  if (!Array.isArray(list)) return list;
  const filtered = list.filter((b) => b.id !== bookId);
  return filtered.length === list.length ? list : filtered;
}

export function patchChannelList<T extends ChannelPatch>(
  list: T[] | undefined,
  incoming: ChannelPatch,
): T[] | undefined {
  if (!Array.isArray(list)) return list;
  let changed = false;
  const next = list.map((ch) => {
    if (ch.id !== incoming.id) return ch;
    if (!shouldApplyRecordVersion(incoming.updated_at, ch.updated_at)) return ch;
    changed = true;
    return { ...ch, ...incoming };
  });
  return changed ? next : list;
}

/**
 * Propagates channel edits (name, avatar_url, subscribers_count) to embedded `book.channel`
 * across all cached book lists without refetching feeds.
 */
export function patchChannelInBookList<T extends BookPatch>(
  list: T[] | undefined,
  channelPatch: ChannelPatch,
): T[] | undefined {
  if (!Array.isArray(list)) return list;
  let changed = false;
  const next = list.map((book) => {
    const matchesChannel = book.channel_id === channelPatch.id || book.channel?.id === channelPatch.id;
    if (!matchesChannel || !book.channel) return book;
    changed = true;
    return {
      ...book,
      channel: {
        ...book.channel,
        ...(channelPatch.name !== undefined ? { name: channelPatch.name } : {}),
        ...(channelPatch.avatar_url !== undefined ? { avatar_url: channelPatch.avatar_url } : {}),
        ...(channelPatch.subscribers_count !== undefined
          ? { subscribers_count: channelPatch.subscribers_count }
          : {}),
      },
    };
  });
  return changed ? next : list;
}

/**
 * Updates author display_name / avatar_url inside nested comments & replies immediately.
 */
export function patchProfileInComments<T extends CommentLikeNode>(
  comments: T[] | undefined,
  profile: PublicProfilePatch,
): T[] | undefined {
  if (!Array.isArray(comments)) return comments;
  let anyChanged = false;

  const updateNode = (node: T): T => {
    let nodeChanged = false;
    let nextReplies = node.replies;

    if (Array.isArray(node.replies) && node.replies.length > 0) {
      const patchedReplies = node.replies.map((r) => updateNode(r as T));
      if (patchedReplies.some((r, idx) => r !== node.replies![idx])) {
        nextReplies = patchedReplies;
        nodeChanged = true;
      }
    }

    let nextProfile = node.profile;
    if (node.user_id === profile.id) {
      const targetName = profile.display_name ?? node.profile?.display_name;
      const targetAvatar =
        profile.avatar_url !== undefined ? profile.avatar_url : node.profile?.avatar_url;
      if (
        !node.profile ||
        node.profile.display_name !== targetName ||
        node.profile.avatar_url !== targetAvatar
      ) {
        nextProfile = {
          ...(node.profile || {}),
          ...(targetName !== undefined ? { display_name: targetName } : {}),
          ...(targetAvatar !== undefined ? { avatar_url: targetAvatar } : {}),
        };
        nodeChanged = true;
      }
    }

    if (!nodeChanged) return node;
    anyChanged = true;
    return {
      ...node,
      profile: nextProfile,
      replies: nextReplies,
    };
  };

  const next = comments.map(updateNode);
  return anyChanged ? next : comments;
}

export function upsertNotificationInList(
  rows: NotificationLikeRecord[] | undefined,
  incoming: NotificationLikeRecord,
  limit = 50,
): NotificationLikeRecord[] {
  const existing = Array.isArray(rows) ? rows : [];
  const idx = existing.findIndex((n) => n.id === incoming.id);
  if (idx >= 0) {
    const updated = [...existing];
    updated[idx] = { ...updated[idx], ...incoming };
    return updated;
  }
  return [incoming, ...existing].slice(0, limit);
}

export function removeNotificationFromList(
  rows: NotificationLikeRecord[] | undefined,
  notificationId: string,
): NotificationLikeRecord[] {
  if (!Array.isArray(rows)) return [];
  return rows.filter((n) => n.id !== notificationId);
}

/**
 * Exponential backoff with deterministic/bounded jitter for Supabase Realtime reconnects.
 * attempt=0 -> ~1000ms, capped cleanly at maxDelayMs (default 30_000ms).
 */
export function computeReconnectDelayMs(
  attempt: number,
  jitterFactor = 0.5,
  options?: { baseDelayMs?: number; maxDelayMs?: number },
): number {
  const safeAttempt = Math.max(0, Math.min(20, Math.floor(attempt)));
  const base = options?.baseDelayMs ?? 1000;
  const maxDelay = options?.maxDelayMs ?? 30_000;
  const clampedJitter = Math.max(0, Math.min(1, jitterFactor));

  const exponential = Math.min(maxDelay, base * Math.pow(2, safeAttempt));
  // Spread ±20% around exponential window using jitterFactor in [0..1]
  const spread = exponential * 0.2;
  const offset = (clampedJitter * 2 - 1) * spread;
  return Math.max(base, Math.min(maxDelay, Math.round(exponential + offset)));
}

/**
 * Storage orphan cleanup guard: only permits deleting an old asset when:
 * 1) A strictly different replacement URL was already committed to DB,
 * 2) Old URL resolves to the expected Supabase bucket, and
 * 3) Object path is inside `${userId}/` so external OAuth avatars or other users' assets are untouched.
 */
export function getSafeReplacedStoragePath(params: {
  oldUrl?: string | null;
  newUrl?: string | null;
  bucket: string;
  userId?: string | null;
}): string | null {
  const { oldUrl, newUrl, bucket, userId } = params;
  if (!oldUrl || !newUrl || !userId || oldUrl === newUrl) return null;

  const oldPath = extractStorageObjectPath(oldUrl, bucket);
  const newPath = extractStorageObjectPath(newUrl, bucket);
  if (!oldPath || oldPath === newPath) return null;
  if (!oldPath.startsWith(`${userId}/`)) return null;

  return oldPath;
}

export type ReaderSyncAction =
  | { action: "none" }
  | { action: "metadata_only"; preserveSession: true }
  | { action: "file_replaced"; preserveSession: true; remoteUrl: string }
  | { action: "book_deleted"; preserveSession: true };

/**
 * Pure protection policy for active BookReader sessions.
 * Guarantees reading position, active PDF/EPUB/Reflow document, scroll, and audio
 * are never unexpectedly wiped mid-read when metadata updates, file replaces, or deletion occurs.
 */
export function resolveReaderSyncUpdate(params: {
  activeBookId?: string | null;
  pinnedBookUrl?: string | null;
  incomingBook?: { id?: string; book_url?: string | null } | null;
  deleted?: boolean;
}): ReaderSyncAction {
  const { activeBookId, pinnedBookUrl, incomingBook, deleted } = params;
  if (!activeBookId) return { action: "none" };

  if (deleted) {
    return { action: "book_deleted", preserveSession: true };
  }

  if (!incomingBook || (incomingBook.id && incomingBook.id !== activeBookId)) {
    return { action: "none" };
  }

  if (
    pinnedBookUrl &&
    incomingBook.book_url !== undefined &&
    incomingBook.book_url !== pinnedBookUrl
  ) {
    return {
      action: "file_replaced",
      preserveSession: true,
      remoteUrl: incomingBook.book_url || "",
    };
  }

  return { action: "metadata_only", preserveSession: true };
}

export function patchPromotionInList<T extends AppPromotionPatch>(
  list: T[] | undefined,
  incoming: AppPromotionPatch,
  nowMs = Date.now(),
): T[] | undefined {
  if (!Array.isArray(list)) return list;
  let changed = false;
  const next: T[] = [];

  for (const item of list) {
    if (item.id !== incoming.id) {
      if (!item.expires_at || isStatusActive(item.expires_at, nowMs)) {
        next.push(item);
      } else {
        changed = true;
      }
      continue;
    }

    const merged: T = {
      ...item,
      ...incoming,
      views_count:
        typeof incoming.views_count === "number"
          ? Math.max(0, incoming.views_count)
          : item.views_count,
    };

    if (merged.expires_at && !isStatusActive(merged.expires_at, nowMs)) {
      changed = true;
      continue;
    }

    const keysChanged =
      merged.views_count !== item.views_count ||
      merged.caption !== item.caption ||
      merged.link_url !== item.link_url ||
      merged.media_url !== item.media_url ||
      merged.text_content !== item.text_content ||
      merged.expires_at !== item.expires_at;

    if (keysChanged) changed = true;
    next.push(keysChanged ? merged : item);
  }

  return changed ? next : list;
}

export function upsertPromotionInList<T extends AppPromotionPatch>(
  list: T[] | undefined,
  incoming: T,
  nowMs = Date.now(),
): T[] | undefined {
  if (!Array.isArray(list)) return list;
  if (incoming.expires_at && !isStatusActive(incoming.expires_at, nowMs)) {
    return removePromotionFromList(list, incoming.id);
  }

  const existingIdx = list.findIndex((p) => p.id === incoming.id);
  if (existingIdx >= 0) {
    return patchPromotionInList(list, incoming, nowMs);
  }

  const next = [...list.filter((p) => !p.expires_at || isStatusActive(p.expires_at, nowMs)), incoming];
  return next.sort((a, b) => {
    const ta = parseTimestampMs(a.created_at) ?? 0;
    const tb = parseTimestampMs(b.created_at) ?? 0;
    return ta - tb;
  });
}

export function removePromotionFromList<T extends { id: string }>(
  list: T[] | undefined,
  promotionId: string,
): T[] | undefined {
  if (!Array.isArray(list)) return list;
  const filtered = list.filter((p) => p.id !== promotionId);
  return filtered.length === list.length ? list : filtered;
}
