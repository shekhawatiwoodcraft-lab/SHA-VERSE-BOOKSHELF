import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { isSchemaMissingError } from "@/integrations/supabase/config";
import { resolveClientApiUrl } from "@/lib/ai/apiBase";
import { useAuth } from "@/contexts/AuthContext";
import { useAppOwner } from "@/hooks/useAppOwner";
import {
  getVerificationPrivileges,
  resolveEffectiveVerificationTier,
  type BankAccountSettingsInput,
  type EffectiveVerificationState,
  type LogoStatusRequestStatus,
  type ManualBankPurchaseV2Input,
  type PaidVerificationTier,
  type PurchaseApprovalStatus,
  type PurchasePaymentMethod,
  type PurchasePaymentStatus,
  type VerificationPrivileges,
  type VerificationPromotionStatus,
  type VerificationRequestStatus,
  type VerificationSubscriptionStatus,
  type VerificationTier,
} from "@/modules/verification/lib/verificationRules";
import {
  detectBankFromIfscPrefix,
  normalizeAccountNumber,
  normalizeIfscCode,
  type SavedBankProfile,
} from "@/modules/verification/lib/bankDetection";

async function parseApiJsonIfValid<T>(resp: Response): Promise<T | null> {
  if (!resp.ok) return null;
  const contentType = resp.headers.get("content-type")?.toLowerCase() || "";
  if (!contentType.includes("application/json")) return null;
  try {
    return (await resp.json()) as T;
  } catch {
    return null;
  }
}

async function readApiErrorIfJson(resp: Response): Promise<{ error: string | null; code: string | null }> {
  const contentType = resp.headers.get("content-type")?.toLowerCase() || "";
  if (!contentType.includes("application/json")) return { error: null, code: null };
  const errJson = (await resp.json().catch(() => null)) as { error?: string; code?: string } | null;
  return {
    error: errJson?.error || null,
    code: errJson?.code || null,
  };
}

export interface PlatformBankSettings {
  id: number;
  account_holder_name: string;
  account_number: string;
  ifsc_code: string;
  bank_name: string;
  branch_name: string;
  upi_id: string | null;
  instructions: string;
  updated_at: string;
}

export interface VerificationRequestRecord {
  id: string;
  user_id: string;
  channel_id: string | null;
  requested_tier: PaidVerificationTier;
  amount_inr: number;
  logo_status_hours: number;
  payer_account_name: string;
  payer_account_number: string;
  payer_ifsc_code: string;
  payer_bank_name: string;
  payer_branch_name: string;
  utr_reference: string;
  payer_email: string | null;
  guidelines_accepted: boolean;
  terms_accepted: boolean;
  status: VerificationRequestStatus;
  rejection_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  approved_started_at: string | null;
  approved_expires_at: string | null;
  created_at: string;
  updated_at: string;
  channel_name?: string | null;
  channel_handle?: string | null;
  user_display_name?: string | null;
}

export interface LogoStatusRequestRecord {
  id: string;
  user_id: string;
  channel_id: string | null;
  verification_request_id: string | null;
  tier: PaidVerificationTier;
  duration_hours: number;
  cycle_started_at: string;
  cycle_expires_at: string;
  title: string;
  text_content: string | null;
  background_color: string;
  media_url: string;
  link_url: string | null;
  status: LogoStatusRequestStatus;
  rejection_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  app_promotion_id: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  channel_name?: string | null;
  channel_handle?: string | null;
  user_display_name?: string | null;
}

export interface PayerRefundAccount {
  account_holder_name: string;
  account_number: string;
  ifsc_code: string;
  bank_name: string;
  branch_name?: string;
}

export interface VerificationPurchaseRecord {
  id: string;
  user_id: string;
  channel_id: string | null;
  plan_slug: PaidVerificationTier;
  amount_inr: number;
  currency: string;
  payment_method: PurchasePaymentMethod;
  payment_status: PurchasePaymentStatus;
  approval_status: PurchaseApprovalStatus;
  provider_order_id?: string | null;
  provider_payment_id?: string | null;
  payer_account_name?: string | null;
  payer_account_holder_name?: string | null;
  payer_account_number_masked?: string | null;
  payer_account_last4?: string | null;
  payer_ifsc_code?: string | null;
  payer_bank_name?: string | null;
  payer_branch_name?: string | null;
  payer_refund_account?: PayerRefundAccount | null;
  utr_reference?: string | null;
  transfer_date?: string | null;
  proof_reference?: string | null;
  payer_email?: string | null;
  rejection_reason?: string | null;
  receipt_number?: string | null;
  is_renewal?: boolean;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  paid_at?: string | null;
  created_at: string;
  updated_at: string;
  channel_name?: string | null;
  channel_handle?: string | null;
  user_display_name?: string | null;
  is_overdue?: boolean;
}

export interface VerificationSubscriptionRecord {
  id: string;
  user_id: string;
  channel_id: string | null;
  purchase_id: string | null;
  plan_slug: PaidVerificationTier;
  status: VerificationSubscriptionStatus;
  auto_renew: boolean;
  started_at: string;
  expires_at: string;
  cancelled_at?: string | null;
  cancellation_reason?: string | null;
  created_at: string;
  updated_at: string;
}

export interface VerificationQuotaRecord {
  id: string;
  subscription_id: string;
  user_id: string;
  plan_slug: PaidVerificationTier;
  promo_hours_limit: number;
  quota_total: number;
  quota_used: number;
  cycle_started_at: string;
  cycle_expires_at: string;
  last_promotion_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface VerificationPromotionRecord {
  id: string;
  user_id: string;
  channel_id: string | null;
  subscription_id: string | null;
  plan_slug: PaidVerificationTier;
  duration_hours: number;
  title: string;
  text_content: string | null;
  background_color: string;
  media_url: string | null;
  link_url: string | null;
  status: VerificationPromotionStatus;
  queue_position: number | null;
  scheduled_start_at: string | null;
  scheduled_end_at: string | null;
  activated_at: string | null;
  expires_at: string | null;
  quota_consumed_at: string | null;
  rejection_reason: string | null;
  cancellation_reason: string | null;
  app_promotion_id: string | null;
  created_at: string;
  updated_at: string;
  channel_name?: string | null;
  channel_handle?: string | null;
  user_display_name?: string | null;
}

export interface VerificationQueueEntryRecord {
  id: string;
  promotion_id: string;
  queue_order: number;
  state: "waiting" | "live" | "completed" | "cancelled";
  estimated_start_at: string | null;
  estimated_end_at: string | null;
  created_at: string;
}

export interface VerificationRefundRecord {
  id: string;
  purchase_id: string;
  user_id: string;
  amount_inr: number;
  payment_method: PurchasePaymentMethod;
  provider_refund_id: string | null;
  payout_mode?: "razorpay_instant" | "razorpayx_imps" | "manual_bank" | "manual_pending" | string | null;
  bank_refund_utr?: string | null;
  status: "requested" | "pending" | "processed" | "failed";
  reason: string;
  processed_at: string | null;
  created_at: string;
  channel_name?: string | null;
  user_display_name?: string | null;
  receipt_number?: string | null;
  utr_reference?: string | null;
  payer_account_last4?: string | null;
  payer_ifsc_code?: string | null;
  payer_bank_name?: string | null;
  payer_email?: string | null;
  payer_refund_account?: PayerRefundAccount | null;
}

export interface VerificationAuditLogRecord {
  id: string;
  actor_user_id: string | null;
  entity_type: string;
  entity_id: string | null;
  action: string;
  details: Record<string, unknown> | null;
  created_at: string;
}

export interface VerificationAdminKpis {
  pending_verification: number;
  pending_approvals?: number;
  paid_awaiting_approval: number;
  overdue_sla_15m: number;
  verified_payments?: number;
  active_blue_subscriptions: number;
  active_gold_subscriptions: number;
  expired_subscriptions?: number;
  active_logo_promotions: number;
  queued_logo_promotions: number;
  pending_logo_promotions: number;
  active_user_statuses?: number;
  expired_user_statuses?: number;
  total_revenue_inr: number;
  refunds_count: number;
  refunds_inr: number;
  pending_refunds_count?: number;
  pending_refunds_inr?: number;
}

export interface VerifiedChannelBadgeEntry {
  channel_id: string;
  user_id: string;
  verification_tier: VerificationTier;
  is_permanent_admin: boolean;
  verification_started_at: string | null;
  verification_expires_at: string | null;
}

export interface VerifiedChannelDirectoryMap {
  byChannelId: Map<string, VerifiedChannelBadgeEntry>;
  byUserId: Map<string, VerifiedChannelBadgeEntry>;
}

export interface IfscLookupResult {
  valid: boolean;
  partial?: boolean;
  ifsc: string;
  bankName: string;
  branchName: string;
  city: string;
  state: string;
  source: string;
}

export async function lookupIfscDetails(ifscRaw: string): Promise<IfscLookupResult | null> {
  const ifsc = normalizeIfscCode(ifscRaw);
  const local = detectBankFromIfscPrefix(ifsc);
  if (ifsc.length < 4) return null;

  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
    return local?.bankName
      ? {
          valid: false,
          partial: true,
          ifsc,
          bankName: local.bankName,
          branchName: local.branchName || "",
          city: "",
          state: "",
          source: "ifsc_prefix",
        }
      : null;
  }

  try {
    const resp = await fetch(resolveClientApiUrl(`/api/verification/ifsc/${encodeURIComponent(ifsc)}`));
    if (resp.ok) {
      return (await resp.json()) as IfscLookupResult;
    }
  } catch {
    // Fallback cleanly below
  }

  if (local?.bankName) {
    return {
      valid: true,
      ifsc,
      bankName: local.bankName,
      branchName: local.branchName || "",
      city: "",
      state: "",
      source: "ifsc_prefix",
    };
  }
  return null;
}

export function resolveChannelVerificationBadge(
  directory: VerifiedChannelDirectoryMap | undefined,
  params: {
    channelId?: string | null;
    userId?: string | null;
    verificationTier?: string | null;
    verificationExpiresAt?: string | null;
    verificationIsAdmin?: boolean | null;
  },
): { tier: VerificationTier; isPermanentAdmin: boolean } {
  const entry =
    (params.channelId ? directory?.byChannelId.get(params.channelId) : undefined) ||
    (params.userId ? directory?.byUserId.get(params.userId) : undefined);

  const resolved = resolveEffectiveVerificationTier({
    tier: entry?.verification_tier ?? params.verificationTier,
    expiresAt: entry?.verification_expires_at ?? params.verificationExpiresAt,
    isAdmin: Boolean(entry?.is_permanent_admin || params.verificationIsAdmin),
  });

  return {
    tier: resolved.tier,
    isPermanentAdmin: resolved.isPermanentAdmin,
  };
}

export function useVerifiedChannelsDirectory() {
  const { user } = useAuth();
  const { isAppOwner } = useAppOwner();
  const [clockTick, setClockTick] = useState(() => Date.now());

  const query = useQuery({
    queryKey: ["verified-channels-directory"],
    queryFn: async () => {
      const byId = new Map<string, VerifiedChannelBadgeEntry>();

      const mergeRows = (rows: VerifiedChannelBadgeEntry[] | null | undefined) => {
        for (const row of rows ?? []) {
          if (!row?.channel_id) continue;
          const prev = byId.get(row.channel_id);
          if (prev?.is_permanent_admin && !row.is_permanent_admin) continue;
          byId.set(row.channel_id, row);
        }
      };

      const { data, error } = await supabase.rpc("get_verified_channels_directory");
      if (!error && Array.isArray(data)) {
        mergeRows(data as VerifiedChannelBadgeEntry[]);
      } else if (error && !isSchemaMissingError(error)) {
        throw error;
      }

      if (byId.size === 0) {
        const { data: channelsData, error: channelsErr } = await supabase
          .from("channels")
          .select("id, user_id, verification_tier, verification_is_admin, verification_started_at, verification_expires_at")
          .or("verification_is_admin.eq.true,verification_tier.in.(blue,gold)");

        if (!channelsErr && Array.isArray(channelsData)) {
          mergeRows(
            (channelsData as Array<{
              id: string;
              user_id: string;
              verification_tier?: string;
              verification_is_admin?: boolean;
              verification_started_at?: string | null;
              verification_expires_at?: string | null;
            }>).map((c) => ({
              channel_id: c.id,
              user_id: c.user_id,
              verification_tier: (c.verification_tier || "none") as VerificationTier,
              is_permanent_admin: Boolean(c.verification_is_admin),
              verification_started_at: c.verification_started_at ?? null,
              verification_expires_at: c.verification_expires_at ?? null,
            })),
          );
        }
      }

      // Always enrich via server directory so App Admin Golden Ticks resolve even if RPC/columns are still pending
      try {
        const apiResp = await fetch(resolveClientApiUrl("/api/verification/directory"));
        const json = await parseApiJsonIfValid<{ channels?: VerifiedChannelBadgeEntry[] }>(apiResp);
        if (json?.channels) {
          mergeRows(json.channels);
        }
      } catch {
        // Non-blocking fallback when backend route is unavailable
      }

      return Array.from(byId.values());
    },
    staleTime: 1000 * 30,
  });

  useEffect(() => {
    const id = window.setInterval(() => setClockTick(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const directory = useMemo<VerifiedChannelDirectoryMap>(() => {
    const byChannelId = new Map<string, VerifiedChannelBadgeEntry>();
    const byUserId = new Map<string, VerifiedChannelBadgeEntry>();

    for (const row of query.data ?? []) {
      const effective = resolveEffectiveVerificationTier({
        tier: row.verification_tier,
        expiresAt: row.verification_expires_at,
        startedAt: row.verification_started_at,
        isAdmin: row.is_permanent_admin,
        nowMs: clockTick,
      });
      if (effective.tier === "none") continue;

      const normalized: VerifiedChannelBadgeEntry = {
        ...row,
        verification_tier: effective.tier,
        is_permanent_admin: effective.isPermanentAdmin,
      };
      byChannelId.set(row.channel_id, normalized);
      if (row.user_id) {
        byUserId.set(row.user_id, normalized);
      }
    }

    // Guarantee current App Admin's userId always displays Golden Tick immediately across all cards
    if (isAppOwner && user?.id && !byUserId.get(user.id)?.is_permanent_admin) {
      byUserId.set(user.id, {
        channel_id: byUserId.get(user.id)?.channel_id || "",
        user_id: user.id,
        verification_tier: "gold",
        is_permanent_admin: true,
        verification_started_at: null,
        verification_expires_at: null,
      });
    }

    return { byChannelId, byUserId };
  }, [query.data, clockTick, isAppOwner, user?.id]);

  return {
    directory,
    isLoading: query.isLoading,
    refetch: query.refetch,
  };
}

export interface UserVerificationPortalData {
  migrationPending: boolean;
  v2MigrationPending?: boolean;
  isAdmin?: boolean;
  effective: EffectiveVerificationState;
  privileges: VerificationPrivileges;
  gatewayAvailability?: {
    razorpay: boolean;
    bankTransfer: boolean;
  };
  bankSettings: PlatformBankSettings | null;
  channel?: {
    id: string;
    name: string;
    handle: string | null;
    verification_tier?: string;
    verification_expires_at?: string | null;
    verification_is_admin?: boolean;
  } | null;
  activeSubscription?: VerificationSubscriptionRecord | null;
  activeQuota?: VerificationQuotaRecord | null;
  purchases?: VerificationPurchaseRecord[];
  subscriptions?: VerificationSubscriptionRecord[];
  promotions?: VerificationPromotionRecord[];
  refunds?: VerificationRefundRecord[];
  queueSnapshot?: Array<{
    id: string;
    duration_hours: number;
    queue_position: number | null;
    scheduled_start_at: string | null;
    scheduled_end_at: string | null;
    status: VerificationPromotionStatus;
  }>;
  activeLogoPromotions?: Array<{
    id: string;
    caption: string | null;
    expires_at: string;
    source_type?: string | null;
    source_channel_name?: string | null;
    source_verification_tier?: string | null;
  }>;
  requests: VerificationRequestRecord[];
  logoStatusRequests: LogoStatusRequestRecord[];
  savedBankProfiles: SavedBankProfile[];
}

export function useUserVerificationPortal() {
  const { user, session } = useAuth();
  const { isAppOwner } = useAppOwner();
  const queryClient = useQueryClient();
  const userId = user?.id ?? null;
  const token = session?.access_token ?? null;
  const [clockTick, setClockTick] = useState(() => Date.now());

  const query = useQuery({
    queryKey: ["verification-portal", userId, isAppOwner],
    enabled: Boolean(userId),
    queryFn: async (): Promise<UserVerificationPortalData> => {
      if (token) {
        try {
          const resp = await fetch(resolveClientApiUrl("/api/verification/me"), {
            headers: { Authorization: `Bearer ${token}` },
          });
          const payload = await parseApiJsonIfValid<UserVerificationPortalData>(resp);
          if (
            payload &&
            typeof payload === "object" &&
            payload.effective &&
            Array.isArray(payload.requests) &&
            Array.isArray(payload.logoStatusRequests)
          ) {
            return payload;
          }
        } catch {
          // Fall back smoothly to direct Supabase queries
        }
      }

      const [settingsRes, channelRes, reqsRes, logoRes, purchasesRes, subsRes, quotasRes, promosRes] =
        await Promise.all([
          supabase.from("platform_payment_settings" as never).select("*").eq("id", 1).maybeSingle(),
          supabase
            .from("channels")
            .select("id, name, handle, verification_tier, verification_started_at, verification_expires_at, verification_is_admin")
            .eq("user_id", userId!)
            .order("created_at", { ascending: true })
            .limit(1)
            .maybeSingle(),
          supabase
            .from("verification_requests" as never)
            .select("*")
            .eq("user_id", userId!)
            .order("created_at", { ascending: false })
            .limit(20),
          supabase
            .from("logo_status_requests" as never)
            .select("*")
            .eq("user_id", userId!)
            .order("created_at", { ascending: false })
            .limit(20),
          supabase
            .from("verification_purchases" as never)
            .select("*")
            .eq("user_id", userId!)
            .order("created_at", { ascending: false })
            .limit(25),
          supabase
            .from("verification_subscriptions" as never)
            .select("*")
            .eq("user_id", userId!)
            .order("created_at", { ascending: false })
            .limit(15),
          supabase
            .from("verification_usage_quotas" as never)
            .select("*")
            .eq("user_id", userId!)
            .order("created_at", { ascending: false })
            .limit(15),
          supabase
            .from("verification_promotions" as never)
            .select("*")
            .eq("user_id", userId!)
            .order("created_at", { ascending: false })
            .limit(20),
        ]);

      const migrationPending =
        isSchemaMissingError(settingsRes.error) || isSchemaMissingError(reqsRes.error);
      const v2MigrationPending = isSchemaMissingError(purchasesRes.error);

      if (migrationPending) {
        const effective = resolveEffectiveVerificationTier({ isAdmin: isAppOwner });
        return {
          migrationPending: true,
          v2MigrationPending: true,
          effective,
          privileges: getVerificationPrivileges({
            effectiveTier: effective.tier,
            isPermanentAdmin: effective.isPermanentAdmin,
            cycleUsedCount: 0,
          }),
          gatewayAvailability: { razorpay: false, bankTransfer: true },
          bankSettings: null,
          channel: null,
          activeSubscription: null,
          activeQuota: null,
          purchases: [],
          subscriptions: [],
          promotions: [],
          queueSnapshot: [],
          activeLogoPromotions: [],
          requests: [],
          logoStatusRequests: [],
          savedBankProfiles: [],
        };
      }

      const channelRow = (channelRes.data as {
        id: string;
        name: string;
        handle: string | null;
        verification_tier?: string;
        verification_started_at?: string | null;
        verification_expires_at?: string | null;
        verification_is_admin?: boolean;
      } | null) ?? null;

      const reqs = ((reqsRes.data ?? []) as unknown) as VerificationRequestRecord[];
      const logoReqs = ((logoRes.data ?? []) as unknown) as LogoStatusRequestRecord[];
      const purchases = v2MigrationPending
        ? []
        : (((purchasesRes.data ?? []) as unknown) as VerificationPurchaseRecord[]);
      const subscriptions = v2MigrationPending
        ? []
        : (((subsRes.data ?? []) as unknown) as VerificationSubscriptionRecord[]);
      const quotas = v2MigrationPending
        ? []
        : (((quotasRes.data ?? []) as unknown) as VerificationQuotaRecord[]);
      const promotions = v2MigrationPending
        ? []
        : (((promosRes.data ?? []) as unknown) as VerificationPromotionRecord[]);

      const nowMs = Date.now();
      const activeSubscription =
        subscriptions.find((s) => s.status === "active" && Date.parse(s.expires_at) > nowMs) ?? null;
      const activeQuota = activeSubscription
        ? quotas.find((q) => q.subscription_id === activeSubscription.id) ?? null
        : null;

      const effective = resolveEffectiveVerificationTier({
        tier: activeSubscription?.plan_slug ?? channelRow?.verification_tier,
        startedAt: activeSubscription?.started_at ?? channelRow?.verification_started_at ?? null,
        expiresAt: activeSubscription?.expires_at ?? channelRow?.verification_expires_at ?? null,
        isAdmin: isAppOwner || Boolean(channelRow?.verification_is_admin),
      });

      let cycleUsedCount = 0;
      if (activeQuota) {
        cycleUsedCount = Number(activeQuota.quota_used || 0);
      } else if (!v2MigrationPending && activeSubscription) {
        cycleUsedCount = promotions.filter(
          (p) =>
            p.subscription_id === activeSubscription.id &&
            (p.status === "active" || p.status === "expired"),
        ).length;
      } else {
        const cycleStartIso = effective.startedAt || null;
        cycleUsedCount = logoReqs.filter((row) => {
          if (row.status === "rejected") return false;
          if (!cycleStartIso) return false;
          return Date.parse(row.cycle_started_at) >= Date.parse(cycleStartIso) - 5000;
        }).length;
      }

      const seenAccts = new Set<string>();
      const savedBankProfiles: SavedBankProfile[] = [];
      for (const r of reqs) {
        if (/^X+/i.test(String(r.payer_account_number || ""))) continue;
        const acct = normalizeAccountNumber(r.payer_account_number);
        if (!acct || seenAccts.has(acct)) continue;
        seenAccts.add(acct);
        savedBankProfiles.push({
          accountNumber: acct,
          accountHolderName: r.payer_account_name,
          ifscCode: normalizeIfscCode(r.payer_ifsc_code),
          bankName: r.payer_bank_name,
          branchName: r.payer_branch_name,
        });
      }

      return {
        migrationPending: false,
        v2MigrationPending,
        isAdmin: isAppOwner,
        effective,
        privileges: getVerificationPrivileges({
          effectiveTier: effective.tier,
          isPermanentAdmin: effective.isPermanentAdmin,
          cycleUsedCount,
        }),
        gatewayAvailability: { razorpay: false, bankTransfer: true },
        bankSettings: ((settingsRes.data as unknown) as PlatformBankSettings | null) ?? null,
        channel: channelRow,
        activeSubscription,
        activeQuota,
        purchases,
        subscriptions,
        promotions,
        refunds: [],
        queueSnapshot: [],
        activeLogoPromotions: [],
        requests: reqs,
        logoStatusRequests: logoReqs,
        savedBankProfiles,
      };
    },
    staleTime: 1000 * 20,
  });

  useEffect(() => {
    const exp = query.data?.effective?.expiresAt;
    if (!exp || query.data?.effective?.isPermanentAdmin) return;
    const msLeft = Date.parse(exp) - Date.now();
    if (msLeft <= 0) return;

    const timeout = window.setTimeout(() => {
      setClockTick(Date.now());
      void queryClient.invalidateQueries({ queryKey: ["verification-portal"] });
      void queryClient.invalidateQueries({ queryKey: ["verified-channels-directory"] });
    }, Math.min(msLeft + 50, 2147483647));

    return () => window.clearTimeout(timeout);
  }, [query.data?.effective?.expiresAt, query.data?.effective?.isPermanentAdmin, queryClient]);

  const livePortal = useMemo(() => {
    const raw = query.data;
    if (!raw || !raw.effective) return null;
    const effective = resolveEffectiveVerificationTier({
      tier: raw.effective.tier,
      startedAt: raw.effective.startedAt,
      expiresAt: raw.effective.expiresAt,
      isAdmin: raw.effective.isPermanentAdmin || isAppOwner,
      nowMs: clockTick,
    });

    const promotions = Array.isArray(raw.promotions) ? raw.promotions : [];
    const logoRequests = Array.isArray(raw.logoStatusRequests) ? raw.logoStatusRequests : [];
    let cycleUsedCount = 0;
    if (raw.activeQuota) {
      cycleUsedCount = Number(raw.activeQuota.quota_used || 0);
    } else if (raw.activeSubscription) {
      cycleUsedCount = promotions.filter(
        (p) =>
          p.subscription_id === raw.activeSubscription?.id &&
          (p.status === "active" || p.status === "expired"),
      ).length;
    } else {
      const cycleStartIso = effective.startedAt || null;
      cycleUsedCount = logoRequests.filter((row) => {
        if (row.status === "rejected") return false;
        if (!cycleStartIso) return false;
        return Date.parse(row.cycle_started_at) >= Date.parse(cycleStartIso) - 5000;
      }).length;
    }

    return {
      ...raw,
      purchases: Array.isArray(raw.purchases) ? raw.purchases : [],
      subscriptions: Array.isArray(raw.subscriptions) ? raw.subscriptions : [],
      promotions,
      queueSnapshot: Array.isArray(raw.queueSnapshot) ? raw.queueSnapshot : [],
      activeLogoPromotions: Array.isArray(raw.activeLogoPromotions) ? raw.activeLogoPromotions : [],
      logoStatusRequests: logoRequests,
      effective,
      privileges: getVerificationPrivileges({
        effectiveTier: effective.tier,
        isPermanentAdmin: effective.isPermanentAdmin,
        cycleUsedCount,
      }),
    };
  }, [query.data, isAppOwner, clockTick]);

  const createRazorpayOrder = useMutation({
    mutationFn: async (input: {
      planSlug: PaidVerificationTier;
      guidelinesAccepted: boolean;
      termsAccepted: boolean;
      payerEmail?: string;
      isRenewal?: boolean;
    }) => {
      if (!userId || !token) throw new Error("Please sign in first.");
      const resp = await fetch(resolveClientApiUrl("/api/verification/orders"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(input),
      });
      const payload = await parseApiJsonIfValid<{
        success: boolean;
        keyId: string;
        orderId: string;
        amountPaise: number;
        currency: string;
        purchase: VerificationPurchaseRecord;
      }>(resp);
      if (payload) return payload;
      const errInfo = await readApiErrorIfJson(resp);
      throw new Error(
        errInfo.error || "Online checkout gateway is not available. Please use Bank Transfer.",
      );
    },
  });

  const verifyRazorpayPayment = useMutation({
    mutationFn: async (input: {
      razorpay_order_id: string;
      razorpay_payment_id: string;
      razorpay_signature: string;
    }) => {
      if (!userId || !token) throw new Error("Please sign in first.");
      const resp = await fetch(resolveClientApiUrl("/api/verification/payments/razorpay/verify"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(input),
      });
      const payload = await parseApiJsonIfValid<{ success: boolean; result: unknown }>(resp);
      if (payload) return payload;
      const errInfo = await readApiErrorIfJson(resp);
      throw new Error(errInfo.error || "Could not verify Razorpay payment signature.");
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["verification-portal"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-verification-overview"] });
    },
  });

  const submitVerificationRequest = useMutation({
    mutationFn: async (input: ManualBankPurchaseV2Input) => {
      if (!userId) throw new Error("Please sign in first.");
      if (token) {
        try {
          const resp = await fetch(resolveClientApiUrl("/api/verification/requests"), {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(input),
          });
          const payload = await parseApiJsonIfValid<unknown>(resp);
          if (payload !== null) return payload;
          if (resp.status !== 404 && resp.status !== 200) {
            const errInfo = await readApiErrorIfJson(resp);
            if (errInfo.error) throw new Error(errInfo.error);
          }
        } catch (err) {
          if (err instanceof Error && !/fetch|network/i.test(err.message)) {
            throw err;
          }
        }
      }

      const v2Res = await supabase.rpc("submit_manual_bank_purchase_v2" as never, {
        p_plan_slug: input.requestedTier,
        p_payer_account_name: input.payerAccountName,
        p_payer_account_number: input.payerAccountNumber,
        p_payer_ifsc_code: input.payerIfscCode,
        p_payer_bank_name: input.payerBankName || "",
        p_payer_branch_name: input.payerBranchName || "",
        p_utr_reference: input.utrReference,
        p_transfer_date: input.transferDate || new Date().toISOString().slice(0, 10),
        p_payer_email: input.payerEmail || user?.email || null,
        p_proof_reference: input.proofReference || null,
        p_guidelines_accepted: input.guidelinesAccepted,
        p_terms_accepted: input.termsAccepted,
        p_is_renewal: Boolean(input.isRenewal),
      } as never);
      if (!v2Res.error) return v2Res.data;

      if (!isSchemaMissingError(v2Res.error)) {
        throw new Error(v2Res.error.message || "Could not submit verification payment.");
      }

      const { data, error } = await supabase.rpc("submit_verification_request" as never, {
        p_requested_tier: input.requestedTier,
        p_payer_account_name: input.payerAccountName,
        p_payer_account_number: input.payerAccountNumber,
        p_payer_ifsc_code: input.payerIfscCode,
        p_payer_bank_name: input.payerBankName || "",
        p_payer_branch_name: input.payerBranchName || "",
        p_utr_reference: input.utrReference,
        p_payer_email: input.payerEmail || user?.email || null,
        p_guidelines_accepted: input.guidelinesAccepted,
        p_terms_accepted: input.termsAccepted,
      } as never);

      if (error) throw new Error(error.message || "Could not submit verification payment.");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["verification-portal"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-verification-overview"] });
    },
  });

  const cancelSubscription = useMutation({
    mutationFn: async (params: { subscriptionId: string; reason?: string }) => {
      if (!userId) throw new Error("Please sign in first.");
      if (token) {
        try {
          const resp = await fetch(
            resolveClientApiUrl(
              `/api/verification/subscriptions/${encodeURIComponent(params.subscriptionId)}/cancel`,
            ),
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ reason: params.reason }),
            },
          );
          const payload = await parseApiJsonIfValid<unknown>(resp);
          if (payload !== null) return payload;
          const errInfo = await readApiErrorIfJson(resp);
          if (errInfo.error) throw new Error(errInfo.error);
        } catch (err) {
          if (err instanceof Error && !/fetch|network/i.test(err.message)) throw err;
        }
      }

      const { data, error } = await supabase.rpc("cancel_verification_subscription" as never, {
        p_subscription_id: params.subscriptionId,
        p_reason: params.reason || null,
      } as never);
      if (error) throw new Error(error.message || "Could not cancel renewal.");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["verification-portal"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-verification-overview"] });
    },
  });

  const submitLogoStatusRequest = useMutation({
    mutationFn: async (input: {
      title: string;
      textContent: string;
      backgroundColor: string;
      mediaUrl?: string;
      linkUrl?: string;
    }) => {
      if (!userId) throw new Error("Please sign in first.");
      if (token) {
        try {
          const resp = await fetch(resolveClientApiUrl("/api/verification/logo-status"), {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(input),
          });
          const payload = await parseApiJsonIfValid<unknown>(resp);
          if (payload !== null) return payload;
          if (resp.status !== 404 && resp.status !== 200) {
            const errInfo = await readApiErrorIfJson(resp);
            if (errInfo.error) throw new Error(errInfo.error);
          }
        } catch (err) {
          if (err instanceof Error && !/fetch|network/i.test(err.message)) {
            throw err;
          }
        }
      }

      const v2Res = await supabase.rpc("submit_verification_promotion_v2" as never, {
        p_title: input.title,
        p_text_content: input.textContent,
        p_background_color: input.backgroundColor,
        p_media_url: input.mediaUrl || "",
        p_link_url: input.linkUrl || null,
      } as never);
      if (!v2Res.error) return v2Res.data;
      if (!isSchemaMissingError(v2Res.error)) {
        throw new Error(v2Res.error.message || "Could not submit App Logo promotion.");
      }

      const { data, error } = await supabase.rpc("submit_logo_status_request" as never, {
        p_title: input.title,
        p_text_content: input.textContent,
        p_background_color: input.backgroundColor,
        p_media_url: input.mediaUrl || "",
        p_link_url: input.linkUrl || null,
      } as never);
      if (error) throw new Error(error.message || "Could not submit App Logo Status request.");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["verification-portal"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-verification-overview"] });
    },
  });

  return {
    portal: livePortal,
    isLoading: query.isLoading,
    createRazorpayOrder,
    verifyRazorpayPayment,
    submitVerificationRequest,
    cancelSubscription,
    submitLogoStatusRequest,
    refetch: query.refetch,
  };
}

export interface AdminProfileStatusRow {
  id: string;
  user_id: string;
  channel_id: string | null;
  plan_slug: "blue" | "gold" | "admin";
  media_type: "image" | "video" | "text";
  media_url: string | null;
  text_content: string | null;
  caption: string | null;
  status: "active" | "expired" | "removed" | "moderated";
  started_at: string;
  expires_at: string;
  moderation_reason?: string | null;
  channel_name?: string | null;
  user_display_name?: string | null;
  open_reports_count?: number;
}

export interface AdminVerificationOverviewData {
  migrationPending: boolean;
  v2MigrationPending?: boolean;
  isOfficialAppAdmin?: boolean;
  payoutAvailability?: {
    razorpayInstantRefund: boolean;
    razorpayxImpsPayout: boolean;
  };
  bankSettings: PlatformBankSettings | null;
  kpis?: VerificationAdminKpis | null;
  purchases?: VerificationPurchaseRecord[];
  promotions?: VerificationPromotionRecord[];
  queueEntries?: VerificationQueueEntryRecord[];
  refunds?: VerificationRefundRecord[];
  auditLogs?: VerificationAuditLogRecord[];
  profileStatuses?: AdminProfileStatusRow[];
  statusReports?: Array<{ id: string; status_id: string; reason: string; created_at: string }>;
  verificationRequests: VerificationRequestRecord[];
  logoStatusRequests: LogoStatusRequestRecord[];
}

export function useAdminVerificationConsole() {
  const { user, session } = useAuth();
  const { isAppOwner } = useAppOwner();
  const queryClient = useQueryClient();
  const token = session?.access_token ?? null;

  const overviewQuery = useQuery({
    queryKey: ["admin-verification-overview", user?.id],
    enabled: Boolean(user && isAppOwner),
    queryFn: async (): Promise<AdminVerificationOverviewData> => {
      if (token) {
        try {
          const resp = await fetch(resolveClientApiUrl("/api/verification/admin/overview"), {
            headers: { Authorization: `Bearer ${token}` },
          });
          const payload = await parseApiJsonIfValid<AdminVerificationOverviewData>(resp);
          if (
            payload &&
            typeof payload === "object" &&
            Array.isArray(payload.verificationRequests) &&
            Array.isArray(payload.logoStatusRequests)
          ) {
            return payload;
          }
        } catch {
          // Fallback to Supabase client queries below
        }
      }

      const [settingsRes, reqsRes, logoRes, purchasesRes, promosRes, queueRes, refundsRes, auditRes, kpisRes] =
        await Promise.all([
          supabase.from("platform_payment_settings" as never).select("*").eq("id", 1).maybeSingle(),
          supabase.from("verification_requests" as never).select("*").order("created_at", { ascending: false }).limit(200),
          supabase.from("logo_status_requests" as never).select("*").order("created_at", { ascending: false }).limit(200),
          supabase.from("verification_purchases" as never).select("*").order("created_at", { ascending: false }).limit(200),
          supabase.from("verification_promotions" as never).select("*").order("queue_position", { ascending: true }).limit(200),
          supabase.from("verification_promotion_queue" as never).select("*").order("queue_order", { ascending: true }).limit(100),
          supabase.from("verification_refunds" as never).select("*").order("created_at", { ascending: false }).limit(100),
          supabase.from("verification_audit_logs" as never).select("*").order("created_at", { ascending: false }).limit(150),
          supabase.rpc("get_verification_admin_kpis" as never),
        ]);

      if (isSchemaMissingError(settingsRes.error) || isSchemaMissingError(reqsRes.error)) {
        return {
          migrationPending: true,
          v2MigrationPending: true,
          bankSettings: null,
          kpis: null,
          purchases: [],
          promotions: [],
          queueEntries: [],
          refunds: [],
          auditLogs: [],
          verificationRequests: [],
          logoStatusRequests: [],
        };
      }

      const v2MigrationPending = isSchemaMissingError(purchasesRes.error);

      return {
        migrationPending: false,
        v2MigrationPending,
        bankSettings: ((settingsRes.data as unknown) as PlatformBankSettings | null) ?? null,
        kpis: v2MigrationPending ? null : (((kpisRes.data as unknown) as VerificationAdminKpis | null) ?? null),
        purchases: v2MigrationPending
          ? []
          : (((purchasesRes.data ?? []) as unknown) as VerificationPurchaseRecord[]),
        promotions: v2MigrationPending
          ? []
          : (((promosRes.data ?? []) as unknown) as VerificationPromotionRecord[]),
        queueEntries: v2MigrationPending
          ? []
          : (((queueRes.data ?? []) as unknown) as VerificationQueueEntryRecord[]),
        refunds: v2MigrationPending
          ? []
          : (((refundsRes.data ?? []) as unknown) as VerificationRefundRecord[]),
        auditLogs: v2MigrationPending
          ? []
          : (((auditRes.data ?? []) as unknown) as VerificationAuditLogRecord[]),
        verificationRequests: ((reqsRes.data ?? []) as unknown) as VerificationRequestRecord[],
        logoStatusRequests: ((logoRes.data ?? []) as unknown) as LogoStatusRequestRecord[],
      };
    },
    staleTime: 1000 * 15,
  });

  const saveBankSettings = useMutation({
    mutationFn: async (input: BankAccountSettingsInput) => {
      if (!isAppOwner) throw new Error("Admin authorization required.");
      if (token) {
        try {
          const resp = await fetch(resolveClientApiUrl("/api/verification/admin/bank-settings"), {
            method: "PUT",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(input),
          });
          const payload = await parseApiJsonIfValid<unknown>(resp);
          if (payload !== null) return payload;
          if (resp.status !== 404 && resp.status !== 200) {
            const errInfo = await readApiErrorIfJson(resp);
            if (errInfo.error) throw new Error(errInfo.error);
          }
        } catch (err) {
          if (err instanceof Error && !/fetch|network/i.test(err.message)) {
            throw err;
          }
        }
      }

      const { data, error } = await supabase.rpc("admin_upsert_bank_settings" as never, {
        p_account_holder_name: input.accountHolderName,
        p_account_number: input.accountNumber,
        p_ifsc_code: input.ifscCode,
        p_bank_name: input.bankName,
        p_branch_name: input.branchName || "",
        p_upi_id: input.upiId || null,
        p_instructions: input.instructions || null,
      } as never);
      if (error) throw new Error(error.message || "Could not save official bank details.");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-verification-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["verification-portal"] });
    },
  });

  const adminPurchaseAction = useMutation({
    mutationFn: async (params: {
      purchaseId: string;
      action: "verify_payment" | "approve" | "reject" | "refund";
      reason?: string;
      refundUtr?: string;
    }) => {
      if (!isAppOwner) throw new Error("Admin authorization required.");
      if (token) {
        try {
          const resp = await fetch(
            resolveClientApiUrl(
              `/api/verification/admin/purchases/${encodeURIComponent(params.purchaseId)}/action`,
            ),
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                action: params.action,
                reason: params.reason,
                refundUtr: params.refundUtr,
              }),
            },
          );
          const payload = await parseApiJsonIfValid<{
            success?: boolean;
            result?: unknown;
            payoutMode?: string;
            instantRefundSent?: boolean;
          }>(resp);
          if (payload !== null) return payload;
          if (resp.status !== 404 && resp.status !== 200) {
            const errInfo = await readApiErrorIfJson(resp);
            if (errInfo.error) throw new Error(errInfo.error);
          }
        } catch (err) {
          if (err instanceof Error && !/fetch|network/i.test(err.message)) {
            throw err;
          }
        }
      }

      const { data, error } = await supabase.rpc("admin_process_verification_purchase" as never, {
        p_purchase_id: params.purchaseId,
        p_action: params.action,
        p_reason: params.reason || null,
        p_refund_id: params.refundUtr || null,
      } as never);
      if (error) throw new Error(error.message || "Could not process purchase action.");
      return {
        result: data,
        payoutMode: params.refundUtr ? "manual_bank" : "manual_pending",
        instantRefundSent: Boolean(params.refundUtr),
      };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-verification-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["verification-portal"] });
      void queryClient.invalidateQueries({ queryKey: ["verified-channels-directory"] });
      void queryClient.invalidateQueries({ queryKey: ["channels"] });
      void queryClient.invalidateQueries({ queryKey: ["author-channel"] });
    },
  });

  const settleManualRefund = useMutation({
    mutationFn: async (params: {
      refundId: string;
      refundUtr?: string;
      useRazorpayX?: boolean;
    }) => {
      if (!isAppOwner) throw new Error("Admin authorization required.");
      if (token) {
        try {
          const resp = await fetch(
            resolveClientApiUrl(
              `/api/verification/admin/refunds/${encodeURIComponent(params.refundId)}/settle`,
            ),
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                refundUtr: params.refundUtr,
                useRazorpayX: params.useRazorpayX,
              }),
            },
          );
          const payload = await parseApiJsonIfValid<{
            success?: boolean;
            refund?: VerificationRefundRecord;
            payoutMode?: string;
          }>(resp);
          if (payload !== null) return payload;
          if (resp.status !== 404 && resp.status !== 200) {
            const errInfo = await readApiErrorIfJson(resp);
            if (errInfo.error) throw new Error(errInfo.error);
          }
        } catch (err) {
          if (err instanceof Error && !/fetch|network/i.test(err.message)) {
            throw err;
          }
        }
      }

      if (!params.refundUtr) {
        throw new Error("Enter the Bank Refund UTR / IMPS reference number to mark this refund paid.");
      }
      const { data, error } = await supabase.rpc("admin_settle_manual_refund" as never, {
        p_refund_id: params.refundId,
        p_refund_utr: params.refundUtr,
        p_payout_mode: "manual_bank",
      } as never);
      if (error) throw new Error(error.message || "Could not record bank refund UTR.");
      return { success: true, refund: data, payoutMode: "manual_bank" };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-verification-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["verification-portal"] });
    },
  });

  const adminPromotionAction = useMutation({
    mutationFn: async (params: {
      promotionId: string;
      action: "approve" | "reject" | "cancel" | "reorder";
      reason?: string;
      newPosition?: number;
    }) => {
      if (!isAppOwner) throw new Error("Admin authorization required.");
      if (token) {
        try {
          const resp = await fetch(
            resolveClientApiUrl(
              `/api/verification/admin/promotions/${encodeURIComponent(params.promotionId)}/action`,
            ),
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                action: params.action,
                reason: params.reason,
                newPosition: params.newPosition,
              }),
            },
          );
          const payload = await parseApiJsonIfValid<unknown>(resp);
          if (payload !== null) return payload;
          if (resp.status !== 404 && resp.status !== 200) {
            const errInfo = await readApiErrorIfJson(resp);
            if (errInfo.error) throw new Error(errInfo.error);
          }
        } catch (err) {
          if (err instanceof Error && !/fetch|network/i.test(err.message)) {
            throw err;
          }
        }
      }

      const { data, error } = await supabase.rpc("admin_manage_verification_promotion" as never, {
        p_promotion_id: params.promotionId,
        p_action: params.action,
        p_reason: params.reason || null,
        p_new_position: params.newPosition ?? null,
      } as never);
      if (error) throw new Error(error.message || "Could not process promotion action.");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-verification-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["verification-portal"] });
      void queryClient.invalidateQueries({ queryKey: ["app-promotions"] });
    },
  });

  const runSchedulerTick = useMutation({
    mutationFn: async () => {
      if (!isAppOwner) throw new Error("Admin authorization required.");
      if (token) {
        try {
          const resp = await fetch(resolveClientApiUrl("/api/verification/admin/scheduler/tick"), {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: "{}",
          });
          const payload = await parseApiJsonIfValid<unknown>(resp);
          if (payload !== null) return payload;
          if (resp.status !== 404 && resp.status !== 200) {
            const errInfo = await readApiErrorIfJson(resp);
            if (errInfo.error) throw new Error(errInfo.error);
          }
        } catch (err) {
          if (err instanceof Error && !/fetch|network/i.test(err.message)) throw err;
        }
      }

      const { data, error } = await supabase.rpc("process_verification_lifecycle_ticks" as never);
      if (error) throw new Error(error.message || "Scheduler tick failed.");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-verification-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["verification-portal"] });
      void queryClient.invalidateQueries({ queryKey: ["app-promotions"] });
      void queryClient.invalidateQueries({ queryKey: ["verified-channels-directory"] });
    },
  });

  const reviewVerificationRequest = useMutation({
    mutationFn: async (params: {
      requestId: string;
      decision: "approve" | "reject";
      rejectionReason?: string;
    }) => {
      if (!isAppOwner) throw new Error("Admin authorization required.");
      if (token) {
        try {
          const resp = await fetch(
            resolveClientApiUrl(`/api/verification/admin/requests/${encodeURIComponent(params.requestId)}/review`),
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                decision: params.decision,
                rejectionReason: params.rejectionReason,
              }),
            },
          );
          const payload = await parseApiJsonIfValid<unknown>(resp);
          if (payload !== null) return payload;
          if (resp.status !== 404 && resp.status !== 200) {
            const errInfo = await readApiErrorIfJson(resp);
            if (errInfo.error) throw new Error(errInfo.error);
          }
        } catch (err) {
          if (err instanceof Error && !/fetch|network/i.test(err.message)) {
            throw err;
          }
        }
      }

      const { data, error } = await supabase.rpc("admin_review_verification_request" as never, {
        p_request_id: params.requestId,
        p_decision: params.decision,
        p_rejection_reason: params.rejectionReason || null,
      } as never);
      if (error) throw new Error(error.message || "Could not review request.");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-verification-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["verification-portal"] });
      void queryClient.invalidateQueries({ queryKey: ["verified-channels-directory"] });
      void queryClient.invalidateQueries({ queryKey: ["channels"] });
      void queryClient.invalidateQueries({ queryKey: ["author-channel"] });
    },
  });

  const reviewLogoStatusRequest = useMutation({
    mutationFn: async (params: {
      requestId: string;
      decision: "approve" | "reject";
      rejectionReason?: string;
    }) => {
      if (!isAppOwner) throw new Error("Admin authorization required.");
      if (token) {
        try {
          const resp = await fetch(
            resolveClientApiUrl(`/api/verification/admin/logo-status/${encodeURIComponent(params.requestId)}/review`),
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                decision: params.decision,
                rejectionReason: params.rejectionReason,
              }),
            },
          );
          const payload = await parseApiJsonIfValid<unknown>(resp);
          if (payload !== null) return payload;
          if (resp.status !== 404 && resp.status !== 200) {
            const errInfo = await readApiErrorIfJson(resp);
            if (errInfo.error) throw new Error(errInfo.error);
          }
        } catch (err) {
          if (err instanceof Error && !/fetch|network/i.test(err.message)) {
            throw err;
          }
        }
      }

      const { data, error } = await supabase.rpc("admin_review_logo_status_request" as never, {
        p_request_id: params.requestId,
        p_decision: params.decision,
        p_rejection_reason: params.rejectionReason || null,
      } as never);
      if (error) throw new Error(error.message || "Could not review App Logo status request.");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-verification-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["verification-portal"] });
      void queryClient.invalidateQueries({ queryKey: ["app-promotions"] });
    },
  });

  const moderateProfileStatus = useMutation({
    mutationFn: async (params: { statusId: string; reason: string }) => {
      if (!isAppOwner) throw new Error("Admin authorization required.");
      if (token) {
        const resp = await fetch(
          resolveClientApiUrl(`/api/verification/admin/statuses/${encodeURIComponent(params.statusId)}/moderate`),
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ reason: params.reason }),
          },
        );
        const payload = await parseApiJsonIfValid<unknown>(resp);
        if (payload !== null) return payload;
        const errInfo = await readApiErrorIfJson(resp);
        if (errInfo.error) throw new Error(errInfo.error);
      }
      const { data, error } = await supabase.rpc("admin_moderate_profile_status" as never, {
        p_status_id: params.statusId,
        p_reason: params.reason,
      } as never);
      if (error) throw new Error(error.message || "Could not moderate status.");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-verification-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["profile-statuses-directory"] });
      void queryClient.invalidateQueries({ queryKey: ["my-profile-status"] });
    },
  });

  return {
    overview: overviewQuery.data,
    isLoading: overviewQuery.isLoading,
    saveBankSettings,
    adminPurchaseAction,
    settleManualRefund,
    adminPromotionAction,
    moderateProfileStatus,
    runSchedulerTick,
    reviewVerificationRequest,
    reviewLogoStatusRequest,
    refetch: overviewQuery.refetch,
  };
}
