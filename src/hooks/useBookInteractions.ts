import { useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { dynamicFrom } from "@/integrations/supabase/dynamic";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { createIdempotencyKey, recordBookDownload, recordBookView } from "@/lib/analytics/tracking";
import { isSchemaMissingError } from "@/integrations/supabase/config";
import { extractStorageObjectPath } from "@/modules/bookshelf/lib/bookDeletion";
import { useRealtimeScope } from "@/hooks/useRealtimeScope";
import { realtimeManager } from "@/lib/realtime/realtimeManager";
import type { BookPatch } from "@/lib/realtime/cachePatchers";
import { resolveClientApiUrl } from "@/lib/ai/apiBase";

export interface BookRating {
  id: string;
  book_id: string;
  user_id: string;
  rating: number;
  review: string | null;
  created_at: string;
  profile?: {
    display_name: string;
    avatar_url: string | null;
  };
}

export interface BookReadingProgressRow {
  id: string;
  book_id: string;
  user_id: string;
  current_page: number;
  total_pages: number | null;
  last_read_at: string | null;
  completed: boolean | null;
  reading_mode?: "original" | "reflow" | null;
  chapter_id?: string | null;
  block_id?: string | null;
  char_offset?: number | null;
  scroll_position?: number | null;
  document_version?: number | null;
  client_updated_at?: string | null;
}

export interface BookWithChannelRow {
  id: string;
  title: string;
  author: string;
  description: string | null;
  cover_url: string | null;
  book_url: string | null;
  pages: number | null;
  category: string | null;
  language: string | null;
  views_count: number;
  likes_count: number;
  downloads_count: number;
  rating_avg: number | null;
  rating_count: number | null;
  channel_id: string;
  created_at: string;
  channel?: {
    id: string;
    name: string;
    avatar_url: string | null;
    user_id: string;
  } | null;
}

export const useBookInteractions = (bookId?: string) => {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  // Check if book is liked
  const { data: isLiked = false } = useQuery({
    queryKey: ["book-liked", bookId, user?.id],
    queryFn: async () => {
      if (!user?.id || !bookId) return false;
      const { data } = await dynamicFrom<{ id: string }>("likes")
        .select("id")
        .eq("book_id", bookId)
        .eq("user_id", user.id)
        .single();
      return !!data;
    },
    enabled: !!bookId && !!user?.id,
  });

  // Check if book is saved
  const { data: isSaved = false } = useQuery({
    queryKey: ["book-saved", bookId, user?.id],
    queryFn: async () => {
      if (!user?.id || !bookId) return false;
      const { data } = await dynamicFrom<{ id: string }>("saved_books")
        .select("id")
        .eq("book_id", bookId)
        .eq("user_id", user.id)
        .single();
      return !!data;
    },
    enabled: !!bookId && !!user?.id,
  });

  // Get user's rating for this book
  const { data: userRating } = useQuery({
    queryKey: ["book-user-rating", bookId, user?.id],
    queryFn: async () => {
      if (!user?.id || !bookId) return null;
      const { data } = await dynamicFrom<BookRating>("book_ratings")
        .select("*")
        .eq("book_id", bookId)
        .eq("user_id", user.id)
        .single();
      return data;
    },
    enabled: !!bookId && !!user?.id,
  });

  // Get all ratings for book
  const { data: ratings = [] } = useQuery({
    queryKey: ["book-ratings", bookId],
    queryFn: async () => {
      if (!bookId) return [];
      const { data, error } = await dynamicFrom<BookRating>("book_ratings")
        .select("*")
        .eq("book_id", bookId)
        .order("created_at", { ascending: false });
      if (error) {
        if (isSchemaMissingError(error)) return [];
        throw error;
      }
      return data || [];
    },
    enabled: !!bookId,
  });

  // Get reading progress
  const { data: readingProgress } = useQuery({
    queryKey: ["book-progress", bookId, user?.id],
    queryFn: async () => {
      if (!user?.id || !bookId) return null;
      const { data, error } = await dynamicFrom<BookReadingProgressRow>("book_reading_progress")
        .select("*")
        .eq("book_id", bookId)
        .eq("user_id", user.id)
        .maybeSingle();

      if (error) {
        if (isSchemaMissingError(error)) return null;
        throw error;
      }

      return data;
    },
    enabled: !!bookId && !!user?.id,
  });

  // Toggle like
  const toggleLike = useMutation({
    mutationFn: async () => {
      if (!user?.id || !bookId) throw new Error("Not authenticated");

      // Counters are maintained server-side by a trigger on `likes`,
      // so the client only writes the like row itself.
      if (isLiked) {
        const { error } = await dynamicFrom("likes")
          .delete()
          .eq("book_id", bookId)
          .eq("user_id", user.id);
        if (error) throw error;
      } else {
        const { error } = await dynamicFrom("likes")
          .insert({ book_id: bookId, user_id: user.id });
        if (error) throw error;
      }
    },
    onMutate: async () => {
      if (!user?.id || !bookId) return;
      await queryClient.cancelQueries({ queryKey: ["book-liked", bookId, user.id] });
      const prevLiked = queryClient.getQueryData<boolean>(["book-liked", bookId, user.id]);
      const cachedBook =
        queryClient.getQueryData<BookPatch>(["book", bookId]) ??
        queryClient.getQueryData<BookPatch>(["books", "detail", bookId]);
      const prevLikesCount = cachedBook?.likes_count;

      const nextLiked = !isLiked;
      queryClient.setQueryData(["book-liked", bookId, user.id], nextLiked);
      if (typeof prevLikesCount === "number") {
        realtimeManager.applyBookChange("UPDATE", {
          id: bookId,
          likes_count: Math.max(0, prevLikesCount + (nextLiked ? 1 : -1)),
        });
      }
      return { prevLiked, prevLikesCount };
    },
    onError: (_err, _vars, ctx) => {
      if (user?.id && bookId && ctx && ctx.prevLiked !== undefined) {
        queryClient.setQueryData(["book-liked", bookId, user.id], ctx.prevLiked);
      }
      if (bookId && ctx && typeof ctx.prevLikesCount === "number") {
        realtimeManager.applyBookChange("UPDATE", {
          id: bookId,
          likes_count: ctx.prevLikesCount,
        });
      }
      toast.error("Failed to update like");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["book-liked", bookId] });
      queryClient.invalidateQueries({ queryKey: ["book", bookId] });
      queryClient.invalidateQueries({ queryKey: ["books", "detail", bookId] });
      queryClient.invalidateQueries({ queryKey: ["books", "feed"] });
      queryClient.invalidateQueries({ queryKey: ["books", "trending"] });
      queryClient.invalidateQueries({ queryKey: ["books", "subscribed"] });
      queryClient.invalidateQueries({ queryKey: ["books", "saved"] });
      queryClient.invalidateQueries({ queryKey: ["channelMetrics"] });
      queryClient.invalidateQueries({ queryKey: ["channel-analytics-raw"] });
      queryClient.invalidateQueries({ queryKey: ["book-analytics-raw", bookId] });
    },
  });

  // Toggle save
  const toggleSave = useMutation({
    mutationFn: async () => {
      if (!user?.id || !bookId) throw new Error("Not authenticated");

      if (isSaved) {
        const { error } = await dynamicFrom("saved_books")
          .delete()
          .eq("book_id", bookId)
          .eq("user_id", user.id);
        if (error) throw error;
        return false;
      } else {
        const { error } = await dynamicFrom("saved_books")
          .insert({ book_id: bookId, user_id: user.id });
        if (error) throw error;
        return true;
      }
    },
    onMutate: async () => {
      if (!user?.id || !bookId) return;
      await queryClient.cancelQueries({ queryKey: ["book-saved", bookId, user.id] });
      const prevSaved = queryClient.getQueryData<boolean>(["book-saved", bookId, user.id]);
      queryClient.setQueryData(["book-saved", bookId, user.id], !isSaved);
      return { prevSaved };
    },
    onError: (_err, _vars, ctx) => {
      if (user?.id && bookId && ctx && ctx.prevSaved !== undefined) {
        queryClient.setQueryData(["book-saved", bookId, user.id], ctx.prevSaved);
      }
      toast.error("Failed to update library");
    },
    onSuccess: (nowSaved) => {
      toast.success(nowSaved ? "Added to library" : "Removed from library");
      queryClient.invalidateQueries({ queryKey: ["book-saved", bookId] });
      queryClient.invalidateQueries({ queryKey: ["book", bookId] });
      queryClient.invalidateQueries({ queryKey: ["books", "detail", bookId] });
      queryClient.invalidateQueries({ queryKey: ["books", "saved"] });
      queryClient.invalidateQueries({ queryKey: ["saved-books"] });
      queryClient.invalidateQueries({ queryKey: ["channel-analytics-raw"] });
      queryClient.invalidateQueries({ queryKey: ["book-analytics-raw", bookId] });
    },
  });

  // Submit rating
  const submitRating = useMutation({
    mutationFn: async ({ rating, review }: { rating: number; review?: string }) => {
      if (!user?.id || !bookId) throw new Error("Not authenticated");

      const { error } = await dynamicFrom("book_ratings")
        .upsert({
          book_id: bookId,
          user_id: user.id,
          rating,
          review,
          updated_at: new Date().toISOString(),
        }, { onConflict: "book_id,user_id" });

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["book-ratings", bookId] });
      queryClient.invalidateQueries({ queryKey: ["book-user-rating", bookId] });
      queryClient.invalidateQueries({ queryKey: ["book", bookId] });
      queryClient.invalidateQueries({ queryKey: ["books"] });
      toast.success("Rating submitted!");
    },
    onError: () => {
      toast.error("Failed to submit rating");
    },
  });

  // Update reading progress (supports dual Original PDF + Flowing Text coordinates with offline queue)
  const updateProgress = useMutation({
    mutationFn: async (input: {
      currentPage: number;
      totalPages: number;
      readingMode?: "original" | "reflow";
      chapterId?: string;
      blockId?: string;
      charOffset?: number;
      scrollPosition?: number;
      documentVersion?: number;
      clientUpdatedAt?: string;
    }) => {
      if (!user?.id || !bookId) throw new Error("Not authenticated");
      const { currentPage, totalPages } = input;
      if (currentPage < 1 || totalPages < 1) return;

      const completed = currentPage >= totalPages;
      const clientUpdatedAt = input.clientUpdatedAt || new Date().toISOString();
      const pendingKey = `shaverse:pending-progress:${user.id}:${bookId}`;

      const richPayload: Record<string, unknown> = {
        book_id: bookId,
        user_id: user.id,
        current_page: currentPage,
        total_pages: totalPages,
        last_read_at: clientUpdatedAt,
        completed,
        reading_mode: input.readingMode ?? "original",
        chapter_id: input.chapterId ?? null,
        block_id: input.blockId ?? null,
        char_offset: input.charOffset ?? 0,
        scroll_position: input.scrollPosition ?? 0,
        document_version: input.documentVersion ?? 1,
        client_updated_at: clientUpdatedAt,
      };

      const legacyPayload = {
        book_id: bookId,
        user_id: user.id,
        current_page: currentPage,
        total_pages: totalPages,
        last_read_at: clientUpdatedAt,
        completed,
      };

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        try {
          localStorage.setItem(pendingKey, JSON.stringify(richPayload));
        } catch {
          /* ignore storage quota */
        }
        return;
      }

      const { error } = await dynamicFrom("book_reading_progress")
        .upsert(richPayload, { onConflict: "book_id,user_id" });

      if (error) {
        const msg = `${error.code ?? ""} ${error.message ?? ""}`;
        if (/42703|PGRST204|column/i.test(msg)) {
          // Graceful backward compatibility before new SQL migration columns exist
          const legacyRes = await dynamicFrom("book_reading_progress")
            .upsert(legacyPayload, { onConflict: "book_id,user_id" });
          if (!legacyRes.error) {
            try {
              localStorage.removeItem(pendingKey);
            } catch {
              /* ignore */
            }
          }
          return;
        }
        try {
          localStorage.setItem(pendingKey, JSON.stringify(richPayload));
        } catch {
          /* ignore */
        }
        throw error;
      }

      try {
        localStorage.removeItem(pendingKey);
      } catch {
        /* ignore */
      }
    },
  });

  // Increment download count (only after verified download with idempotency key)
  const incrementDownload = useMutation({
    mutationFn: async (idempotencyKey?: string) => {
      if (!bookId) return;
      const key = idempotencyKey || createIdempotencyKey("download", bookId);
      const ok = await recordBookDownload(bookId, key);
      if (!ok) {
        throw new Error("Download counter update failed");
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["book", bookId] });
      queryClient.invalidateQueries({ queryKey: ["books", "detail", bookId] });
      queryClient.invalidateQueries({ queryKey: ["channelMetrics"] });
      queryClient.invalidateQueries({ queryKey: ["channel-analytics-raw"] });
      queryClient.invalidateQueries({ queryKey: ["book-analytics-raw", bookId] });
    },
    onError: (error) => {
      console.error("Download increment failed:", error);
      toast.error("Failed to update download count");
    },
  });

  // Increment view count — deduplicated per session window
  const incrementView = useMutation({
    mutationFn: async () => {
      if (!bookId) return;
      await recordBookView(bookId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["books", "detail", bookId] });
      queryClient.invalidateQueries({ queryKey: ["channel-analytics-raw"] });
      queryClient.invalidateQueries({ queryKey: ["book-analytics-raw", bookId] });
    },
  });

  // Permanently delete book immediately (row + storage files + cache cleanup)
  const deleteBookPermanently = useMutation({
    mutationFn: async () => {
      if (!user?.id || !bookId) throw new Error("Not authenticated");

      // Fetch file URLs before deleting the record so storage files can be cleaned up
      const { data: bookRow } = await supabase
        .from("books")
        .select("id, book_url, cover_url")
        .eq("id", bookId)
        .maybeSingle();

      const { data: deletedRows, error: deleteError } = await supabase
        .from("books")
        .delete()
        .eq("id", bookId)
        .select("id");

      if (deleteError) throw deleteError;
      if (!deletedRows || deletedRows.length === 0) {
        throw new Error("You do not have permission to delete this book or it no longer exists.");
      }

      // Best-effort cleanup of uploaded files from the "books" storage bucket
      const pathsToRemove = [
        extractStorageObjectPath(bookRow?.book_url, "books"),
        extractStorageObjectPath(bookRow?.cover_url, "books"),
      ].filter((p): p is string => Boolean(p));

      if (pathsToRemove.length > 0) {
        try {
          await supabase.storage.from("books").remove(pathsToRemove);
        } catch (storageErr) {
          console.warn("[useBookInteractions] Storage cleanup skipped:", storageErr);
        }
      }

      // Best-effort cleanup if the PDF was stored on Cloudflare R2
      const supabaseBookPath = extractStorageObjectPath(bookRow?.book_url, "books");
      if (bookRow?.book_url && !supabaseBookPath && /^https?:\/\//i.test(bookRow.book_url)) {
        try {
          const { data: sess } = await supabase.auth.getSession();
          const token = sess.session?.access_token;
          if (token) {
            await fetch(resolveClientApiUrl("/api/storage/r2/delete"), {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Requested-With": "XMLHttpRequest",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ publicUrl: bookRow.book_url }),
            });
          }
        } catch {
          /* non-blocking cleanup */
        }
      }
    },
    onSuccess: () => {
      if (bookId) {
        realtimeManager.applyBookChange("DELETE", { id: bookId });
      }
      queryClient.removeQueries({ queryKey: ["book", bookId] });
      queryClient.removeQueries({ queryKey: ["books", "detail", bookId] });
      queryClient.invalidateQueries({ queryKey: ["books"] });
      queryClient.invalidateQueries({ queryKey: ["author-books"] });
      queryClient.invalidateQueries({ queryKey: ["channel-metrics"] });
      queryClient.invalidateQueries({ queryKey: ["channelMetrics"] });
      queryClient.invalidateQueries({ queryKey: ["channel-analytics-raw"] });
      queryClient.invalidateQueries({ queryKey: ["saved-books"] });
      queryClient.invalidateQueries({ queryKey: ["reading-history"] });
      toast.success("Book permanently deleted.");
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : "Failed to delete book";
      toast.error(msg);
    },
  });

  // Submit deletion request (kept for backward compatibility)
  const submitDeletionRequest = useMutation({
    mutationFn: async ({ reason, description }: { reason: string; description?: string }) => {
      if (!user?.id || !bookId) throw new Error("Not authenticated");

      const { error } = await dynamicFrom("book_deletion_requests")
        .insert({
          book_id: bookId,
          user_id: user.id,
          reason,
          description,
        });

      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Deletion confirmed.");
    },
    onError: () => {
      toast.error("Failed to submit deletion confirmation");
    },
  });

  useEffect(() => {
    if (!user?.id || !bookId || typeof window === "undefined") return;
    const pendingKey = `shaverse:pending-progress:${user.id}:${bookId}`;

    const flushPending = async () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      let raw: string | null = null;
      try {
        raw = localStorage.getItem(pendingKey);
      } catch {
        return;
      }
      if (!raw) return;

      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const { error } = await dynamicFrom("book_reading_progress")
          .upsert(parsed, { onConflict: "book_id,user_id" });
        if (error) {
          const msg = `${error.code ?? ""} ${error.message ?? ""}`;
          if (/42703|PGRST204|column/i.test(msg)) {
            const legacy = {
              book_id: parsed.book_id,
              user_id: parsed.user_id,
              current_page: parsed.current_page,
              total_pages: parsed.total_pages,
              last_read_at: parsed.last_read_at,
              completed: parsed.completed,
            };
            const legacyRes = await dynamicFrom("book_reading_progress")
              .upsert(legacy, { onConflict: "book_id,user_id" });
            if (legacyRes.error) return;
          } else {
            return;
          }
        }
        try {
          localStorage.removeItem(pendingKey);
        } catch {
          /* ignore */
        }
        queryClient.invalidateQueries({ queryKey: ["book-progress", bookId, user.id] });
      } catch {
        /* retain queued progress until next online cycle */
      }
    };

    void flushPending();
    const onOnline = () => void flushPending();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void flushPending();
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [user?.id, bookId, queryClient]);

  useRealtimeScope([bookId ? `book:${bookId}` : null]);

  return {
    isLiked,
    isSaved,
    userRating,
    ratings,
    readingProgress,
    toggleLike,
    toggleSave,
    submitRating,
    updateProgress,
    incrementDownload,
    incrementView,
    deleteBookPermanently,
    submitDeletionRequest,
  };
};

// Hook to get user's saved books
export const useSavedBooks = () => {
  const { user } = useAuth();
  useRealtimeScope([user?.id ? `user:${user.id}` : null]);

  return useQuery({
    queryKey: ["saved-books", user?.id],
    queryFn: async () => {
      if (!user?.id) return [];
      const { data, error } = await dynamicFrom<{
        id: string;
        book_id: string;
        user_id: string;
        created_at: string;
        book: BookWithChannelRow | null;
      }>("saved_books")
        .select(`
          *,
          book:books(
            *,
            channel:channels!books_channel_id_fkey(id, name, avatar_url, user_id)
          )
        `)
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });

      if (error) throw error;
      return data || [];
    },
    enabled: !!user?.id,
  });
};

// Hook to get reading history
export const useReadingHistory = () => {
  const { user } = useAuth();
  useRealtimeScope([user?.id ? `user:${user.id}` : null]);

  return useQuery({
    queryKey: ["reading-history", user?.id],
    queryFn: async () => {
      if (!user?.id) return [];
      const { data, error } = await dynamicFrom<
        BookReadingProgressRow & { book: BookWithChannelRow | null }
      >("book_reading_progress")
        .select(`
          *,
          book:books(
            *,
            channel:channels!books_channel_id_fkey(id, name, avatar_url, user_id)
          )
        `)
        .eq("user_id", user.id)
        .order("last_read_at", { ascending: false });

      if (error) throw error;
      return data || [];
    },
    enabled: !!user?.id,
  });
};
