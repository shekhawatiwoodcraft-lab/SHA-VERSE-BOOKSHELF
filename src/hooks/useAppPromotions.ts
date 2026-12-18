import { useEffect, useCallback, useRef, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { compressImage } from '@/lib/media/compressImage';
import { computeExpiresAt, isStatusActive } from '@/lib/promotions/statusDuration';
import { isSchemaMissingError } from '@/integrations/supabase/config';
import { APP_OWNER_EMAIL, isOwnerEmail } from '@/modules/bookshelf/lib/uploadAccess';
import { useAppOwner } from '@/hooks/useAppOwner';
import { useRealtimeScope } from '@/hooks/useRealtimeScope';
import { realtimeManager } from '@/lib/realtime/realtimeManager';
import {
  fetchViewedStatusIds,
  getOrCreateClientDeviceUuid,
  postStatusView,
  reconcileAnonymousDeviceViews,
} from '@/lib/promotions/statusViewsClient';
import {
  getPersistedViewedStatusIds,
  getStatusIdentityKey,
  isStatusSyncedForIdentity,
  mergeServerViewedStatuses,
  persistViewedStatus,
} from '@/lib/promotions/viewedStorage';

export interface AppPromotion {
  id: string;
  owner_id: string;
  media_url: string;
  media_type: 'image' | 'video' | 'text';
  text_content: string | null;
  background_color: string | null;
  caption: string | null;
  link_url: string | null;
  views_count: number;
  created_at: string;
  expires_at: string;
  source_type?: 'admin' | 'verified_subscriber' | string | null;
  source_channel_id?: string | null;
  source_channel_name?: string | null;
  source_verification_tier?: 'blue' | 'gold' | 'none' | string | null;
  verification_promotion_id?: string | null;
}

export interface CreatePromotionBatchInput {
  files?: File[];
  textContent?: string;
  backgroundColor?: string;
  caption?: string;
  linkUrl?: string;
  durationMs: number;
}

const MAX_UPLOAD_BUCKETS = ['avatars', 'books'] as const;

async function uploadStatusMedia(userId: string, file: File, index: number): Promise<{ url: string; mediaType: 'image' | 'video' }> {
  const isVideo = file.type.startsWith('video/');
  const processedFile = isVideo ? file : await compressImage(file);
  const safeName = processedFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const path = `${userId}/promotions/${Date.now()}_${index}_${safeName}`;

  let lastError: Error | null = null;
  for (const bucket of MAX_UPLOAD_BUCKETS) {
    const { error } = await supabase.storage.from(bucket).upload(path, processedFile, {
      contentType: processedFile.type || undefined,
      upsert: false,
    });
    if (!error) {
      const { data } = supabase.storage.from(bucket).getPublicUrl(path);
      return { url: data.publicUrl, mediaType: isVideo ? 'video' : 'image' };
    }
    lastError = error;
  }

  throw lastError ?? new Error('Failed to upload status media');
}

export { APP_OWNER_EMAIL, isOwnerEmail };

const STATUS_VIEWS_CHANNEL = 'sha-verse-status-views';
const recordedPromoViewsInSession = new Set<string>();
const inFlightPromoViews = new Set<string>();
const reconciledUserSessions = new Set<string>();
const inFlightReconciliations = new Map<string, Promise<void>>();

type StatusViewBroadcastMessage =
  | {
      type: 'status-viewed';
      identityKey: string;
      promotionId: string;
      totalViews?: number;
    }
  | {
      type: 'status-reconciled';
      identityKey: string;
    };

function postStatusBroadcast(msg: StatusViewBroadcastMessage) {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel(STATUS_VIEWS_CHANNEL);
    ch.postMessage(msg);
    ch.close();
  } catch {
    // Ignore BroadcastChannel errors in restricted contexts
  }
}

export function useAppPromotions() {
  const { user, session } = useAuth();
  const queryClient = useQueryClient();
  const { isAppOwner } = useAppOwner();

  const userId = user?.id ?? null;
  const accessToken = session?.access_token ?? null;
  const identityKey = userId ?? 'anon';
  const storageIdentityKey = getStatusIdentityKey(userId);

  const isAppOwnerRef = useRef(isAppOwner);
  isAppOwnerRef.current = isAppOwner;

  const ensureUserReconciled = useCallback(
    async (targetUserId: string, targetToken: string): Promise<void> => {
      const sessionMarker = `${targetUserId}:${targetToken.slice(-16)}`;
      if (reconciledUserSessions.has(sessionMarker)) return;

      let existing = inFlightReconciliations.get(targetUserId);
      if (!existing) {
        existing = (async () => {
          try {
            let reconciled = false;
            const res = await reconcileAnonymousDeviceViews(targetToken);
            if (res.ok) {
              reconciled = true;
            } else if (res.unavailable) {
              const fallbackUuid = getOrCreateClientDeviceUuid();
              if (fallbackUuid) {
                const { error } = await supabase.rpc('reconcile_anonymous_status_views', {
                  p_anonymous_device_id: fallbackUuid,
                });
                if (!error) reconciled = true;
              }
            }

            if (reconciled) {
              reconciledUserSessions.add(sessionMarker);
              for (const key of Array.from(recordedPromoViewsInSession)) {
                if (key.startsWith('anon:')) recordedPromoViewsInSession.delete(key);
              }
              void queryClient.invalidateQueries({ queryKey: ['app-promotions'] });
              if (isAppOwnerRef.current) {
                void queryClient.invalidateQueries({ queryKey: ['app-promotion-owner-counts'] });
              }
              postStatusBroadcast({ type: 'status-reconciled', identityKey: targetUserId });
            }
          } catch {
            // Non-fatal: will retry on next session hydrate if needed
          } finally {
            inFlightReconciliations.delete(targetUserId);
          }
        })();
        inFlightReconciliations.set(targetUserId, existing);
      }

      await existing;
    },
    [queryClient],
  );

  // Fetch currently active (non-expired) status updates in chronological order
  const { data: promotions = [], isLoading } = useQuery({
    queryKey: ['app-promotions'],
    queryFn: async () => {
      const nowIso = new Date().toISOString();
      const { data, error } = await supabase
        .from('app_promotions')
        .select('*')
        .gt('expires_at', nowIso)
        .order('created_at', { ascending: true });

      if (error) {
        if (isSchemaMissingError(error)) return [];
        throw error;
      }
      return (data ?? []) as AppPromotion[];
    },
    staleTime: 1000 * 30,
  });

  // Reset session-level reconciliation marker on logout so next login reconciles cleanly
  useEffect(() => {
    if (!userId) {
      reconciledUserSessions.clear();
    }
  }, [userId]);

  // Reconcile prior anonymous device views cleanly when a user authenticates
  useEffect(() => {
    if (!userId || !accessToken) return;
    void ensureUserReconciled(userId, accessToken).then(() => {
      void queryClient.invalidateQueries({ queryKey: ['app-promotion-views', userId] });
    });
  }, [userId, accessToken, ensureUserReconciled, queryClient]);

  // Instant cross-tab sync for viewed status rings & authoritative view counts
  useEffect(() => {
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(STATUS_VIEWS_CHANNEL);
      channel.onmessage = (event: MessageEvent<StatusViewBroadcastMessage>) => {
        const msg = event.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'status-viewed') {
          if (typeof msg.totalViews === 'number') {
            realtimeManager.applyPromotionChange('UPDATE', {
              id: msg.promotionId,
              views_count: msg.totalViews,
            });
          }
          if (msg.identityKey === identityKey) {
            recordedPromoViewsInSession.add(`${identityKey}:${msg.promotionId}`);
            queryClient.setQueryData<Set<string>>(['app-promotion-views', identityKey], (prev) => {
              if (prev?.has(msg.promotionId)) return prev;
              const next = new Set(prev ?? []);
              next.add(msg.promotionId);
              return next;
            });
          }
          if (isAppOwnerRef.current) {
            void queryClient.invalidateQueries({ queryKey: ['app-promotion-owner-counts'] });
          }
        } else if (msg.type === 'status-reconciled' && msg.identityKey === identityKey) {
          void queryClient.invalidateQueries({ queryKey: ['app-promotion-views', identityKey] });
          void queryClient.invalidateQueries({ queryKey: ['app-promotions'] });
        }
      };
    } catch {
      return;
    }

    return () => {
      try {
        channel?.close();
      } catch {
        // Ignore close error
      }
    };
  }, [identityKey, queryClient]);

  const promotionsRef = useRef<AppPromotion[]>([]);

  const viewsQueryKey = ['app-promotion-views', identityKey] as const;

  // Fetch which promotions current authenticated user OR anonymous device has already seen
  const { data: viewedIds = getPersistedViewedStatusIds(storageIdentityKey, promotionsRef.current) } = useQuery({
    queryKey: viewsQueryKey,
    initialData: () => getPersistedViewedStatusIds(storageIdentityKey, promotionsRef.current),
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      if (userId && accessToken) {
        await ensureUserReconciled(userId, accessToken);
      }

      const apiRes = await fetchViewedStatusIds(accessToken);
      if (apiRes.ok) {
        for (const pid of apiRes.viewedIds) {
          recordedPromoViewsInSession.add(`${identityKey}:${pid}`);
        }
        return mergeServerViewedStatuses({
          identityKey: storageIdentityKey,
          serverIds: apiRes.viewedIds,
          activePromotions: promotionsRef.current,
        });
      }

      if (apiRes.unavailable) {
        const fallbackUuid = !userId ? getOrCreateClientDeviceUuid() : null;
        if (userId || fallbackUuid) {
          const { data: rpcIds, error: rpcErr } = await supabase.rpc('get_my_status_views', {
            p_anonymous_device_id: fallbackUuid,
          });
          if (!rpcErr && Array.isArray(rpcIds)) {
            const validIds = rpcIds.filter((v): v is string => typeof v === 'string');
            for (const pid of validIds) {
              recordedPromoViewsInSession.add(`${identityKey}:${pid}`);
            }
            return mergeServerViewedStatuses({
              identityKey: storageIdentityKey,
              serverIds: validIds,
              activePromotions: promotionsRef.current,
            });
          }
        }
      }

      if (!userId) {
        return getPersistedViewedStatusIds(storageIdentityKey, promotionsRef.current);
      }

      const { data, error } = await supabase
        .from('app_promotion_views')
        .select('promotion_id')
        .eq('viewer_id', userId);

      if (error || !data) {
        return getPersistedViewedStatusIds(storageIdentityKey, promotionsRef.current);
      }
      const dbIds = data
        .map((row) => row.promotion_id)
        .filter((v): v is string => typeof v === 'string');
      for (const pid of dbIds) {
        recordedPromoViewsInSession.add(`${userId}:${pid}`);
      }
      return mergeServerViewedStatuses({
        identityKey: storageIdentityKey,
        serverIds: dbIds,
        activePromotions: promotionsRef.current,
      });
    },
    staleTime: 1000 * 30,
  });

  const activePromoIdsKey = useMemo(
    () =>
      promotions
        .filter((p) => isStatusActive(p.expires_at))
        .map((p) => p.id)
        .join(','),
    [promotions],
  );

  // Reconcile accurate unique view counts for app owner via exact head counts (avoids 1000-row cap)
  const { data: ownerViewCounts } = useQuery({
    queryKey: ['app-promotion-owner-counts', userId ?? 'none', activePromoIdsKey],
    enabled: Boolean(userId && isAppOwner && activePromoIdsKey.length > 0),
    queryFn: async () => {
      const ids = activePromoIdsKey.split(',').filter(Boolean);
      if (ids.length === 0) return {} as Record<string, number>;

      const entries = await Promise.all(
        ids.map(async (id) => {
          const { count, error } = await supabase
            .from('app_promotion_views')
            .select('id', { count: 'exact', head: true })
            .eq('promotion_id', id);
          if (!error && typeof count === 'number') {
            return [id, count] as const;
          }
          return null;
        }),
      );

      const counts: Record<string, number> = {};
      for (const entry of entries) {
        if (entry) {
          counts[entry[0]] = entry[1];
        }
      }
      return counts;
    },
    staleTime: 1000 * 15,
  });

  promotionsRef.current = promotions;

  // Auto-remove expired status updates the moment their expires_at time arrives
  useEffect(() => {
    if (!promotions.length) return;

    const purgeExpired = async () => {
      const nowMs = Date.now();
      const currentIso = new Date(nowMs).toISOString();
      const hasExpired = promotions.some((p) => !isStatusActive(p.expires_at, nowMs));
      if (!hasExpired) return;

      queryClient.setQueryData<AppPromotion[]>(['app-promotions'], (prev) =>
        (prev ?? []).filter((p) => isStatusActive(p.expires_at, nowMs)),
      );
      queryClient.invalidateQueries({ queryKey: ['app-promotions'] });

      if (isAppOwner && user) {
        try {
          await supabase
            .from('app_promotions')
            .delete()
            .eq('owner_id', user.id)
            .lte('expires_at', currentIso);
        } catch {
          // Best-effort cleanup of expired owner stories
        }
      }
    };

    const now = Date.now();
    let earliestRemainingMs = Infinity;

    for (const promo of promotions) {
      const remaining = new Date(promo.expires_at).getTime() - now;
      if (remaining < earliestRemainingMs) {
        earliestRemainingMs = remaining;
      }
    }

    const delay = Math.max(0, Math.min(earliestRemainingMs + 25, 2147483647));
    const timer = window.setTimeout(() => {
      void purgeExpired();
    }, delay);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void purgeExpired();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [promotions, isAppOwner, user, queryClient]);

  useRealtimeScope(['global:books', isAppOwner ? 'admin' : null]);

  const createPromotions = useMutation({
    mutationFn: async (input: CreatePromotionBatchInput) => {
      if (!user) throw new Error('Please sign in first');
      if (!isAppOwner) throw new Error('Only the app owner can post status updates');

      const expiresAt = computeExpiresAt(input.durationMs);
      const cleanCaption = input.caption?.trim() || null;
      const cleanLink = input.linkUrl?.trim() || null;

      if (input.files && input.files.length > 0) {
        const rows = [];
        for (let i = 0; i < input.files.length; i++) {
          const uploaded = await uploadStatusMedia(user.id, input.files[i], i);
          rows.push({
            owner_id: user.id,
            media_url: uploaded.url,
            media_type: uploaded.mediaType,
            caption: cleanCaption,
            link_url: cleanLink,
            expires_at: expiresAt,
          });
        }

        const { data, error } = await supabase
          .from('app_promotions')
          .insert(rows)
          .select();

        if (error) throw error;
        return (data ?? []) as AppPromotion[];
      }

      const text = input.textContent?.trim();
      if (!text) throw new Error('Please add text or select at least one image');

      const { data, error } = await supabase
        .from('app_promotions')
        .insert({
          owner_id: user.id,
          media_url: '',
          media_type: 'text',
          text_content: text,
          background_color: input.backgroundColor || 'linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)',
          caption: cleanCaption,
          link_url: cleanLink,
          expires_at: expiresAt,
        })
        .select();

      if (error) throw error;
      return (data ?? []) as AppPromotion[];
    },
    onSuccess: (createdRows) => {
      if (createdRows.length > 0) {
        queryClient.setQueryData<AppPromotion[]>(['app-promotions'], (prev) => {
          const existing = (prev ?? []).filter((p) => isStatusActive(p.expires_at));
          const existingIds = new Set(existing.map((p) => p.id));
          const merged = [...existing];
          for (const row of createdRows) {
            if (isStatusActive(row.expires_at) && !existingIds.has(row.id)) {
              merged.push(row);
            }
          }
          return merged.sort(
            (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
          );
        });
      }
      queryClient.invalidateQueries({ queryKey: ['app-promotions'] });
    },
  });

  const deletePromotion = useMutation({
    mutationFn: async (promotionId: string) => {
      if (!user || !isAppOwner) throw new Error('Unauthorized');
      const { error } = await supabase
        .from('app_promotions')
        .delete()
        .eq('id', promotionId);

      if (error) throw error;
      return promotionId;
    },
    onSuccess: (deletedId) => {
      queryClient.setQueryData<AppPromotion[]>(['app-promotions'], (prev) =>
        (prev ?? []).filter((p) => p.id !== deletedId),
      );
      queryClient.invalidateQueries({ queryKey: ['app-promotions'] });
    },
  });

  const markViewed = useCallback(
    async (promotionId: string) => {
      const target = promotionsRef.current.find((p) => p.id === promotionId);
      if (target && !isStatusActive(target.expires_at)) {
        return;
      }

      // Persist seen state immediately for this identity so the ring stays muted across days/reloads
      persistViewedStatus({
        identityKey: storageIdentityKey,
        statusId: promotionId,
        expiresAt: target?.expires_at,
        synced: false,
      });
      queryClient.setQueryData<Set<string>>(['app-promotion-views', identityKey], (prev) => {
        if (prev?.has(promotionId)) return prev;
        const next = new Set(prev ?? []);
        next.add(promotionId);
        return next;
      });
      postStatusBroadcast({
        type: 'status-viewed',
        identityKey,
        promotionId,
      });

      const sessionKey = `${identityKey}:${promotionId}`;
      if (
        inFlightPromoViews.has(sessionKey) ||
        recordedPromoViewsInSession.has(sessionKey) ||
        isStatusSyncedForIdentity(storageIdentityKey, promotionId)
      ) {
        recordedPromoViewsInSession.add(sessionKey);
        return;
      }

      inFlightPromoViews.add(sessionKey);
      const recordSuccess = (totalViews?: number) => {
        recordedPromoViewsInSession.add(sessionKey);
        persistViewedStatus({
          identityKey: storageIdentityKey,
          statusId: promotionId,
          expiresAt: target?.expires_at,
          synced: true,
        });
        queryClient.setQueryData<Set<string>>(['app-promotion-views', identityKey], (prev) => {
          if (prev?.has(promotionId)) return prev;
          const next = new Set(prev ?? []);
          next.add(promotionId);
          return next;
        });

        if (typeof totalViews === 'number') {
          realtimeManager.applyPromotionChange('UPDATE', {
            id: promotionId,
            views_count: totalViews,
          });
        }
        postStatusBroadcast({
          type: 'status-viewed',
          identityKey,
          promotionId,
          totalViews,
        });
        if (isAppOwnerRef.current) {
          void queryClient.invalidateQueries({ queryKey: ['app-promotion-owner-counts'] });
          void queryClient.invalidateQueries({ queryKey: ['app-promotions'] });
        }
      };

      try {
        let effectiveToken = accessToken;
        if (userId && effectiveToken) {
          await ensureUserReconciled(userId, effectiveToken);
        }

        const res = await postStatusView(promotionId, effectiveToken);
        if (res.ok) {
          recordSuccess(res.totalViews);
          return;
        }

        if (res.statusCode === 401 && userId) {
          const { data: sessionData } = await supabase.auth.getSession();
          effectiveToken = sessionData.session?.access_token ?? effectiveToken;
        }

        // Fallback to direct Supabase RPC / table whenever backend Express API is unreachable or rejects
        if (res.unavailable) {
          if (!res.migrationPending) {
            const fallbackDeviceUuid = getOrCreateClientDeviceUuid();
            if (userId || fallbackDeviceUuid) {
              const { data: unifiedData, error: unifiedErr } = await supabase.rpc('record_status_view', {
                p_promotion_id: promotionId,
                p_anonymous_device_id: fallbackDeviceUuid,
              });
              if (!unifiedErr && unifiedData && typeof unifiedData === 'object') {
                const payload = unifiedData as { success?: boolean; total_views?: unknown };
                if (payload.success) {
                  const total = typeof payload.total_views === 'number' ? payload.total_views : Number(payload.total_views);
                  recordSuccess(Number.isFinite(total) ? total : undefined);
                  return;
                }
              }
            }
          }

          if (userId) {
            const { data: rpcCount, error: rpcError } = await supabase.rpc('record_app_promotion_view', {
              p_promotion_id: promotionId,
            });
            if (!rpcError && typeof rpcCount === 'number') {
              recordSuccess(rpcCount);
              return;
            }

            const { error: upsertErr } = await supabase
              .from('app_promotion_views')
              .upsert(
                { promotion_id: promotionId, viewer_id: userId },
                { onConflict: 'promotion_id,viewer_id', ignoreDuplicates: true },
              );
            if (!upsertErr) {
              recordSuccess(undefined);
            }
          }
        }
      } catch {
        // Ignore transient network errors; synced remains false so next online view will sync
      } finally {
        inFlightPromoViews.delete(sessionKey);
      }
    },
    [identityKey, storageIdentityKey, userId, accessToken, ensureUserReconciled, queryClient],
  );

  const refreshOwnerCounts = useCallback(() => {
    if (!isAppOwnerRef.current) return;
    void queryClient.invalidateQueries({ queryKey: ['app-promotion-owner-counts'] });
    void queryClient.invalidateQueries({ queryKey: ['app-promotions'] });
  }, [queryClient]);

  const activePromotions = useMemo(
    () =>
      promotions
        .filter((p) => isStatusActive(p.expires_at))
        .map((p) => {
          const counted =
            isAppOwner &&
            ownerViewCounts &&
            Object.prototype.hasOwnProperty.call(ownerViewCounts, p.id)
              ? ownerViewCounts[p.id]
              : undefined;
          if (typeof counted === 'number' && counted > (p.views_count || 0)) {
            return { ...p, views_count: counted };
          }
          return p;
        }),
    [promotions, isAppOwner, ownerViewCounts],
  );

  const hasActive = activePromotions.length > 0;
  const hasUnviewed = activePromotions.some((p) => !viewedIds.has(p.id));

  return {
    promotions: activePromotions,
    viewedIds,
    isLoading,
    isAppOwner,
    hasActive,
    hasUnviewed,
    createPromotions,
    deletePromotion,
    markViewed,
    refreshOwnerCounts,
  };
}
