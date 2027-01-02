import { useCallback, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { dynamicFrom } from "@/integrations/supabase/dynamic";
import { isSchemaMissingError } from "@/integrations/supabase/config";
import { BOOK_PUBLIC_COLUMNS } from "@/lib/constants/bookshelf";
import { excludeSeedBooks } from "@/modules/bookshelf/lib/seedFilter";
import { useRealtimeScope } from "@/hooks/useRealtimeScope";
import type { Book } from "@/hooks/useBooks";
import {
  getFavoriteAuthorsStorageKey,
  parseStoredFavoriteIds,
  toggleFavoriteId,
} from "@/lib/bookshelf/favoriteAuthors";
import { toast } from "sonner";

// Module-level flag so once we detect the optional table is not deployed,
// subsequent mounts across tabs/pages do not repeat failing 404 requests.
let favoriteAuthorsSchemaMissing = false;

function isTableUnavailableError(error: unknown): boolean {
  if (!error) return false;
  if (isSchemaMissingError(error)) return true;
  const status = (error as { status?: number; statusCode?: number }).status
    ?? (error as { status?: number; statusCode?: number }).statusCode;
  return status === 404;
}

function readLocalFavoriteIds(userId: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    return parseStoredFavoriteIds(window.localStorage.getItem(getFavoriteAuthorsStorageKey(userId)));
  } catch {
    return [];
  }
}

function writeLocalFavoriteIds(userId: string, ids: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(getFavoriteAuthorsStorageKey(userId), JSON.stringify(ids));
  } catch {
    // Ignore storage quota/privacy errors
  }
}

interface ToggleFavoriteVars {
  channelId: string;
  authorName?: string;
  added: boolean;
  prevIds: string[];
  nextIds: string[];
}

/**
 * Per-user Favorite Authors hook.
 * Persists to `public.favorite_authors` when the migration is deployed and gracefully
 * falls back to per-user localStorage (`shaverse:favorite-authors:<userId>`) so each
 * user's favorites stay isolated, instant, persistent, and error-free on all environments.
 */
export const useFavoriteAuthors = () => {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const userId = user?.id ?? null;

  const { data: favoriteIds = [], isLoading } = useQuery({
    queryKey: ["favorite-authors", userId],
    enabled: !!userId,
    queryFn: async () => {
      if (!userId) return [] as string[];
      if (favoriteAuthorsSchemaMissing) {
        return readLocalFavoriteIds(userId);
      }

      const { data, error } = await dynamicFrom<{ channel_id: string }>("favorite_authors")
        .select("channel_id")
        .eq("user_id", userId)
        .order("created_at", { ascending: false });

      if (error) {
        if (isTableUnavailableError(error)) {
          favoriteAuthorsSchemaMissing = true;
        }
        return readLocalFavoriteIds(userId);
      }

      const remoteIds = Array.from(
        new Set(
          (data || [])
            .map((row) => row.channel_id)
            .filter((id): id is string => typeof id === "string" && id.length > 0),
        ),
      );
      writeLocalFavoriteIds(userId, remoteIds);
      return remoteIds;
    },
    staleTime: 1000 * 60 * 2,
  });

  const favoriteIdSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const toggleMutation = useMutation({
    mutationFn: async (params: ToggleFavoriteVars) => {
      if (!userId) {
        throw new Error("AUTH_REQUIRED");
      }
      const { channelId, added, nextIds, authorName } = params;

      if (!favoriteAuthorsSchemaMissing) {
        if (added) {
          const { error } = await dynamicFrom("favorite_authors").insert({
            user_id: userId,
            channel_id: channelId,
          } as never);
          if (error) {
            if (isTableUnavailableError(error)) {
              favoriteAuthorsSchemaMissing = true;
            } else {
              const code = (error as { code?: string }).code;
              if (code !== "23505") {
                throw error;
              }
            }
          }
        } else {
          const { error } = await dynamicFrom("favorite_authors")
            .delete()
            .eq("user_id", userId)
            .eq("channel_id", channelId);
          if (error) {
            if (isTableUnavailableError(error)) {
              favoriteAuthorsSchemaMissing = true;
            } else {
              throw error;
            }
          }
        }
      }

      return { nextIds, added, authorName };
    },
    onError: (err, vars) => {
      if (err instanceof Error && err.message === "AUTH_REQUIRED") {
        toast.info("Please sign in to save your favorite authors.");
        return;
      }
      if (userId) {
        writeLocalFavoriteIds(userId, vars.prevIds);
        queryClient.setQueryData<string[]>(["favorite-authors", userId], vars.prevIds);
      }
      toast.error("Could not update favorite author. Please try again.");
    },
    onSuccess: ({ nextIds, added, authorName }) => {
      if (userId) {
        writeLocalFavoriteIds(userId, nextIds);
        queryClient.setQueryData<string[]>(["favorite-authors", userId], nextIds);
        void queryClient.invalidateQueries({ queryKey: ["books", "favorites", userId] });
      }
      const label = authorName ? `"${authorName}"` : "Author";
      toast.success(
        added
          ? `Added ${label} to your favorites for instant updates.`
          : `Removed ${label} from your favorites.`,
      );
    },
  });

  const isFavorite = useCallback(
    (channelId?: string | null) => Boolean(channelId && favoriteIdSet.has(channelId)),
    [favoriteIdSet],
  );

  const toggleFavorite = useCallback(
    (channelId: string, authorName?: string) => {
      if (!userId) {
        toast.info("Please sign in to favorite authors and get their latest updates.");
        return;
      }
      const normalized = channelId.trim();
      if (!normalized) return;

      // Compute next state synchronously BEFORE mutating so rapid clicks or mutationFn
      // never read an already-updated cache and accidentally invert the toggle.
      const prevIds =
        queryClient.getQueryData<string[]>(["favorite-authors", userId]) ??
        readLocalFavoriteIds(userId);
      const { nextIds, added } = toggleFavoriteId(prevIds, normalized);

      void queryClient.cancelQueries({ queryKey: ["favorite-authors", userId] });
      writeLocalFavoriteIds(userId, nextIds);
      queryClient.setQueryData<string[]>(["favorite-authors", userId], nextIds);

      toggleMutation.mutate({
        channelId: normalized,
        authorName,
        added,
        prevIds,
        nextIds,
      });
    },
    [userId, queryClient, toggleMutation],
  );

  return {
    favoriteIds,
    favoriteIdSet,
    isFavorite,
    toggleFavorite,
    isLoading,
    isToggling: toggleMutation.isPending,
    isSignedIn: Boolean(userId),
  };
};

/**
 * Fetches the newest books uploaded by the user's favorited authors so updates
 * appear immediately inside the Authors tab (kept live via global:books realtime).
 */
export const useFavoriteAuthorBooks = (options: {
  favoriteChannelIds: string[];
  search?: string;
  category?: string;
  limit?: number;
  enabled?: boolean;
}) => {
  const { user } = useAuth();
  const {
    favoriteChannelIds,
    search = "",
    category = "All",
    limit = 12,
    enabled = true,
  } = options;

  const sortedKey = useMemo(
    () => [...favoriteChannelIds].sort().join(","),
    [favoriteChannelIds],
  );

  useRealtimeScope(["global:books"]);

  return useQuery({
    queryKey: ["books", "favorites", user?.id, { ids: sortedKey, search, category, limit }],
    enabled: Boolean(user?.id) && enabled && favoriteChannelIds.length > 0,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      let query = dynamicFrom<Book>("books")
        .select(`${BOOK_PUBLIC_COLUMNS}, channel:channels!books_channel_id_fkey(id, name, avatar_url, user_id)`)
        .in("channel_id", favoriteChannelIds)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(limit);

      query = excludeSeedBooks(query);

      if (search.trim()) {
        const q = search.trim();
        query = query.or(`title.ilike.%${q}%,author.ilike.%${q}%`);
      }

      if (category && category !== "All") {
        query = query.eq("category", category);
      }

      const { data, error } = await query;
      if (error) {
        if (isTableUnavailableError(error)) return [] as Book[];
        throw error;
      }
      return (data || []) as Book[];
    },
    staleTime: 1000 * 60 * 1,
  });
};
