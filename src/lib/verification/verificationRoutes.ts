import type { Express, Request, Response } from "express";
import type { StrictAuthResult } from "../promotions/statusViewsApi";
import { isCallerAdminServer } from "../admin/adminRoutes";
import { APP_OWNER_EMAIL } from "../../modules/bookshelf/lib/uploadAccess";
import { normalizeRoleEmail } from "../../modules/admin/lib/adminRoleAccess";
import {
  VERIFICATION_PLANS,
  VERIFICATION_TERMS_VERSION,
  getVerificationPrivileges,
  isPurchaseOverdueSla,
  resolveEffectiveVerificationTier,
  sanitizeLogoStatusLinkUrl,
  validateAdminReviewDecision,
  validateBankAccountSettings,
  validateManualBankPurchaseV2Input,
  validateManualRefundUtr,
  validatePromotionAdminAction,
  validatePurchaseAdminAction,
  validateRazorpayOrderInput,
} from "../../modules/verification/lib/verificationRules";
import {
  APP_LOGO_EXCLUSIVE_NOTICE,
  getIstDateKey,
  getNextIstMidnightIso,
  validateProfileStatusInput,
} from "../../modules/verification/lib/dailyStatusRules";
import {
  detectBankFromIfscPrefix,
  normalizeAccountNumber,
  normalizeIfscCode,
  type SavedBankProfile,
} from "../../modules/verification/lib/bankDetection";
import {
  createRazorpayOrder,
  createRazorpayXPayout,
  isRazorpayConfigured,
  isRazorpayXPayoutConfigured,
  refundRazorpayPayment,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from "./razorpayGateway";

export interface VerificationRoutesDeps {
  verifyStrictAuth: (req: Request) => Promise<StrictAuthResult>;
  checkRateLimit: (key: string, maxReq?: number) => boolean;
  getAllowedOrigins: () => Set<string>;
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseSecretKey: string;
  razorpayKeyId?: string;
  razorpayKeySecret?: string;
  razorpayWebhookSecret?: string;
  razorpayxAccountNumber?: string;
  fetchImpl?: typeof fetch;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STRICT_IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;

function isSameOriginMutationAllowed(req: Request, allowedOrigins: Set<string>): boolean {
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.trim()) {
    return allowedOrigins.has(origin.trim());
  }
  const hasCustomHeader = req.headers["x-requested-with"] === "XMLHttpRequest";
  const hasBearer =
    typeof req.headers.authorization === "string" && req.headers.authorization.startsWith("Bearer ");
  return hasCustomHeader || hasBearer || req.headers.origin === undefined;
}

async function parseJsonSafe(resp: globalThis.Response): Promise<unknown> {
  try {
    const text = await resp.text();
    if (!text) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function extractPgErrorMessage(payload: unknown, fallback: string): string {
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const obj = payload as { message?: unknown; error?: unknown; hint?: unknown };
    if (typeof obj.message === "string" && obj.message.trim()) return obj.message;
    if (typeof obj.error === "string" && obj.error.trim()) return obj.error;
  }
  return fallback;
}

function isMissingSchemaOrRpc(status: number, payload: unknown): boolean {
  if (status === 404) return true;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const obj = payload as { code?: unknown; message?: unknown };
    const code = String(obj.code || "");
    const msg = String(obj.message || "");
    if (
      code === "PGRST202" ||
      code === "PGRST205" ||
      code === "42P01" ||
      code === "42883" ||
      /could not find the (function|table)/i.test(msg)
    ) {
      return true;
    }
  }
  return false;
}

function triggerEmailQueueWorkerBestEffort(params: {
  baseUrl: string;
  supabaseSecretKey: string;
  fetchImpl: typeof fetch;
}): void {
  const { baseUrl, supabaseSecretKey, fetchImpl } = params;
  if (!baseUrl || !supabaseSecretKey) return;
  void fetchImpl(`${baseUrl}/functions/v1/process-email-queue`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${supabaseSecretKey}`,
    },
    body: JSON.stringify({ source: "verification_review" }),
  }).catch(() => undefined);
}

export function registerVerificationRoutes(app: Express, deps: VerificationRoutesDeps): void {
  const {
    verifyStrictAuth,
    checkRateLimit,
    getAllowedOrigins,
    supabaseUrl,
    supabaseAnonKey,
    supabaseSecretKey,
    razorpayKeyId = "",
    razorpayKeySecret = "",
    razorpayWebhookSecret = "",
    razorpayxAccountNumber = "",
    fetchImpl = fetch,
  } = deps;
  const baseUrl = supabaseUrl.replace(/\/+$/, "");

  const razorpayConfigured = isRazorpayConfigured({
    keyId: razorpayKeyId,
    keySecret: razorpayKeySecret,
  });
  const razorpayxConfigured = isRazorpayXPayoutConfigured({
    keyId: razorpayKeyId,
    keySecret: razorpayKeySecret,
    razorpayxAccountNumber,
  });

  // Authoritatively fetch authenticated user's email from Supabase Auth (never trust client headers)
  const resolveCallerEmail = async (userToken: string): Promise<string> => {
    if (!userToken || !baseUrl || !supabaseAnonKey) return "";
    try {
      const resp = await fetchImpl(`${baseUrl}/auth/v1/user`, {
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${userToken}`,
        },
      });
      if (!resp.ok) return "";
      const payload = (await parseJsonSafe(resp)) as { email?: unknown } | null;
      return typeof payload?.email === "string" ? normalizeRoleEmail(payload.email) : "";
    } catch {
      return "";
    }
  };

  const resolvePayerBankAccountForPurchase = async (
    purchase: Record<string, unknown>,
    adminHeaders: Record<string, string>,
  ): Promise<{
    accountHolderName: string;
    accountNumber: string;
    ifscCode: string;
    bankName: string;
    branchName: string;
    email: string | null;
  } | null> => {
    const purchaseId = String(purchase.id || "").trim();
    if (purchaseId) {
      const payoutResp = await fetchImpl(
        `${baseUrl}/rest/v1/verification_payout_accounts?select=*&purchase_id=eq.${encodeURIComponent(purchaseId)}&limit=1`,
        { headers: adminHeaders },
      );
      if (payoutResp.ok) {
        const rows = (await parseJsonSafe(payoutResp)) as Array<Record<string, unknown>> | null;
        const row = Array.isArray(rows) ? rows[0] : null;
        const acctNum = normalizeAccountNumber(String(row?.account_number || ""));
        const ifsc = normalizeIfscCode(String(row?.ifsc_code || ""));
        if (acctNum.length >= 9 && acctNum.length <= 18 && STRICT_IFSC_REGEX.test(ifsc)) {
          return {
            accountHolderName: String(row?.account_holder_name || purchase.payer_account_name || "Subscriber"),
            accountNumber: acctNum,
            ifscCode: ifsc,
            bankName: String(row?.bank_name || purchase.payer_bank_name || ""),
            branchName: String(row?.branch_name || purchase.payer_branch_name || ""),
            email: purchase.payer_email ? String(purchase.payer_email) : null,
          };
        }
      }
    }

    // Legacy fallback: check unmasked verification_requests row
    const legacyId = purchase.legacy_request_id ? String(purchase.legacy_request_id) : "";
    const utr = purchase.utr_reference ? String(purchase.utr_reference) : "";
    const reqUrl = legacyId
      ? `${baseUrl}/rest/v1/verification_requests?select=*&id=eq.${encodeURIComponent(legacyId)}&limit=1`
      : purchase.user_id && utr
        ? `${baseUrl}/rest/v1/verification_requests?select=*&user_id=eq.${encodeURIComponent(String(purchase.user_id))}&utr_reference=eq.${encodeURIComponent(utr)}&limit=1`
        : null;

    if (reqUrl) {
      const legacyResp = await fetchImpl(reqUrl, { headers: adminHeaders });
      if (legacyResp.ok) {
        const rows = (await parseJsonSafe(legacyResp)) as Array<Record<string, unknown>> | null;
        const reqRow = Array.isArray(rows) ? rows[0] : null;
        const rawAcct = String(reqRow?.payer_account_number || "");
        const acctNum = !/^X+/i.test(rawAcct) ? normalizeAccountNumber(rawAcct) : "";
        const ifsc = normalizeIfscCode(String(reqRow?.payer_ifsc_code || purchase.payer_ifsc_code || ""));
        if (acctNum.length >= 9 && acctNum.length <= 18 && STRICT_IFSC_REGEX.test(ifsc)) {
          return {
            accountHolderName: String(reqRow?.payer_account_name || purchase.payer_account_name || "Subscriber"),
            accountNumber: acctNum,
            ifscCode: ifsc,
            bankName: String(reqRow?.payer_bank_name || purchase.payer_bank_name || ""),
            branchName: String(reqRow?.payer_branch_name || purchase.payer_branch_name || ""),
            email: purchase.payer_email ? String(purchase.payer_email) : (reqRow?.payer_email ? String(reqRow.payer_email) : null),
          };
        }
      }
    }

    return null;
  };

  // 0. Public authoritative plans catalog + payment gateway readiness
  app.get("/api/verification/plans", async (_req: Request, res: Response) => {
    const fallbackPlans = [VERIFICATION_PLANS.blue, VERIFICATION_PLANS.gold];
    const basePayload = {
      termsVersion: VERIFICATION_TERMS_VERSION,
      appLogoAuthority: "official_app_admin_only",
      appLogoNotice: APP_LOGO_EXCLUSIVE_NOTICE,
      quotaTimezone: "Asia/Kolkata",
      gatewayAvailability: {
        razorpay: razorpayConfigured,
        bankTransfer: true,
      },
    };
    try {
      const resp = await fetchImpl(`${baseUrl}/rest/v1/verification_plans?select=*&is_active=eq.true&order=price_inr.asc`, {
        headers: { apikey: supabaseAnonKey },
      });
      const dbPlans = resp.ok ? await parseJsonSafe(resp) : null;
      return res.json({
        plans:
          Array.isArray(dbPlans) && dbPlans.length > 0
            ? dbPlans
            : fallbackPlans,
        ...basePayload,
      });
    } catch {
      return res.json({
        plans: fallbackPlans,
        ...basePayload,
      });
    }
  });

  // 0b. Public verified channels directory (includes permanent App Admin Golden Ticks + paid Blue/Gold channels)
  app.get("/api/verification/directory", async (_req: Request, res: Response) => {
    const readHeaders = supabaseSecretKey
      ? { apikey: supabaseSecretKey, Authorization: `Bearer ${supabaseSecretKey}` }
      : { apikey: supabaseAnonKey };

    try {
      const merged = new Map<
        string,
        {
          channel_id: string;
          user_id: string;
          verification_tier: "blue" | "gold";
          is_permanent_admin: boolean;
          verification_started_at: string | null;
          verification_expires_at: string | null;
        }
      >();

      // 1. Try authoritative RPC first
      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/get_verified_channels_directory`, {
        method: "POST",
        headers: { ...readHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (rpcResp.ok) {
        const rpcRows = (await parseJsonSafe(rpcResp)) as Array<{
          channel_id: string;
          user_id: string;
          verification_tier: string;
          is_permanent_admin?: boolean;
          verification_started_at?: string | null;
          verification_expires_at?: string | null;
        }> | null;
        if (Array.isArray(rpcRows)) {
          for (const row of rpcRows) {
            if (!row?.channel_id) continue;
            const tier = row.is_permanent_admin || row.verification_tier === "gold" ? "gold" : "blue";
            merged.set(row.channel_id, {
              channel_id: row.channel_id,
              user_id: row.user_id,
              verification_tier: tier,
              is_permanent_admin: Boolean(row.is_permanent_admin),
              verification_started_at: row.verification_started_at ?? null,
              verification_expires_at: row.is_permanent_admin ? null : (row.verification_expires_at ?? null),
            });
          }
        }
      } else {
        // Fallback: query channels verification columns directly if RPC does not exist yet
        const chFallbackResp = await fetchImpl(
          `${baseUrl}/rest/v1/channels?select=id,user_id,verification_tier,verification_is_admin,verification_started_at,verification_expires_at&or=(verification_is_admin.eq.true,verification_tier.in.(blue,gold))`,
          { headers: readHeaders },
        );
        if (chFallbackResp.ok) {
          const rows = (await parseJsonSafe(chFallbackResp)) as Array<{
            id: string;
            user_id: string;
            verification_tier?: string;
            verification_is_admin?: boolean;
            verification_started_at?: string | null;
            verification_expires_at?: string | null;
          }> | null;
          const nowMs = Date.now();
          for (const row of rows ?? []) {
            if (!row?.id) continue;
            const isPermAdmin = Boolean(row.verification_is_admin);
            const rawTier = row.verification_tier;
            if (!isPermAdmin) {
              if (rawTier !== "blue" && rawTier !== "gold") continue;
              if (!row.verification_expires_at || Date.parse(row.verification_expires_at) <= nowMs) continue;
            }
            merged.set(row.id, {
              channel_id: row.id,
              user_id: row.user_id,
              verification_tier: isPermAdmin || rawTier === "gold" ? "gold" : "blue",
              is_permanent_admin: isPermAdmin,
              verification_started_at: row.verification_started_at ?? null,
              verification_expires_at: isPermAdmin ? null : (row.verification_expires_at ?? null),
            });
          }
        }
      }

      // 2. When service key is present, also resolve all App Admin channels directly (even prior to SQL backfill)
      if (supabaseSecretKey) {
        const adminUserIds = new Set<string>();

        const [rolesResp, ownerUsersResp, channelsResp, subsResp] = await Promise.all([
          fetchImpl(`${baseUrl}/rest/v1/user_roles?select=user_id&role=eq.admin`, { headers: readHeaders }),
          fetchImpl(`${baseUrl}/auth/v1/admin/users?page=1&per_page=200`, { headers: readHeaders }),
          fetchImpl(`${baseUrl}/rest/v1/channels?select=id,user_id,created_at`, { headers: readHeaders }),
          fetchImpl(
            `${baseUrl}/rest/v1/verification_subscriptions?select=channel_id,user_id,plan_slug,started_at,expires_at&status=eq.active`,
            { headers: readHeaders },
          ),
        ]);

        if (rolesResp.ok) {
          const roles = (await parseJsonSafe(rolesResp)) as Array<{ user_id: string }> | null;
          for (const r of roles ?? []) {
            if (r?.user_id) adminUserIds.add(r.user_id);
          }
        }
        if (ownerUsersResp.ok) {
          const payload = (await parseJsonSafe(ownerUsersResp)) as {
            users?: Array<{ id: string; email?: string | null }>;
          } | null;
          for (const u of payload?.users ?? []) {
            if (normalizeRoleEmail(u.email) === normalizeRoleEmail(APP_OWNER_EMAIL)) {
              adminUserIds.add(u.id);
            }
          }
        }

        const nowMs = Date.now();
        if (subsResp.ok) {
          const subs = (await parseJsonSafe(subsResp)) as Array<{
            channel_id: string | null;
            user_id: string;
            plan_slug: string;
            started_at: string | null;
            expires_at: string | null;
          }> | null;
          for (const sub of subs ?? []) {
            if (!sub?.channel_id) continue;
            if (!sub.expires_at || Date.parse(sub.expires_at) <= nowMs) continue;
            if (merged.has(sub.channel_id)) continue;
            merged.set(sub.channel_id, {
              channel_id: sub.channel_id,
              user_id: sub.user_id,
              verification_tier: sub.plan_slug === "gold" ? "gold" : "blue",
              is_permanent_admin: false,
              verification_started_at: sub.started_at ?? null,
              verification_expires_at: sub.expires_at,
            });
          }
        }

        if (channelsResp.ok && adminUserIds.size > 0) {
          const allChannels = (await parseJsonSafe(channelsResp)) as Array<{
            id: string;
            user_id: string;
            created_at?: string | null;
          }> | null;
          for (const ch of allChannels ?? []) {
            if (ch?.id && ch?.user_id && adminUserIds.has(ch.user_id)) {
              merged.set(ch.id, {
                channel_id: ch.id,
                user_id: ch.user_id,
                verification_tier: "gold",
                is_permanent_admin: true,
                verification_started_at: ch.created_at ?? null,
                verification_expires_at: null,
              });
            }
          }
        }
      }

      return res.json({ channels: Array.from(merged.values()) });
    } catch {
      return res.json({ channels: [] });
    }
  });

  // 1. Live + offline Indian Bank IFSC Lookup (zero SSRF risk — hardcoded host)
  app.get("/api/verification/ifsc/:code", async (req: Request, res: Response) => {
    const ipKey = req.ip || "anon";
    if (!checkRateLimit(`ifsc_lookup:${ipKey}`, 90)) {
      return res.status(429).json({ error: "Too many IFSC lookups. Please slow down.", code: "RATE_LIMITED" });
    }

    const rawCode = Array.isArray(req.params.code) ? req.params.code[0] : req.params.code;
    const ifsc = normalizeIfscCode(rawCode);
    const localHint = detectBankFromIfscPrefix(ifsc);

    if (!STRICT_IFSC_REGEX.test(ifsc)) {
      if (ifsc.length >= 4 && localHint?.bankName) {
        return res.json({
          valid: false,
          partial: true,
          ifsc,
          bankName: localHint.bankName,
          branchName: localHint.branchName || "",
          city: "",
          state: "",
          source: "ifsc_prefix",
        });
      }
      return res.status(400).json({ error: "Enter a valid 11-character IFSC code.", code: "INVALID_IFSC" });
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      try {
        const externalResp = await fetchImpl(`https://ifsc.razorpay.com/${encodeURIComponent(ifsc)}`, {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        if (externalResp.ok) {
          const data = (await externalResp.json()) as {
            BANK?: string;
            BRANCH?: string;
            CITY?: string;
            STATE?: string;
            IFSC?: string;
          };
          return res.json({
            valid: true,
            ifsc: normalizeIfscCode(data.IFSC || ifsc),
            bankName: String(data.BANK || localHint?.bankName || "").trim(),
            branchName: String(data.BRANCH || localHint?.branchName || "").trim(),
            city: String(data.CITY || "").trim(),
            state: String(data.STATE || "").trim(),
            source: "ifsc_directory",
          });
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Fallback cleanly below
    }

    if (localHint?.bankName) {
      return res.json({
        valid: true,
        ifsc,
        bankName: localHint.bankName,
        branchName: localHint.branchName || "",
        city: "",
        state: "",
        source: "ifsc_prefix",
      });
    }

    return res.status(404).json({ error: "IFSC code not found.", code: "IFSC_NOT_FOUND" });
  });

  // 2. Current User Verification Portal (effective tier, active subscription, quota, purchases, promo queue, bank profiles)
  app.get("/api/verification/me", async (req: Request, res: Response) => {
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit(`verification_me:${auth.userId}`, 90)) {
      return res.status(429).json({ error: "Too many verification requests.", code: "RATE_LIMITED" });
    }

    const userHeaders = {
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${auth.token}`,
    };
    const adminOrUserHeaders = supabaseSecretKey
      ? { apikey: supabaseSecretKey, Authorization: `Bearer ${supabaseSecretKey}` }
      : userHeaders;

    try {
      const isAdmin = await isCallerAdminServer({
        supabaseUrl: baseUrl,
        supabaseAnonKey,
        supabaseSecretKey,
        userToken: auth.token,
        userId: auth.userId,
        fetchImpl,
      });

      // Run lifecycle ticks non-blockingly so expired promos/subs sync immediately
      void fetchImpl(`${baseUrl}/rest/v1/rpc/process_verification_lifecycle_ticks`, {
        method: "POST",
        headers: { ...userHeaders, "Content-Type": "application/json" },
        body: "{}",
      }).catch(() => undefined);

      const [
        settingsResp,
        channelResp,
        reqsResp,
        logoReqsResp,
        purchasesResp,
        subsResp,
        quotasResp,
        promosResp,
        activeAppPromoResp,
        queueCountResp,
        refundsResp,
      ] = await Promise.all([
        fetchImpl(`${baseUrl}/rest/v1/platform_payment_settings?select=*&id=eq.1&limit=1`, { headers: userHeaders }),
        fetchImpl(
          `${baseUrl}/rest/v1/channels?select=id,name,handle,verification_tier,verification_started_at,verification_expires_at,verification_is_admin&user_id=eq.${encodeURIComponent(auth.userId)}&order=created_at.asc&limit=1`,
          { headers: userHeaders },
        ),
        fetchImpl(
          `${baseUrl}/rest/v1/verification_requests?select=*&user_id=eq.${encodeURIComponent(auth.userId)}&order=created_at.desc&limit=25`,
          { headers: userHeaders },
        ),
        fetchImpl(
          `${baseUrl}/rest/v1/logo_status_requests?select=*&user_id=eq.${encodeURIComponent(auth.userId)}&order=created_at.desc&limit=25`,
          { headers: userHeaders },
        ),
        fetchImpl(
          `${baseUrl}/rest/v1/verification_purchases?select=*&user_id=eq.${encodeURIComponent(auth.userId)}&order=created_at.desc&limit=30`,
          { headers: userHeaders },
        ),
        fetchImpl(
          `${baseUrl}/rest/v1/verification_subscriptions?select=*&user_id=eq.${encodeURIComponent(auth.userId)}&order=created_at.desc&limit=15`,
          { headers: userHeaders },
        ),
        fetchImpl(
          `${baseUrl}/rest/v1/verification_usage_quotas?select=*&user_id=eq.${encodeURIComponent(auth.userId)}&order=created_at.desc&limit=15`,
          { headers: userHeaders },
        ),
        fetchImpl(
          `${baseUrl}/rest/v1/verification_promotions?select=*&user_id=eq.${encodeURIComponent(auth.userId)}&order=created_at.desc&limit=20`,
          { headers: userHeaders },
        ),
        fetchImpl(
          `${baseUrl}/rest/v1/app_promotions?select=id,caption,expires_at,source_type,source_channel_name,source_verification_tier&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&order=expires_at.desc&limit=5`,
          { headers: adminOrUserHeaders },
        ),
        fetchImpl(
          `${baseUrl}/rest/v1/verification_promotions?select=id,duration_hours,queue_position,scheduled_start_at,scheduled_end_at,status&status=in.(active,scheduled)&order=queue_position.asc`,
          { headers: adminOrUserHeaders },
        ),
        fetchImpl(
          `${baseUrl}/rest/v1/verification_refunds?select=*&user_id=eq.${encodeURIComponent(auth.userId)}&order=created_at.desc&limit=20`,
          { headers: userHeaders },
        ),
      ]);

      const settingsPayload = await parseJsonSafe(settingsResp);
      const migrationPending =
        !settingsResp.ok && isMissingSchemaOrRpc(settingsResp.status, settingsPayload);
      if (migrationPending) {
        return res.json({
          migrationPending: true,
          v2MigrationPending: true,
          isAdmin,
          effective: resolveEffectiveVerificationTier({ isAdmin }),
          privileges: getVerificationPrivileges({
            effectiveTier: isAdmin ? "gold" : "none",
            isPermanentAdmin: isAdmin,
            cycleUsedCount: 0,
          }),
          gatewayAvailability: { razorpay: razorpayConfigured, bankTransfer: true },
          bankSettings: null,
          channel: null,
          activeSubscription: null,
          activeQuota: null,
          purchases: [],
          subscriptions: [],
          promotions: [],
          refunds: [],
          queueSnapshot: [],
          activeLogoPromotions: [],
          requests: [],
          logoStatusRequests: [],
          savedBankProfiles: [],
        });
      }

      const settingsRows = Array.isArray(settingsPayload) ? (settingsPayload as Record<string, unknown>[]) : [];
      const channelRows = channelResp.ok ? ((await parseJsonSafe(channelResp)) as Record<string, unknown>[]) : [];
      const reqRows = reqsResp.ok ? ((await parseJsonSafe(reqsResp)) as Record<string, unknown>[]) : [];
      const logoRows = logoReqsResp.ok ? ((await parseJsonSafe(logoReqsResp)) as Record<string, unknown>[]) : [];

      const v2MigrationPending = !purchasesResp.ok && isMissingSchemaOrRpc(purchasesResp.status, await parseJsonSafe(purchasesResp.clone()));
      const purchaseRows = purchasesResp.ok ? ((await parseJsonSafe(purchasesResp)) as Record<string, unknown>[]) : [];
      const subRows = subsResp.ok ? ((await parseJsonSafe(subsResp)) as Record<string, unknown>[]) : [];
      const quotaRows = quotasResp.ok ? ((await parseJsonSafe(quotasResp)) as Record<string, unknown>[]) : [];
      const promoRows = promosResp.ok ? ((await parseJsonSafe(promosResp)) as Record<string, unknown>[]) : [];
      const activeAppPromos = activeAppPromoResp.ok ? ((await parseJsonSafe(activeAppPromoResp)) as Record<string, unknown>[]) : [];
      const queueSnapshot = queueCountResp.ok ? ((await parseJsonSafe(queueCountResp)) as Record<string, unknown>[]) : [];
      const userRefundRows = refundsResp.ok ? ((await parseJsonSafe(refundsResp)) as Record<string, unknown>[]) : [];

      const normalizedUserPurchases = (Array.isArray(purchaseRows) ? purchaseRows : []).map((row) => ({
        ...row,
        payer_account_holder_name:
          (row.payer_account_holder_name as string | undefined) ||
          (row.payer_account_name as string | undefined) ||
          null,
        payer_account_number_masked:
          (row.payer_account_number_masked as string | undefined) ||
          (row.payer_account_last4 ? `XXXX${String(row.payer_account_last4)}` : null),
      }));

      const channel = Array.isArray(channelRows) && channelRows.length > 0 ? channelRows[0] : null;
      const nowMs = Date.now();
      const activeSub = (Array.isArray(subRows) ? subRows : []).find(
        (s) => s.status === "active" && Date.parse(String(s.expires_at || "")) > nowMs,
      ) || null;
      const activeQuota = activeSub
        ? (Array.isArray(quotaRows) ? quotaRows : []).find((q) => q.subscription_id === activeSub.id) || null
        : null;

      const effective = resolveEffectiveVerificationTier({
        tier: String(activeSub?.plan_slug || channel?.verification_tier || "none"),
        startedAt: String(activeSub?.started_at || channel?.verification_started_at || "") || null,
        expiresAt: String(activeSub?.expires_at || channel?.verification_expires_at || "") || null,
        isAdmin: isAdmin || Boolean(channel?.verification_is_admin),
      });

      // Authoritative quota count: v2 quota table (only counts actually activated promos) OR legacy non-rejected count if v2 not migrated
      let cycleUsedCount = 0;
      if (activeQuota) {
        cycleUsedCount = Number(activeQuota.quota_used || 0);
      } else if (!v2MigrationPending && activeSub) {
        cycleUsedCount = (Array.isArray(promoRows) ? promoRows : []).filter(
          (p) => p.subscription_id === activeSub.id && (p.status === "active" || p.status === "expired"),
        ).length;
      } else {
        const cycleStartIso = effective.startedAt || null;
        cycleUsedCount = (Array.isArray(logoRows) ? logoRows : []).filter((row) => {
          const status = String(row.status || "");
          if (status === "rejected") return false;
          if (!cycleStartIso) return false;
          return Date.parse(String(row.cycle_started_at || "")) >= Date.parse(cycleStartIso) - 5000;
        }).length;
      }

      const privileges = getVerificationPrivileges({
        effectiveTier: effective.tier,
        isPermanentAdmin: effective.isPermanentAdmin,
        cycleUsedCount,
      });

      const seenAccts = new Set<string>();
      const savedBankProfiles: SavedBankProfile[] = [];
      for (const r of Array.isArray(reqRows) ? reqRows : []) {
        const rawAcct = String(r.payer_account_number || "");
        if (/^X+/i.test(rawAcct)) continue;
        const acct = normalizeAccountNumber(rawAcct);
        if (!acct || seenAccts.has(acct)) continue;
        seenAccts.add(acct);
        savedBankProfiles.push({
          accountNumber: acct,
          accountHolderName: String(r.payer_account_name || ""),
          ifscCode: normalizeIfscCode(String(r.payer_ifsc_code || "")),
          bankName: String(r.payer_bank_name || ""),
          branchName: String(r.payer_branch_name || ""),
        });
      }

      return res.json({
        migrationPending: false,
        v2MigrationPending,
        isAdmin,
        effective,
        privileges,
        gatewayAvailability: {
          razorpay: razorpayConfigured,
          bankTransfer: true,
        },
        bankSettings: settingsRows[0] || null,
        channel,
        activeSubscription: activeSub,
        activeQuota,
        purchases: normalizedUserPurchases,
        subscriptions: Array.isArray(subRows) ? subRows : [],
        promotions: Array.isArray(promoRows) ? promoRows : [],
        refunds: Array.isArray(userRefundRows) ? userRefundRows : [],
        queueSnapshot: Array.isArray(queueSnapshot) ? queueSnapshot : [],
        activeLogoPromotions: Array.isArray(activeAppPromos) ? activeAppPromos : [],
        requests: Array.isArray(reqRows) ? reqRows : [],
        logoStatusRequests: Array.isArray(logoRows) ? logoRows : [],
        savedBankProfiles,
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to load verification portal.",
        code: "VERIFICATION_ME_ERROR",
      });
    }
  });

  // 3A. Create Server-Side Razorpay Order (authoritative INR pricing, never client-trusted)
  app.post("/api/verification/orders", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit(`verification_order:${auth.userId}`, 20)) {
      return res.status(429).json({ error: "Too many checkout attempts.", code: "RATE_LIMITED" });
    }

    if (!razorpayConfigured) {
      return res.status(503).json({
        error: "Razorpay gateway credentials (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) are not configured on the server yet. Please use Bank Transfer below.",
        code: "GATEWAY_NOT_CONFIGURED",
      });
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const validation = validateRazorpayOrderInput({
      planSlug: String(body.planSlug || body.requestedTier || ""),
      guidelinesAccepted: Boolean(body.guidelinesAccepted),
      termsAccepted: Boolean(body.termsAccepted),
      payerEmail: typeof body.payerEmail === "string" ? body.payerEmail : "",
      isRenewal: Boolean(body.isRenewal),
    });

    if (!validation.ok || !validation.data) {
      return res.status(400).json({ error: validation.error, code: "VALIDATION_ERROR" });
    }

    const d = validation.data;
    const tempReceipt = `SV_${Date.now().toString(36).toUpperCase()}_${auth.userId.slice(0, 6).toUpperCase()}`;

    try {
      const rzpOrder = await createRazorpayOrder({
        keyId: razorpayKeyId,
        keySecret: razorpayKeySecret,
        amountPaise: d.amountPaise,
        receipt: tempReceipt,
        notes: {
          user_id: auth.userId,
          plan_slug: d.planSlug,
          terms_version: VERIFICATION_TERMS_VERSION,
        },
        fetchImpl,
      });

      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/create_verification_gateway_purchase`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({
          p_plan_slug: d.planSlug,
          p_provider_order_id: rzpOrder.id,
          p_payer_email: d.payerEmail,
          p_is_renewal: d.isRenewal,
          p_terms_version: VERIFICATION_TERMS_VERSION,
          p_ip_address: req.ip || null,
          p_user_agent: String(req.headers["user-agent"] || "").slice(0, 250) || null,
        }),
      });
      const payload = await parseJsonSafe(rpcResp);
      if (!rpcResp.ok) {
        return res.status(rpcResp.status >= 400 ? rpcResp.status : 400).json({
          error: extractPgErrorMessage(payload, "Could not create purchase order record."),
          code: "ORDER_PERSIST_FAILED",
        });
      }

      return res.status(201).json({
        success: true,
        keyId: razorpayKeyId,
        orderId: rzpOrder.id,
        amountPaise: rzpOrder.amount,
        currency: rzpOrder.currency,
        purchase: payload,
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : "Could not initialize Razorpay checkout.",
        code: "GATEWAY_ORDER_ERROR",
      });
    }
  });

  // 3B. Server-Side Razorpay Payment Verification (HMAC-SHA256)
  app.post("/api/verification/payments/razorpay/verify", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!razorpayConfigured || !supabaseSecretKey) {
      return res.status(503).json({
        error: "Server payment verification keys are not configured.",
        code: "GATEWAY_NOT_CONFIGURED",
      });
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const orderId = String(body.razorpay_order_id || body.orderId || "").trim();
    const paymentId = String(body.razorpay_payment_id || body.paymentId || "").trim();
    const signature = String(body.razorpay_signature || body.signature || "").trim();

    if (!orderId || !paymentId || !signature) {
      return res.status(400).json({ error: "Missing Razorpay payment confirmation parameters.", code: "VALIDATION_ERROR" });
    }

    const validSig = verifyRazorpayPaymentSignature({
      orderId,
      paymentId,
      signature,
      keySecret: razorpayKeySecret,
    });
    if (!validSig) {
      return res.status(400).json({ error: "Invalid Razorpay payment signature.", code: "INVALID_SIGNATURE" });
    }

    // Verify ownership before recording
    const lookupResp = await fetchImpl(
      `${baseUrl}/rest/v1/verification_purchases?select=id,user_id&provider_order_id=eq.${encodeURIComponent(orderId)}&limit=1`,
      {
        headers: {
          apikey: supabaseSecretKey,
          Authorization: `Bearer ${supabaseSecretKey}`,
        },
      },
    );
    const lookupRows = lookupResp.ok ? ((await parseJsonSafe(lookupResp)) as Array<{ id: string; user_id: string }>) : [];
    if (!Array.isArray(lookupRows) || lookupRows.length === 0 || lookupRows[0].user_id !== auth.userId) {
      return res.status(403).json({ error: "Purchase order ownership mismatch.", code: "FORBIDDEN" });
    }

    const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/record_razorpay_payment_event`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabaseSecretKey,
        Authorization: `Bearer ${supabaseSecretKey}`,
      },
      body: JSON.stringify({
        p_provider_order_id: orderId,
        p_provider_payment_id: paymentId,
        p_idempotency_key: `verify:${paymentId}`,
        p_event_type: "client_signature_verified",
        p_status: "paid",
        p_signature_verified: true,
        p_raw_payload: { order_id: orderId, payment_id: paymentId },
      }),
    });
    const payload = await parseJsonSafe(rpcResp);
    if (!rpcResp.ok) {
      return res.status(400).json({
        error: extractPgErrorMessage(payload, "Failed to record verified payment."),
        code: "PAYMENT_RECORD_FAILED",
      });
    }

    triggerEmailQueueWorkerBestEffort({ baseUrl, supabaseSecretKey, fetchImpl });
    return res.json({ success: true, result: payload });
  });

  // 3C. Razorpay Webhook Endpoint (Raw Body Signature Verification)
  app.post("/api/verification/webhooks/razorpay", async (req: Request, res: Response) => {
    if (!razorpayWebhookSecret || !supabaseSecretKey) {
      return res.status(503).json({ error: "Webhook secret is not configured.", code: "WEBHOOK_NOT_CONFIGURED" });
    }

    const rawBuf = (req as Request & { rawBody?: Buffer }).rawBody;
    const rawBody = rawBuf ? rawBuf : JSON.stringify(req.body || {});
    const signature = String(req.headers["x-razorpay-signature"] || "").trim();

    if (!verifyRazorpayWebhookSignature({ rawBody, signature, webhookSecret: razorpayWebhookSecret })) {
      return res.status(401).json({ error: "Invalid Razorpay webhook signature.", code: "INVALID_WEBHOOK_SIGNATURE" });
    }

    const body = (req.body || {}) as {
      event?: string;
      payload?: {
        payment?: { entity?: { id?: string; order_id?: string } };
        refund?: { entity?: { id?: string; payment_id?: string } };
      };
    };

    const eventType = String(body.event || "");
    const paymentEntity = body.payload?.payment?.entity;
    const refundEntity = body.payload?.refund?.entity;
    const orderId = String(paymentEntity?.order_id || "");
    const paymentId = String(paymentEntity?.id || refundEntity?.payment_id || "");
    const refundId = refundEntity?.id ? String(refundEntity.id) : null;
    const eventId = String(req.headers["x-razorpay-event-id"] || `${eventType}:${paymentId || orderId}:${refundId || "0"}`);

    let status: "paid" | "failed" | "refunded" | null = null;
    if (eventType === "payment.captured" || eventType === "order.paid") status = "paid";
    else if (eventType === "payment.failed") status = "failed";
    else if (eventType === "refund.processed") status = "refunded";

    if (!status || (!orderId && !paymentId)) {
      return res.json({ ignored: true, eventType });
    }

    const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/record_razorpay_payment_event`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabaseSecretKey,
        Authorization: `Bearer ${supabaseSecretKey}`,
      },
      body: JSON.stringify({
        p_provider_order_id: orderId || null,
        p_provider_payment_id: paymentId || null,
        p_idempotency_key: eventId,
        p_event_type: eventType,
        p_status: status,
        p_signature_verified: true,
        p_raw_payload: body,
        p_provider_refund_id: refundId,
      }),
    });

    if (!rpcResp.ok) {
      const payload = await parseJsonSafe(rpcResp);
      return res.status(400).json({ error: extractPgErrorMessage(payload, "Webhook recording failed.") });
    }

    triggerEmailQueueWorkerBestEffort({ baseUrl, supabaseSecretKey, fetchImpl });
    return res.json({ ok: true });
  });

  // 3D. Submit Bank Payment Verification Request v2 (Blue ₹750/mo or Golden ₹950/mo)
  app.post("/api/verification/requests", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }

    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit(`verification_submit:${auth.userId}`, 25)) {
      return res.status(429).json({ error: "Too many verification attempts. Please wait a moment.", code: "RATE_LIMITED" });
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const validation = validateManualBankPurchaseV2Input({
      requestedTier: String(body.requestedTier || body.planSlug || ""),
      payerAccountName: String(body.payerAccountName || ""),
      payerAccountNumber: String(body.payerAccountNumber || ""),
      payerIfscCode: String(body.payerIfscCode || ""),
      payerBankName: String(body.payerBankName || ""),
      payerBranchName: String(body.payerBranchName || ""),
      utrReference: String(body.utrReference || ""),
      transferDate: typeof body.transferDate === "string" ? body.transferDate : undefined,
      proofReference: typeof body.proofReference === "string" ? body.proofReference : undefined,
      payerEmail: typeof body.payerEmail === "string" ? body.payerEmail : "",
      guidelinesAccepted: Boolean(body.guidelinesAccepted),
      termsAccepted: Boolean(body.termsAccepted),
      isRenewal: Boolean(body.isRenewal),
    });

    if (!validation.ok || !validation.data) {
      return res.status(400).json({ error: validation.error, code: "VALIDATION_ERROR" });
    }

    const d = validation.data as {
      requestedTier: "blue" | "gold";
      payerAccountName: string;
      payerAccountNumber: string;
      payerIfscCode: string;
      payerBankName: string;
      payerBranchName: string;
      utrReference: string;
      payerEmail: string | null;
      transferDate?: string;
      proofReference?: string | null;
      isRenewal?: boolean;
    };

    try {
      // Prefer v2 normalized RPC, falling back transparently to v1 RPC if v2 migration isn't applied yet
      const v2Resp = await fetchImpl(`${baseUrl}/rest/v1/rpc/submit_manual_bank_purchase_v2`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({
          p_plan_slug: d.requestedTier,
          p_payer_account_name: d.payerAccountName,
          p_payer_account_number: d.payerAccountNumber,
          p_payer_ifsc_code: d.payerIfscCode,
          p_payer_bank_name: d.payerBankName,
          p_payer_branch_name: d.payerBranchName,
          p_utr_reference: d.utrReference,
          p_transfer_date: d.transferDate || new Date().toISOString().slice(0, 10),
          p_payer_email: d.payerEmail,
          p_proof_reference: d.proofReference || null,
          p_guidelines_accepted: true,
          p_terms_accepted: true,
          p_is_renewal: Boolean(d.isRenewal),
          p_terms_version: VERIFICATION_TERMS_VERSION,
        }),
      });
      const v2Payload = await parseJsonSafe(v2Resp);
      if (v2Resp.ok) {
        triggerEmailQueueWorkerBestEffort({ baseUrl, supabaseSecretKey, fetchImpl });
        return res.status(201).json({ success: true, purchase: v2Payload, request: v2Payload });
      }

      if (!isMissingSchemaOrRpc(v2Resp.status, v2Payload)) {
        return res.status(v2Resp.status >= 400 ? v2Resp.status : 400).json({
          error: extractPgErrorMessage(v2Payload, "Could not submit verification payment."),
          code: "VERIFICATION_SUBMIT_FAILED",
        });
      }

      // Legacy fallback RPC
      const legacyResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/submit_verification_request`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({
          p_requested_tier: d.requestedTier,
          p_payer_account_name: d.payerAccountName,
          p_payer_account_number: d.payerAccountNumber,
          p_payer_ifsc_code: d.payerIfscCode,
          p_payer_bank_name: d.payerBankName,
          p_payer_branch_name: d.payerBranchName,
          p_utr_reference: d.utrReference,
          p_payer_email: d.payerEmail,
          p_guidelines_accepted: true,
          p_terms_accepted: true,
        }),
      });
      const legacyPayload = await parseJsonSafe(legacyResp);
      if (legacyResp.ok) {
        return res.status(201).json({ success: true, request: legacyPayload });
      }
      if (isMissingSchemaOrRpc(legacyResp.status, legacyPayload)) {
        return res.status(503).json({
          error: "Verification SQL migrations are pending in Supabase Dashboard.",
          code: "MIGRATION_PENDING",
        });
      }
      return res.status(legacyResp.status >= 400 ? legacyResp.status : 400).json({
        error: extractPgErrorMessage(legacyPayload, "Could not submit verification payment."),
        code: "VERIFICATION_SUBMIT_FAILED",
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to submit verification payment.",
        code: "VERIFICATION_SUBMIT_ERROR",
      });
    }
  });

  // 3E. Receipt Lookup (Owner or Admin only)
  app.get("/api/verification/receipts/:purchaseId", async (req: Request, res: Response) => {
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    const purchaseId = String(req.params.purchaseId || "").trim();
    if (!UUID_REGEX.test(purchaseId)) {
      return res.status(400).json({ error: "Invalid receipt ID.", code: "INVALID_ID" });
    }

    const resp = await fetchImpl(
      `${baseUrl}/rest/v1/verification_purchases?select=*&id=eq.${encodeURIComponent(purchaseId)}&limit=1`,
      {
        headers: {
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
      },
    );
    const rows = resp.ok ? ((await parseJsonSafe(resp)) as Record<string, unknown>[]) : [];
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(404).json({ error: "Receipt not found.", code: "NOT_FOUND" });
    }
    return res.json({ receipt: rows[0] });
  });

  // 3F. Cancel Subscription Auto-Renew cleanly (preserves paid duration until expires_at)
  app.post("/api/verification/subscriptions/:subscriptionId/cancel", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    const subId = String(req.params.subscriptionId || "").trim();
    if (!UUID_REGEX.test(subId)) {
      return res.status(400).json({ error: "Invalid subscription ID.", code: "INVALID_ID" });
    }
    const reason = String((req.body as { reason?: string })?.reason || "").trim().slice(0, 300);

    const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/cancel_verification_subscription`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({
        p_subscription_id: subId,
        p_reason: reason || null,
      }),
    });
    const payload = await parseJsonSafe(rpcResp);
    if (!rpcResp.ok) {
      return res.status(rpcResp.status >= 400 ? rpcResp.status : 400).json({
        error: extractPgErrorMessage(payload, "Could not cancel renewal."),
        code: "CANCEL_SUBSCRIPTION_FAILED",
      });
    }
    return res.json({ success: true, subscription: payload });
  });

  // 4. STRICT LOCKDOWN: Paid subscribers & ordinary admins can NEVER create or modify App Logo Status
  app.post("/api/verification/logo-status", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    return res.status(403).json({
      error: APP_LOGO_EXCLUSIVE_NOTICE,
      code: "APP_LOGO_ADMIN_ONLY",
    });
  });

  // 4A. Public directory of active Profile Icon & Channel Profile Icon statuses
  app.get("/api/verification/statuses/directory", async (_req: Request, res: Response) => {
    const readHeaders = supabaseSecretKey
      ? { apikey: supabaseSecretKey, Authorization: `Bearer ${supabaseSecretKey}` }
      : { apikey: supabaseAnonKey };
    try {
      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/get_active_profile_statuses_directory`, {
        method: "POST",
        headers: { ...readHeaders, "Content-Type": "application/json" },
        body: "{}",
      });
      const payload = await parseJsonSafe(rpcResp);
      if (rpcResp.ok && Array.isArray(payload)) {
        return res.json({ statuses: payload, serverTime: new Date().toISOString() });
      }
      if (isMissingSchemaOrRpc(rpcResp.status, payload)) {
        return res.json({ statuses: [], migrationPending: true, serverTime: new Date().toISOString() });
      }
      return res.json({ statuses: [], serverTime: new Date().toISOString() });
    } catch {
      return res.json({ statuses: [], serverTime: new Date().toISOString() });
    }
  });

  // 4A-2. Per-user viewed profile/channel status IDs (strictly isolated to authenticated caller)
  app.get("/api/verification/statuses/viewed", async (req: Request, res: Response) => {
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    try {
      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/get_my_viewed_profile_status_ids`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: "{}",
      });
      const payload = await parseJsonSafe(rpcResp);
      if (rpcResp.ok && Array.isArray(payload)) {
        const ids = payload.filter((v): v is string => typeof v === "string");
        return res.json({ viewerUserId: auth.userId, viewedIds: ids });
      }
      if (isMissingSchemaOrRpc(rpcResp.status, payload)) {
        return res.json({ viewerUserId: auth.userId, viewedIds: [], migrationPending: true });
      }
      return res.status(rpcResp.status >= 400 ? rpcResp.status : 400).json({
        error: extractPgErrorMessage(payload, "Could not load viewed statuses."),
        code: "STATUS_VIEWED_READ_FAILED",
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to load viewed statuses.",
        code: "STATUS_VIEWED_READ_ERROR",
      });
    }
  });

  // 4A-3. Record a profile/channel status as seen strictly for the authenticated caller
  app.post("/api/verification/statuses/:statusId/view", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    const statusId = String(req.params.statusId || "").trim();
    if (!UUID_REGEX.test(statusId)) {
      return res.status(400).json({ error: "Invalid status ID.", code: "INVALID_ID" });
    }
    if (!checkRateLimit(`profile_status_view:${auth.userId}`, 120)) {
      return res.status(429).json({ error: "Too many view requests.", code: "RATE_LIMITED" });
    }
    try {
      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/record_profile_status_view`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({ p_status_id: statusId }),
      });
      const payload = await parseJsonSafe(rpcResp);
      if (rpcResp.ok) {
        return res.json({ success: true, viewerUserId: auth.userId, statusId, result: payload });
      }
      if (isMissingSchemaOrRpc(rpcResp.status, payload)) {
        return res.status(503).json({
          error: "Run 20261219010000_profile_status_per_viewer_seen.sql in Supabase SQL Editor first.",
          code: "MIGRATION_PENDING",
        });
      }
      return res.status(rpcResp.status >= 400 ? rpcResp.status : 400).json({
        error: extractPgErrorMessage(payload, "Could not record status view."),
        code: "STATUS_VIEW_RECORD_FAILED",
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to record status view.",
        code: "STATUS_VIEW_RECORD_ERROR",
      });
    }
  });

  // 4B. Current user's authoritative IST daily usage summary + active status + history
  app.get("/api/verification/statuses/me", async (req: Request, res: Response) => {
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    const userHeaders = { apikey: supabaseAnonKey, Authorization: `Bearer ${auth.token}` };
    try {
      const [summaryResp, historyResp] = await Promise.all([
        fetchImpl(`${baseUrl}/rest/v1/rpc/get_my_daily_status_summary`, {
          method: "POST",
          headers: { ...userHeaders, "Content-Type": "application/json" },
          body: "{}",
        }),
        fetchImpl(
          `${baseUrl}/rest/v1/profile_statuses?select=*&user_id=eq.${encodeURIComponent(auth.userId)}&order=created_at.desc&limit=25`,
          { headers: userHeaders },
        ),
      ]);
      const summaryPayload = await parseJsonSafe(summaryResp);
      if (!summaryResp.ok && isMissingSchemaOrRpc(summaryResp.status, summaryPayload)) {
        const callerEmail = await resolveCallerEmail(auth.token);
        return res.json({
          migrationPending: true,
          eligible: false,
          is_official_app_admin: callerEmail === normalizeRoleEmail(APP_OWNER_EMAIL),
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
        });
      }
      const historyRows = historyResp.ok ? await parseJsonSafe(historyResp) : [];
      return res.json({
        migrationPending: false,
        ...(summaryPayload && typeof summaryPayload === "object" ? (summaryPayload as Record<string, unknown>) : {}),
        history: Array.isArray(historyRows) ? historyRows : [],
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to load daily status usage.",
        code: "STATUS_ME_ERROR",
      });
    }
  });

  // 4C. Publish or replace subscriber's own Profile Icon & Channel Profile Icon status
  app.post("/api/verification/statuses", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit(`profile_status_publish:${auth.userId}`, 30)) {
      return res.status(429).json({ error: "Too many status updates.", code: "RATE_LIMITED" });
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const validation = validateProfileStatusInput({
      mediaType: String(body.mediaType || "text"),
      mediaUrl: typeof body.mediaUrl === "string" ? body.mediaUrl : null,
      textContent: typeof body.textContent === "string" ? body.textContent : null,
      backgroundColor: typeof body.backgroundColor === "string" ? body.backgroundColor : null,
      caption: typeof body.caption === "string" ? body.caption : null,
      linkUrl: typeof body.linkUrl === "string" ? body.linkUrl : null,
    });
    if (!validation.ok) {
      return res.status(400).json({ error: validation.error, code: "VALIDATION_ERROR" });
    }
    const d = validation.data;
    try {
      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/publish_profile_status`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({
          p_media_type: d.mediaType,
          p_media_url: d.mediaUrl,
          p_text_content: d.textContent,
          p_background_color: d.backgroundColor,
          p_caption: d.caption,
          p_link_url: d.linkUrl,
        }),
      });
      const payload = await parseJsonSafe(rpcResp);
      if (rpcResp.ok) {
        return res.status(201).json({ success: true, result: payload });
      }
      if (isMissingSchemaOrRpc(rpcResp.status, payload)) {
        return res.status(503).json({
          error: "Run 20261219000000_profile_channel_status_daily_quota_and_app_logo_lockdown.sql in Supabase SQL Editor first.",
          code: "MIGRATION_PENDING",
        });
      }
      return res.status(rpcResp.status >= 400 ? rpcResp.status : 400).json({
        error: extractPgErrorMessage(payload, "Could not publish status."),
        code: "STATUS_PUBLISH_FAILED",
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to publish status.",
        code: "STATUS_PUBLISH_ERROR",
      });
    }
  });

  // 4D. Remove own active Profile/Channel status (accumulates elapsed seconds; NEVER resets quota)
  app.delete("/api/verification/statuses/:statusId", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    const statusId = String(req.params.statusId || "").trim();
    if (!UUID_REGEX.test(statusId)) {
      return res.status(400).json({ error: "Invalid status ID.", code: "INVALID_ID" });
    }
    try {
      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/remove_own_profile_status`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({ p_status_id: statusId }),
      });
      const payload = await parseJsonSafe(rpcResp);
      if (rpcResp.ok) {
        return res.json({ success: true, result: payload });
      }
      return res.status(rpcResp.status >= 400 ? rpcResp.status : 400).json({
        error: extractPgErrorMessage(payload, "Could not remove status."),
        code: "STATUS_REMOVE_FAILED",
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to remove status.",
        code: "STATUS_REMOVE_ERROR",
      });
    }
  });

  // 4E. Report violating user/channel status
  app.post("/api/verification/statuses/:statusId/report", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    const statusId = String(req.params.statusId || "").trim();
    if (!UUID_REGEX.test(statusId)) {
      return res.status(400).json({ error: "Invalid status ID.", code: "INVALID_ID" });
    }
    const reason = String((req.body as { reason?: string } | undefined)?.reason || "").trim();
    if (reason.length < 5 || reason.length > 400) {
      return res.status(400).json({ error: "Provide a report reason (5–400 characters).", code: "VALIDATION_ERROR" });
    }
    try {
      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/report_profile_status`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({ p_status_id: statusId, p_reason: reason }),
      });
      const payload = await parseJsonSafe(rpcResp);
      if (rpcResp.ok) {
        return res.status(201).json({ success: true });
      }
      return res.status(rpcResp.status >= 400 ? rpcResp.status : 400).json({
        error: extractPgErrorMessage(payload, "Could not submit report."),
        code: "STATUS_REPORT_FAILED",
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to submit report.",
        code: "STATUS_REPORT_ERROR",
      });
    }
  });

  // 4F. Admin Moderation: Remove violating user/channel status + audit log
  app.post("/api/verification/admin/statuses/:statusId/moderate", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    const isAdmin = await isCallerAdminServer({
      supabaseUrl: baseUrl,
      supabaseAnonKey,
      supabaseSecretKey,
      userToken: auth.token,
      userId: auth.userId,
      fetchImpl,
    });
    if (!isAdmin) {
      return res.status(403).json({ error: "Admin authorization required.", code: "FORBIDDEN" });
    }
    const statusId = String(req.params.statusId || "").trim();
    if (!UUID_REGEX.test(statusId)) {
      return res.status(400).json({ error: "Invalid status ID.", code: "INVALID_ID" });
    }
    const reason = String((req.body as { reason?: string } | undefined)?.reason || "").trim();
    if (reason.length < 5 || reason.length > 400) {
      return res.status(400).json({ error: "Provide a moderation reason (at least 5 characters).", code: "VALIDATION_ERROR" });
    }
    try {
      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/admin_moderate_profile_status`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({ p_status_id: statusId, p_reason: reason }),
      });
      const payload = await parseJsonSafe(rpcResp);
      if (rpcResp.ok) {
        return res.json({ success: true, result: payload });
      }
      return res.status(rpcResp.status >= 400 ? rpcResp.status : 400).json({
        error: extractPgErrorMessage(payload, "Could not moderate status."),
        code: "STATUS_MODERATE_FAILED",
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to moderate status.",
        code: "STATUS_MODERATE_ERROR",
      });
    }
  });

  // 5. Admin Verification Console Overview (Admin Only — includes KPIs, Purchases, Promos, Queue, Refunds, Audit Logs)
  app.get("/api/verification/admin/overview", async (req: Request, res: Response) => {
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit(`admin_verif_overview:${auth.userId}`, 90)) {
      return res.status(429).json({ error: "Too many admin requests.", code: "RATE_LIMITED" });
    }

    const isAdmin = await isCallerAdminServer({
      supabaseUrl: baseUrl,
      supabaseAnonKey,
      supabaseSecretKey,
      userToken: auth.token,
      userId: auth.userId,
      fetchImpl,
    });
    if (!isAdmin) {
      return res.status(403).json({ error: "Admin authorization required.", code: "FORBIDDEN" });
    }

    const adminHeaders = supabaseSecretKey
      ? { apikey: supabaseSecretKey, Authorization: `Bearer ${supabaseSecretKey}` }
      : { apikey: supabaseAnonKey, Authorization: `Bearer ${auth.token}` };

    try {
      const [
        settingsResp,
        reqsResp,
        logoReqsResp,
        channelsResp,
        profilesResp,
        purchasesResp,
        promosResp,
        queueResp,
        refundsResp,
        auditResp,
        kpisResp,
        payoutAcctsResp,
        profileStatusesResp,
        statusReportsResp,
      ] = await Promise.all([
        fetchImpl(`${baseUrl}/rest/v1/platform_payment_settings?select=*&id=eq.1&limit=1`, { headers: adminHeaders }),
        fetchImpl(`${baseUrl}/rest/v1/verification_requests?select=*&order=created_at.desc&limit=200`, { headers: adminHeaders }),
        fetchImpl(`${baseUrl}/rest/v1/logo_status_requests?select=*&order=created_at.desc&limit=200`, { headers: adminHeaders }),
        fetchImpl(`${baseUrl}/rest/v1/channels?select=id,user_id,name,handle,verification_tier,verification_is_admin,verification_expires_at&limit=500`, { headers: adminHeaders }),
        fetchImpl(`${baseUrl}/rest/v1/profiles?select=id,display_name,username,avatar_url&limit=500`, { headers: adminHeaders }),
        fetchImpl(`${baseUrl}/rest/v1/verification_purchases?select=*&order=created_at.desc&limit=200`, { headers: adminHeaders }),
        fetchImpl(`${baseUrl}/rest/v1/verification_promotions?select=*&order=queue_position.asc.nullslast,created_at.desc&limit=200`, { headers: adminHeaders }),
        fetchImpl(`${baseUrl}/rest/v1/verification_promotion_queue?select=*&order=queue_order.asc&limit=100`, { headers: adminHeaders }),
        fetchImpl(`${baseUrl}/rest/v1/verification_refunds?select=*&order=created_at.desc&limit=100`, { headers: adminHeaders }),
        fetchImpl(`${baseUrl}/rest/v1/verification_audit_logs?select=*&order=created_at.desc&limit=150`, { headers: adminHeaders }),
        fetchImpl(`${baseUrl}/rest/v1/rpc/get_verification_admin_kpis`, {
          method: "POST",
          headers: { ...adminHeaders, "Content-Type": "application/json" },
          body: "{}",
        }),
        fetchImpl(`${baseUrl}/rest/v1/verification_payout_accounts?select=*&limit=200`, { headers: adminHeaders }),
        fetchImpl(`${baseUrl}/rest/v1/profile_statuses?select=*&order=created_at.desc&limit=150`, { headers: adminHeaders }),
        fetchImpl(`${baseUrl}/rest/v1/profile_status_reports?select=*&state=eq.open&order=created_at.desc&limit=100`, { headers: adminHeaders }),
      ]);

      const settingsPayload = await parseJsonSafe(settingsResp);
      if (!settingsResp.ok && isMissingSchemaOrRpc(settingsResp.status, settingsPayload)) {
        return res.json({
          migrationPending: true,
          v2MigrationPending: true,
          payoutAvailability: {
            razorpayInstantRefund: razorpayConfigured,
            razorpayxImpsPayout: razorpayxConfigured,
          },
          bankSettings: null,
          kpis: null,
          purchases: [],
          promotions: [],
          queueEntries: [],
          refunds: [],
          auditLogs: [],
          profileStatuses: [],
          statusReports: [],
          verificationRequests: [],
          logoStatusRequests: [],
        });
      }

      const settingsRows = Array.isArray(settingsPayload) ? (settingsPayload as Record<string, unknown>[]) : [];
      const reqRows = reqsResp.ok ? ((await parseJsonSafe(reqsResp)) as Record<string, unknown>[]) : [];
      const logoRows = logoReqsResp.ok ? ((await parseJsonSafe(logoReqsResp)) as Record<string, unknown>[]) : [];
      const channelRows = channelsResp.ok ? ((await parseJsonSafe(channelsResp)) as Record<string, unknown>[]) : [];
      const profileRows = profilesResp.ok ? ((await parseJsonSafe(profilesResp)) as Record<string, unknown>[]) : [];

      const purchaseRows = purchasesResp.ok ? ((await parseJsonSafe(purchasesResp)) as Record<string, unknown>[]) : [];
      const promoRows = promosResp.ok ? ((await parseJsonSafe(promosResp)) as Record<string, unknown>[]) : [];
      const queueRows = queueResp.ok ? ((await parseJsonSafe(queueResp)) as Record<string, unknown>[]) : [];
      const refundRows = refundsResp.ok ? ((await parseJsonSafe(refundsResp)) as Record<string, unknown>[]) : [];
      const auditRows = auditResp.ok ? ((await parseJsonSafe(auditResp)) as Record<string, unknown>[]) : [];
      const rawKpis = kpisResp.ok ? ((await parseJsonSafe(kpisResp)) as Record<string, unknown> | null) : null;
      const payoutAcctRows = payoutAcctsResp.ok
        ? ((await parseJsonSafe(payoutAcctsResp)) as Record<string, unknown>[])
        : [];
      const profileStatusRows = profileStatusesResp.ok
        ? ((await parseJsonSafe(profileStatusesResp)) as Record<string, unknown>[])
        : [];
      const statusReportRows = statusReportsResp.ok
        ? ((await parseJsonSafe(statusReportsResp)) as Record<string, unknown>[])
        : [];
      const v2MigrationPending = !purchasesResp.ok && isMissingSchemaOrRpc(purchasesResp.status, await parseJsonSafe(purchasesResp.clone()));

      const channelById = new Map((Array.isArray(channelRows) ? channelRows : []).map((c) => [String(c.id), c]));
      const channelByUser = new Map((Array.isArray(channelRows) ? channelRows : []).map((c) => [String(c.user_id), c]));
      const profileByUser = new Map((Array.isArray(profileRows) ? profileRows : []).map((p) => [String(p.id), p]));
      const purchaseById = new Map((Array.isArray(purchaseRows) ? purchaseRows : []).map((p) => [String(p.id), p]));
      const payoutByPurchaseId = new Map(
        (Array.isArray(payoutAcctRows) ? payoutAcctRows : []).map((pa) => [String(pa.purchase_id), pa]),
      );
      const legacyReqById = new Map((Array.isArray(reqRows) ? reqRows : []).map((r) => [String(r.id), r]));
      const legacyReqByUserUtr = new Map(
        (Array.isArray(reqRows) ? reqRows : [])
          .filter((r) => r.user_id && r.utr_reference)
          .map((r) => [`${String(r.user_id)}:${String(r.utr_reference).toUpperCase()}`, r]),
      );

      const resolvePayoutAccountFromMaps = (row: Record<string, unknown>) => {
        const pid = String(row.purchase_id || row.id || "");
        const fromTable = payoutByPurchaseId.get(pid);
        if (fromTable?.account_number) {
          return {
            account_holder_name: String(fromTable.account_holder_name || ""),
            account_number: String(fromTable.account_number || ""),
            ifsc_code: String(fromTable.ifsc_code || ""),
            bank_name: String(fromTable.bank_name || ""),
            branch_name: String(fromTable.branch_name || ""),
          };
        }
        const purchaseRow = purchaseById.get(pid) || row;
        const legacyId = purchaseRow.legacy_request_id ? String(purchaseRow.legacy_request_id) : "";
        const utrKey =
          purchaseRow.user_id && purchaseRow.utr_reference
            ? `${String(purchaseRow.user_id)}:${String(purchaseRow.utr_reference).toUpperCase()}`
            : "";
        const legacy = (legacyId ? legacyReqById.get(legacyId) : undefined) || (utrKey ? legacyReqByUserUtr.get(utrKey) : undefined);
        const rawAcct = String(legacy?.payer_account_number || "");
        if (rawAcct && !/^X+/i.test(rawAcct)) {
          return {
            account_holder_name: String(legacy?.payer_account_name || purchaseRow.payer_account_name || ""),
            account_number: normalizeAccountNumber(rawAcct),
            ifsc_code: String(legacy?.payer_ifsc_code || purchaseRow.payer_ifsc_code || ""),
            bank_name: String(legacy?.payer_bank_name || purchaseRow.payer_bank_name || ""),
            branch_name: String(legacy?.payer_branch_name || purchaseRow.payer_branch_name || ""),
          };
        }
        return null;
      };

      const enrich = (row: Record<string, unknown>) => {
        const ch =
          (row.channel_id ? channelById.get(String(row.channel_id)) : undefined) ||
          channelByUser.get(String(row.user_id));
        const prof = profileByUser.get(String(row.user_id));
        const payoutAcct = resolvePayoutAccountFromMaps(row);
        return {
          ...row,
          payer_account_holder_name:
            (row.payer_account_holder_name as string | undefined) ||
            (row.payer_account_name as string | undefined) ||
            null,
          payer_account_number_masked:
            (row.payer_account_number_masked as string | undefined) ||
            (row.payer_account_last4 ? `XXXX${String(row.payer_account_last4)}` : null),
          payer_refund_account: payoutAcct,
          channel_name: ch?.name || prof?.display_name || prof?.username || "Creator Channel",
          channel_handle: ch?.handle || prof?.username || null,
          user_display_name: prof?.display_name || prof?.username || null,
          is_overdue: isPurchaseOverdueSla({
            createdAt: row.created_at as string | undefined,
            approvalStatus: (row.approval_status as string | undefined) ?? undefined,
            paymentStatus: (row.payment_status as string | undefined) ?? undefined,
          }),
        };
      };

      const enrichedRefunds = (Array.isArray(refundRows) ? refundRows : []).map((rf) => {
        const parentPurchase = purchaseById.get(String(rf.purchase_id || "")) || {};
        const ch =
          (parentPurchase.channel_id ? channelById.get(String(parentPurchase.channel_id)) : undefined) ||
          channelByUser.get(String(rf.user_id));
        const prof = profileByUser.get(String(rf.user_id));
        const payoutAcct = resolvePayoutAccountFromMaps({
          ...parentPurchase,
          purchase_id: rf.purchase_id,
        });
        return {
          ...rf,
          channel_name: ch?.name || prof?.display_name || prof?.username || "Creator Channel",
          user_display_name: prof?.display_name || prof?.username || null,
          receipt_number: parentPurchase.receipt_number || null,
          utr_reference: parentPurchase.utr_reference || null,
          payer_account_last4: parentPurchase.payer_account_last4 || null,
          payer_ifsc_code: parentPurchase.payer_ifsc_code || null,
          payer_bank_name: parentPurchase.payer_bank_name || null,
          payer_email: parentPurchase.payer_email || null,
          payer_refund_account: payoutAcct,
        };
      });

      const normalizedKpis = rawKpis
        ? {
            pending_verification: Number(rawKpis.pending_verification ?? rawKpis.pending_purchases ?? 0),
            paid_awaiting_approval: Number(rawKpis.paid_awaiting_approval ?? 0),
            overdue_sla_15m: Number(rawKpis.overdue_sla_15m ?? rawKpis.overdue_requests ?? 0),
            active_blue_subscriptions: Number(rawKpis.active_blue_subscriptions ?? rawKpis.active_blue_subs ?? 0),
            active_gold_subscriptions: Number(rawKpis.active_gold_subscriptions ?? rawKpis.active_gold_subs ?? 0),
            active_logo_promotions: Number(rawKpis.active_logo_promotions ?? rawKpis.active_promotions ?? 0),
            queued_logo_promotions: Number(rawKpis.queued_logo_promotions ?? rawKpis.queued_promotions ?? 0),
            pending_logo_promotions: Number(rawKpis.pending_logo_promotions ?? rawKpis.pending_promotions ?? 0),
            total_revenue_inr: Number(rawKpis.total_revenue_inr ?? rawKpis.verified_revenue_inr ?? 0),
            refunds_count: Number(
              rawKpis.refunds_count ??
                enrichedRefunds.filter((r) => (r as { status?: string }).status === "processed").length,
            ),
            refunds_inr: Number(rawKpis.refunds_inr ?? rawKpis.total_refunded_inr ?? 0),
            pending_refunds_count: Number(
              rawKpis.pending_refunds_count ??
                enrichedRefunds.filter((r) => (r as { status?: string }).status === "requested").length,
            ),
            pending_refunds_inr: Number(rawKpis.pending_refunds_inr ?? 0),
            pending_approvals: Number(rawKpis.pending_approvals ?? rawKpis.pending_verification ?? 0),
            verified_payments: Number(rawKpis.verified_payments ?? 0),
            expired_subscriptions: Number(rawKpis.expired_subscriptions ?? 0),
            active_user_statuses: Number(rawKpis.active_user_statuses ?? 0),
            expired_user_statuses: Number(rawKpis.expired_user_statuses ?? 0),
          }
        : null;

      const enrichedProfileStatuses = (Array.isArray(profileStatusRows) ? profileStatusRows : []).map((st) => {
        const ch = (st.channel_id ? channelById.get(String(st.channel_id)) : undefined) || channelByUser.get(String(st.user_id));
        const prof = profileByUser.get(String(st.user_id));
        const openReports = (Array.isArray(statusReportRows) ? statusReportRows : []).filter(
          (r) => String(r.status_id) === String(st.id),
        ).length;
        return {
          ...st,
          channel_name: ch?.name || prof?.display_name || prof?.username || "Creator",
          user_display_name: prof?.display_name || prof?.username || null,
          open_reports_count: openReports,
        };
      });

      return res.json({
        migrationPending: false,
        v2MigrationPending,
        payoutAvailability: {
          razorpayInstantRefund: razorpayConfigured,
          razorpayxImpsPayout: razorpayxConfigured,
        },
        bankSettings: settingsRows[0] || null,
        kpis: normalizedKpis,
        purchases: (Array.isArray(purchaseRows) ? purchaseRows : []).map(enrich),
        promotions: (Array.isArray(promoRows) ? promoRows : []).map(enrich),
        queueEntries: Array.isArray(queueRows) ? queueRows : [],
        refunds: enrichedRefunds,
        auditLogs: Array.isArray(auditRows) ? auditRows : [],
        profileStatuses: enrichedProfileStatuses,
        statusReports: Array.isArray(statusReportRows) ? statusReportRows : [],
        verificationRequests: (Array.isArray(reqRows) ? reqRows : []).map(enrich),
        logoStatusRequests: (Array.isArray(logoRows) ? logoRows : []).map(enrich),
        rootOwnerEmail: normalizeRoleEmail(APP_OWNER_EMAIL),
        isOfficialAppAdmin: (await resolveCallerEmail(auth.token)) === normalizeRoleEmail(APP_OWNER_EMAIL),
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to load admin verification console.",
        code: "ADMIN_VERIF_ERROR",
      });
    }
  });

  // 6. Admin Bank Account Settings Upsert
  const handleUpsertBankSettings = async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit(`admin_bank_settings:${auth.userId}`, 30)) {
      return res.status(429).json({ error: "Too many bank settings updates.", code: "RATE_LIMITED" });
    }

    const isAdmin = await isCallerAdminServer({
      supabaseUrl: baseUrl,
      supabaseAnonKey,
      supabaseSecretKey,
      userToken: auth.token,
      userId: auth.userId,
      fetchImpl,
    });
    if (!isAdmin) {
      return res.status(403).json({ error: "Admin authorization required.", code: "FORBIDDEN" });
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const validation = validateBankAccountSettings({
      accountHolderName: String(body.accountHolderName || ""),
      accountNumber: String(body.accountNumber || ""),
      ifscCode: String(body.ifscCode || ""),
      bankName: String(body.bankName || ""),
      branchName: String(body.branchName || ""),
      upiId: typeof body.upiId === "string" ? body.upiId : "",
      instructions: typeof body.instructions === "string" ? body.instructions : "",
    });
    if (!validation.ok || !validation.data) {
      return res.status(400).json({ error: validation.error, code: "VALIDATION_ERROR" });
    }

    const d = validation.data;
    try {
      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/admin_upsert_bank_settings`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({
          p_account_holder_name: d.accountHolderName,
          p_account_number: d.accountNumber,
          p_ifsc_code: d.ifscCode,
          p_bank_name: d.bankName,
          p_branch_name: d.branchName,
          p_upi_id: d.upiId,
          p_instructions: d.instructions,
        }),
      });
      const payload = await parseJsonSafe(rpcResp);
      if (rpcResp.ok) {
        return res.json({ success: true, bankSettings: payload });
      }
      if (isMissingSchemaOrRpc(rpcResp.status, payload)) {
        return res.status(503).json({
          error: "Verification SQL migrations are pending in Supabase Dashboard.",
          code: "MIGRATION_PENDING",
        });
      }
      return res.status(rpcResp.status >= 400 ? rpcResp.status : 400).json({
        error: extractPgErrorMessage(payload, "Could not save bank details."),
        code: "BANK_SETTINGS_FAILED",
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to save bank settings.",
        code: "BANK_SETTINGS_ERROR",
      });
    }
  };

  app.put("/api/verification/admin/bank-settings", handleUpsertBankSettings);
  app.post("/api/verification/admin/bank-settings", handleUpsertBankSettings);

  // 7A. Admin Action on v2 Purchase (verify_payment | approve | reject | refund)
  app.post("/api/verification/admin/purchases/:purchaseId/action", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    const isAdmin = await isCallerAdminServer({
      supabaseUrl: baseUrl,
      supabaseAnonKey,
      supabaseSecretKey,
      userToken: auth.token,
      userId: auth.userId,
      fetchImpl,
    });
    if (!isAdmin) {
      return res.status(403).json({ error: "Admin authorization required.", code: "FORBIDDEN" });
    }

    const purchaseId = String(req.params.purchaseId || "").trim();
    if (!UUID_REGEX.test(purchaseId)) {
      return res.status(400).json({ error: "Invalid purchase ID.", code: "INVALID_ID" });
    }

    const body = (req.body || {}) as { action?: string; reason?: string; refundUtr?: string };
    const check = validatePurchaseAdminAction({
      action: String(body.action || ""),
      reason: body.reason,
      refundUtr: body.refundUtr,
    });
    if (!check.ok || !check.data) {
      return res.status(400).json({ error: check.error, code: "VALIDATION_ERROR" });
    }

    const adminHeaders = supabaseSecretKey
      ? { apikey: supabaseSecretKey, Authorization: `Bearer ${supabaseSecretKey}` }
      : { apikey: supabaseAnonKey, Authorization: `Bearer ${auth.token}` };

    let providerRefundId: string | null = null;
    let payoutMode: "razorpay_instant" | "razorpayx_imps" | "manual_bank" | "manual_pending" = "manual_pending";

    if (check.data.action === "refund") {
      const lookupResp = await fetchImpl(
        `${baseUrl}/rest/v1/verification_purchases?select=*&id=eq.${encodeURIComponent(purchaseId)}&limit=1`,
        { headers: adminHeaders },
      );
      const rows = lookupResp.ok ? ((await parseJsonSafe(lookupResp)) as Array<Record<string, unknown>>) : [];
      const target = rows[0];

      if (target && target.payment_method === "razorpay" && target.provider_payment_id) {
        if (!razorpayConfigured) {
          return res.status(503).json({
            error: "Razorpay credentials are not configured on the server to trigger gateway refunds.",
            code: "GATEWAY_NOT_CONFIGURED",
          });
        }
        try {
          const refundRes = await refundRazorpayPayment({
            keyId: razorpayKeyId,
            keySecret: razorpayKeySecret,
            paymentId: String(target.provider_payment_id),
            amountPaise: Number(target.amount_inr || 1) * 100,
            speed: "optimum",
            notes: { reason: check.data.reason || "Admin refund" },
            fetchImpl,
          });
          providerRefundId = refundRes.id;
          payoutMode = "razorpay_instant";
        } catch (err) {
          return res.status(502).json({
            error: err instanceof Error ? err.message : "Razorpay refund API error.",
            code: "REFUND_GATEWAY_ERROR",
          });
        }
      } else if (target && target.payment_method === "bank_transfer") {
        if (check.data.refundUtr) {
          providerRefundId = check.data.refundUtr;
          payoutMode = "manual_bank";
        } else if (razorpayxConfigured) {
          const recipient = await resolvePayerBankAccountForPurchase(target, adminHeaders);
          if (!recipient) {
            return res.status(422).json({
              error:
                "Full payer bank account number was not stored for this older purchase, so automatic IMPS payout cannot run. Transfer manually to the user and enter the Refund UTR instead.",
              code: "PAYOUT_ACCOUNT_UNAVAILABLE",
            });
          }
          try {
            const payout = await createRazorpayXPayout({
              keyId: razorpayKeyId,
              keySecret: razorpayKeySecret,
              sourceAccountNumber: razorpayxAccountNumber,
              amountPaise: Number(target.amount_inr || 1) * 100,
              referenceId: String(target.receipt_number || purchaseId),
              idempotencyKey: `refund_${purchaseId}`,
              narration: "ShaVerse Refund",
              recipient: {
                name: recipient.accountHolderName,
                accountNumber: recipient.accountNumber,
                ifscCode: recipient.ifscCode,
                email: recipient.email,
                userId: String(target.user_id || ""),
              },
              fetchImpl,
            });
            providerRefundId = payout.id;
            payoutMode = "razorpayx_imps";
          } catch (err) {
            return res.status(502).json({
              error: err instanceof Error ? err.message : "RazorpayX IMPS payout API error.",
              code: "PAYOUT_GATEWAY_ERROR",
            });
          }
        } else {
          // Honest pending bank refund: no automatic transfer happened yet.
          providerRefundId = null;
          payoutMode = "manual_pending";
        }
      }
    }

    try {
      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/admin_process_verification_purchase`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({
          p_purchase_id: purchaseId,
          p_action: check.data.action,
          p_reason: check.data.reason,
          p_refund_id: providerRefundId,
        }),
      });
      const payload = await parseJsonSafe(rpcResp);
      if (!rpcResp.ok) {
        return res.status(rpcResp.status >= 400 ? rpcResp.status : 400).json({
          error: extractPgErrorMessage(payload, "Could not process purchase action."),
          code: "PURCHASE_ACTION_FAILED",
        });
      }
      triggerEmailQueueWorkerBestEffort({ baseUrl, supabaseSecretKey, fetchImpl });
      return res.json({
        success: true,
        result: payload,
        ...(check.data.action === "refund"
          ? { payoutMode, instantRefundSent: Boolean(providerRefundId) }
          : {}),
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Purchase action error.",
        code: "PURCHASE_ACTION_ERROR",
      });
    }
  });

  // 7A-2. Admin Settle Pending Bank Refund (via Instant RazorpayX IMPS Payout or Manual Bank Refund UTR)
  app.post("/api/verification/admin/refunds/:refundId/settle", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    const isAdmin = await isCallerAdminServer({
      supabaseUrl: baseUrl,
      supabaseAnonKey,
      supabaseSecretKey,
      userToken: auth.token,
      userId: auth.userId,
      fetchImpl,
    });
    if (!isAdmin) {
      return res.status(403).json({ error: "Admin authorization required.", code: "FORBIDDEN" });
    }

    const refundId = String(req.params.refundId || "").trim();
    if (!UUID_REGEX.test(refundId)) {
      return res.status(400).json({ error: "Invalid refund ID.", code: "INVALID_ID" });
    }

    const body = (req.body || {}) as { refundUtr?: string; useRazorpayX?: boolean };
    const adminHeaders = supabaseSecretKey
      ? { apikey: supabaseSecretKey, Authorization: `Bearer ${supabaseSecretKey}` }
      : { apikey: supabaseAnonKey, Authorization: `Bearer ${auth.token}` };

    const refundResp = await fetchImpl(
      `${baseUrl}/rest/v1/verification_refunds?select=*&id=eq.${encodeURIComponent(refundId)}&limit=1`,
      { headers: adminHeaders },
    );
    const refundRows = refundResp.ok ? ((await parseJsonSafe(refundResp)) as Array<Record<string, unknown>>) : [];
    const refundRow = refundRows[0];
    if (!refundRow) {
      return res.status(404).json({ error: "Refund record not found.", code: "NOT_FOUND" });
    }
    if (
      refundRow.status === "processed" &&
      String(refundRow.provider_refund_id || "").trim().length > 0
    ) {
      return res.status(409).json({ error: "This refund has already been settled.", code: "ALREADY_SETTLED" });
    }

    let settledRef = "";
    let settledMode: "manual_bank" | "razorpayx_imps" = "manual_bank";

    if (body.refundUtr && String(body.refundUtr).trim()) {
      const utrCheck = validateManualRefundUtr(body.refundUtr);
      if (!utrCheck.ok || !utrCheck.data) {
        return res.status(400).json({ error: utrCheck.error, code: "VALIDATION_ERROR" });
      }
      settledRef = utrCheck.data;
      settledMode = "manual_bank";
    } else if (body.useRazorpayX !== false && razorpayxConfigured) {
      const purchaseResp = await fetchImpl(
        `${baseUrl}/rest/v1/verification_purchases?select=*&id=eq.${encodeURIComponent(String(refundRow.purchase_id))}&limit=1`,
        { headers: adminHeaders },
      );
      const pRows = purchaseResp.ok ? ((await parseJsonSafe(purchaseResp)) as Array<Record<string, unknown>>) : [];
      const parentPurchase = pRows[0] || { id: refundRow.purchase_id, user_id: refundRow.user_id };
      const recipient = await resolvePayerBankAccountForPurchase(parentPurchase, adminHeaders);
      if (!recipient) {
        return res.status(422).json({
          error:
            "Full payer bank account number is unavailable for this legacy purchase. Please send ₹" +
            String(refundRow.amount_inr || 1) +
            " manually from your banking/UPI app and submit the Bank Refund UTR.",
          code: "PAYOUT_ACCOUNT_UNAVAILABLE",
        });
      }
      try {
        const payout = await createRazorpayXPayout({
          keyId: razorpayKeyId,
          keySecret: razorpayKeySecret,
          sourceAccountNumber: razorpayxAccountNumber,
          amountPaise: Number(refundRow.amount_inr || 1) * 100,
          referenceId: String(parentPurchase.receipt_number || refundId),
          idempotencyKey: `settle_${refundId}`,
          narration: "ShaVerse Refund",
          recipient: {
            name: recipient.accountHolderName,
            accountNumber: recipient.accountNumber,
            ifscCode: recipient.ifscCode,
            email: recipient.email,
            userId: String(refundRow.user_id || ""),
          },
          fetchImpl,
        });
        settledRef = payout.id;
        settledMode = "razorpayx_imps";
      } catch (err) {
        return res.status(502).json({
          error: err instanceof Error ? err.message : "RazorpayX IMPS payout API error.",
          code: "PAYOUT_GATEWAY_ERROR",
        });
      }
    } else {
      return res.status(400).json({
        error:
          "RazorpayX IMPS Payout is not configured yet. Transfer ₹" +
          String(refundRow.amount_inr || 1) +
          " to the payer's bank account from your bank/UPI app and enter the Bank Refund UTR below.",
        code: "REFUND_UTR_REQUIRED",
      });
    }

    try {
      const settleResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/admin_settle_manual_refund`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({
          p_refund_id: refundId,
          p_refund_utr: settledRef,
          p_payout_mode: settledMode,
        }),
      });
      const payload = await parseJsonSafe(settleResp);
      if (!settleResp.ok) {
        if (isMissingSchemaOrRpc(settleResp.status, payload)) {
          return res.status(503).json({
            error: "Run 20261218040000_bank_refund_payouts_and_ledger.sql in Supabase SQL Editor first.",
            code: "MIGRATION_PENDING",
          });
        }
        return res.status(settleResp.status >= 400 ? settleResp.status : 400).json({
          error: extractPgErrorMessage(payload, "Could not settle refund payout."),
          code: "REFUND_SETTLE_FAILED",
        });
      }
      triggerEmailQueueWorkerBestEffort({ baseUrl, supabaseSecretKey, fetchImpl });
      return res.json({ success: true, refund: payload, payoutMode: settledMode });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Refund settlement error.",
        code: "REFUND_SETTLE_ERROR",
      });
    }
  });

  // 7B. Admin Action on v2 Promotion & FIFO Queue (approve | reject | cancel | reorder)
  app.post("/api/verification/admin/promotions/:promotionId/action", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    const isAdmin = await isCallerAdminServer({
      supabaseUrl: baseUrl,
      supabaseAnonKey,
      supabaseSecretKey,
      userToken: auth.token,
      userId: auth.userId,
      fetchImpl,
    });
    const callerEmail = isAdmin ? await resolveCallerEmail(auth.token) : "";
    if (!isAdmin || callerEmail !== normalizeRoleEmail(APP_OWNER_EMAIL)) {
      return res.status(403).json({
        error: APP_LOGO_EXCLUSIVE_NOTICE,
        code: "APP_LOGO_ADMIN_ONLY",
      });
    }

    const promoId = String(req.params.promotionId || "").trim();
    if (!UUID_REGEX.test(promoId)) {
      return res.status(400).json({ error: "Invalid promotion ID.", code: "INVALID_ID" });
    }

    const body = (req.body || {}) as { action?: string; reason?: string; newPosition?: number };
    const check = validatePromotionAdminAction({
      action: String(body.action || ""),
      reason: body.reason,
      newPosition: body.newPosition,
    });
    if (!check.ok || !check.data) {
      return res.status(400).json({ error: check.error, code: "VALIDATION_ERROR" });
    }

    try {
      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/admin_manage_verification_promotion`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({
          p_promotion_id: promoId,
          p_action: check.data.action,
          p_reason: check.data.reason,
          p_new_position: check.data.newPosition,
        }),
      });
      const payload = await parseJsonSafe(rpcResp);
      if (!rpcResp.ok) {
        return res.status(rpcResp.status >= 400 ? rpcResp.status : 400).json({
          error: extractPgErrorMessage(payload, "Could not process promotion action."),
          code: "PROMOTION_ACTION_FAILED",
        });
      }
      triggerEmailQueueWorkerBestEffort({ baseUrl, supabaseSecretKey, fetchImpl });
      return res.json({ success: true, result: payload });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Promotion action error.",
        code: "PROMOTION_ACTION_ERROR",
      });
    }
  });

  // 7C. Manual Admin Scheduler Tick Trigger (runs expiries, FIFO queue promotion, overdue & renewal alerts)
  app.post("/api/verification/admin/scheduler/tick", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    const isAdmin = await isCallerAdminServer({
      supabaseUrl: baseUrl,
      supabaseAnonKey,
      supabaseSecretKey,
      userToken: auth.token,
      userId: auth.userId,
      fetchImpl,
    });
    if (!isAdmin) {
      return res.status(403).json({ error: "Admin authorization required.", code: "FORBIDDEN" });
    }

    const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/process_verification_lifecycle_ticks`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${auth.token}`,
      },
      body: "{}",
    });
    const payload = await parseJsonSafe(rpcResp);
    if (!rpcResp.ok) {
      return res.status(400).json({ error: extractPgErrorMessage(payload, "Scheduler tick failed.") });
    }
    triggerEmailQueueWorkerBestEffort({ baseUrl, supabaseSecretKey, fetchImpl });
    return res.json({ success: true, ticks: payload });
  });

  // 8A. Legacy Compatibility: Admin Review Verification Request
  app.post("/api/verification/admin/requests/:requestId/review", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit(`admin_verif_review:${auth.userId}`, 60)) {
      return res.status(429).json({ error: "Too many review actions.", code: "RATE_LIMITED" });
    }

    const isAdmin = await isCallerAdminServer({
      supabaseUrl: baseUrl,
      supabaseAnonKey,
      supabaseSecretKey,
      userToken: auth.token,
      userId: auth.userId,
      fetchImpl,
    });
    if (!isAdmin) {
      return res.status(403).json({ error: "Admin authorization required.", code: "FORBIDDEN" });
    }

    const rawId = Array.isArray(req.params.requestId) ? req.params.requestId[0] : req.params.requestId;
    const requestId = String(rawId || "").trim();
    if (!UUID_REGEX.test(requestId)) {
      return res.status(400).json({ error: "Invalid verification request ID.", code: "INVALID_REQUEST_ID" });
    }

    const body = (req.body || {}) as { decision?: string; rejectionReason?: string };
    const validated = validateAdminReviewDecision({
      decision: String(body.decision || ""),
      rejectionReason: body.rejectionReason,
    });
    if (!validated.ok || !validated.data) {
      return res.status(400).json({ error: validated.error, code: "VALIDATION_ERROR" });
    }

    try {
      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/admin_review_verification_request`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({
          p_request_id: requestId,
          p_decision: validated.data.decision,
          p_rejection_reason: validated.data.rejectionReason,
        }),
      });
      const payload = await parseJsonSafe(rpcResp);
      if (rpcResp.ok) {
        triggerEmailQueueWorkerBestEffort({ baseUrl, supabaseSecretKey, fetchImpl });
        return res.json({ success: true, request: payload });
      }
      if (isMissingSchemaOrRpc(rpcResp.status, payload)) {
        return res.status(503).json({
          error: "Verification SQL migrations are pending in Supabase Dashboard.",
          code: "MIGRATION_PENDING",
        });
      }
      return res.status(rpcResp.status >= 400 ? rpcResp.status : 400).json({
        error: extractPgErrorMessage(payload, "Could not review verification request."),
        code: "REVIEW_FAILED",
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to review verification request.",
        code: "REVIEW_ERROR",
      });
    }
  });

  // 8B. Legacy Compatibility: Admin Review Logo Status Request
  app.post("/api/verification/admin/logo-status/:requestId/review", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit(`admin_logo_review:${auth.userId}`, 60)) {
      return res.status(429).json({ error: "Too many review actions.", code: "RATE_LIMITED" });
    }

    const isAdmin = await isCallerAdminServer({
      supabaseUrl: baseUrl,
      supabaseAnonKey,
      supabaseSecretKey,
      userToken: auth.token,
      userId: auth.userId,
      fetchImpl,
    });
    const callerEmail = isAdmin ? await resolveCallerEmail(auth.token) : "";
    if (!isAdmin || callerEmail !== normalizeRoleEmail(APP_OWNER_EMAIL)) {
      return res.status(403).json({
        error: APP_LOGO_EXCLUSIVE_NOTICE,
        code: "APP_LOGO_ADMIN_ONLY",
      });
    }

    const rawId = Array.isArray(req.params.requestId) ? req.params.requestId[0] : req.params.requestId;
    const requestId = String(rawId || "").trim();
    if (!UUID_REGEX.test(requestId)) {
      return res.status(400).json({ error: "Invalid logo status request ID.", code: "INVALID_REQUEST_ID" });
    }

    const body = (req.body || {}) as { decision?: string; rejectionReason?: string };
    const validated = validateAdminReviewDecision({
      decision: String(body.decision || ""),
      rejectionReason: body.rejectionReason,
    });
    if (!validated.ok || !validated.data) {
      return res.status(400).json({ error: validated.error, code: "VALIDATION_ERROR" });
    }

    try {
      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/admin_review_logo_status_request`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({
          p_request_id: requestId,
          p_decision: validated.data.decision,
          p_rejection_reason: validated.data.rejectionReason,
        }),
      });
      const payload = await parseJsonSafe(rpcResp);
      if (rpcResp.ok) {
        triggerEmailQueueWorkerBestEffort({ baseUrl, supabaseSecretKey, fetchImpl });
        return res.json({ success: true, request: payload });
      }
      if (isMissingSchemaOrRpc(rpcResp.status, payload)) {
        return res.status(503).json({
          error: "Verification SQL migrations are pending in Supabase Dashboard.",
          code: "MIGRATION_PENDING",
        });
      }
      return res.status(rpcResp.status >= 400 ? rpcResp.status : 400).json({
        error: extractPgErrorMessage(payload, "Could not review App Logo status request."),
        code: "LOGO_REVIEW_FAILED",
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to review App Logo status request.",
        code: "LOGO_REVIEW_ERROR",
      });
    }
  });
}
