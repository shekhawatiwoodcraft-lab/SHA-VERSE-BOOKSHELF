import type { QueryClient } from "@tanstack/react-query";
import type { RealtimeChannel, RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { BOOK_PUBLIC_COLUMNS } from "@/lib/constants/bookshelf";
import {
  TRENDING_BOOKS_LIMIT,
  rankTrendingBooks,
  sortAuthorsByPopularity,
} from "@/lib/bookshelf/trending";
import {
  computeReconnectDelayMs,
  isSeedBookRecord,
  mergeBookRecord,
  patchBookInList,
  patchChannelInBookList,
  patchChannelList,
  patchProfileInComments,
  patchPromotionInList,
  removeBookFromList,
  removeNotificationFromList,
  removePromotionFromList,
  sanitizePublicProfile,
  shouldApplyRecordVersion,
  upsertBookIntoFeed,
  upsertNotificationInList,
  upsertPromotionInList,
  type AppPromotionPatch,
  type BookPatch,
  type ChannelPatch,
  type CommentLikeNode,
  type NotificationLikeRecord,
  type PublicProfilePatch,
} from "./cachePatchers";

export type RealtimeConnectionState =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "offline";

interface ScopeEntry {
  key: string;
  refs: number;
  channel: RealtimeChannel | null;
  status: string;
  reconnectAttempt: number;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  lastSyncedAt: string;
  hasSubscribedOnce: boolean;
}

type BookDeletionListener = (bookId: string) => void;

const FEED_QUERY_ROOTS = [
  ["books", "feed"],
  ["books", "trending"],
  ["books", "favorites"],
  ["books", "subscribed"],
  ["books", "saved"],
] as const;

function matchesFeedOptions(
  book: BookPatch,
  queryKey: readonly unknown[],
): boolean {
  const opts = (queryKey[2] ?? {}) as {
    page?: number;
    search?: string;
    category?: string;
    channelId?: string | null;
  };
  if (typeof opts.page === "number" && opts.page > 0) return false;
  if (opts.channelId && book.channel_id !== opts.channelId) return false;
  if (opts.category && opts.category !== "All" && book.category !== opts.category) {
    return false;
  }
  if (opts.search && opts.search.trim()) {
    const q = opts.search.trim().toLowerCase();
    const titleMatch = (book.title || "").toLowerCase().includes(q);
    const authorMatch = (book.author || "").toLowerCase().includes(q);
    if (!titleMatch && !authorMatch) return false;
  }
  if (book.visibility && book.visibility !== "public") return false;
  return true;
}

class RealtimeSyncManager {
  private queryClient: QueryClient | null = null;
  private currentUserId: string | null = null;
  private isOnline = true;
  private scopes = new Map<string, ScopeEntry>();
  private recentBookSig = new Map<string, number>();
  private bookDeletionListeners = new Set<BookDeletionListener>();
  private notificationInsertListeners = new Set<(record: NotificationLikeRecord) => void>();
  private stateListeners = new Set<(state: RealtimeConnectionState) => void>();
  private connectionState: RealtimeConnectionState = "idle";
  private lastGlobalSyncAt = new Date().toISOString();

  bindQueryClient(qc: QueryClient) {
    this.queryClient = qc;
    this.exposeDebugHandle();
  }

  setCurrentUserId(userId: string | null) {
    if (this.currentUserId === userId) return;
    const prevUserId = this.currentUserId;
    this.currentUserId = userId;

    if (prevUserId && this.scopes.has(`user:${prevUserId}`)) {
      // Tear down stale user scope channel immediately on account change
      this.teardownChannel(this.scopes.get(`user:${prevUserId}`)!);
    }
    this.exposeDebugHandle();
  }

  subscribeState(listener: (state: RealtimeConnectionState) => void): () => void {
    this.stateListeners.add(listener);
    listener(this.connectionState);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  onBookDeleted(listener: BookDeletionListener): () => void {
    this.bookDeletionListeners.add(listener);
    return () => {
      this.bookDeletionListeners.delete(listener);
    };
  }

  onNotificationInserted(listener: (record: NotificationLikeRecord) => void): () => void {
    this.notificationInsertListeners.add(listener);
    return () => {
      this.notificationInsertListeners.delete(listener);
    };
  }

  getConnectionState(): RealtimeConnectionState {
    return this.connectionState;
  }

  getActiveScopeKeys(): string[] {
    return Array.from(this.scopes.keys());
  }

  getActiveChannelCount(): number {
    let count = 0;
    for (const entry of this.scopes.values()) {
      if (entry.channel) count += 1;
    }
    return count;
  }

  getLastSyncedAt(): string {
    return this.lastGlobalSyncAt;
  }

  private updateAggregateConnectionState() {
    let next: RealtimeConnectionState = "idle";
    if (!this.isOnline) {
      next = "offline";
    } else if (this.scopes.size === 0) {
      next = "idle";
    } else {
      const statuses = Array.from(this.scopes.values()).map((s) => s.status);
      if (statuses.some((s) => s === "SUBSCRIBED")) {
        next = statuses.some((s) => s === "RECONNECTING" || s === "CHANNEL_ERROR" || s === "TIMED_OUT")
          ? "reconnecting"
          : "connected";
      } else if (statuses.some((s) => s === "RECONNECTING" || s === "CHANNEL_ERROR" || s === "TIMED_OUT")) {
        next = "reconnecting";
      } else {
        next = "connecting";
      }
    }

    if (next !== this.connectionState) {
      this.connectionState = next;
      for (const listener of this.stateListeners) {
        try {
          listener(next);
        } catch {
          /* ignore listener error */
        }
      }
    }
  }

  acquireScope(scopeKey: string): () => void {
    if (!scopeKey) return () => {};
    let entry = this.scopes.get(scopeKey);
    if (!entry) {
      entry = {
        key: scopeKey,
        refs: 0,
        channel: null,
        status: "IDLE",
        reconnectAttempt: 0,
        reconnectTimer: null,
        lastSyncedAt: new Date().toISOString(),
        hasSubscribedOnce: false,
      };
      this.scopes.set(scopeKey, entry);
    }

    entry.refs += 1;
    if (!entry.channel && this.isOnline) {
      this.connectScope(entry);
    }
    this.exposeDebugHandle();

    let released = false;
    return () => {
      if (released) return;
      released = true;
      const current = this.scopes.get(scopeKey);
      if (!current) return;
      current.refs = Math.max(0, current.refs - 1);
      if (current.refs === 0) {
        this.teardownChannel(current);
        this.scopes.delete(scopeKey);
        this.updateAggregateConnectionState();
      }
      this.exposeDebugHandle();
    };
  }

  handleNetworkChange(online: boolean) {
    const wasOffline = !this.isOnline;
    this.isOnline = online;
    if (!online) {
      for (const entry of this.scopes.values()) {
        if (entry.reconnectTimer) {
          clearTimeout(entry.reconnectTimer);
          entry.reconnectTimer = null;
        }
      }
      this.updateAggregateConnectionState();
      return;
    }

    if (wasOffline) {
      this.reconnectAllAndReconcile("network_online");
    }
  }

  handleForegroundResume() {
    if (!this.isOnline) return;
    this.reconnectAllAndReconcile("foreground_resume");
  }

  handleAuthTokenRefresh() {
    if (!this.isOnline) return;
    this.reconnectAllAndReconcile("auth_refresh");
  }

  private reconnectAllAndReconcile(reason: string) {
    for (const entry of this.scopes.values()) {
      if (entry.refs <= 0) continue;
      if (!entry.channel || entry.status !== "SUBSCRIBED") {
        entry.reconnectAttempt = 0;
        this.teardownChannel(entry);
        this.connectScope(entry);
      }
    }
    void this.reconcileMissedChanges(reason);
  }

  async reconcileMissedChanges(_reason: string) {
    const qc = this.queryClient;
    if (!qc || !this.isOnline) return;
    const sinceIso = this.lastGlobalSyncAt;
    const nowIso = new Date().toISOString();

    try {
      // Incremental catch-up for books & channels modified since last checkpoint
      const [booksRes, channelsRes] = await Promise.all([
        supabase
          .from("books")
          .select(
            `${BOOK_PUBLIC_COLUMNS}, updated_at, channel:channels!books_channel_id_fkey(id, name, avatar_url, user_id, subscribers_count)`,
          )
          .gte("updated_at", sinceIso)
          .limit(40),
        supabase
          .from("channels")
          .select("*")
          .gte("updated_at", sinceIso)
          .limit(30),
      ]);

      if (!channelsRes.error && Array.isArray(channelsRes.data)) {
        for (const ch of channelsRes.data) {
          this.applyChannelChange("UPDATE", ch as unknown as ChannelPatch);
        }
      }

      if (!booksRes.error && Array.isArray(booksRes.data)) {
        for (const b of booksRes.data) {
          this.applyBookChange("UPDATE", b as unknown as BookPatch, true);
        }
      }
    } catch {
      // Fallback: active queries below still reconcile smoothly
    }

    this.lastGlobalSyncAt = nowIso;

    // Selectively refresh active non-reader queries so counts, notifications, and workspace stay consistent
    await qc.invalidateQueries({
      refetchType: "active",
      predicate: (query) => {
        const key0 = String(query.queryKey[0] ?? "");
        // Never blindly invalidate book-progress while reader is active (BookReader guards initial restore too)
        if (key0 === "book-progress") return false;
        return [
          "books",
          "channels",
          "author-channel",
          "author-books",
          "book",
          "book-comments",
          "book-ratings",
          "book-liked",
          "book-saved",
          "subscribed-book-channels",
          "saved-books",
          "reading-history",
          "workspace-notifications",
          "workspace-shelves",
          "workspace-shelf-books",
          "workspace-goals",
          "workspace-notes",
          "workspace-loans",
          "app-promotions",
          "app-promotion-views",
          "app-promotion-owner-counts",
          "bookshelf-header-ads",
          "admin-bookshelf-header-ads",
          "settings-profile",
          "settings-sessions",
          "admin-book-reports",
          "admin-audit-logs",
          "admin-users-roles",
          "admin-platform-stats",
          "channel-analytics-raw",
          "book-analytics-raw",
          "verification-portal",
          "admin-verification-overview",
          "verified-channels-directory",
        ].includes(key0);
      },
    });
  }

  private teardownChannel(entry: ScopeEntry) {
    if (entry.reconnectTimer) {
      clearTimeout(entry.reconnectTimer);
      entry.reconnectTimer = null;
    }
    if (entry.channel) {
      try {
        void supabase.removeChannel(entry.channel);
      } catch {
        /* ignore removal error */
      }
      entry.channel = null;
    }
    entry.status = "CLOSED";
  }

  private scheduleReconnect(entry: ScopeEntry) {
    if (entry.refs <= 0 || !this.isOnline || entry.reconnectTimer) return;
    const delayMs = computeReconnectDelayMs(entry.reconnectAttempt, Math.random());
    entry.reconnectAttempt += 1;
    entry.status = "RECONNECTING";
    this.updateAggregateConnectionState();

    entry.reconnectTimer = setTimeout(() => {
      entry.reconnectTimer = null;
      if (entry.refs <= 0 || !this.isOnline) return;
      this.teardownChannel(entry);
      this.connectScope(entry);
    }, delayMs);
  }

  private connectScope(entry: ScopeEntry) {
    if (!this.isOnline || entry.refs <= 0) return;

    const channelName = `sv-rt:${entry.key}`;
    const ch = supabase.channel(channelName);
    this.registerScopeHandlers(ch, entry.key);

    entry.channel = ch;
    entry.status = "CONNECTING";
    this.updateAggregateConnectionState();

    ch.subscribe((status) => {
      const current = this.scopes.get(entry.key);
      if (!current || current.channel !== ch) return;

      current.status = status;
      if (status === "SUBSCRIBED") {
        const isRecovery = current.hasSubscribedOnce || current.reconnectAttempt > 0;
        current.hasSubscribedOnce = true;
        current.reconnectAttempt = 0;
        current.lastSyncedAt = new Date().toISOString();
        this.lastGlobalSyncAt = current.lastSyncedAt;
        this.updateAggregateConnectionState();
        if (isRecovery) {
          void this.reconcileMissedChanges(`scope_recovered:${entry.key}`);
        }
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        this.updateAggregateConnectionState();
        if (current.refs > 0 && this.isOnline) {
          this.scheduleReconnect(current);
        }
      }
    });
  }

  private registerScopeHandlers(ch: RealtimeChannel, scopeKey: string) {
    if (scopeKey === "global:books") {
      ch.on(
        "postgres_changes",
        { event: "*", schema: "public", table: "books" },
        (payload) => this.handleBooksRealtime(payload as RealtimePostgresChangesPayload<Record<string, unknown>>),
      )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "channels" },
          (payload) => this.handleChannelsRealtime(payload as RealtimePostgresChangesPayload<Record<string, unknown>>),
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "app_promotions" },
          (payload) => this.handlePromotionsRealtime(payload as RealtimePostgresChangesPayload<Record<string, unknown>>),
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "bookshelf_header_ads" },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["bookshelf-header-ads"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["admin-bookshelf-header-ads"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "platform_payment_settings" },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["verification-portal"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["admin-verification-overview"] });
          },
        );
      return;
    }

    if (scopeKey === "profiles:public") {
      ch.on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "profiles" },
        (payload) => this.handleProfileRealtime(payload as RealtimePostgresChangesPayload<Record<string, unknown>>),
      );
      return;
    }

    if (scopeKey.startsWith("book:")) {
      const bookId = scopeKey.slice("book:".length);
      ch.on(
        "postgres_changes",
        { event: "*", schema: "public", table: "books", filter: `id=eq.${bookId}` },
        (payload) => this.handleBooksRealtime(payload as RealtimePostgresChangesPayload<Record<string, unknown>>),
      )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "likes", filter: `book_id=eq.${bookId}` },
          (payload) => this.handleLikesRealtime(payload as RealtimePostgresChangesPayload<Record<string, unknown>>),
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "book_comments", filter: `book_id=eq.${bookId}` },
          (payload) => this.handleCommentsRealtime(bookId, payload as RealtimePostgresChangesPayload<Record<string, unknown>>),
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "comment_likes" },
          () => {
            this.queryClient?.invalidateQueries({ queryKey: ["book-comments", bookId] });
            this.queryClient?.invalidateQueries({ queryKey: ["comment-liked"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "book_ratings", filter: `book_id=eq.${bookId}` },
          () => {
            const qc = this.queryClient;
            if (!qc) return;
            void qc.invalidateQueries({ queryKey: ["book-ratings", bookId] });
            void qc.invalidateQueries({ queryKey: ["book-user-rating", bookId] });
            void qc.invalidateQueries({ queryKey: ["book", bookId] });
            void qc.invalidateQueries({ queryKey: ["books", "detail", bookId] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "saved_books", filter: `book_id=eq.${bookId}` },
          (payload) => this.handleSavedBookRealtime(payload as RealtimePostgresChangesPayload<Record<string, unknown>>),
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "book_analytics_events", filter: `book_id=eq.${bookId}` },
          () => {
            this.queryClient?.invalidateQueries({ queryKey: ["book-analytics-raw", bookId] });
          },
        );
      return;
    }

    if (scopeKey.startsWith("channel:")) {
      const channelId = scopeKey.slice("channel:".length);
      ch.on(
        "postgres_changes",
        { event: "*", schema: "public", table: "channels", filter: `id=eq.${channelId}` },
        (payload) => this.handleChannelsRealtime(payload as RealtimePostgresChangesPayload<Record<string, unknown>>),
      )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "books", filter: `channel_id=eq.${channelId}` },
          (payload) => this.handleBooksRealtime(payload as RealtimePostgresChangesPayload<Record<string, unknown>>),
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "subscriptions", filter: `channel_id=eq.${channelId}` },
          () => {
            const qc = this.queryClient;
            if (!qc) return;
            void qc.invalidateQueries({ queryKey: ["author-channel", channelId] });
            void qc.invalidateQueries({ queryKey: ["author-subscribed", channelId] });
            void qc.invalidateQueries({ queryKey: ["channel-metrics", channelId] });
            void qc.invalidateQueries({ queryKey: ["channelMetrics", channelId] });
            void qc.invalidateQueries({ queryKey: ["channel-analytics-raw", channelId] });
            void qc.invalidateQueries({ queryKey: ["channels", "books"] });
            void qc.invalidateQueries({ queryKey: ["books", "subscribed"] });
            void qc.invalidateQueries({
              predicate: (q) => {
                const key = q.queryKey[0];
                if (key !== "book" && !(key === "books" && q.queryKey[1] === "detail")) return false;
                const data = q.state.data as { channel_id?: string; channel?: { id?: string } } | null | undefined;
                return data?.channel_id === channelId || data?.channel?.id === channelId;
              },
            });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "book_analytics_events", filter: `channel_id=eq.${channelId}` },
          () => {
            this.queryClient?.invalidateQueries({ queryKey: ["channel-analytics-raw", channelId] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "channel_subscription_events", filter: `channel_id=eq.${channelId}` },
          () => {
            this.queryClient?.invalidateQueries({ queryKey: ["channel-analytics-raw", channelId] });
          },
        );
      return;
    }

    if (scopeKey.startsWith("user:")) {
      const userId = scopeKey.slice("user:".length);
      ch.on(
        "postgres_changes",
        { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` },
        (payload) => this.handleNotificationRealtime(userId, payload as RealtimePostgresChangesPayload<Record<string, unknown>>),
      )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "saved_books", filter: `user_id=eq.${userId}` },
          (payload) => this.handleSavedBookRealtime(payload as RealtimePostgresChangesPayload<Record<string, unknown>>),
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "book_reading_progress", filter: `user_id=eq.${userId}` },
          () => {
            const qc = this.queryClient;
            if (!qc) return;
            void qc.invalidateQueries({ queryKey: ["reading-history", userId] });
            void qc.invalidateQueries({ queryKey: ["workspace-reading-progress", userId] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "reader_bookmarks", filter: `user_id=eq.${userId}` },
          (payload) => {
            const row = (payload.new ?? payload.old) as { book_id?: string } | null;
            if (row?.book_id) {
              void this.queryClient?.invalidateQueries({ queryKey: ["reader-bookmarks", row.book_id, userId] });
            } else {
              void this.queryClient?.invalidateQueries({ queryKey: ["reader-bookmarks"] });
            }
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "subscriptions", filter: `user_id=eq.${userId}` },
          () => {
            const qc = this.queryClient;
            if (!qc) return;
            void qc.invalidateQueries({ queryKey: ["books", "subscribed", userId] });
            void qc.invalidateQueries({ queryKey: ["subscribed-book-channels", userId] });
            void qc.invalidateQueries({ queryKey: ["author-subscribed"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "shelves", filter: `user_id=eq.${userId}` },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["workspace-shelves", userId] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "shelf_books", filter: `user_id=eq.${userId}` },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["workspace-shelf-books", userId] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "reading_goals", filter: `user_id=eq.${userId}` },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["workspace-goals", userId] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "book_notes", filter: `user_id=eq.${userId}` },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["workspace-notes", userId] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "book_loans", filter: `user_id=eq.${userId}` },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["workspace-loans", userId] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "user_sessions", filter: `user_id=eq.${userId}` },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["settings-sessions", userId] });
          },
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "profiles", filter: `id=eq.${userId}` },
          (payload) => this.handleProfileRealtime(payload as RealtimePostgresChangesPayload<Record<string, unknown>>),
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "user_roles", filter: `user_id=eq.${userId}` },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["app-owner-check"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["admin-users-roles"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["verified-channels-directory"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["verification-portal"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "verification_requests", filter: `user_id=eq.${userId}` },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["verification-portal"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["verified-channels-directory"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["channels"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["author-channel"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "logo_status_requests", filter: `user_id=eq.${userId}` },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["verification-portal"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["app-promotions"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "verification_purchases", filter: `user_id=eq.${userId}` },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["verification-portal"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["verified-channels-directory"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "verification_subscriptions", filter: `user_id=eq.${userId}` },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["verification-portal"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["verified-channels-directory"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["channels"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["author-channel"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "verification_promotions", filter: `user_id=eq.${userId}` },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["verification-portal"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["app-promotions"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "verification_promotion_queue" },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["verification-portal"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "verification_usage_quotas", filter: `user_id=eq.${userId}` },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["verification-portal"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "profile_statuses" },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["profile-statuses-directory"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["my-profile-status"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "verification_daily_usage", filter: `user_id=eq.${userId}` },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["my-profile-status"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "verification_refunds", filter: `user_id=eq.${userId}` },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["verification-portal"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "app_promotion_views", filter: `viewer_id=eq.${userId}` },
          (payload) => {
            const row = (payload.eventType === "DELETE" ? payload.old : payload.new) as
              | { promotion_id?: string }
              | undefined;
            if (row?.promotion_id && payload.eventType === "INSERT") {
              this.queryClient?.setQueryData<Set<string>>(["app-promotion-views", userId], (prev) => {
                const next = new Set(prev ?? []);
                next.add(row.promotion_id!);
                return next;
              });
            } else {
              void this.queryClient?.invalidateQueries({ queryKey: ["app-promotion-views", userId] });
            }
          },
        );
      return;
    }

    if (scopeKey === "admin") {
      ch.on(
        "postgres_changes",
        { event: "*", schema: "public", table: "book_reports" },
        () => {
          void this.queryClient?.invalidateQueries({ queryKey: ["admin-book-reports"] });
          void this.queryClient?.invalidateQueries({ queryKey: ["admin-platform-stats"] });
        },
      )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "audit_logs" },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["admin-audit-logs"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "user_roles" },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["admin-users-roles"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["app-owner-check"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["admin-audit-logs"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "profiles" },
          (payload) => {
            if (payload.eventType === "INSERT" || payload.eventType === "DELETE") {
              void this.queryClient?.invalidateQueries({ queryKey: ["admin-users-roles"] });
              void this.queryClient?.invalidateQueries({ queryKey: ["admin-platform-stats"] });
            } else {
              this.handleProfileRealtime(payload as RealtimePostgresChangesPayload<Record<string, unknown>>);
            }
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "user_sessions" },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["admin-platform-stats"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "app_promotion_views" },
          () => this.handlePromotionViewsRealtime(),
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "verification_requests" },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["admin-verification-overview"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["verified-channels-directory"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "logo_status_requests" },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["admin-verification-overview"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["app-promotions"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "platform_payment_settings" },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["admin-verification-overview"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["verification-portal"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "verification_purchases" },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["admin-verification-overview"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["verified-channels-directory"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "verification_subscriptions" },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["admin-verification-overview"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["verified-channels-directory"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["channels"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "verification_promotions" },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["admin-verification-overview"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["app-promotions"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "verification_promotion_queue" },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["admin-verification-overview"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "profile_statuses" },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["admin-verification-overview"] });
            void this.queryClient?.invalidateQueries({ queryKey: ["profile-statuses-directory"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "verification_refunds" },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["admin-verification-overview"] });
          },
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "verification_audit_logs" },
          () => {
            void this.queryClient?.invalidateQueries({ queryKey: ["admin-verification-overview"] });
          },
        );
    }
  }

  private handleBooksRealtime(payload: RealtimePostgresChangesPayload<Record<string, unknown>>) {
    const eventType = payload.eventType;
    const raw = (eventType === "DELETE" ? payload.old : payload.new) as BookPatch | undefined;
    if (!raw?.id) return;

    // Deduplicate identical event arriving across global:books and book:<id> / channel:<id>
    const sig = `${eventType}:${raw.id}:${raw.updated_at || raw.last_activity_at || raw.title || raw.likes_count || ""}`;
    const now = Date.now();
    const lastSeen = this.recentBookSig.get(sig);
    if (lastSeen && now - lastSeen < 250) return;
    this.recentBookSig.set(sig, now);
    if (this.recentBookSig.size > 200) {
      for (const [k, ts] of this.recentBookSig.entries()) {
        if (now - ts > 5000) this.recentBookSig.delete(k);
      }
    }

    this.applyBookChange(eventType, raw, false);
  }

  applyBookChange(
    eventType: "INSERT" | "UPDATE" | "DELETE",
    raw: BookPatch,
    fromReconciliation = false,
  ) {
    const qc = this.queryClient;
    if (!qc || !raw?.id) return;

    if (eventType === "DELETE") {
      for (const listener of this.bookDeletionListeners) {
        try {
          listener(raw.id);
        } catch {
          /* ignore */
        }
      }

      for (const root of FEED_QUERY_ROOTS) {
        qc.setQueriesData<BookPatch[] | undefined>({ queryKey: root }, (prev) =>
          removeBookFromList(prev, raw.id),
        );
      }
      qc.setQueriesData<BookPatch[] | undefined>({ queryKey: ["author-books"] }, (prev) =>
        removeBookFromList(prev, raw.id),
      );
      qc.setQueriesData<Array<{ book?: { id: string } }> | undefined>({ queryKey: ["saved-books"] }, (prev) =>
        Array.isArray(prev) ? prev.filter((row) => row.book?.id !== raw.id) : prev,
      );
      qc.setQueriesData<Array<{ book?: { id: string } }> | undefined>({ queryKey: ["reading-history"] }, (prev) =>
        Array.isArray(prev) ? prev.filter((row) => row.book?.id !== raw.id) : prev,
      );
      qc.setQueriesData<{ rows: BookPatch[]; schemaMissing: boolean } | undefined>(
        { queryKey: ["workspace-books"] },
        (prev) =>
          prev
            ? { ...prev, rows: removeBookFromList(prev.rows, raw.id) ?? [] }
            : prev,
      );

      qc.removeQueries({ queryKey: ["book", raw.id] });
      qc.removeQueries({ queryKey: ["books", "detail", raw.id] });
      void qc.invalidateQueries({ queryKey: ["books", "feed-count"] });
      void qc.invalidateQueries({ queryKey: ["channelMetrics"] });
      void qc.invalidateQueries({ queryKey: ["channel-metrics"] });
      void qc.invalidateQueries({ queryKey: ["channel-analytics-raw"] });
      void qc.invalidateQueries({ queryKey: ["admin-platform-stats"] });
      return;
    }

    if (isSeedBookRecord(raw)) return;

    // Resolve cached channel info if raw Realtime row lacks nested channel join
    let enriched: BookPatch = raw;
    if (!enriched.channel && enriched.channel_id) {
      const channelsList = qc.getQueryData<ChannelPatch[]>(["channels", "books"]);
      const matched =
        channelsList?.find((c) => c.id === enriched.channel_id) ??
        qc.getQueryData<ChannelPatch>(["author-channel", enriched.channel_id]);
      if (matched) {
        enriched = {
          ...enriched,
          channel: {
            id: matched.id,
            name: matched.name || "Author",
            avatar_url: matched.avatar_url ?? null,
            user_id: matched.user_id || "",
            subscribers_count: matched.subscribers_count,
          },
        };
      }
    }

    // Patch single-book queries immediately
    qc.setQueryData<BookPatch | null | undefined>(["book", raw.id], (prev) =>
      prev ? mergeBookRecord(prev, enriched) : prev,
    );
    qc.setQueryData<BookPatch | null | undefined>(["books", "detail", raw.id], (prev) =>
      prev ? mergeBookRecord(prev, enriched) : prev,
    );

    if (eventType === "INSERT") {
      qc.setQueriesData<BookPatch[] | undefined>({ queryKey: ["books", "feed"] }, (prev, queryKey) => {
        if (!Array.isArray(prev)) return prev;
        return upsertBookIntoFeed(prev, enriched, {
          matchesFilter: matchesFeedOptions(enriched, queryKey ?? []),
          prependIfNew: true,
        });
      });

      if (enriched.channel_id) {
        qc.setQueryData<BookPatch[] | undefined>(["author-books", enriched.channel_id], (prev) =>
          upsertBookIntoFeed(prev, enriched, { matchesFilter: true, prependIfNew: true }),
        );
      }

      // If channel wasn't cached yet, softly fetch full join so avatar & channel name populate cleanly
      if (!enriched.channel && !fromReconciliation) {
        void qc.invalidateQueries({ queryKey: ["books", "feed"] });
        void qc.invalidateQueries({ queryKey: ["author-books", enriched.channel_id] });
      }

      void qc.invalidateQueries({ queryKey: ["books", "feed-count"] });
      void qc.invalidateQueries({ queryKey: ["books", "favorites"] });
      void qc.invalidateQueries({ queryKey: ["books", "subscribed"] });
      void qc.invalidateQueries({ queryKey: ["workspace-books"] });
      void qc.invalidateQueries({ queryKey: ["channelMetrics", enriched.channel_id] });
      void qc.invalidateQueries({ queryKey: ["channel-metrics", enriched.channel_id] });
      void qc.invalidateQueries({ queryKey: ["channel-analytics-raw", enriched.channel_id] });
      void qc.invalidateQueries({ queryKey: ["admin-platform-stats"] });
      return;
    }

    // UPDATE: targeted cache patching across all feeds and lists without blowing away scroll
    for (const root of FEED_QUERY_ROOTS) {
      qc.setQueriesData<BookPatch[] | undefined>({ queryKey: root }, (prev) =>
        patchBookInList(prev, enriched),
      );
    }
    if (enriched.channel_id) {
      qc.setQueryData<BookPatch[] | undefined>(["author-books", enriched.channel_id], (prev) =>
        patchBookInList(prev, enriched),
      );
    }
    qc.setQueriesData<Array<{ book?: BookPatch }> | undefined>({ queryKey: ["saved-books"] }, (prev) => {
      if (!Array.isArray(prev)) return prev;
      let changed = false;
      const next = prev.map((row) => {
        if (row.book?.id !== enriched.id) return row;
        changed = true;
        return { ...row, book: mergeBookRecord(row.book, enriched) };
      });
      return changed ? next : prev;
    });
    qc.setQueriesData<Array<{ book?: BookPatch }> | undefined>({ queryKey: ["reading-history"] }, (prev) => {
      if (!Array.isArray(prev)) return prev;
      let changed = false;
      const next = prev.map((row) => {
        if (row.book?.id !== enriched.id) return row;
        changed = true;
        return { ...row, book: mergeBookRecord(row.book, enriched) };
      });
      return changed ? next : prev;
    });
    qc.setQueriesData<{ rows: BookPatch[]; schemaMissing: boolean } | undefined>(
      { queryKey: ["workspace-books"] },
      (prev) =>
        prev ? { ...prev, rows: patchBookInList(prev.rows, enriched) ?? prev.rows } : prev,
    );

    if (enriched.views_count !== undefined || enriched.likes_count !== undefined) {
      qc.setQueriesData<BookPatch[] | undefined>({ queryKey: ["books", "trending"] }, (prev) => {
        if (!Array.isArray(prev)) return prev;
        const patched = patchBookInList(prev, enriched) ?? prev;
        return rankTrendingBooks(patched).slice(0, TRENDING_BOOKS_LIMIT);
      });
      void qc.invalidateQueries({ queryKey: ["books", "trending"] });
    }

    void qc.invalidateQueries({ queryKey: ["book-analytics-raw", raw.id] });
    if (enriched.channel_id) {
      void qc.invalidateQueries({ queryKey: ["channel-analytics-raw", enriched.channel_id] });
      void qc.invalidateQueries({ queryKey: ["channel-metrics", enriched.channel_id] });
      void qc.invalidateQueries({ queryKey: ["channelMetrics", enriched.channel_id] });
    }
  }

  private handleChannelsRealtime(payload: RealtimePostgresChangesPayload<Record<string, unknown>>) {
    const raw = (payload.eventType === "DELETE" ? payload.old : payload.new) as ChannelPatch | undefined;
    if (!raw?.id) return;
    this.applyChannelChange(payload.eventType, raw);
  }

  applyChannelChange(eventType: "INSERT" | "UPDATE" | "DELETE", raw: ChannelPatch) {
    const qc = this.queryClient;
    if (!qc || !raw?.id) return;

    if (eventType === "DELETE") {
      qc.setQueriesData<ChannelPatch[] | undefined>({ queryKey: ["channels"] }, (prev) =>
        Array.isArray(prev) ? prev.filter((c) => c.id !== raw.id) : prev,
      );
      qc.removeQueries({ queryKey: ["author-channel", raw.id] });
      return;
    }

    if (eventType === "INSERT") {
      void qc.invalidateQueries({ queryKey: ["channels"] });
      void qc.invalidateQueries({ queryKey: ["admin-platform-stats"] });
      return;
    }

    // UPDATE: patch channel records + propagate avatar/name/subscribers_count to all cached books!
    qc.setQueriesData<ChannelPatch[] | undefined>({ queryKey: ["channels"] }, (prev) => {
      const patched = patchChannelList(prev, raw);
      if (!Array.isArray(patched) || raw.subscribers_count === undefined) return patched;
      const byId = new Map(patched.map((ch) => [ch.id, ch]));
      const sorted = sortAuthorsByPopularity(
        patched.map((ch) => ({ ...ch, name: ch.name ?? "" })),
      );
      return sorted.map((item) => byId.get(item.id) ?? item);
    });
    qc.setQueryData<ChannelPatch | null | undefined>(["author-channel", raw.id], (prev) => {
      if (!prev) return prev;
      if (!shouldApplyRecordVersion(raw.updated_at, prev.updated_at)) return prev;
      return { ...prev, ...raw };
    });
    qc.setQueryData<ChannelPatch | null | undefined>(["channel-edit", raw.id], (prev) => {
      if (!prev) return prev;
      if (!shouldApplyRecordVersion(raw.updated_at, prev.updated_at)) return prev;
      return { ...prev, ...raw };
    });
    qc.setQueriesData<ChannelPatch[] | undefined>({ queryKey: ["subscribed-book-channels"] }, (prev) =>
      patchChannelList(prev, raw),
    );

    // Propagate updated avatar_url, name, subscribers_count into book feeds & details
    for (const root of FEED_QUERY_ROOTS) {
      qc.setQueriesData<BookPatch[] | undefined>({ queryKey: root }, (prev) =>
        patchChannelInBookList(prev, raw),
      );
    }
    qc.setQueryData<BookPatch[] | undefined>(["author-books", raw.id], (prev) =>
      patchChannelInBookList(prev, raw),
    );
    qc.setQueriesData<BookPatch | null | undefined>({ queryKey: ["book"] }, (prev) => {
      if (!prev || !prev.channel || (prev.channel_id !== raw.id && prev.channel.id !== raw.id)) {
        return prev;
      }
      return {
        ...prev,
        channel: {
          ...prev.channel,
          ...(raw.name !== undefined ? { name: raw.name } : {}),
          ...(raw.avatar_url !== undefined ? { avatar_url: raw.avatar_url } : {}),
          ...(raw.subscribers_count !== undefined ? { subscribers_count: raw.subscribers_count } : {}),
        },
      };
    });
    qc.setQueriesData<BookPatch | null | undefined>({ queryKey: ["books", "detail"] }, (prev) => {
      if (!prev || !prev.channel || (prev.channel_id !== raw.id && prev.channel.id !== raw.id)) {
        return prev;
      }
      return {
        ...prev,
        channel: {
          ...prev.channel,
          ...(raw.name !== undefined ? { name: raw.name } : {}),
          ...(raw.avatar_url !== undefined ? { avatar_url: raw.avatar_url } : {}),
          ...(raw.subscribers_count !== undefined ? { subscribers_count: raw.subscribers_count } : {}),
        },
      };
    });

    if (raw.subscribers_count !== undefined) {
      qc.setQueryData<
        { totalBooks: number; totalViews: number; totalDownloads: number; subscribers: number } | null | undefined
      >(["channelMetrics", raw.id], (prev) =>
        prev ? { ...prev, subscribers: Number(raw.subscribers_count) || 0 } : prev,
      );
    }
    void qc.invalidateQueries({ queryKey: ["channelMetrics", raw.id] });
    void qc.invalidateQueries({ queryKey: ["channel-metrics", raw.id] });
    void qc.invalidateQueries({ queryKey: ["channel-analytics-raw", raw.id] });
    void qc.invalidateQueries({ queryKey: ["verified-channels-directory"] });
    void qc.invalidateQueries({ queryKey: ["verification-portal"] });
  }

  private handleProfileRealtime(payload: RealtimePostgresChangesPayload<Record<string, unknown>>) {
    const profile = sanitizePublicProfile(payload.new);
    if (!profile) return;
    this.applyProfileUpdate(profile);
  }

  applyProfileUpdate(profile: PublicProfilePatch) {
    const qc = this.queryClient;
    if (!qc || !profile.id) return;

    qc.setQueryData<Record<string, unknown> | null | undefined>(
      ["settings-profile", profile.id],
      (prev) => {
        if (!prev) return prev;
        if (!shouldApplyRecordVersion(profile.updated_at, prev.updated_at as string | undefined)) {
          return prev;
        }
        return { ...prev, ...profile };
      },
    );

    qc.setQueriesData<CommentLikeNode[] | undefined>({ queryKey: ["book-comments"] }, (prev) =>
      patchProfileInComments(prev, profile),
    );

    qc.setQueriesData<
      Array<{ user_id: string; profile?: { display_name?: string; avatar_url?: string | null } }> | undefined
    >({ queryKey: ["book-ratings"] }, (prev) => {
      if (!Array.isArray(prev)) return prev;
      let changed = false;
      const next = prev.map((r) => {
        if (r.user_id !== profile.id) return r;
        changed = true;
        return {
          ...r,
          profile: {
            ...(r.profile || {}),
            ...(profile.display_name !== undefined ? { display_name: profile.display_name } : {}),
            ...(profile.avatar_url !== undefined ? { avatar_url: profile.avatar_url } : {}),
          },
        };
      });
      return changed ? next : prev;
    });

    qc.setQueriesData<
      {
        rows: Array<{
          user_id: string;
          display_name?: string;
          avatar_url?: string | null;
          is_deactivated?: boolean;
          is_banned?: boolean;
          banned_at?: string | null;
          ban_reason?: string | null;
        }>;
        schemaMissing: boolean;
      } | undefined
    >({ queryKey: ["admin-users-roles"] }, (prev) => {
      if (!prev?.rows) return prev;
      let changed = false;
      const rows = prev.rows.map((u) => {
        if (u.user_id !== profile.id) return u;
        changed = true;
        return {
          ...u,
          ...(profile.display_name !== undefined ? { display_name: profile.display_name } : {}),
          ...(profile.avatar_url !== undefined ? { avatar_url: profile.avatar_url } : {}),
          ...(profile.is_deactivated !== undefined ? { is_deactivated: profile.is_deactivated } : {}),
          ...(profile.is_banned !== undefined ? { is_banned: profile.is_banned } : {}),
          ...(profile.banned_at !== undefined ? { banned_at: profile.banned_at } : {}),
          ...(profile.ban_reason !== undefined ? { ban_reason: profile.ban_reason } : {}),
        };
      });
      return changed ? { ...prev, rows } : prev;
    });
  }

  private handleLikesRealtime(payload: RealtimePostgresChangesPayload<Record<string, unknown>>) {
    const qc = this.queryClient;
    if (!qc) return;
    const row = (payload.eventType === "DELETE" ? payload.old : payload.new) as
      | { book_id?: string; user_id?: string }
      | undefined;
    if (!row?.book_id) return;

    if (row.user_id && row.user_id === this.currentUserId) {
      qc.setQueryData(["book-liked", row.book_id, row.user_id], payload.eventType !== "DELETE");
    }

    void qc.invalidateQueries({ queryKey: ["book", row.book_id] });
    void qc.invalidateQueries({ queryKey: ["books", "detail", row.book_id] });
    void qc.invalidateQueries({ queryKey: ["book-analytics-raw", row.book_id] });
    void qc.invalidateQueries({ queryKey: ["channel-analytics-raw"] });
  }

  private handleCommentsRealtime(
    bookId: string,
    _payload: RealtimePostgresChangesPayload<Record<string, unknown>>,
  ) {
    const qc = this.queryClient;
    if (!qc) return;
    void qc.invalidateQueries({ queryKey: ["book-comments", bookId] });
    void qc.invalidateQueries({ queryKey: ["book", bookId] });
    void qc.invalidateQueries({ queryKey: ["books", "detail", bookId] });
    void qc.invalidateQueries({ queryKey: ["book-analytics-raw", bookId] });
    void qc.invalidateQueries({ queryKey: ["channel-analytics-raw"] });
  }

  private handleSavedBookRealtime(payload: RealtimePostgresChangesPayload<Record<string, unknown>>) {
    const qc = this.queryClient;
    if (!qc) return;
    const row = (payload.eventType === "DELETE" ? payload.old : payload.new) as
      | { book_id?: string; user_id?: string }
      | undefined;
    if (!row) return;

    if (row.book_id && row.user_id && row.user_id === this.currentUserId) {
      qc.setQueryData(["book-saved", row.book_id, row.user_id], payload.eventType !== "DELETE");
    }
    void qc.invalidateQueries({ queryKey: ["books", "saved"] });
    void qc.invalidateQueries({ queryKey: ["saved-books"] });
    if (row.book_id) {
      void qc.invalidateQueries({ queryKey: ["book-analytics-raw", row.book_id] });
    }
    void qc.invalidateQueries({ queryKey: ["channel-analytics-raw"] });
  }

  private handleNotificationRealtime(
    userId: string,
    payload: RealtimePostgresChangesPayload<Record<string, unknown>>,
  ) {
    const qc = this.queryClient;
    if (!qc) return;

    if (payload.eventType === "DELETE") {
      const oldRow = payload.old as { id?: string } | undefined;
      if (!oldRow?.id) return;
      qc.setQueryData<{ rows: NotificationLikeRecord[]; schemaMissing: boolean } | undefined>(
        ["workspace-notifications", userId],
        (prev) =>
          prev
            ? { ...prev, rows: removeNotificationFromList(prev.rows, oldRow.id!) }
            : prev,
      );
      return;
    }

    const row = payload.new as unknown as NotificationLikeRecord | undefined;
    if (!row?.id) return;

    qc.setQueryData<{ rows: NotificationLikeRecord[]; schemaMissing: boolean } | undefined>(
      ["workspace-notifications", userId],
      (prev) =>
        prev
          ? { ...prev, rows: upsertNotificationInList(prev.rows, row) }
          : { rows: [row], schemaMissing: false },
    );

    if (payload.eventType === "INSERT" && userId === this.currentUserId) {
      for (const listener of this.notificationInsertListeners) {
        try {
          listener(row);
        } catch {
          /* ignore listener error */
        }
      }
    }
  }

  private handlePromotionsRealtime(payload: RealtimePostgresChangesPayload<Record<string, unknown>>) {
    const raw = (payload.eventType === "DELETE" ? payload.old : payload.new) as
      | AppPromotionPatch
      | undefined;
    if (!raw?.id) return;
    this.applyPromotionChange(payload.eventType, raw);
  }

  applyPromotionChange(eventType: "INSERT" | "UPDATE" | "DELETE", raw: AppPromotionPatch) {
    const qc = this.queryClient;
    if (!qc || !raw?.id) return;

    if (eventType === "DELETE") {
      qc.setQueryData<AppPromotionPatch[] | undefined>(["app-promotions"], (prev) =>
        removePromotionFromList(prev, raw.id),
      );
      void qc.invalidateQueries({ queryKey: ["app-promotion-owner-counts"], refetchType: "active" });
      return;
    }

    if (eventType === "INSERT") {
      qc.setQueryData<AppPromotionPatch[] | undefined>(["app-promotions"], (prev) =>
        upsertPromotionInList(prev, raw),
      );
      void qc.invalidateQueries({ queryKey: ["app-promotion-owner-counts"], refetchType: "active" });
      return;
    }

    qc.setQueryData<AppPromotionPatch[] | undefined>(["app-promotions"], (prev) =>
      patchPromotionInList(prev, raw),
    );
    void qc.invalidateQueries({ queryKey: ["app-promotion-owner-counts"], refetchType: "active" });
  }

  private handlePromotionViewsRealtime() {
    const qc = this.queryClient;
    if (!qc) return;
    void qc.invalidateQueries({ queryKey: ["app-promotion-owner-counts"], refetchType: "active" });
    void qc.invalidateQueries({ queryKey: ["app-promotions"], refetchType: "active" });
  }

  private exposeDebugHandle() {
    if (typeof window === "undefined") return;
    (window as unknown as Record<string, unknown>).__SHAVERSE_REALTIME_DEBUG__ = {
      getConnectionState: () => this.connectionState,
      getActiveScopes: () => this.getActiveScopeKeys(),
      getActiveChannelCount: () => this.getActiveChannelCount(),
      getLastSyncedAt: () => this.lastGlobalSyncAt,
      applyBookChange: (
        eventType: "INSERT" | "UPDATE" | "DELETE",
        record: BookPatch,
      ) => this.applyBookChange(eventType, record, false),
      applyChannelChange: (
        eventType: "INSERT" | "UPDATE" | "DELETE",
        record: ChannelPatch,
      ) => this.applyChannelChange(eventType, record),
      applyPromotionChange: (
        eventType: "INSERT" | "UPDATE" | "DELETE",
        record: AppPromotionPatch,
      ) => this.applyPromotionChange(eventType, record),
      applyProfileUpdate: (record: PublicProfilePatch) => this.applyProfileUpdate(record),
      applyNotification: (userId: string, record: NotificationLikeRecord) =>
        this.handleNotificationRealtime(userId, {
          eventType: "INSERT",
          new: record as unknown as Record<string, unknown>,
          old: {},
          schema: "public",
          table: "notifications",
          commit_timestamp: new Date().toISOString(),
          errors: null,
        } as RealtimePostgresChangesPayload<Record<string, unknown>>),
      triggerReconnectReconcile: () => this.reconnectAllAndReconcile("manual_debug"),
    };
  }
}

export const realtimeManager = new RealtimeSyncManager();
