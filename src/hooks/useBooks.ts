import { useQueryClient, useMutation } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { triggerImageCompression } from "@/lib/compressImage";
import { compressImage } from "@/lib/media/compressImage";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { useBookFeed, useTrendingBooks } from "./useBookFeeds";
import { generateFileHash, checkBookDuplicate } from "@/modules/bookshelf/lib/fileHash";
import { BOOK_PUBLIC_COLUMNS } from "@/lib/constants/bookshelf";
import { isSchemaMissingError, SCHEMA_SETUP_HINT } from "@/integrations/supabase/config";
import { useRealtimeScope } from "@/hooks/useRealtimeScope";
import { realtimeManager } from "@/lib/realtime/realtimeManager";
import type { BookPatch } from "@/lib/realtime/cachePatchers";
import { resolveClientApiUrl } from "@/lib/ai/apiBase";
import {
  isSupportedBookUploadFile,
  PDF_ONLY_UPLOAD_MESSAGE,
} from "@/modules/bookshelf/lib/bookMetadataHeuristics";

export interface Book {
  id: string;
  title: string;
  author: string;
  description: string | null;
  cover_url: string | null;
  book_url: string | null;
  pages: number | null;
  channel_id: string;
  category: string | null;
  language: string | null;
  views_count: number;
  likes_count: number;
  downloads_count?: number;
  comments_count: number;
  rating_avg?: number;
  rating_count?: number;
  comments_enabled?: boolean;
  created_at: string;
  channel?: {
    id: string;
    name: string;
    avatar_url: string | null;
    user_id: string;
    subscribers_count?: number;
  };
}

export const useBooks = (options: {
  channelId?: string;
  page?: number;
  limit?: number;
  search?: string;
  category?: string;
} = {}) => {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const { data: books = [], isLoading: isFeedLoading, refetch } = useBookFeed(options);
  const { data: trendingBooks = [], isLoading: isTrendingLoading } = useTrendingBooks(options.category);

  const uploadBook = useMutation({
    mutationFn: async ({
      title,
      subtitle,
      author,
      description,
      coverFile,
      bookFile,
      pages,
      channelId,
      category,
      language,
      tags,
      visibility,
      ageRestriction,
      commentsEnabled,
      ratingsEnabled,
      isbn,
      publisher,
      publicationDate,
      silent,
      precomputedFileHash,
    }: {
      title: string;
      subtitle?: string;
      author: string;
      description?: string;
      coverFile?: File;
      bookFile?: File;
      pages?: number;
      channelId: string;
      category?: string;
      language?: string;
      tags?: string[];
      visibility?: string;
      ageRestriction?: string;
      commentsEnabled?: boolean;
      ratingsEnabled?: boolean;
      isbn?: string;
      publisher?: string;
      publicationDate?: string;
      silent?: boolean;
      precomputedFileHash?: string;
    }) => {
      if (!user?.id) throw new Error("Not authenticated");

      if (bookFile && !isSupportedBookUploadFile(bookFile)) {
        throw new Error(PDF_ONLY_UPLOAD_MESSAGE);
      }

      let coverUrl = null;
      let bookUrl = null;
      let fileHash: string | null = precomputedFileHash || null;

      // PHASE 1: Pre-flight anti-duplication check (file fingerprint + metadata)
      if (bookFile) {
        if (!silent) toast.loading("Scanning for duplicates...", { id: "dup-check" });
        if (!fileHash) {
          fileHash = await generateFileHash(bookFile);
        }
        const dup = await checkBookDuplicate({
          fileHash,
          title,
          author,
        });
        if (!silent) toast.dismiss("dup-check");
        if (dup.isDuplicate) {
          const reason =
            dup.matchType === "file"
              ? "This exact file already exists in the SHA-VERSE library."
              : `A book with this title and author already exists ("${dup.existingBook?.title}" by ${dup.existingBook?.author}).`;
          throw new Error(reason);
        }
        if (!silent) toast.success("File verified — no duplicates found", { duration: 1500 });
      } else {
        // No file: still check metadata-level duplicates
        const dup = await checkBookDuplicate({ title, author });
        if (dup.isDuplicate) {
          throw new Error(
            `A book with this title and author already exists ("${dup.existingBook?.title}" by ${dup.existingBook?.author}).`
          );
        }
      }

      // Upload cover image to books bucket (compressed)
      if (coverFile) {
        const cover = await compressImage(coverFile);
        const coverExt = cover.name.split(".").pop() || "jpg";
        const uniqueSuffix = Math.random().toString(36).slice(2, 8);
        const coverName = `${user.id}/covers/${Date.now()}_${uniqueSuffix}.${coverExt}`;

        const { error: coverError } = await supabase.storage
          .from("books")
          .upload(coverName, cover);

        if (coverError) throw coverError;

        const { data: coverData } = supabase.storage
          .from("books")
          .getPublicUrl(coverName);

        coverUrl = coverData.publicUrl;
        // Background: generate optimized WebP variants for the cover (gated)
        triggerImageCompression("books", coverName);
      }

      // Upload book file to books bucket
      if (bookFile) {
        const bookExt = bookFile.name.split(".").pop() || "pdf";
        const uniqueSuffix = Math.random().toString(36).slice(2, 8);
        const bookName = `${user.id}/files/${Date.now()}_${uniqueSuffix}.${bookExt}`;

        const { error: bookError } = await supabase.storage
          .from("books")
          .upload(bookName, bookFile);

        if (bookError) throw bookError;

        const { data: bookData } = supabase.storage
          .from("books")
          .getPublicUrl(bookName);

        bookUrl = bookData.publicUrl;
      }

      // Create book record
      const { data, error } = await supabase
        .from("books")
        .insert({
          title,
          subtitle: subtitle || undefined,
          author,
          description,
          cover_url: coverUrl,
          book_url: bookUrl,
          pages,
          channel_id: channelId,
          category,
          language: language || 'English',
          tags: tags || [],
          visibility: visibility || 'public',
          age_restriction: ageRestriction || 'none',
          comments_enabled: commentsEnabled !== false,
          ratings_enabled: ratingsEnabled !== false,
          isbn: isbn || undefined,
          publisher: publisher || undefined,
          publication_date: publicationDate || undefined,
          file_hash: fileHash || undefined,
        } as never)
        .select(BOOK_PUBLIC_COLUMNS)
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: (data, variables) => {
      if (data) {
        realtimeManager.applyBookChange("INSERT", data as unknown as BookPatch, true);
        const uploadedBook = data as unknown as {
          id?: string;
          book_url?: string | null;
          title?: string;
          author?: string;
          language?: string | null;
        };
        const isPdf =
          variables?.bookFile?.type === "application/pdf" ||
          /\.pdf(?:\?|$)/i.test(uploadedBook.book_url || "");
        if (isPdf && uploadedBook.id && uploadedBook.book_url) {
          void (async () => {
            try {
              const { data: sess } = await supabase.auth.getSession();
              const token = sess.session?.access_token;
              if (!token) return;
              await fetch(resolveClientApiUrl("/api/pdf/process"), {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "X-Requested-With": "XMLHttpRequest",
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                  bookId: uploadedBook.id,
                  sourceUrl: uploadedBook.book_url,
                  title: uploadedBook.title,
                  author: uploadedBook.author,
                  ocrLanguage: uploadedBook.language || undefined,
                }),
              });
            } catch {
              /* non-blocking background conversion; book upload still succeeded */
            }
          })();
        }
      }
      // Also softly invalidate subscribed/feed queries so joined metadata reconciles
      queryClient.invalidateQueries({ queryKey: ["books", "feed"] });
      queryClient.invalidateQueries({ queryKey: ["books", "subscribed"] });
      if (!variables?.silent) {
        toast.success("Book uploaded successfully!");
      }
    },
    onError: (error, variables) => {
      console.error('Book upload failed:', error);
      if (variables?.silent) return;

      if (isSchemaMissingError(error)) {
        toast.error(SCHEMA_SETUP_HINT);
        return;
      }

      // Handle specific error types
      const msg = error.message || '';
      if (msg.includes('already exists in the SHA-VERSE library') || msg.includes('book with this title and author already exists')) {
        toast.error(msg);
      } else if (msg.includes('idx_books_file_hash_unique') || msg.includes('idx_books_title_author_unique') || msg.includes('duplicate key')) {
        toast.error('This book already exists in the SHA-VERSE library.');
      } else if (msg.includes('storage_limit_exceeded')) {
        toast.error('Storage limit exceeded. Please upgrade your plan or remove some files.');
      } else if (msg.includes('file_size_limit')) {
        toast.error('File too large. Maximum file size is 100MB.');
      } else if (msg.includes('invalid_file_format') || msg.includes('Only PDF books')) {
        toast.error(PDF_ONLY_UPLOAD_MESSAGE);
      } else if (msg.includes('not_authenticated')) {
        toast.error('Please sign in to upload books.');
      } else {
        toast.error(`Upload failed: ${msg}`);
      }
    },
  });

  const incrementViews = useMutation({
    mutationFn: async (bookId: string) => {
      // Server-side, rate-limited atomic increment (client cannot write metric columns)
      await supabase.rpc("increment_book_views", { book_id: bookId });
    },

    onSuccess: (data, bookId) => {
      // Only invalidate trending and the specific book, NOT the main feed
      queryClient.invalidateQueries({ queryKey: ["books", "trending"] });
      // We can optionally invalidate the specific book if we are viewing it
      // queryClient.invalidateQueries({ queryKey: ["books", "detail", bookId] });
    }
  });

  // Shared ref-counted real-time subscription via central RealtimeSyncManager
  useRealtimeScope(["global:books"]);

  return {
    books,
    trendingBooks,
    isLoading: isFeedLoading || isTrendingLoading,
    uploadBook,
    incrementViews,
    refetch,
  };
};
