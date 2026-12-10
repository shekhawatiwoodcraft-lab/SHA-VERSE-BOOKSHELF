// Permanent account deletion edge function.
// 1) Verifies the caller's JWT.
// 2) Deletes all storage files owned by the user (prefix = userId) across buckets.
// 3) Runs the dependency-safe DB cleanup (public.delete_user_account, with admin fallback).
// 4) Permanently deletes the Supabase Auth user.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const STORAGE_BUCKETS = ["avatars", "books"];

async function fallbackAdminDbCleanup(
  admin: ReturnType<typeof createClient>,
  userId: string,
): Promise<void> {
  const safeOp = async (op: PromiseLike<unknown>) => {
    try {
      await op;
    } catch {
      // Continue cleanup even if an optional table is absent
    }
  };

  await Promise.all([
    safeOp(admin.from("book_deletion_requests").update({ reviewed_by: null }).eq("reviewed_by", userId)),
    safeOp(admin.from("book_reports").update({ reviewed_by: null }).eq("reviewed_by", userId)),
    safeOp(admin.from("channels").update({ approved_by: null }).eq("approved_by", userId)),
  ]);

  const { data: userChannels } = await admin.from("channels").select("id").eq("user_id", userId);
  const channelIds = (userChannels ?? []).map((c: { id: string }) => c.id).filter(Boolean);
  if (channelIds.length > 0) {
    await safeOp(admin.from("book_analytics_events").delete().in("channel_id", channelIds));
    await safeOp(admin.from("book_reading_sessions").delete().in("channel_id", channelIds));
    await safeOp(admin.from("channel_subscription_events").delete().in("channel_id", channelIds));
    await safeOp(admin.from("channel_analytics").delete().in("channel_id", channelIds));
    await safeOp(admin.from("books").delete().in("channel_id", channelIds));
    await safeOp(admin.from("channels").delete().in("id", channelIds));
  }

  await Promise.all([
    safeOp(admin.from("user_sessions").delete().eq("user_id", userId)),
    safeOp(admin.from("saved_books").delete().eq("user_id", userId)),
    safeOp(admin.from("likes").delete().eq("user_id", userId)),
    safeOp(admin.from("comment_likes").delete().eq("user_id", userId)),
    safeOp(admin.from("book_comments").delete().eq("user_id", userId)),
    safeOp(admin.from("subscriptions").delete().eq("user_id", userId)),
    safeOp(admin.from("book_reading_progress").delete().eq("user_id", userId)),
    safeOp(admin.from("reader_bookmarks").delete().eq("user_id", userId)),
    safeOp(admin.from("book_notes").delete().eq("user_id", userId)),
    safeOp(admin.from("book_loans").delete().eq("user_id", userId)),
    safeOp(admin.from("reading_goals").delete().eq("user_id", userId)),
    safeOp(admin.from("shelves").delete().eq("user_id", userId)),
    safeOp(admin.from("notifications").delete().eq("user_id", userId)),
    safeOp(admin.from("bookshelf_header_ads").delete().eq("owner_id", userId)),
    safeOp(admin.from("book_translations").delete().eq("user_id", userId)),
    safeOp(admin.from("audiobook_jobs").delete().eq("user_id", userId)),
    safeOp(admin.from("audiobook_segments").delete().eq("user_id", userId)),
    safeOp(admin.from("listening_progress").delete().eq("user_id", userId)),
    safeOp(admin.from("user_voice_preferences").delete().eq("user_id", userId)),
    safeOp(admin.from("user_ad_preferences").delete().eq("user_id", userId)),
    safeOp(admin.from("app_promotion_views").delete().eq("viewer_id", userId)),
    safeOp(admin.from("user_roles").delete().eq("user_id", userId)),
  ]);

  await safeOp(admin.from("profiles").delete().eq("id", userId));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authHeader = req.headers.get("Authorization") ?? "";
    const token = authHeader.replace("Bearer ", "").trim();
    if (!token) {
      return new Response(JSON.stringify({ error: "Missing authorization" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Verify the JWT and resolve the user id (cannot be spoofed).
    const { data: userData, error: userErr } = await admin.auth.getUser(token);
    if (userErr || !userData?.user) {
      return new Response(JSON.stringify({ error: "Invalid session" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const userId = userData.user.id;

    // 1) Delete the user's storage files (best-effort per bucket).
    for (const bucket of STORAGE_BUCKETS) {
      try {
        const toRemove: string[] = [];
        const { data: top } = await admin.storage.from(bucket).list(userId, { limit: 1000 });
        for (const entry of top ?? []) {
          if (entry.id === null) {
            const { data: nested } = await admin.storage
              .from(bucket)
              .list(`${userId}/${entry.name}`, { limit: 1000 });
            for (const f of nested ?? []) {
              if (f.id !== null) toRemove.push(`${userId}/${entry.name}/${f.name}`);
            }
          } else {
            toRemove.push(`${userId}/${entry.name}`);
          }
        }
        if (toRemove.length > 0) {
          await admin.storage.from(bucket).remove(toRemove);
        }
      } catch (_e) {
        // Storage cleanup is best-effort and must not block deletion.
      }
    }

    // 2) Dependency-safe database cleanup (with table-level admin fallback).
    const { error: rpcErr } = await admin.rpc("delete_user_account", { p_user_id: userId });
    if (rpcErr) {
      await fallbackAdminDbCleanup(admin, userId);
    }

    // 3) Permanently delete the auth user.
    const { error: delErr } = await admin.auth.admin.deleteUser(userId);
    if (delErr) {
      return new Response(JSON.stringify({ error: `Auth deletion failed: ${delErr.message}` }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ success: true }), {
      status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: String((e as Error)?.message ?? e) }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
