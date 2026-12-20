import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { isSchemaMissingError } from "@/integrations/supabase/config";
import { compressImage } from "@/lib/media/compressImage";
import { resolveClientApiUrl } from "@/lib/ai/apiBase";
import { useAuth } from "@/contexts/AuthContext";
import {
  getIstDateKey,
  getNextIstMidnightIso,
  validateStatusMediaFile,
  type ProfileStatusLifecycleState,
  type ProfileStatusMediaType,
  type ValidatedProfileStatusInput,
} from "@/modules/verification/lib/dailyStatusRules";

export interface ProfileStatusDirectoryEntry {
  id: string;
  user_id: string;
  channel_id: string | null;
  plan_slug: "blue" | "gold" | "admin";
  media_type: ProfileStatusMediaType;
  media_url: string | null;
  text_content: string | null;
  background_color: string;
  caption: string | null;
  link_url: string | null;
  started_at: string;
  expires_at: string;
  channel_name?: string | null;
  channel_avatar_url?: string | null;
  user_display_name?: string | null;
  user_avatar_url?: string | null;
  verification_tier?: "none" | "blue" | "gold";
  is_permanent_admin?: boolean;
}

export interface ProfileStatusHistoryRow {
  id: string;
  user_id: string;
  channel_id: string | null;
  usage_date_ist: string;
  plan_slug: "blue" | "gold" | "admin";
  media_type: ProfileStatusMediaType;
  media_url: string | null;
  text_content: string | null;
  background_color: string;
  caption: string | null;
  link_url: string | null;
  status: ProfileStatusLifecycleState;
  started_at: string;
  expires_at: string;
  stopped_at: string | null;
  moderation_reason?: string | null;
  created_at: string;
  channel_name?: string | null;
  user_display_name?: string | null;
  open_reports_count?: number;
}

export interface MyDailyStatusSummary {
  migrationPending?: boolean;
  eligible: boolean;
  is_official_app_admin: boolean;
  plan_slug: "none" | "blue" | "gold" | "admin";
  usage_date_ist: string;
  allowance_seconds: number;
  used_seconds: number;
  remaining_seconds: number;
  is_running: boolean;
  next_reset_at: string;
  active_status: ProfileStatusHistoryRow | null;
  history: ProfileStatusHistoryRow[];
  server_time: string;
}

const LEGACY_VIEWED_STORAGE_KEY = "shaverse_viewed_profile_statuses_v1";
const VIEWED_STORAGE_PREFIX = "shaverse_viewed_profile_statuses_v2";
const VIEWED_SYNC_EVENT = "shaverse:profile-status-viewed";
const STATUS_UPLOAD_BUCKETS = ["avatars", "books"] as const;

export function getProfileStatusViewerKey(userId?: string | null): string {
  return userId ? `user:${userId}` : "anon";
}

export function getProfileStatusViewedStorageKey(identityKey: string): string {
  return `${VIEWED_STORAGE_PREFIX}:${identityKey}`;
}

export async function uploadProfileStatusMedia(
  userId: string,
  file: File,
): Promise<{ url: string; mediaType: "image" | "video" }> {
  const check = validateStatusMediaFile({ type: file.type, size: file.size, name: file.name });
  if (!check.ok) {
    throw new Error(check.error);
  }
  const processedFile = check.mediaType === "video" ? file : await compressImage(file);
  const safeName = (processedFile.name || `status.${check.mediaType === "video" ? "mp4" : "jpg"}`).replace(
    /[^a-zA-Z0-9._-]/g,
    "_",
  );
  const path = `${userId}/statuses/${Date.now()}_${safeName}`;

  let lastError: Error | null = null;
  for (const bucket of STATUS_UPLOAD_BUCKETS) {
    const { error } = await supabase.storage.from(bucket).upload(path, processedFile, {
      contentType: processedFile.type || undefined,
      upsert: false,
    });
    if (!error) {
      const { data } = supabase.storage.from(bucket).getPublicUrl(path);
      return { url: data.publicUrl, mediaType: check.mediaType };
    }
    lastError = error;
  }

  throw lastError ?? new Error("Failed to upload status media from gallery.");
}

function purgeLegacyGlobalViewedKey(): void {
  try {
    if (window.localStorage.getItem(LEGACY_VIEWED_STORAGE_KEY) !== null) {
      window.localStorage.removeItem(LEGACY_VIEWED_STORAGE_KEY);
    }
  } catch {
    // Ignore storage issues
  }
}

function loadViewedIdsForIdentity(identityKey: string): Set<string> {
  try {
    purgeLegacyGlobalViewedKey();
    const raw = window.localStorage.getItem(getProfileStatusViewedStorageKey(identityKey));
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((v): v is string => typeof v === "string")) : new Set();
  } catch {
    return new Set();
  }
}

function saveViewedIdsForIdentity(identityKey: string, ids: Set<string>): void {
  try {
    window.localStorage.setItem(
      getProfileStatusViewedStorageKey(identityKey),
      JSON.stringify(Array.from(ids).slice(-200)),
    );
  } catch {
    // Ignore storage quota issues
  }
}

export function useProfileStatusesDirectory() {
  const { user, session } = useAuth();
  const queryClient = useQueryClient();
  const userId = user?.id ?? null;
  const accessToken = session?.access_token ?? null;
  const identityKey = getProfileStatusViewerKey(userId);
  const storageKey = getProfileStatusViewedStorageKey(identityKey);

  const [localViewedState, setLocalViewedState] = useState<{ identityKey: string; ids: Set<string> }>(() => ({
    identityKey,
    ids: typeof window !== "undefined" ? loadViewedIdsForIdentity(identityKey) : new Set(),
  }));
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Immediately switch viewed state whenever the signed-in user ID changes (zero cross-account leak)
  useEffect(() => {
    if (typeof window === "undefined") return;
    setLocalViewedState({
      identityKey,
      ids: loadViewedIdsForIdentity(identityKey),
    });
  }, [identityKey]);

  // Sync seen state across all mounted ProfileStatusAvatars ONLY for the SAME viewer identityKey
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onViewedSync = (e: Event) => {
      const detail = (e as CustomEvent<{ identityKey?: string; statusId?: string }>).detail;
      if (!detail || detail.identityKey !== identityKey) return;
      const statusId = detail.statusId;
      if (statusId) {
        setLocalViewedState((prev) => {
          const base = prev.identityKey === identityKey ? prev.ids : loadViewedIdsForIdentity(identityKey);
          if (base.has(statusId) && prev.identityKey === identityKey) return prev;
          const next = new Set(base);
          next.add(statusId);
          return { identityKey, ids: next };
        });
      } else {
        setLocalViewedState({
          identityKey,
          ids: loadViewedIdsForIdentity(identityKey),
        });
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === storageKey) {
        setLocalViewedState({
          identityKey,
          ids: loadViewedIdsForIdentity(identityKey),
        });
      }
    };
    window.addEventListener(VIEWED_SYNC_EVENT, onViewedSync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(VIEWED_SYNC_EVENT, onViewedSync);
      window.removeEventListener("storage", onStorage);
    };
  }, [identityKey, storageKey]);

  const query = useQuery({
    queryKey: ["profile-statuses-directory"],
    queryFn: async (): Promise<ProfileStatusDirectoryEntry[]> => {
      try {
        const resp = await fetch(resolveClientApiUrl("/api/verification/statuses/directory"));
        if (resp.ok) {
          const json = (await resp.json()) as { statuses?: ProfileStatusDirectoryEntry[] };
          if (Array.isArray(json.statuses)) return json.statuses;
        }
      } catch {
        // Fallback to direct RPC below
      }
      const { data, error } = await supabase.rpc("get_active_profile_statuses_directory" as never);
      if (error) {
        if (isSchemaMissingError(error)) return [];
        return [];
      }
      return Array.isArray(data) ? (data as unknown as ProfileStatusDirectoryEntry[]) : [];
    },
    staleTime: 20_000,
    refetchInterval: 60_000,
  });

  // Authoritative per-user seen IDs from backend / Supabase (strictly filtered to auth.uid())
  const viewedQuery = useQuery({
    queryKey: ["profile-status-viewed-ids", identityKey],
    enabled: Boolean(userId),
    staleTime: 20_000,
    queryFn: async (): Promise<string[]> => {
      if (!userId) return [];
      if (accessToken) {
        try {
          const resp = await fetch(resolveClientApiUrl("/api/verification/statuses/viewed"), {
            headers: { Authorization: `Bearer ${accessToken}` },
          });
          if (resp.ok) {
            const json = (await resp.json()) as { viewerUserId?: string; viewedIds?: unknown };
            // Verify response belongs strictly to this signed-in user
            if (json.viewerUserId && json.viewerUserId !== userId) {
              return [];
            }
            if (Array.isArray(json.viewedIds)) {
              const ids = json.viewedIds.filter((v): v is string => typeof v === "string");
              const merged = new Set([...Array.from(loadViewedIdsForIdentity(identityKey)), ...ids]);
              saveViewedIdsForIdentity(identityKey, merged);
              return Array.from(merged);
            }
          }
        } catch {
          // Fallback to direct Supabase RPC below
        }
      }

      const { data, error } = await supabase.rpc("get_my_viewed_profile_status_ids" as never);
      if (!error && Array.isArray(data)) {
        const ids = (data as unknown[]).filter((v): v is string => typeof v === "string");
        const merged = new Set([...Array.from(loadViewedIdsForIdentity(identityKey)), ...ids]);
        saveViewedIdsForIdentity(identityKey, merged);
        return Array.from(merged);
      }

      if (error && !isSchemaMissingError(error)) {
        const { data: rows } = await supabase
          .from("profile_status_views" as never)
          .select("status_id")
          .eq("viewer_user_id", userId);
        if (Array.isArray(rows)) {
          const ids = rows
            .map((r) => (r as { status_id?: unknown }).status_id)
            .filter((v): v is string => typeof v === "string");
          const merged = new Set([...Array.from(loadViewedIdsForIdentity(identityKey)), ...ids]);
          saveViewedIdsForIdentity(identityKey, merged);
          return Array.from(merged);
        }
      }

      return Array.from(loadViewedIdsForIdentity(identityKey));
    },
  });

  const viewedIds = useMemo(() => {
    const merged = new Set<string>(
      localViewedState.identityKey === identityKey
        ? localViewedState.ids
        : typeof window !== "undefined"
          ? loadViewedIdsForIdentity(identityKey)
          : [],
    );
    if (userId && Array.isArray(viewedQuery.data)) {
      for (const id of viewedQuery.data) {
        merged.add(id);
      }
    }
    return merged;
  }, [localViewedState, identityKey, userId, viewedQuery.data]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const maps = useMemo(() => {
    const byUserId = new Map<string, ProfileStatusDirectoryEntry>();
    const byChannelId = new Map<string, ProfileStatusDirectoryEntry>();
    for (const row of query.data ?? []) {
      if (!row?.id || Date.parse(row.expires_at) <= nowTick) continue;
      if (row.user_id && !byUserId.has(row.user_id)) byUserId.set(row.user_id, row);
      if (row.channel_id && !byChannelId.has(row.channel_id)) byChannelId.set(row.channel_id, row);
    }
    return { byUserId, byChannelId };
  }, [query.data, nowTick]);

  const getStatusFor = (params: { userId?: string | null; channelId?: string | null }) =>
    (params.channelId ? maps.byChannelId.get(params.channelId) : undefined) ||
    (params.userId ? maps.byUserId.get(params.userId) : undefined) ||
    null;

  const markViewed = (statusId: string) => {
    if (!statusId) return;

    // 1. Update local state & namespaced localStorage STRICTLY for current identityKey
    const persisted = loadViewedIdsForIdentity(identityKey);
    if (!persisted.has(statusId)) {
      persisted.add(statusId);
      saveViewedIdsForIdentity(identityKey, persisted);
    }
    setLocalViewedState((prev) => {
      const base = prev.identityKey === identityKey ? prev.ids : persisted;
      if (prev.identityKey === identityKey && base.has(statusId)) return prev;
      const next = new Set(base);
      next.add(statusId);
      return { identityKey, ids: next };
    });

    // 2. Update React Query cache for this exact viewer identity
    if (userId) {
      queryClient.setQueryData<string[]>(["profile-status-viewed-ids", identityKey], (prev) => {
        if (prev?.includes(statusId)) return prev;
        return [...(prev ?? []), statusId];
      });
    }

    // 3. Notify other mounted avatars ONLY for the same viewer identity
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent(VIEWED_SYNC_EVENT, { detail: { identityKey, statusId } }),
      );
    }

    // 4. Persist strictly per-user in Supabase (best-effort, non-blocking)
    if (userId) {
      void (async () => {
        if (accessToken) {
          try {
            const resp = await fetch(
              resolveClientApiUrl(`/api/verification/statuses/${encodeURIComponent(statusId)}/view`),
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${accessToken}`,
                },
              },
            );
            if (resp.ok) return;
          } catch {
            // Fallback to direct RPC below
          }
        }
        try {
          const { error } = await supabase.rpc("record_profile_status_view" as never, {
            p_status_id: statusId,
          } as never);
          if (error && !isSchemaMissingError(error)) {
            await supabase
              .from("profile_status_views" as never)
              .upsert(
                { status_id: statusId, viewer_user_id: userId } as never,
                { onConflict: "status_id,viewer_user_id", ignoreDuplicates: true } as never,
              );
          }
        } catch {
          // Non-fatal: namespaced localStorage preserves seen state for this exact userId
        }
      })();
    }
  };

  return {
    statuses: query.data ?? [],
    getStatusFor,
    isViewed: (statusId?: string | null) => Boolean(statusId && viewedIds.has(statusId)),
    markViewed,
    refetch: query.refetch,
  };
}

export function useMyProfileStatus() {
  const { user, session } = useAuth();
  const queryClient = useQueryClient();
  const userId = user?.id ?? null;
  const token = session?.access_token ?? null;
  const [tickNow, setTickNow] = useState(() => Date.now());
  const [serverOffsetMs, setServerOffsetMs] = useState(0);

  const query = useQuery({
    queryKey: ["my-profile-status", userId],
    enabled: Boolean(userId),
    queryFn: async (): Promise<MyDailyStatusSummary> => {
      if (token) {
        try {
          const resp = await fetch(resolveClientApiUrl("/api/verification/statuses/me"), {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (resp.ok) {
            const json = (await resp.json()) as MyDailyStatusSummary;
            if (json.server_time) {
              setServerOffsetMs(Date.parse(json.server_time) - Date.now());
            }
            return json;
          }
        } catch {
          // Fallback to RPC below
        }
      }

      const [sumRes, histRes] = await Promise.all([
        supabase.rpc("get_my_daily_status_summary" as never),
        supabase
          .from("profile_statuses" as never)
          .select("*")
          .eq("user_id", userId!)
          .order("created_at", { ascending: false })
          .limit(25),
      ]);

      if (sumRes.error && isSchemaMissingError(sumRes.error)) {
        return {
          migrationPending: true,
          eligible: false,
          is_official_app_admin: false,
          plan_slug: "none",
          usage_date_ist: getIstDateKey(),
          allowance_seconds: 0,
          used_seconds: 0,
          remaining_seconds: 0,
          is_running: false,
          next_reset_at: getNextIstMidnightIso(),
          active_status: null,
          history: [],
          server_time: new Date().toISOString(),
        };
      }
      const data = (sumRes.data ?? {}) as Partial<MyDailyStatusSummary>;
      if (data.server_time) {
        setServerOffsetMs(Date.parse(data.server_time) - Date.now());
      }
      return {
        migrationPending: false,
        eligible: Boolean(data.eligible),
        is_official_app_admin: Boolean(data.is_official_app_admin),
        plan_slug: data.plan_slug ?? "none",
        usage_date_ist: data.usage_date_ist ?? getIstDateKey(),
        allowance_seconds: Number(data.allowance_seconds ?? 0),
        used_seconds: Number(data.used_seconds ?? 0),
        remaining_seconds: Number(data.remaining_seconds ?? 0),
        is_running: Boolean(data.is_running),
        next_reset_at: data.next_reset_at ?? getNextIstMidnightIso(),
        active_status: data.active_status ?? null,
        history: (Array.isArray(histRes.data) ? histRes.data : []) as unknown as ProfileStatusHistoryRow[],
        server_time: data.server_time ?? new Date().toISOString(),
      };
    },
    staleTime: 15_000,
  });

  useEffect(() => {
    if (!query.data?.is_running) return;
    const id = window.setInterval(() => setTickNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [query.data?.is_running]);

  // Display-only live remaining seconds synced to server timestamp (authoritative enforcement is always on server)
  const liveSummary = useMemo(() => {
    const base = query.data;
    if (!base) return null;
    if (!base.is_running || !base.active_status) return base;
    const serverNowMs = tickNow + serverOffsetMs;
    const fetchedMs = Date.parse(base.server_time);
    const elapsedSinceFetch = Number.isFinite(fetchedMs)
      ? Math.max(0, Math.floor((serverNowMs - fetchedMs) / 1000))
      : 0;
    const used = Math.min(base.allowance_seconds, base.used_seconds + elapsedSinceFetch);
    const remaining = Math.max(0, base.allowance_seconds - used);
    return {
      ...base,
      used_seconds: used,
      remaining_seconds: remaining,
      is_running: remaining > 0 && Date.parse(base.active_status.expires_at) > serverNowMs,
    };
  }, [query.data, tickNow, serverOffsetMs]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["my-profile-status"] });
    void queryClient.invalidateQueries({ queryKey: ["profile-statuses-directory"] });
    void queryClient.invalidateQueries({ queryKey: ["admin-verification-overview"] });
  };

  const publishStatus = useMutation({
    mutationFn: async (input: ValidatedProfileStatusInput) => {
      if (!userId) throw new Error("Please sign in first.");
      if (token) {
        try {
          const resp = await fetch(resolveClientApiUrl("/api/verification/statuses"), {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(input),
          });
          if (resp.ok) return await resp.json();
          const errJson = (await resp.json().catch(() => null)) as { error?: string } | null;
          if (resp.status !== 404 && errJson?.error) throw new Error(errJson.error);
        } catch (err) {
          if (err instanceof Error && !/fetch|network/i.test(err.message)) throw err;
        }
      }
      const { data, error } = await supabase.rpc("publish_profile_status" as never, {
        p_media_type: input.mediaType,
        p_media_url: input.mediaUrl,
        p_text_content: input.textContent,
        p_background_color: input.backgroundColor,
        p_caption: input.caption,
        p_link_url: input.linkUrl,
      } as never);
      if (error) throw new Error(error.message || "Could not publish status.");
      return data;
    },
    onSuccess: invalidateAll,
  });

  const removeStatus = useMutation({
    mutationFn: async (statusId: string) => {
      if (!userId) throw new Error("Please sign in first.");
      if (token) {
        try {
          const resp = await fetch(
            resolveClientApiUrl(`/api/verification/statuses/${encodeURIComponent(statusId)}`),
            {
              method: "DELETE",
              headers: { Authorization: `Bearer ${token}` },
            },
          );
          if (resp.ok) return await resp.json();
          const errJson = (await resp.json().catch(() => null)) as { error?: string } | null;
          if (resp.status !== 404 && errJson?.error) throw new Error(errJson.error);
        } catch (err) {
          if (err instanceof Error && !/fetch|network/i.test(err.message)) throw err;
        }
      }
      const { data, error } = await supabase.rpc("remove_own_profile_status" as never, {
        p_status_id: statusId,
      } as never);
      if (error) throw new Error(error.message || "Could not remove status.");
      return data;
    },
    onSuccess: invalidateAll,
  });

  const reportStatus = useMutation({
    mutationFn: async (params: { statusId: string; reason: string }) => {
      if (!userId) throw new Error("Please sign in first.");
      if (token) {
        const resp = await fetch(
          resolveClientApiUrl(`/api/verification/statuses/${encodeURIComponent(params.statusId)}/report`),
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ reason: params.reason }),
          },
        );
        if (resp.ok) return await resp.json();
        const errJson = (await resp.json().catch(() => null)) as { error?: string } | null;
        if (errJson?.error) throw new Error(errJson.error);
      }
      const { error } = await supabase.rpc("report_profile_status" as never, {
        p_status_id: params.statusId,
        p_reason: params.reason,
      } as never);
      if (error) throw new Error(error.message || "Could not report status.");
      return { success: true };
    },
  });

  return {
    summary: liveSummary,
    isLoading: query.isLoading,
    publishStatus,
    removeStatus,
    reportStatus,
    refetch: query.refetch,
  };
}
