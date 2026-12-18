export const VERIFICATION_TERMS_VERSION = "2026-12-v2";

export type VerificationTier = "none" | "blue" | "gold";
export type PaidVerificationTier = Exclude<VerificationTier, "none">;

export type VerificationRequestStatus = "pending" | "approved" | "rejected" | "expired";
export type LogoStatusRequestStatus = "pending" | "approved" | "rejected" | "live" | "completed";
export type PurchasePaymentMethod = "razorpay" | "bank_transfer";
export type PurchasePaymentStatus =
  | "created"
  | "pending_verification"
  | "paid"
  | "failed"
  | "refunded"
  | "cancelled";
export type PurchaseApprovalStatus = "pending" | "approved" | "rejected" | "cancelled";
export type VerificationSubscriptionStatus =
  | "active"
  | "expired"
  | "cancelled"
  | "revoked"
  | "refunded";
export type VerificationPromotionStatus =
  | "pending"
  | "scheduled"
  | "active"
  | "expired"
  | "rejected"
  | "cancelled"
  | "failed";

export interface VerificationPlanDefinition {
  tier: PaidVerificationTier;
  name: string;
  priceInr: number;
  priceLabel: string;
  billingCycleDays: number;
  logoStatusDurationHours: number;
  logoStatusMonthlyQuota: number;
  slaMinutesMin: number;
  slaMinutesMax: number;
  shortDescription: string;
  perks: string[];
}

export const VERIFICATION_PLANS: Record<PaidVerificationTier, VerificationPlanDefinition> = {
  blue: {
    tier: "blue",
    name: "Blue Verified Tick",
    priceInr: 1,
    priceLabel: "₹1 / month",
    billingCycleDays: 30,
    logoStatusDurationHours: 6,
    logoStatusMonthlyQuota: 1,
    slaMinutesMin: 10,
    slaMinutesMax: 15,
    shortDescription:
      "Official Meta-style Blue Verified badge on your Author Channel for 1 full calendar month.",
    perks: [
      "Meta-style Blue Verified Tick displayed next to your Author Channel for 1 calendar month",
      "1 App Logo Status Promotion opportunity per billing cycle (runs for 6 hours)",
      "Promotion quota consumed ONLY when your promotion goes live on the App Logo",
      "Queued automatically in FIFO order if another promotion is currently live",
      "10–15 minute Admin review target with real-time status & email notifications",
    ],
  },
  gold: {
    tier: "gold",
    name: "Golden Verified Tick",
    priceInr: 2,
    priceLabel: "₹2 / month",
    billingCycleDays: 30,
    logoStatusDurationHours: 12,
    logoStatusMonthlyQuota: 1,
    slaMinutesMin: 10,
    slaMinutesMax: 15,
    shortDescription:
      "Premium Meta-style Golden Verified badge on your Author Channel with 12-hour App Logo spotlight.",
    perks: [
      "Meta-style Golden Verified Tick displayed next to your Author Channel for 1 calendar month",
      "1 App Logo Status Promotion opportunity per billing cycle (runs for 12 hours)",
      "Promotion quota consumed ONLY when your promotion goes live on the App Logo",
      "Queued automatically in FIFO order if another promotion is currently live",
      "10–15 minute Admin review target with real-time status & email notifications",
    ],
  },
};

export interface VerificationGuidelineItem {
  id: string;
  title: string;
  description: string;
}

export const VERIFICATION_GUIDELINES_AND_TERMS: VerificationGuidelineItem[] = [
  {
    id: "authentic-identity",
    title: "1. Authentic Author & Content Policy",
    description:
      "Your channel must belong to a real creator or legitimate publisher and all promoted content must obey Sha-Verse copyright and community rules.",
  },
  {
    id: "monthly-cycle",
    title: "2. 1-Calendar-Month Subscription & Auto-Expiry",
    description:
      "Blue Tick (₹1/mo) and Golden Tick (₹2/mo) stay active on your channel for 1 full calendar month from activation and auto-remove upon expiry.",
  },
  {
    id: "logo-status-once",
    title: "3. App Logo Promotion Quota (Strictly 1x Per Cycle)",
    description:
      "Each active billing cycle includes 1 App Logo Status Promotion (6h for Blue, 12h for Gold). Quota is marked used ONLY when it starts live; your Tick remains active after the promotion finishes.",
  },
  {
    id: "fifo-queue",
    title: "4. Single Active Slot & FIFO Promotion Queue",
    description:
      "Only one verified-subscriber promotion runs on the App Logo at a time. Approved submissions during a live slot enter a scheduled FIFO queue with visible estimated windows.",
  },
  {
    id: "payment-sla-refunds",
    title: "5. Payment Verification (10–15 Min Target) & Refunds",
    description:
      "Both Razorpay and manual bank transfers require Admin review. Requests exceeding 15 minutes stay safely in the pending queue with overdue Admin alerts (never auto-approved). Eligible rejections receive an email reason & Admin-recorded refund.",
  },
];


export interface EffectiveVerificationState {
  tier: VerificationTier;
  isPermanentAdmin: boolean;
  isActive: boolean;
  expiresAt: string | null;
  startedAt: string | null;
  remainingMs: number;
}

export function resolveEffectiveVerificationTier(params: {
  tier?: string | null;
  expiresAt?: string | null;
  startedAt?: string | null;
  isAdmin?: boolean | null;
  nowMs?: number;
}): EffectiveVerificationState {
  const nowMs = typeof params.nowMs === "number" ? params.nowMs : Date.now();
  if (params.isAdmin) {
    return {
      tier: "gold",
      isPermanentAdmin: true,
      isActive: true,
      expiresAt: null,
      startedAt: params.startedAt ?? null,
      remainingMs: Number.POSITIVE_INFINITY,
    };
  }

  const rawTier = String(params.tier || "none").toLowerCase();
  if (rawTier !== "blue" && rawTier !== "gold") {
    return {
      tier: "none",
      isPermanentAdmin: false,
      isActive: false,
      expiresAt: null,
      startedAt: null,
      remainingMs: 0,
    };
  }

  if (!params.expiresAt) {
    return {
      tier: "none",
      isPermanentAdmin: false,
      isActive: false,
      expiresAt: null,
      startedAt: null,
      remainingMs: 0,
    };
  }

  const expiryMs = Date.parse(params.expiresAt);
  if (!Number.isFinite(expiryMs) || expiryMs <= nowMs) {
    return {
      tier: "none",
      isPermanentAdmin: false,
      isActive: false,
      expiresAt: params.expiresAt,
      startedAt: params.startedAt ?? null,
      remainingMs: 0,
    };
  }

  return {
    tier: rawTier,
    isPermanentAdmin: false,
    isActive: true,
    expiresAt: params.expiresAt,
    startedAt: params.startedAt ?? null,
    remainingMs: expiryMs - nowMs,
  };
}

export interface VerificationPrivileges {
  canRequestLogoStatus: boolean;
  logoStatusHours: number;
  monthlyQuota: number;
  usedThisCycle: number;
  remainingThisCycle: number;
}

export function getVerificationPrivileges(params: {
  effectiveTier: VerificationTier;
  isPermanentAdmin?: boolean;
  cycleUsedCount?: number;
}): VerificationPrivileges {
  const used = Math.max(0, Math.floor(params.cycleUsedCount ?? 0));
  if (params.isPermanentAdmin) {
    return {
      canRequestLogoStatus: true,
      logoStatusHours: 24,
      monthlyQuota: 999,
      usedThisCycle: used,
      remainingThisCycle: 999,
    };
  }

  if (params.effectiveTier !== "blue" && params.effectiveTier !== "gold") {
    return {
      canRequestLogoStatus: false,
      logoStatusHours: 0,
      monthlyQuota: 0,
      usedThisCycle: used,
      remainingThisCycle: 0,
    };
  }

  const plan = VERIFICATION_PLANS[params.effectiveTier];
  const remaining = Math.max(0, plan.logoStatusMonthlyQuota - used);
  return {
    canRequestLogoStatus: remaining > 0,
    logoStatusHours: plan.logoStatusDurationHours,
    monthlyQuota: plan.logoStatusMonthlyQuota,
    usedThisCycle: used,
    remainingThisCycle: remaining,
  };
}

export function formatVerificationRemainingLabel(expiresAt?: string | null, nowMs = Date.now()): string {
  if (!expiresAt) return "";
  const diff = Date.parse(expiresAt) - nowMs;
  if (!Number.isFinite(diff) || diff <= 0) return "Expired";
  const days = Math.floor(diff / (24 * 60 * 60 * 1000));
  const hours = Math.floor((diff % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
  if (days >= 1) return `${days}d ${hours}h left`;
  const mins = Math.max(1, Math.floor((diff % (60 * 60 * 1000)) / 60_000));
  return hours >= 1 ? `${hours}h ${mins}m left` : `${mins}m left`;
}

export interface BankPaymentSubmissionInput {
  requestedTier: string;
  payerAccountName: string;
  payerAccountNumber: string;
  payerIfscCode: string;
  payerBankName?: string;
  payerBranchName?: string;
  utrReference: string;
  payerEmail?: string;
  guidelinesAccepted: boolean;
  termsAccepted: boolean;
}

export interface ValidationResult<T = Record<string, never>> {
  ok: boolean;
  error?: string;
  data?: T;
}

const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateBankPaymentSubmission(
  input: BankPaymentSubmissionInput,
): ValidationResult<{
  requestedTier: PaidVerificationTier;
  amountInr: number;
  logoStatusHours: number;
  payerAccountName: string;
  payerAccountNumber: string;
  payerIfscCode: string;
  payerBankName: string;
  payerBranchName: string;
  utrReference: string;
  payerEmail: string | null;
}> {
  const tierRaw = String(input.requestedTier || "").trim().toLowerCase();
  if (tierRaw !== "blue" && tierRaw !== "gold") {
    return { ok: false, error: "Please select Blue Tick (₹1) or Golden Tick (₹2)." };
  }
  const tier = tierRaw as PaidVerificationTier;
  const plan = VERIFICATION_PLANS[tier];

  if (!input.guidelinesAccepted || !input.termsAccepted) {
    return {
      ok: false,
      error: "Please accept both the Verification Guidelines and Terms & Conditions checkboxes.",
    };
  }

  const payerAccountName = String(input.payerAccountName || "").trim();
  if (payerAccountName.length < 3 || payerAccountName.length > 100) {
    return { ok: false, error: "Account Holder Name must be between 3 and 100 characters." };
  }

  const payerAccountNumber = String(input.payerAccountNumber || "").replace(/[^0-9]/g, "");
  if (payerAccountNumber.length < 9 || payerAccountNumber.length > 18) {
    return { ok: false, error: "Bank Account Number must be 9 to 18 digits." };
  }

  const payerIfscCode = String(input.payerIfscCode || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (!IFSC_REGEX.test(payerIfscCode)) {
    return {
      ok: false,
      error: "Enter a valid 11-character IFSC Code (e.g., SBIN0001234).",
    };
  }

  const payerBankName = String(input.payerBankName || "").trim();
  if (payerBankName.length < 2 || payerBankName.length > 80) {
    return { ok: false, error: "Bank Name is required." };
  }

  const payerBranchName = String(input.payerBranchName || "").trim().slice(0, 80);

  const utrReference = String(input.utrReference || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "");
  if (utrReference.length < 6 || utrReference.length > 40) {
    return {
      ok: false,
      error: "UTR / Bank Transaction Reference must be 6 to 40 alphanumeric characters.",
    };
  }

  const emailTrimmed = String(input.payerEmail || "").trim().toLowerCase();
  if (emailTrimmed && !EMAIL_REGEX.test(emailTrimmed)) {
    return { ok: false, error: "Enter a valid email address for status & rejection updates." };
  }

  return {
    ok: true,
    data: {
      requestedTier: tier,
      amountInr: plan.priceInr,
      logoStatusHours: plan.logoStatusDurationHours,
      payerAccountName,
      payerAccountNumber,
      payerIfscCode,
      payerBankName,
      payerBranchName,
      utrReference,
      payerEmail: emailTrimmed || null,
    },
  };
}

export function validateAdminReviewDecision(params: {
  decision: string;
  rejectionReason?: string | null;
}): ValidationResult<{ decision: "approve" | "reject"; rejectionReason: string | null }> {
  const decisionRaw = String(params.decision || "").trim().toLowerCase();
  if (decisionRaw !== "approve" && decisionRaw !== "reject") {
    return { ok: false, error: "Decision must be approve or reject." };
  }

  if (decisionRaw === "reject") {
    const reason = String(params.rejectionReason || "").trim();
    if (reason.length < 5) {
      return {
        ok: false,
        error: "A valid rejection reason (at least 5 characters) is required and will be emailed to the user.",
      };
    }
    if (reason.length > 500) {
      return { ok: false, error: "Rejection reason must be 500 characters or fewer." };
    }
    return { ok: true, data: { decision: "reject", rejectionReason: reason } };
  }

  return { ok: true, data: { decision: "approve", rejectionReason: null } };
}

export interface BankAccountSettingsInput {
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
  bankName: string;
  branchName?: string;
  upiId?: string;
  instructions?: string;
}

export function validateBankAccountSettings(
  input: BankAccountSettingsInput,
): ValidationResult<{
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
  bankName: string;
  branchName: string;
  upiId: string | null;
  instructions: string;
}> {
  const accountHolderName = String(input.accountHolderName || "").trim();
  const accountNumber = String(input.accountNumber || "").replace(/[^0-9]/g, "");
  const ifscCode = String(input.ifscCode || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  const bankName = String(input.bankName || "").trim();
  const branchName = String(input.branchName || "").trim().slice(0, 80);
  const upiId = String(input.upiId || "").trim();
  const instructions = String(input.instructions || "").trim().slice(0, 400);

  if (accountHolderName.length < 3 || accountHolderName.length > 100) {
    return { ok: false, error: "Admin Account Holder Name must be 3 to 100 characters." };
  }
  if (accountNumber.length < 9 || accountNumber.length > 18) {
    return { ok: false, error: "Admin Bank Account Number must be 9 to 18 digits." };
  }
  if (!IFSC_REGEX.test(ifscCode)) {
    return { ok: false, error: "Admin IFSC Code must match standard 11-character format (e.g., SBIN0001234)." };
  }
  if (bankName.length < 2 || bankName.length > 80) {
    return { ok: false, error: "Admin Bank Name is required." };
  }
  if (upiId && !/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,32}$/.test(upiId)) {
    return { ok: false, error: "Optional UPI ID must be in name@bank format." };
  }

  return {
    ok: true,
    data: {
      accountHolderName,
      accountNumber,
      ifscCode,
      bankName,
      branchName,
      upiId: upiId || null,
      instructions,
    },
  };
}

export function sanitizeLogoStatusLinkUrl(raw?: string | null): string | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function maskAccountNumber(raw?: string | null): string {
  const digits = String(raw || "").replace(/[^0-9]/g, "");
  if (digits.length <= 4) return digits;
  return `${"•".repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export interface PlanComparisonRow {
  feature: string;
  blue: string;
  gold: string;
}

export const VERIFICATION_PLAN_COMPARISON_ROWS: PlanComparisonRow[] = [
  { feature: "Monthly Price", blue: "₹1 / month", gold: "₹2 / month" },
  { feature: "Badge Appearance", blue: "Meta-style Blue Tick", gold: "Meta-style Golden Tick" },
  { feature: "Billing Duration", blue: "1 Calendar Month", gold: "1 Calendar Month" },
  { feature: "App Logo Promotion Quota", blue: "1x per cycle", gold: "1x per cycle" },
  { feature: "App Logo Live Duration", blue: "6 Hours", gold: "12 Hours" },
  { feature: "Quota Deduction Rule", blue: "Only on Live Activation", gold: "Only on Live Activation" },
  { feature: "Review Target", blue: "10–15 Minutes", gold: "10–15 Minutes" },
  { feature: "Expiry Behavior", blue: "Auto-removed at cycle end", gold: "Auto-removed at cycle end" },
];

export interface RazorpayOrderCreateInput {
  planSlug: string;
  guidelinesAccepted: boolean;
  termsAccepted: boolean;
  payerEmail?: string;
  isRenewal?: boolean;
}

export function validateRazorpayOrderInput(
  input: RazorpayOrderCreateInput,
): ValidationResult<{
  planSlug: PaidVerificationTier;
  amountInr: number;
  amountPaise: number;
  promoHoursLimit: number;
  payerEmail: string | null;
  isRenewal: boolean;
}> {
  const slug = String(input.planSlug || "").trim().toLowerCase();
  if (slug !== "blue" && slug !== "gold") {
    return { ok: false, error: "Select Blue Tick (₹1) or Golden Tick (₹2)." };
  }
  if (!input.guidelinesAccepted || !input.termsAccepted) {
    return {
      ok: false,
      error: "Please accept both Verification Guidelines and Terms & Conditions checkboxes.",
    };
  }
  const email = String(input.payerEmail || "").trim().toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return { ok: false, error: "Enter a valid email address for receipts & status updates." };
  }
  const plan = VERIFICATION_PLANS[slug];
  return {
    ok: true,
    data: {
      planSlug: slug,
      amountInr: plan.priceInr,
      amountPaise: plan.priceInr * 100,
      promoHoursLimit: plan.logoStatusDurationHours,
      payerEmail: email || null,
      isRenewal: Boolean(input.isRenewal),
    },
  };
}

export interface ManualBankPurchaseV2Input extends BankPaymentSubmissionInput {
  transferDate?: string;
  proofReference?: string;
  isRenewal?: boolean;
}

export function validateManualBankPurchaseV2Input(input: ManualBankPurchaseV2Input) {
  const base = validateBankPaymentSubmission(input);
  if (!base.ok || !base.data) return base;

  const transferDateRaw = String(input.transferDate || "").trim();
  const transferDate = /^\d{4}-\d{2}-\d{2}$/.test(transferDateRaw)
    ? transferDateRaw
    : new Date().toISOString().slice(0, 10);
  const proofReference = String(input.proofReference || "").trim().slice(0, 180) || null;

  return {
    ok: true,
    data: {
      ...base.data,
      transferDate,
      proofReference,
      isRenewal: Boolean(input.isRenewal),
    },
  };
}

export function validateManualRefundUtr(raw?: string | null): ValidationResult<string> {
  const clean = String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "");
  if (clean.length < 6 || clean.length > 40) {
    return {
      ok: false,
      error: "Bank Refund UTR / Reference must be 6 to 40 alphanumeric characters.",
    };
  }
  return { ok: true, data: clean };
}

export function validatePurchaseAdminAction(params: {
  action: string;
  reason?: string | null;
  refundUtr?: string | null;
}): ValidationResult<{
  action: "verify_payment" | "approve" | "reject" | "refund";
  reason: string | null;
  refundUtr: string | null;
}> {
  const action = String(params.action || "").trim().toLowerCase();
  if (!["verify_payment", "approve", "reject", "refund"].includes(action)) {
    return { ok: false, error: "Action must be verify_payment, approve, reject, or refund." };
  }
  const reason = String(params.reason || "").trim();
  if ((action === "reject" || action === "refund") && reason.length < 5) {
    return {
      ok: false,
      error: `A valid ${action} reason (at least 5 characters) is required.`,
    };
  }
  if (reason.length > 500) {
    return { ok: false, error: "Reason must be 500 characters or fewer." };
  }

  let refundUtr: string | null = null;
  if (action === "refund" && params.refundUtr && String(params.refundUtr).trim()) {
    const utrCheck = validateManualRefundUtr(params.refundUtr);
    if (!utrCheck.ok || !utrCheck.data) {
      return { ok: false, error: utrCheck.error };
    }
    refundUtr = utrCheck.data;
  }

  return {
    ok: true,
    data: {
      action: action as "verify_payment" | "approve" | "reject" | "refund",
      reason: reason || null,
      refundUtr,
    },
  };
}

export function validatePromotionAdminAction(params: {
  action: string;
  reason?: string | null;
  newPosition?: number | null;
}): ValidationResult<{
  action: "approve" | "reject" | "cancel" | "reorder";
  reason: string | null;
  newPosition: number | null;
}> {
  const action = String(params.action || "").trim().toLowerCase();
  if (!["approve", "reject", "cancel", "reorder"].includes(action)) {
    return { ok: false, error: "Action must be approve, reject, cancel, or reorder." };
  }
  const reason = String(params.reason || "").trim();
  if (action === "reject" && reason.length < 5) {
    return { ok: false, error: "A valid rejection reason (at least 5 characters) is required." };
  }
  if (action === "reorder") {
    const pos = Number(params.newPosition);
    if (!Number.isInteger(pos) || pos < 1) {
      return { ok: false, error: "Queue position must be a whole number >= 1." };
    }
    return { ok: true, data: { action: "reorder", reason: null, newPosition: pos } };
  }
  return {
    ok: true,
    data: {
      action: action as "approve" | "reject" | "cancel",
      reason: reason || null,
      newPosition: null,
    },
  };
}

export function isPurchaseOverdueSla(params: {
  createdAt?: string | null;
  approvalStatus?: string | null;
  paymentStatus?: string | null;
  nowMs?: number;
  slaMinutes?: number;
}): boolean {
  if (params.approvalStatus !== "pending") return false;
  if (params.paymentStatus !== "paid" && params.paymentStatus !== "pending_verification") return false;
  if (!params.createdAt) return false;
  const createdMs = Date.parse(params.createdAt);
  if (!Number.isFinite(createdMs)) return false;
  const nowMs = typeof params.nowMs === "number" ? params.nowMs : Date.now();
  const limitMs = (params.slaMinutes ?? 15) * 60_000;
  return nowMs - createdMs >= limitMs;
}

