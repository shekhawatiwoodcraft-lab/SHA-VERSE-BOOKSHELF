import { useEffect, useCallback, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { dynamicFrom, dynamicRpc } from "@/integrations/supabase/dynamic";
import { useAuth } from "@/contexts/AuthContext";
import { useAppOwner } from "@/hooks/useAppOwner";
import { useRealtimeScope } from "@/hooks/useRealtimeScope";
import { isSchemaMissingError } from "@/integrations/supabase/config";
import { compressImage } from "@/lib/media/compressImage";
import {
  computeHeaderAdExpiresAt,
  DEFAULT_HEADER_AD_GRADIENT,
  pickActiveHeaderAd,
  sanitizeHeaderAdUrl,
  validateHeaderAdInput,
  type BookshelfHeaderAd,
  type HeaderAdInput,
} from "@/lib/ads/headerBrandAd";

const HEADER_AD_BROADCAST_CHANNEL = "sha-verse-bookshelf-header-ads";
const recordedHeaderAdViews = new Set<string>();
const UPLOAD_BUCKETS = ["avatars", "books"] as const;

function broadcastHeaderAdUpdate() {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  try {
    const ch = new BroadcastChannel(HEADER_AD_BROADCAST_CHANNEL);
    ch.postMessage({ type: "header-ads-updated" });
    ch.close();
  } catch {
    // Ignore BroadcastChannel unavailability
  }
}

export async function uploadHeaderAdImage(userId: string, file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Please select an image file (PNG, JPG, WebP, GIF, or SVG).");
  }
  const processed = file.type === "image/svg+xml" || file.type === "image/gif"
    ? file
    : await compressImage(file);
  const safeName = processed.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const path = `${userId}/header-ads/${Date.now()}_${safeName}`;

  let lastError: Error | null = null;
  for (const bucket of UPLOAD_BUCKETS) {
    const { error } = await supabase.storage.from(bucket).upload(path, processed, {
      contentType: processed.type || undefined,
      upsert: false,
    });
    if (!error) {
      const { data } = supabase.storage.from(bucket).getPublicUrl(path);
      return data.publicUrl;
    }
    lastError = new Error(error.message);
  }

  throw lastError ?? new Error("Failed to upload header ad image.");
}

export function useActiveBookshelfHeaderAd(options: { enabled?: boolean } = {}) {
  const { enabled = true } = options;
  const queryClient = useQueryClient();

  useRealtimeScope([enabled ? "global:books" : null]);

  useEffect(() => {
    if (!enabled) return;
    if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel(HEADER_AD_BROADCAST_CHANNEL);
      ch.onmessage = () => {
        void queryClient.invalidateQueries({ queryKey: ["bookshelf-header-ads"] });
        void queryClient.invalidateQueries({ queryKey: ["admin-bookshelf-header-ads"] });
      };
    } catch {
      return;
    }
    return () => {
      try {
        ch?.close();
      } catch {
        // Ignore close errors
      }
    };
  }, [enabled, queryClient]);

  const { data: ads = [], isLoading } = useQuery({
    queryKey: ["bookshelf-header-ads"],
    enabled,
    queryFn: async () => {
      const { data, error } = await dynamicFrom<BookshelfHeaderAd>("bookshelf_header_ads")
        .select("*")
        .eq("is_active", true)
        .order("updated_at", { ascending: false })
        .limit(10);

      if (error) {
        if (isSchemaMissingError(error)) return [] as BookshelfHeaderAd[];
        throw new Error(error.message || "Failed to load Bookshelf header ads");
      }
      return data ?? [];
    },
    staleTime: 1000 * 30,
  });

  const activeAd = useMemo(() => (enabled ? pickActiveHeaderAd(ads) : null), [enabled, ads]);

  // Auto-refresh when the active ad hits its expiration timestamp
  useEffect(() => {
    if (!enabled || !activeAd?.expires_at) return;
    const msLeft = Date.parse(activeAd.expires_at) - Date.now();
    if (msLeft <= 0) {
      void queryClient.invalidateQueries({ queryKey: ["bookshelf-header-ads"] });
      return;
    }
    const delay = Math.min(msLeft + 50, 2147483647);
    const timer = window.setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: ["bookshelf-header-ads"] });
    }, delay);
    return () => window.clearTimeout(timer);
  }, [enabled, activeAd?.expires_at, queryClient]);

  // Record impression once per browser session for the currently active ad
  useEffect(() => {
    if (!enabled || !activeAd?.id || recordedHeaderAdViews.has(activeAd.id)) return;
    recordedHeaderAdViews.add(activeAd.id);
    void Promise.resolve(
      dynamicRpc("record_bookshelf_header_ad_event", {
        p_ad_id: activeAd.id,
        p_event_type: "view",
      }),
    ).catch(() => {
      // Non-fatal analytics tracking failure
    });
  }, [enabled, activeAd?.id]);

  const trackClick = useCallback((adId: string) => {
    if (!adId) return;
    void Promise.resolve(
      dynamicRpc("record_bookshelf_header_ad_event", {
        p_ad_id: adId,
        p_event_type: "click",
      }),
    ).catch(() => {
      // Non-fatal analytics tracking failure
    });
  }, []);

  return {
    activeAd,
    isLoading,
    trackClick,
  };
}

export function useAdminBookshelfHeaderAds() {
  const { user } = useAuth();
  const { isAppOwner } = useAppOwner();
  const queryClient = useQueryClient();

  useRealtimeScope([isAppOwner ? "global:books" : null]);

  const listQuery = useQuery({
    queryKey: ["admin-bookshelf-header-ads"],
    enabled: isAppOwner,
    queryFn: async () => {
      const { data, error } = await dynamicFrom<BookshelfHeaderAd>("bookshelf_header_ads")
        .select("*")
        .order("updated_at", { ascending: false })
        .limit(50);

      if (error) {
        if (isSchemaMissingError(error)) {
          return { rows: [] as BookshelfHeaderAd[], schemaMissing: true };
        }
        throw new Error(error.message || "Failed to load header ads");
      }
      return { rows: data ?? [], schemaMissing: false };
    },
  });

  const invalidateAll = () => {
    broadcastHeaderAdUpdate();
    void queryClient.invalidateQueries({ queryKey: ["admin-bookshelf-header-ads"] });
    void queryClient.invalidateQueries({ queryKey: ["bookshelf-header-ads"] });
  };

  const createAd = useMutation({
    mutationFn: async (input: HeaderAdInput) => {
      if (!user || !isAppOwner) throw new Error("Admin authorization required.");
      const check = validateHeaderAdInput(input);
      if (!check.valid) throw new Error(check.error || "Invalid ad details.");

      const payload = {
        owner_id: user.id,
        ad_mode: input.ad_mode,
        headline: input.headline.trim(),
        tagline: input.tagline?.trim() || null,
        badge_label: input.badge_label !== undefined ? input.badge_label?.trim() || null : "Ad",
        image_url: sanitizeHeaderAdUrl(input.image_url, { allowRelative: true }),
        link_url: sanitizeHeaderAdUrl(input.link_url, { allowRelative: true }),
        accent_gradient: input.accent_gradient?.trim() || DEFAULT_HEADER_AD_GRADIENT,
        is_active: input.is_active ?? true,
        expires_at: computeHeaderAdExpiresAt(input.duration_hours),
      };

      const { data, error } = await dynamicFrom<BookshelfHeaderAd>("bookshelf_header_ads")
        .insert(payload)
        .select("*")
        .single();

      if (error) throw new Error(error.message || "Failed to save Bookshelf header ad.");
      return data;
    },
    onSuccess: invalidateAll,
  });

  const updateAd = useMutation({
    mutationFn: async ({
      id,
      input,
    }: {
      id: string;
      input: HeaderAdInput;
    }) => {
      if (!user || !isAppOwner) throw new Error("Admin authorization required.");
      const check = validateHeaderAdInput(input);
      if (!check.valid) throw new Error(check.error || "Invalid ad details.");

      const payload = {
        ad_mode: input.ad_mode,
        headline: input.headline.trim(),
        tagline: input.tagline?.trim() || null,
        badge_label: input.badge_label !== undefined ? input.badge_label?.trim() || null : "Ad",
        image_url: sanitizeHeaderAdUrl(input.image_url, { allowRelative: true }),
        link_url: sanitizeHeaderAdUrl(input.link_url, { allowRelative: true }),
        accent_gradient: input.accent_gradient?.trim() || DEFAULT_HEADER_AD_GRADIENT,
        is_active: input.is_active ?? true,
        expires_at: computeHeaderAdExpiresAt(input.duration_hours),
      };

      const { data, error } = await dynamicFrom<BookshelfHeaderAd>("bookshelf_header_ads")
        .update(payload)
        .eq("id", id)
        .select("*")
        .single();

      if (error) throw new Error(error.message || "Failed to update Bookshelf header ad.");
      return data;
    },
    onSuccess: invalidateAll,
  });

  const toggleAdActive = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      if (!user || !isAppOwner) throw new Error("Admin authorization required.");
      const { data, error } = await dynamicFrom<BookshelfHeaderAd>("bookshelf_header_ads")
        .update({ is_active: isActive })
        .eq("id", id)
        .select("*")
        .single();

      if (error) throw new Error(error.message || "Failed to update ad status.");
      return data;
    },
    onSuccess: invalidateAll,
  });

  const deleteAd = useMutation({
    mutationFn: async (id: string) => {
      if (!user || !isAppOwner) throw new Error("Admin authorization required.");
      const { error } = await dynamicFrom<BookshelfHeaderAd>("bookshelf_header_ads")
        .delete()
        .eq("id", id);

      if (error) throw new Error(error.message || "Failed to delete ad.");
      return id;
    },
    onSuccess: invalidateAll,
  });

  return {
    ads: listQuery.data?.rows ?? [],
    schemaMissing: Boolean(listQuery.data?.schemaMissing),
    isLoading: listQuery.isLoading,
    createAd,
    updateAd,
    toggleAdActive,
    deleteAd,
  };
}
