import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { dynamicFrom } from "@/integrations/supabase/dynamic";
import { useAuth } from "@/contexts/AuthContext";
import { Book } from "@/hooks/useBooks";
import { useEffect, useMemo } from "react";
import { BOOK_PUBLIC_COLUMNS, HIDE_SEED_BOOKS, SEED_BOOK_URL } from "@/lib/constants/bookshelf";
import { excludeSeedBooks, filterSeedBooks } from "@/modules/bookshelf/lib/seedFilter";
import { isSchemaMissingError } from "@/integrations/supabase/config";
import { useRealtimeScope } from "@/hooks/useRealtimeScope";

/**
 * Returns the set of "seed-only" author channel IDs — channels whose books are
 * ALL demo/seed books (book_url === SEED_BOOK_URL) with no real uploads. These
 * are the fake demo authors and should be hidden from author listings.
 *
 * Non-destructive: nothing is deleted; flip HIDE_SEED_BOOKS to false to reveal.
 * A channel with zero books is NOT treated as seed (genuine new authors are kept).
 */
export const useSeedAuthorChannelIds = () => {
    const { data } = useQuery({
        queryKey: ["seed-author-channel-ids"],
        queryFn: async () => {
            if (!HIDE_SEED_BOOKS) return [] as string[];

            // Channel IDs that have at least one seed book.
            const { data: seedRows } = await supabase
                .from("books")
                .select("channel_id")
                .eq("book_url", SEED_BOOK_URL);

            // Channel IDs that have at least one REAL (non-seed) book.
            const { data: realRows } = await supabase
                .from("books")
                .select("channel_id")
                .or(`book_url.is.null,book_url.neq.${SEED_BOOK_URL}`);

            const realIds = new Set((realRows || []).map((r) => r.channel_id));
            const hidden = new Set<string>();
            for (const r of seedRows || []) {
                const id = r.channel_id;
                if (id && !realIds.has(id)) hidden.add(id);
            }
            return Array.from(hidden);
        },
        staleTime: 1000 * 60 * 5,
    });

    return useMemo(() => new Set(data || []), [data]);
};

/**
 * Convenience helper to strip seed-only author channels from a channel list.
 */
export const useVisibleBookChannels = <T extends { id: string }>(
    channels: T[] | null | undefined,
): T[] => {
    const hidden = useSeedAuthorChannelIds();
    return useMemo(() => {
        if (!channels) return [];
        if (!HIDE_SEED_BOOKS || hidden.size === 0) return channels;
        return channels.filter((c) => !hidden.has(c.id));
    }, [channels, hidden]);
};

import {
    TRENDING_BOOKS_LIMIT,
    getCurrentWeekWindow,
    rankTrendingBooks,
    sortDiscoverBooks,
    type WeeklyEventCounts,
} from "@/lib/bookshelf/trending";

export const useBookFeed = (options: {
    page?: number;
    limit?: number;
    search?: string;
    category?: string;
    channelId?: string;
} = {}) => {
    const {
        page = 0,
        limit = 20,
        search = "",
        category = "All",
        channelId,
    } = options;

    return useQuery({
        queryKey: ["books", "feed", { page, limit, search, category, channelId }],
        queryFn: async () => {
            let query = supabase
                .from("books")
                .select(`
          ${BOOK_PUBLIC_COLUMNS},
          channel:channels!books_channel_id_fkey(id, name, avatar_url, user_id)
        `)
                .order("created_at", { ascending: false })
                .order("id", { ascending: false });

            // Hide demo/seed books (non-destructive, reversible)
            query = excludeSeedBooks(query);

            if (channelId) {
                query = query.eq("channel_id", channelId);
            }

            if (search) {
                query = query.or(`title.ilike.%${search}%,author.ilike.%${search}%`);
            }

            if (category && category !== "All") {
                query = query.eq("category", category);
            }

            // Pagination
            query = query.range(page * limit, (page + 1) * limit - 1);

            const { data, error } = await query;
            if (error) {
                if (isSchemaMissingError(error)) return [];
                throw error;
            }
            return sortDiscoverBooks((data || []) as Book[]);
        },
        placeholderData: (previousData) => previousData,
        staleTime: 1000 * 60 * 1, // 1 minute stale time
    });
};

export const useBookFeedCount = (options: {
    search?: string;
    category?: string;
    channelId?: string;
    enabled?: boolean;
} = {}) => {
    const {
        search = "",
        category = "All",
        channelId,
        enabled = true,
    } = options;

    return useQuery({
        queryKey: ["books", "feed-count", { search, category, channelId }],
        enabled,
        queryFn: async () => {
            let query = supabase
                .from("books")
                .select("id", { count: "exact", head: true });

            query = excludeSeedBooks(query);

            if (channelId) {
                query = query.eq("channel_id", channelId);
            }

            if (search) {
                query = query.or(`title.ilike.%${search}%,author.ilike.%${search}%`);
            }

            if (category && category !== "All") {
                query = query.eq("category", category);
            }

            const { count, error } = await query;
            if (error) {
                if (isSchemaMissingError(error)) return null;
                return null;
            }
            return typeof count === "number" ? count : null;
        },
        staleTime: 1000 * 60 * 1,
    });
};

export const useTrendingBooks = (category: string = "All") => {
    const weekWindow = getCurrentWeekWindow();
    const queryClient = useQueryClient();

    // Auto-rollover timer: when the ISO week finishes, refresh Trending automatically
    useEffect(() => {
        const delay = Math.min(weekWindow.msUntilNextWeek, 60 * 60 * 1000);
        const timer = window.setTimeout(() => {
            queryClient.invalidateQueries({ queryKey: ["books", "trending"] });
        }, delay);
        return () => window.clearTimeout(timer);
    }, [weekWindow.weekKey, weekWindow.msUntilNextWeek, queryClient]);

    return useQuery({
        queryKey: ["books", "trending", category, weekWindow.weekKey],
        queryFn: async () => {
            let query = supabase
                .from("books")
                .select(`
          ${BOOK_PUBLIC_COLUMNS},
          channel:channels!books_channel_id_fkey(id, name, avatar_url, user_id)
        `)
                .order("views_count", { ascending: false })
                .order("likes_count", { ascending: false })
                .limit(30);

            // Hide demo/seed books (non-destructive, reversible)
            query = excludeSeedBooks(query);

            if (category && category !== "All") {
                query = query.eq("category", category);
            }

            const { data, error } = await query;
            if (error) {
                if (isSchemaMissingError(error)) return [];
                throw error;
            }
            const candidateBooks = (data || []) as Book[];
            if (candidateBooks.length === 0) return [];

            // Also incorporate weekly engagement events if table is present
            const weeklyByBook: Record<string, WeeklyEventCounts> = {};
            try {
                const bookIds = candidateBooks.map((b) => b.id);
                const { data: evRows, error: evErr } = await dynamicFrom<{
                    book_id: string;
                    event_type: string;
                }>("book_analytics_events")
                    .select("book_id, event_type")
                    .in("book_id", bookIds)
                    .gte("created_at", weekWindow.weekStartIso)
                    .lt("created_at", weekWindow.weekEndIso)
                    .limit(500);

                if (!evErr && Array.isArray(evRows)) {
                    for (const ev of evRows) {
                        if (!weeklyByBook[ev.book_id]) {
                            weeklyByBook[ev.book_id] = { views: 0, likes: 0, downloads: 0, comments: 0, shares: 0 };
                        }
                        if (ev.event_type === "view") weeklyByBook[ev.book_id].views += 1;
                        else if (ev.event_type === "like") weeklyByBook[ev.book_id].likes += 1;
                        else if (ev.event_type === "download") weeklyByBook[ev.book_id].downloads += 1;
                        else if (ev.event_type === "comment") weeklyByBook[ev.book_id].comments += 1;
                        else if (ev.event_type === "share") weeklyByBook[ev.book_id].shares += 1;
                    }
                }
            } catch {
                // Fallback gracefully to lifetime views + likes when event table isn't deployed
            }

            return rankTrendingBooks(
                candidateBooks,
                Object.keys(weeklyByBook).length > 0 ? weeklyByBook : undefined,
            ).slice(0, TRENDING_BOOKS_LIMIT);
        },
        staleTime: 1000 * 60 * 2,
    });
};

export const useSubscribedBooks = (options: {
    search?: string;
    category?: string;
    channelId?: string | null;
    page?: number;
    limit?: number;
    enabled?: boolean;
} = {}) => {
    const { user } = useAuth();
    const { search = "", category = "All", channelId = null, page = 0, limit = 20, enabled = true } = options;

    useRealtimeScope([user?.id ? `user:${user.id}` : null]);

    return useQuery({
        queryKey: ["books", "subscribed", user?.id, { search, category, channelId: channelId ?? null, page }],
        queryFn: async () => {
            if (!user?.id) return [];

            const { data: subs } = await dynamicFrom<{ channel_id: string }>("subscriptions")
                .select("channel_id")
                .eq("user_id", user.id);

            if (!subs || subs.length === 0) return [];

            const channelIds = subs.map((s) => s.channel_id);
            if (channelId && !channelIds.includes(channelId)) return [];

            let query = dynamicFrom<Book>("books")
                .select(`${BOOK_PUBLIC_COLUMNS}, channel:channels!books_channel_id_fkey(id, name, avatar_url, user_id)`)
                .order("created_at", { ascending: false });

            if (channelId) {
                query = query.eq("channel_id", channelId);
            } else {
                query = query.in("channel_id", channelIds);
            }

            // Hide demo/seed books (non-destructive, reversible)
            query = excludeSeedBooks(query);

            if (search) {
                query = query.or(`title.ilike.%${search}%,author.ilike.%${search}%`);
            }

            if (category && category !== "All") {
                query = query.eq("category", category);
            }

            query = query.range(page * limit, (page + 1) * limit - 1);

            const { data: books, error } = await query;

            if (error) {
                if (isSchemaMissingError(error)) return [];
                throw error;
            }
            return (books || []) as Book[];
        },
        enabled: !!user?.id && enabled,
    });
};

export const useSavedBooks = (options: { search?: string; category?: string; page?: number; limit?: number; enabled?: boolean } = {}) => {
    const { user } = useAuth();
    const { search = "", category = "All", page = 0, limit = 20, enabled = true } = options;

    useRealtimeScope([user?.id ? `user:${user.id}` : null]);

    return useQuery({
        queryKey: ["books", "saved", user?.id, { search, category, page }],
        queryFn: async () => {
            if (!user?.id) return [];

            let query = dynamicFrom<{ id: string; book: Book | null }>("saved_books")
                .select(`
            id,
            book:books!inner(${BOOK_PUBLIC_COLUMNS}, channel:channels!books_channel_id_fkey(id, name, avatar_url, user_id))
          `)
                .eq("user_id", user.id)
                .order("created_at", { ascending: false });

            // Note: For deep filtering on 'book' relation, Supabase/Postgrest syntax can be complex.
            // This simple filtering might fail if syntax is improper for joined tables.
            // Ideally we rely on IDs or use RLS. 
            // For now, we will assume basic fetching and client side filtering if the complex query fails,
            // BUT the prompt requested Server Side.
            // Correct PostgREST syntax for nested filter: books.title.ilike

            if (search) {
                query = query.or(`title.ilike.%${search}%,author.ilike.%${search}%`, { foreignTable: 'books' });
            }

            if (category && category !== "All") {
                query = query.eq('books.category', category);
            }

            query = query.range(page * limit, (page + 1) * limit - 1);

            const { data, error } = await query;

            if (error) {
                if (isSchemaMissingError(error)) return [];
                throw error;
            }
            const savedBooks = data?.map(d => d.book).filter(Boolean) as Book[] || [];
            // Hide demo/seed books (non-destructive, reversible)
            return filterSeedBooks(savedBooks);
        },
        enabled: !!user?.id && enabled,
    });
};

export const useBook = (bookId?: string) => {
    const query = useQuery({
        queryKey: ["books", "detail", bookId],
        queryFn: async () => {
            if (!bookId) return null;

            const { data, error } = await supabase
                .from("books")
                .select(`
          ${BOOK_PUBLIC_COLUMNS},
          channel:channels!books_channel_id_fkey(id, name, avatar_url, user_id, subscribers_count)
        `)
                .eq("id", bookId)
                .single();

            if (error) {
                if (isSchemaMissingError(error)) return null;
                throw error;
            }
            return data;
        },
        enabled: !!bookId,
        staleTime: 0, // always fresh — realtime handles updates
    });

    const channelId = (query.data as { channel?: { id?: string } | null } | null)?.channel?.id;
    useRealtimeScope([
        bookId ? `book:${bookId}` : null,
        channelId ? `channel:${channelId}` : null,
    ]);

    return query;
};

export interface SubscribedBookChannel {
    id: string;
    name: string;
    avatar_url: string | null;
    banner_url: string | null;
    description: string | null;
    subscribers_count: number | null;
    channel_type: string | null;
}

/**
 * Returns the list of book-type channels the current user is subscribed to.
 * Realtime: handled via shared user scope.
 */
export const useSubscribedBookChannels = (options: { enabled?: boolean } = {}) => {
    const { user } = useAuth();
    const { enabled = true } = options;

    useRealtimeScope([user?.id ? `user:${user.id}` : null]);

    return useQuery({
        queryKey: ["subscribed-book-channels", user?.id],
        queryFn: async () => {
            if (!user?.id) return [];
            const { data, error } = await dynamicFrom<{
                channel_id: string;
                channels: SubscribedBookChannel | null;
            }>("subscriptions")
                .select(`
                    channel_id,
                    channels:channel_id!inner (
                        id,
                        name,
                        avatar_url,
                        banner_url,
                        description,
                        subscribers_count,
                        channel_type
                    )
                `)
                .eq("user_id", user.id)
                .eq("channels.channel_type", "books");

            if (error) {
                if (isSchemaMissingError(error)) return [];
                throw error;
            }
            return (data || [])
                .map((row) => row.channels)
                .filter((ch): ch is SubscribedBookChannel => Boolean(ch));
        },
        enabled: !!user?.id && enabled,
    });
};
