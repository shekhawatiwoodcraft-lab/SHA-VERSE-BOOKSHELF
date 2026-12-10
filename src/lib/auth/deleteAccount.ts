import { supabase } from "@/integrations/supabase/client";
import { resolveClientApiUrl } from "@/lib/ai/apiBase";
import {
  clearUserLocalAccountData,
  deleteCurrentUserAccount,
  isDeleteConfirmationValid,
  type AccountDeletionMethod,
  type AccountDeletionResult,
  type DeleteAccountAdapter,
} from "./deleteAccountCore";

export {
  clearUserLocalAccountData,
  deleteCurrentUserAccount,
  isDeleteConfirmationValid,
  type AccountDeletionMethod,
  type AccountDeletionResult,
  type DeleteAccountAdapter,
};

async function deleteUserStorageObjects(userId: string): Promise<void> {
  const buckets = ["avatars", "books"] as const;
  for (const bucket of buckets) {
    try {
      const { data: top } = await supabase.storage.from(bucket).list(userId, { limit: 1000 });
      const toRemove: string[] = [];
      for (const entry of top ?? []) {
        if (!entry?.name) continue;
        if (entry.id === null) {
          const { data: nested } = await supabase.storage
            .from(bucket)
            .list(`${userId}/${entry.name}`, { limit: 1000 });
          for (const file of nested ?? []) {
            if (file?.name && file.id !== null) {
              toRemove.push(`${userId}/${entry.name}/${file.name}`);
            }
          }
        } else {
          toRemove.push(`${userId}/${entry.name}`);
        }
      }
      if (toRemove.length > 0) {
        await supabase.storage.from(bucket).remove(toRemove);
      }
    } catch {
      // Best-effort cleanup; ignore storage permission or missing bucket errors
    }
  }
}

async function precleanSupabaseRecords(userId: string): Promise<void> {
  await deleteUserStorageObjects(userId);

  const safeRun = async (op: PromiseLike<unknown>) => {
    try {
      await op;
    } catch {
      // Ignore missing optional tables or transient errors
    }
  };

  // Delete user's own books before channels so cascade triggers on books/channel_analytics
  // never collide during profile deletion.
  try {
    const { data: userChannels } = await supabase
      .from("channels")
      .select("id")
      .eq("user_id", userId);
    const channelIds = (userChannels ?? []).map((c) => c.id).filter(Boolean);
    if (channelIds.length > 0) {
      await safeRun(supabase.from("books").delete().in("channel_id", channelIds));
      await safeRun(supabase.from("channels").delete().eq("user_id", userId));
    }
  } catch {
    // Ignore
  }

  await Promise.all([
    safeRun(supabase.from("user_sessions").delete().eq("user_id", userId)),
    safeRun(supabase.from("saved_books").delete().eq("user_id", userId)),
    safeRun(supabase.from("likes").delete().eq("user_id", userId)),
    safeRun(supabase.from("comment_likes").delete().eq("user_id", userId)),
    safeRun(supabase.from("book_comments").delete().eq("user_id", userId)),
    safeRun(supabase.from("subscriptions").delete().eq("user_id", userId)),
    safeRun(supabase.from("book_reading_progress").delete().eq("user_id", userId)),
    safeRun(supabase.from("reader_bookmarks").delete().eq("user_id", userId)),
    safeRun(supabase.from("book_notes").delete().eq("user_id", userId)),
    safeRun(supabase.from("book_loans").delete().eq("user_id", userId)),
    safeRun(supabase.from("reading_goals").delete().eq("user_id", userId)),
    safeRun(supabase.from("shelves").delete().eq("user_id", userId)),
    safeRun(supabase.from("notifications").delete().eq("user_id", userId)),
    safeRun(supabase.from("bookshelf_header_ads").delete().eq("owner_id", userId)),
    safeRun(supabase.from("book_translations").delete().eq("user_id", userId)),
    safeRun(supabase.from("audiobook_jobs").delete().eq("user_id", userId)),
    safeRun(supabase.from("audiobook_segments").delete().eq("user_id", userId)),
    safeRun(supabase.from("listening_progress").delete().eq("user_id", userId)),
    safeRun(supabase.from("user_voice_preferences").delete().eq("user_id", userId)),
    safeRun(supabase.from("user_ad_preferences").delete().eq("user_id", userId)),
    safeRun(supabase.from("app_promotion_views").delete().eq("viewer_id", userId)),
  ]);
}

export async function deleteAuthenticatedUserAccount(
  userId: string,
  confirmationText: string,
): Promise<AccountDeletionResult> {
  return deleteCurrentUserAccount({
    userId,
    confirmationText,
    getAccessToken: async () => {
      const { data } = await supabase.auth.getSession();
      return data.session?.access_token ?? null;
    },
    tryServerDelete: async (accessToken) => {
      if (!accessToken) return { ok: false, status: 401 };
      const resp = await fetch(resolveClientApiUrl("/api/account/delete"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ confirmation: confirmationText.trim() }),
      });
      return { ok: resp.ok, status: resp.status };
    },
    tryEdgeFunctionDelete: async (accessToken) => {
      const fn = await supabase.functions.invoke("delete-account", {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
      });
      const payload = fn.data as { error?: string; success?: boolean } | null;
      return {
        ok: !fn.error && !payload?.error,
        error: fn.error || payload?.error,
      };
    },
    precleanUserOwnedRecords: precleanSupabaseRecords,
    tryRpcDeleteUserAccount: async (uid) => {
      const rpc = await supabase.rpc("delete_user_account", { p_user_id: uid });
      return { error: rpc.error };
    },
    anonymizeAndDeactivateFallback: async (uid) => {
      try {
        await supabase
          .from("profiles")
          .update({
            display_name: "Deleted Account",
            username: `deleted_${uid.replace(/-/g, "").slice(0, 10)}_${Date.now().toString(36)}`,
            bio: null,
            location: null,
            website: null,
            avatar_url: null,
            is_deactivated: true,
            deactivated_at: new Date().toISOString(),
          })
          .eq("id", uid);
      } catch {
        // Continue to deactivate_my_account RPC
      }
      const { error } = await supabase.rpc("deactivate_my_account");
      return { error };
    },
    clearLocalData: (uid) => clearUserLocalAccountData(uid),
  });
}
