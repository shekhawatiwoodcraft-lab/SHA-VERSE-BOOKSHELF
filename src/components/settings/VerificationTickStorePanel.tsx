import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  BadgeCheck,
  Building2,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  FileText,
  History,
  ListOrdered,
  Loader2,
  Receipt,
  ShieldCheck,
  Sparkles,
  Wallet,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/components/ui/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { useAppOwner } from "@/hooks/useAppOwner";
import {
  lookupIfscDetails,
  useUserVerificationPortal,
  type VerificationPurchaseRecord,
} from "@/hooks/useVerificationSystem";
import { VerificationBadge } from "@/components/verification/VerificationBadge";
import { SettingsAccordionSection } from "@/components/settings/SettingsAccordionSection";
import {
  VERIFICATION_GUIDELINES_AND_TERMS,
  VERIFICATION_PLAN_COMPARISON_ROWS,
  VERIFICATION_PLANS,
  VERIFICATION_TERMS_VERSION,
  formatVerificationRemainingLabel,
  isPurchaseOverdueSla,
  maskAccountNumber,
  sanitizeLogoStatusLinkUrl,
  validateManualBankPurchaseV2Input,
  validateRazorpayOrderInput,
  type PaidVerificationTier,
} from "@/modules/verification/lib/verificationRules";
import {
  detectBankFieldsFromAccountNumber,
  normalizeAccountNumber,
  normalizeIfscCode,
} from "@/modules/verification/lib/bankDetection";
import { cn } from "@/lib/utils";

type SubAccordionKey = "plans" | "history" | "promotion" | "checkout" | null;
type PaymentTab = "razorpay" | "bank_transfer";

interface RazorpaySuccessResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayCheckoutInstance {
  open: () => void;
  on: (event: string, cb: (res: { error?: { description?: string } }) => void) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayCheckoutInstance;
  }
}

const STATUS_BG_PRESETS = [
  { label: "Royal", value: "linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)" },
  { label: "Gold", value: "linear-gradient(135deg, #d97706 0%, #b45309 100%)" },
  { label: "Emerald", value: "linear-gradient(135deg, #059669 0%, #0d9488 100%)" },
  { label: "Sunset", value: "linear-gradient(135deg, #e11d48 0%, #f97316 100%)" },
];

async function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (window.Razorpay) return true;

  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]',
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(Boolean(window.Razorpay)), { once: true });
      existing.addEventListener("error", () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function VerificationTickStorePanel() {
  const { user } = useAuth();
  const { isAppOwner } = useAppOwner();
  const navigate = useNavigate();
  const { toast } = useToast();
  const {
    portal,
    isLoading,
    createRazorpayOrder,
    verifyRazorpayPayment,
    submitVerificationRequest,
    cancelSubscription,
    submitLogoStatusRequest,
  } = useUserVerificationPortal();

  // Nested single-open accordion — starts STRICTLY CLOSED (`null`) by default
  const [openSubSection, setOpenSubSection] = useState<SubAccordionKey>(null);
  const toggleSubSection = (key: Exclude<SubAccordionKey, null>) => {
    setOpenSubSection((prev) => (prev === key ? null : key));
  };

  const [selectedTier, setSelectedTier] = useState<PaidVerificationTier>("blue");
  const [paymentTab, setPaymentTab] = useState<PaymentTab>("razorpay");
  const [guidelinesAccepted, setGuidelinesAccepted] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [razorpayBusy, setRazorpayBusy] = useState(false);

  // Manual bank transfer state (NEVER collects PIN / CVV / OTP / banking passwords)
  const [payerAccountNumber, setPayerAccountNumber] = useState("");
  const [payerAccountName, setPayerAccountName] = useState("");
  const [payerIfscCode, setPayerIfscCode] = useState("");
  const [payerBankName, setPayerBankName] = useState("");
  const [payerBranchName, setPayerBranchName] = useState("");
  const [utrReference, setUtrReference] = useState("");
  const [transferDate, setTransferDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [proofReference, setProofReference] = useState("");
  const [payerEmail, setPayerEmail] = useState("");

  const [autoDetectedHint, setAutoDetectedHint] = useState<string | null>(null);
  const [ifscLookupBusy, setIfscLookupBusy] = useState(false);

  // App Logo Status Request form (1x per active billing cycle: 6h Blue / 12h Gold)
  const [logoTitle, setLogoTitle] = useState("");
  const [logoMessage, setLogoMessage] = useState("");
  const [logoBg, setLogoBg] = useState(STATUS_BG_PRESETS[0].value);
  const [logoMediaUrl, setLogoMediaUrl] = useState("");
  const [logoLinkUrl, setLogoLinkUrl] = useState("");

  // Receipt viewer & subscription cancellation confirm state
  const [receiptTarget, setReceiptTarget] = useState<VerificationPurchaseRecord | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

  useEffect(() => {
    if (user?.email && !payerEmail) {
      setPayerEmail(user.email);
    }
  }, [user?.email, payerEmail]);

  const savedProfiles = portal?.savedBankProfiles ?? [];
  const effective = portal?.effective;
  const privileges = portal?.privileges;
  const purchases = portal?.purchases ?? [];
  const refunds = portal?.refunds ?? [];
  const refundByPurchaseId = new Map(refunds.map((r) => [r.purchase_id, r]));
  const pendingRefunds = refunds.filter(
    (r) =>
      r.status === "requested" ||
      r.status === "pending" ||
      (r.status === "processed" && !r.provider_refund_id && !r.bank_refund_utr),
  );
  const promotions = portal?.promotions ?? [];
  const queueSnapshot = portal?.queueSnapshot ?? [];
  const activeSubscription = portal?.activeSubscription ?? null;
  const gatewayAvailability = portal?.gatewayAvailability ?? { razorpay: false, bankTransfer: true };

  // Prefer Bank Transfer tab by default when Razorpay keys are not provisioned
  useEffect(() => {
    if (!gatewayAvailability.razorpay && paymentTab === "razorpay") {
      setPaymentTab("bank_transfer");
    }
  }, [gatewayAvailability.razorpay, paymentTab]);

  const latestPurchase = purchases[0] ?? null;
  const latestLegacyRequest = portal?.requests?.[0] ?? null;

  const hasPendingPurchase =
    purchases.some((p) => p.approval_status === "pending" && p.payment_status !== "failed" && p.payment_status !== "cancelled") ||
    (portal?.requests?.some((r) => r.status === "pending") ?? false);

  const pendingPurchaseRecord =
    purchases.find((p) => p.approval_status === "pending" && p.payment_status !== "failed" && p.payment_status !== "cancelled") ??
    null;

  const pendingOverdue = pendingPurchaseRecord
    ? isPurchaseOverdueSla({
        createdAt: pendingPurchaseRecord.created_at,
        approvalStatus: pendingPurchaseRecord.approval_status,
        paymentStatus: pendingPurchaseRecord.payment_status,
      })
    : false;

  const latestPromotion = promotions[0] ?? null;
  const latestLogoLegacy = portal?.logoStatusRequests?.[0] ?? null;
  const activePlan = VERIFICATION_PLANS[selectedTier];
  const isRenewalFlow = Boolean(effective?.isActive && !effective?.isPermanentAdmin);

  const handleCopyText = async (label: string, value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: "Copied", description: `${label} copied to clipboard.` });
    } catch {
      toast({ title: label, description: value });
    }
  };

  const runIfscLookup = async (code: string) => {
    const clean = normalizeIfscCode(code);
    if (clean.length < 4) return;
    if (/^[A-Z]{4}0[A-Z0-9]{6}$/.test(clean)) {
      setIfscLookupBusy(true);
    }
    try {
      const result = await lookupIfscDetails(clean);
      if (result?.bankName) {
        setPayerBankName(result.bankName);
        if (result.branchName) {
          setPayerBranchName(result.branchName);
        }
        setAutoDetectedHint(
          result.valid
            ? `Auto-filled from IFSC (${result.bankName}${result.branchName ? ` · ${result.branchName}` : ""})`
            : `Detected bank from IFSC prefix (${result.bankName})`,
        );
      }
    } finally {
      setIfscLookupBusy(false);
    }
  };

  const handleAccountNumberChange = (raw: string) => {
    const digits = normalizeAccountNumber(raw);
    setPayerAccountNumber(digits);
    if (digits.length < 6) {
      setAutoDetectedHint(null);
      return;
    }

    const detected = detectBankFieldsFromAccountNumber({
      accountNumber: digits,
      savedProfiles,
    });
    if (!detected) return;

    if (detected.source === "saved_profile") {
      if (detected.accountHolderName) setPayerAccountName(detected.accountHolderName);
      if (detected.ifscCode) setPayerIfscCode(detected.ifscCode);
      if (detected.bankName) setPayerBankName(detected.bankName);
      if (detected.branchName) setPayerBranchName(detected.branchName);
      setAutoDetectedHint(
        `Auto-detected saved bank account (${detected.bankName} · ${detected.ifscCode})`,
      );
      return;
    }

    if (detected.bankName) {
      setPayerBankName(detected.bankName);
    }
    if (detected.ifscCode && payerIfscCode.length < 5) {
      setPayerIfscCode(detected.ifscCode);
    }
    setAutoDetectedHint(
      `Auto-detected ${detected.bankName} from account structure — complete IFSC to auto-fill branch`,
    );
  };

  const handleIfscChange = (raw: string) => {
    const clean = normalizeIfscCode(raw);
    setPayerIfscCode(clean);
    if (clean.length === 4 || /^[A-Z]{4}0[A-Z0-9]{6}$/.test(clean)) {
      void runIfscLookup(clean);
    }
  };

  const handleApplySavedProfile = (acctNum: string) => {
    handleAccountNumberChange(acctNum);
  };

  const handleRazorpayCheckout = async () => {
    const validated = validateRazorpayOrderInput({
      planSlug: selectedTier,
      guidelinesAccepted,
      termsAccepted,
      payerEmail: payerEmail || user?.email || "",
      isRenewal: isRenewalFlow,
    });
    if (!validated.ok) {
      toast({
        title: "Check Requirements",
        description: validated.error,
        variant: "destructive",
      });
      return;
    }

    setRazorpayBusy(true);
    try {
      const orderData = await createRazorpayOrder.mutateAsync({
        planSlug: selectedTier,
        guidelinesAccepted,
        termsAccepted,
        payerEmail: payerEmail || user?.email || "",
        isRenewal: isRenewalFlow,
      });

      const loaded = await loadRazorpayCheckoutScript();
      if (!loaded || !window.Razorpay) {
        throw new Error("Could not load Razorpay Checkout script in browser. Try Manual Bank Transfer below.");
      }

      const rzp = new window.Razorpay({
        key: orderData.keyId,
        amount: orderData.amountPaise,
        currency: orderData.currency || "INR",
        name: "Sha-Verse: Bookshelf",
        description: `${activePlan.name} (${activePlan.priceLabel})`,
        order_id: orderData.orderId,
        prefill: {
          email: payerEmail || user?.email || "",
          name: portal?.channel?.name || user?.user_metadata?.display_name || "",
        },
        notes: {
          plan_slug: selectedTier,
          terms_version: VERIFICATION_TERMS_VERSION,
        },
        handler: async (response: RazorpaySuccessResponse) => {
          try {
            await verifyRazorpayPayment.mutateAsync({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            });
            toast({
              title: "Payment Verified & Submitted",
              description:
                "Razorpay payment confirmed. App Admin has been notified privately for final verification within 10–15 minutes.",
            });
          } catch (err) {
            toast({
              title: "Verification Pending",
              description:
                err instanceof Error ? err.message : "Payment captured; webhook verification pending.",
              variant: "destructive",
            });
          }
        },
      });

      rzp.on("payment.failed", (evt) => {
        toast({
          title: "Payment Failed",
          description: evt?.error?.description || "The payment could not be completed.",
          variant: "destructive",
        });
      });

      rzp.open();
    } catch (err) {
      toast({
        title: "Razorpay Checkout Unavailable",
        description: err instanceof Error ? err.message : "Please use Manual Bank Transfer.",
        variant: "destructive",
      });
    } finally {
      setRazorpayBusy(false);
    }
  };

  const handleSubmitBankPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const validated = validateManualBankPurchaseV2Input({
      requestedTier: selectedTier,
      payerAccountName,
      payerAccountNumber,
      payerIfscCode,
      payerBankName,
      payerBranchName,
      utrReference,
      transferDate,
      proofReference,
      payerEmail: payerEmail || user?.email || "",
      guidelinesAccepted,
      termsAccepted,
      isRenewal: isRenewalFlow,
    });

    if (!validated.ok) {
      toast({
        title: "Check Bank Payment Details",
        description: validated.error,
        variant: "destructive",
      });
      return;
    }

    try {
      await submitVerificationRequest.mutateAsync({
        requestedTier: selectedTier,
        payerAccountName,
        payerAccountNumber,
        payerIfscCode,
        payerBankName,
        payerBranchName,
        utrReference,
        transferDate,
        proofReference,
        payerEmail: payerEmail || user?.email || "",
        guidelinesAccepted,
        termsAccepted,
        isRenewal: isRenewalFlow,
      });
      setUtrReference("");
      setProofReference("");
      toast({
        title: "Verification Payment Submitted",
        description:
          "App Admin has been notified privately. Your Verified Tick activates automatically within 10–15 minutes upon Admin approval.",
      });
    } catch (err) {
      toast({
        title: "Submission Failed",
        description: err instanceof Error ? err.message : "Could not submit verification payment.",
        variant: "destructive",
      });
    }
  };

  const handleSubmitLogoStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!logoTitle.trim()) {
      toast({
        title: "Headline Required",
        description: "Enter a short headline for your App Logo Status.",
        variant: "destructive",
      });
      return;
    }
    if (!logoMessage.trim() && !logoMediaUrl.trim()) {
      toast({
        title: "Content Required",
        description: "Add status text or an image URL.",
        variant: "destructive",
      });
      return;
    }
    if (logoLinkUrl.trim() && !sanitizeLogoStatusLinkUrl(logoLinkUrl)) {
      toast({
        title: "Invalid Link",
        description: "Optional link must begin with http:// or https://.",
        variant: "destructive",
      });
      return;
    }

    try {
      await submitLogoStatusRequest.mutateAsync({
        title: logoTitle.trim(),
        textContent: logoMessage.trim() || logoTitle.trim(),
        backgroundColor: logoBg,
        mediaUrl: logoMediaUrl.trim(),
        linkUrl: logoLinkUrl.trim() || undefined,
      });
      setLogoTitle("");
      setLogoMessage("");
      setLogoMediaUrl("");
      setLogoLinkUrl("");
      toast({
        title: "App Logo Promotion Submitted",
        description:
          "Queued for App Admin approval. Your monthly quota is deducted ONLY when it goes live.",
      });
    } catch (err) {
      toast({
        title: "Promotion Request Failed",
        description:
          err instanceof Error ? err.message : "Could not submit App Logo promotion request.",
        variant: "destructive",
      });
    }
  };

  const handleConfirmCancelRenewal = async (e: React.MouseEvent) => {
    e.preventDefault();
    if (!activeSubscription) return;
    try {
      await cancelSubscription.mutateAsync({
        subscriptionId: activeSubscription.id,
        reason: cancelReason.trim() || undefined,
      });
      setCancelConfirmOpen(false);
      setCancelReason("");
      toast({
        title: "Auto-Renewal Disabled",
        description:
          "Your current Verified Tick stays active until the end of this billing period.",
      });
    } catch (err) {
      toast({
        title: "Could Not Cancel",
        description: err instanceof Error ? err.message : "Failed to update subscription renewal.",
        variant: "destructive",
      });
    }
  };

  const bankSettings = portal?.bankSettings;
  const bankConfigured = Boolean(
    bankSettings?.account_number && bankSettings?.ifsc_code && bankSettings?.account_holder_name,
  );

  if (isLoading && !portal) {
    return (
      <div className="py-6 flex items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading verification portal...
      </div>
    );
  }

  return (
    <div className="space-y-4 pt-2" data-testid="verification-tick-store-panel">
      {/* Migration safety banner if SQL not yet executed */}
      {(portal?.migrationPending || portal?.v2MigrationPending) && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs sm:text-sm text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
          <div>
            <p className="font-semibold">Supabase Schema Migration Required for Full v2 Workflow</p>
            <p className="text-xs opacity-90 mt-0.5">
              Apply <code className="font-mono">20261218000000_verification_subscription_promo_complete.sql</code> &amp;{" "}
              <code className="font-mono">20261218010000_verification_rpcs_and_emails.sql</code> in Supabase SQL Editor for receipts, Razorpay webhook sync, and FIFO promotion queue scheduling.
            </p>
          </div>
        </div>
      )}

      {/* Always-Visible Compact Verification Status Overview Banner */}
      <div
        className={cn(
          "rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3",
          effective?.isPermanentAdmin
            ? "border-amber-500/40 bg-amber-500/10"
            : effective?.isActive
              ? "border-primary/40 bg-primary/5"
              : "border-border bg-muted/30",
        )}
      >
        <div className="flex items-start gap-3">
          <div className="mt-0.5">
            {effective?.tier && effective.tier !== "none" ? (
              <VerificationBadge
                tier={effective.tier}
                isPermanentAdmin={effective.isPermanentAdmin}
                size="lg"
              />
            ) : (
              <BadgeCheck className="w-5 h-5 text-muted-foreground" />
            )}
          </div>
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold">
                {effective?.isPermanentAdmin
                  ? "Official App Admin — Permanent Golden Tick"
                  : effective?.isActive
                    ? effective.tier === "gold"
                      ? "Golden Verified Tick Active"
                      : "Blue Verified Tick Active"
                    : "Channel Not Verified Yet"}
              </p>
              {effective?.isActive && !effective.isPermanentAdmin && effective.expiresAt && (
                <Badge variant="outline" className="text-[11px] font-medium gap-1">
                  <Clock className="w-3 h-3" />
                  {formatVerificationRemainingLabel(effective.expiresAt)}
                </Badge>
              )}
              {privileges && (effective?.isActive || effective?.isPermanentAdmin) && (
                <Badge variant="secondary" className="text-[11px]">
                  {effective.isPermanentAdmin
                    ? "Admin Logo Slot Unlimited"
                    : `${privileges.remainingThisCycle}/${privileges.monthlyQuota} Logo Promo Left (${privileges.logoStatusHours}h)`}
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {effective?.isPermanentAdmin
                ? "Your Author Channel always displays the Golden Verified Tick permanently across Sha-Verse."
                : effective?.isActive
                  ? "Tick remains active for the full 1-calendar-month cycle even after your App Logo promotion ends."
                  : "Expand Checkout below to subscribe to Blue Tick (₹1/mo · 6h promo) or Golden Tick (₹2/mo · 12h promo)."}
            </p>
          </div>
        </div>

        {isAppOwner && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => navigate("/admin?tab=verification")}
            className="shrink-0 self-start sm:self-center"
          >
            Open Admin Queue
          </Button>
        )}
      </div>

      {/* Pending Review / Overdue SLA Notice */}
      {hasPendingPurchase && (
        <div
          className={cn(
            "rounded-lg border p-3.5 text-xs sm:text-sm flex items-start gap-2.5",
            pendingOverdue
              ? "border-amber-500/50 bg-amber-500/10"
              : "border-sky-500/40 bg-sky-500/10",
          )}
        >
          <Clock
            className={cn(
              "w-4 h-4 shrink-0 mt-0.5",
              pendingOverdue ? "text-amber-600" : "text-sky-600",
            )}
          />
          <div>
            <p className="font-semibold">
              {pendingOverdue
                ? "Delayed Review (>15 Min) — Prioritized in App Admin Queue"
                : "Payment Verification Under Review (Est. 10–15 Minutes)"}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {(pendingPurchaseRecord?.plan_slug || latestLegacyRequest?.requested_tier) === "gold"
                ? "Golden Tick (₹2)"
                : "Blue Tick (₹1)"}{" "}
              {pendingPurchaseRecord?.utr_reference || latestLegacyRequest?.utr_reference
                ? `· Ref: ${pendingPurchaseRecord?.utr_reference || latestLegacyRequest?.utr_reference}`
                : ""}{" "}
              — Only App Admins receive private notifications for pending review. Auto-approval is never triggered.
            </p>
          </div>
        </div>
      )}

      {/* Pending Bank Refund Banner (if Admin initiated refund and bank transfer/UTR is still pending) */}
      {pendingRefunds.length > 0 && (
        <div
          className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3.5 text-xs sm:text-sm flex items-start gap-2.5"
          data-testid="user-pending-refund-banner"
        >
          <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold text-amber-900 dark:text-amber-200">
              Bank Refund Pending Transfer ({pendingRefunds.length})
            </p>
            <p className="text-xs text-muted-foreground">
              Admin initiated a refund of ₹{pendingRefunds[0].amount_inr}. The bank transfer back to your source account{" "}
              {pendingRefunds[0].payer_account_last4 ? `(XXXX${pendingRefunds[0].payer_account_last4})` : ""}{" "}
              is awaiting settlement — once transferred, the exact Bank Refund UTR will appear in your Receipts &amp; Payment History below.
            </p>
          </div>
        </div>
      )}

      {/* Latest Rejection Banner */}
      {!hasPendingPurchase &&
        (latestPurchase?.approval_status === "rejected" || latestLegacyRequest?.status === "rejected") && (
          <div
            className="rounded-lg border border-destructive/40 bg-destructive/10 p-3.5 text-xs sm:text-sm flex items-start gap-2.5"
            data-testid="latest-verification-rejection-banner"
          >
            <XCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold text-destructive">Previous Verification Request Declined</p>
              <p className="text-xs text-foreground">
                <span className="font-medium">Admin Reason:</span>{" "}
                {latestPurchase?.rejection_reason ||
                  latestLegacyRequest?.rejection_reason ||
                  "Payment could not be verified."}
              </p>
              <p className="text-[11px] text-muted-foreground">
                This explanation was sent to your registered email. Open Checkout below to submit a new request.
              </p>
            </div>
          </div>
        )}

      {/* Sub-Accordion 1: Plan Comparison & Guidelines (Starts CLOSED) */}
      <SettingsAccordionSection
        testId="verif-sub-plans"
        title="Plan Comparison & Benefits (Blue ₹1 vs Golden ₹2)"
        subtitle="Compare monthly benefits, App Logo spotlight hours, and verification rules"
        isOpen={openSubSection === "plans"}
        onToggle={() => toggleSubSection("plans")}
        icon={<BadgeCheck className="w-4 h-4 text-sky-500" />}
      >
        <div className="space-y-4 pt-2">
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/60 text-muted-foreground">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Feature</th>
                  <th className="py-2.5 px-3 font-semibold text-sky-600 dark:text-sky-400">
                    Blue Tick (₹1)
                  </th>
                  <th className="py-2.5 px-3 font-semibold text-amber-600 dark:text-amber-400">
                    Golden Tick (₹2)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {VERIFICATION_PLAN_COMPARISON_ROWS.map((row) => (
                  <tr key={row.feature}>
                    <td className="py-2 px-3 font-medium">{row.feature}</td>
                    <td className="py-2 px-3">{row.blue}</td>
                    <td className="py-2 px-3">{row.gold}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-2 text-xs text-muted-foreground">
            {VERIFICATION_GUIDELINES_AND_TERMS.map((item) => (
              <div key={item.id} className="rounded-md bg-muted/40 border border-border/60 p-2.5">
                <p className="font-semibold text-foreground">{item.title}</p>
                <p className="mt-0.5 leading-relaxed">{item.description}</p>
              </div>
            ))}
          </div>
        </div>
      </SettingsAccordionSection>

      {/* Sub-Accordion 2: Active Subscription & Payment History / Receipts (Starts CLOSED) */}
      <SettingsAccordionSection
        testId="verif-sub-history"
        title="Active Subscription, Receipts & Payment History"
        subtitle={`${purchases.length || portal?.requests?.length || 0} recorded payment(s)`}
        statusLabel={
          activeSubscription
            ? activeSubscription.auto_renew
              ? "Active"
              : "Ends at cycle end"
            : undefined
        }
        isOpen={openSubSection === "history"}
        onToggle={() => toggleSubSection("history")}
        icon={<History className="w-4 h-4 text-primary" />}
      >
        <div className="space-y-4 pt-2">
          {activeSubscription && !effective?.isPermanentAdmin && (
            <div className="rounded-lg border border-primary/30 bg-primary/5 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="space-y-1">
                <p className="font-semibold text-sm flex items-center gap-1.5">
                  <VerificationBadge tier={activeSubscription.plan_slug} size="sm" />
                  {activeSubscription.plan_slug === "gold" ? "Golden Tick" : "Blue Tick"} Monthly Plan
                </p>
                <p className="text-muted-foreground">
                  Started: {new Date(activeSubscription.started_at).toLocaleDateString()} · Expires:{" "}
                  <strong className="text-foreground">
                    {new Date(activeSubscription.expires_at).toLocaleString()}
                  </strong>
                </p>
              </div>
              {activeSubscription.auto_renew ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setCancelConfirmOpen(true)}
                  disabled={cancelSubscription.isPending}
                >
                  Cancel Renewal
                </Button>
              ) : (
                <Badge variant="outline">Auto-Renew Cancelled</Badge>
              )}
            </div>
          )}

          {purchases.length === 0 && (portal?.requests?.length ?? 0) === 0 ? (
            <p className="text-xs text-muted-foreground py-2">
              No verification payments submitted yet.
            </p>
          ) : (
            <div className="space-y-2.5">
              {purchases.map((p) => {
                const refund = refundByPurchaseId.get(p.id);
                const refundSentRef = refund?.bank_refund_utr || refund?.provider_refund_id || null;
                const isRefundPending =
                  Boolean(refund) && (refund!.status !== "processed" || !refundSentRef);
                const isRefundSent = Boolean(refund) && refund!.status === "processed" && Boolean(refundSentRef);
                return (
                  <div
                    key={p.id}
                    className="rounded-lg border border-border bg-card p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <VerificationBadge tier={p.plan_slug} size="sm" />
                        <span className="font-semibold">
                          {p.plan_slug === "gold" ? "Golden Tick" : "Blue Tick"} (₹{p.amount_inr})
                        </span>
                        <Badge variant="outline" className="text-[10px] capitalize">
                          {p.payment_method.replace("_", " ")} · {p.payment_status.replace("_", " ")}
                        </Badge>
                        <Badge
                          variant={
                            p.approval_status === "approved"
                              ? "default"
                              : p.approval_status === "rejected"
                                ? "destructive"
                                : "secondary"
                          }
                          className="text-[10px] capitalize"
                        >
                          {p.approval_status}
                        </Badge>
                        {isRefundPending && (
                          <Badge
                            variant="outline"
                            className="text-[10px] border-amber-500/60 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                          >
                            Refund Pending Bank Transfer
                          </Badge>
                        )}
                        {isRefundSent && (
                          <Badge
                            variant="outline"
                            className="text-[10px] border-emerald-500/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          >
                            Refund Sent · {refundSentRef}
                          </Badge>
                        )}
                      </div>
                      <p className="text-muted-foreground">
                        {p.receipt_number ? `Receipt #${p.receipt_number} · ` : ""}
                        {p.utr_reference ? `UTR: ${p.utr_reference} · ` : ""}
                        {new Date(p.created_at).toLocaleString()}
                      </p>
                      {isRefundPending && refund && (
                        <p className="text-amber-700 dark:text-amber-300">
                          Refund of ₹{refund.amount_inr} approved by Admin and awaiting bank payout to your source account{" "}
                          {p.payer_account_number_masked ||
                            (p.payer_account_last4 ? `XXXX${p.payer_account_last4}` : "")}
                          .
                        </p>
                      )}
                      {isRefundSent && refund && (
                        <p className="text-emerald-700 dark:text-emerald-300 font-mono">
                          Refund Sent: ₹{refund.amount_inr} ({refund.payout_mode?.replace("_", " ") || "payout"}) · Ref:{" "}
                          {refundSentRef}
                        </p>
                      )}
                      {!refund && p.payment_status === "refunded" && (
                        <p className="text-amber-700 dark:text-amber-300">
                          Refund recorded — check your bank statement or contact support if payout UTR has not arrived yet.
                        </p>
                      )}
                      {p.rejection_reason && (
                        <p className="text-destructive">Reason: {p.rejection_reason}</p>
                      )}
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs gap-1 self-start sm:self-center"
                      onClick={() => setReceiptTarget(p)}
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      View Receipt
                    </Button>
                  </div>
                );
              })}

              {/* Show legacy requests only if v2 purchases array is empty */}
              {purchases.length === 0 &&
                (portal?.requests ?? []).map((r) => (
                  <div
                    key={r.id}
                    className="rounded-lg border border-border bg-card p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5">
                      <span className="font-semibold">
                        {r.requested_tier === "gold" ? "Golden Tick" : "Blue Tick"} (₹{r.amount_inr})
                      </span>
                      <p className="text-muted-foreground font-mono">
                        UTR: {r.utr_reference} · {new Date(r.created_at).toLocaleString()}
                      </p>
                      {r.rejection_reason && <p className="text-destructive">{r.rejection_reason}</p>}
                    </div>
                    <Badge className="capitalize self-start sm:self-center">{r.status}</Badge>
                  </div>
                ))}
            </div>
          )}
        </div>
      </SettingsAccordionSection>

      {/* Sub-Accordion 3: App Logo Status Promotion & FIFO Queue (Starts CLOSED) */}
      <SettingsAccordionSection
        testId="verif-sub-promotion"
        title="App Logo Status Promotion & Live Queue"
        subtitle={
          effective?.isActive || effective?.isPermanentAdmin
            ? `Submit your ${privileges?.logoStatusHours || 6}-hour featured App Logo spotlight`
            : "Requires an active Blue Tick (6h) or Golden Tick (12h) subscription"
        }
        statusLabel={
          effective?.isPermanentAdmin
            ? "Admin Ready"
            : effective?.isActive && privileges
              ? `${privileges.remainingThisCycle} left`
              : "Locked"
        }
        isOpen={openSubSection === "promotion"}
        onToggle={() => toggleSubSection("promotion")}
        icon={<Sparkles className="w-4 h-4 text-amber-500" />}
      >
        <div className="space-y-4 pt-2">
          {/* Active & Queued App Logo Schedule Snapshot */}
          <div className="rounded-lg border border-border/80 bg-muted/30 p-3 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold flex items-center gap-1.5">
                <ListOrdered className="w-3.5 h-3.5 text-primary" />
                Live App Logo Slot &amp; FIFO Queue ({queueSnapshot.length})
              </span>
              <span className="text-[11px] text-muted-foreground">
                Strictly 1 active subscriber spotlight at a time
              </span>
            </div>
            {queueSnapshot.length === 0 ? (
              <p className="text-muted-foreground">
                Slot is currently open — approved promotions activate immediately.
              </p>
            ) : (
              <div className="space-y-1">
                {queueSnapshot.slice(0, 5).map((slot, idx) => (
                  <div
                    key={slot.id}
                    className="flex flex-wrap items-center justify-between gap-2 bg-background/70 rounded px-2.5 py-1.5 border border-border/60"
                  >
                    <span className="font-medium">
                      {slot.status === "active"
                        ? "LIVE NOW"
                        : `Queue #${slot.queue_position ?? idx + 1}`}{" "}
                      · {slot.duration_hours}h spotlight
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      {slot.status === "active" && slot.scheduled_end_at
                        ? formatVerificationRemainingLabel(slot.scheduled_end_at)
                        : slot.scheduled_start_at
                          ? `Est. start: ${new Date(slot.scheduled_start_at).toLocaleString()}`
                          : "Scheduled"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Latest user promo history summary */}
          {(latestPromotion || latestLogoLegacy) && (
            <div className="rounded-lg border border-border/80 bg-card p-3 text-xs space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">
                  Your Latest Promotion: &ldquo;{latestPromotion?.title || latestLogoLegacy?.title}&rdquo;
                </span>
                <Badge variant="outline" className="capitalize text-[10px]">
                  {latestPromotion?.status || latestLogoLegacy?.status}
                </Badge>
              </div>
              {latestPromotion?.queue_position && latestPromotion.status === "scheduled" && (
                <p className="text-muted-foreground">
                  Queued at position #{latestPromotion.queue_position}
                  {latestPromotion.scheduled_start_at
                    ? ` · Estimated live start: ${new Date(latestPromotion.scheduled_start_at).toLocaleString()}`
                    : ""}
                </p>
              )}
              {(latestPromotion?.rejection_reason || latestLogoLegacy?.rejection_reason) && (
                <p className="text-destructive">
                  Rejection Reason: {latestPromotion?.rejection_reason || latestLogoLegacy?.rejection_reason}
                </p>
              )}
            </div>
          )}

          {effective?.isActive || effective?.isPermanentAdmin ? (
            privileges?.canRequestLogoStatus ? (
              <form onSubmit={handleSubmitLogoStatus} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="logo-status-title">Promotion Headline</Label>
                  <Input
                    id="logo-status-title"
                    value={logoTitle}
                    onChange={(e) => setLogoTitle(e.target.value)}
                    placeholder="e.g., New Novel Release Live Now!"
                    maxLength={100}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="logo-status-link">Optional Book / Channel Link</Label>
                  <Input
                    id="logo-status-link"
                    value={logoLinkUrl}
                    onChange={(e) => setLogoLinkUrl(e.target.value)}
                    placeholder="https://..."
                  />
                </div>
                <div className="sm:col-span-2 space-y-1.5">
                  <Label htmlFor="logo-status-msg">Status Message (Shown on App Logo Story)</Label>
                  <Textarea
                    id="logo-status-msg"
                    value={logoMessage}
                    onChange={(e) => setLogoMessage(e.target.value)}
                    placeholder="Write your announcement or featured release highlight..."
                    rows={2}
                    maxLength={320}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="logo-status-media">Optional Image / Poster URL</Label>
                  <Input
                    id="logo-status-media"
                    value={logoMediaUrl}
                    onChange={(e) => setLogoMediaUrl(e.target.value)}
                    placeholder="https://... (leave blank for gradient text status)"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Card Gradient Style</Label>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {STATUS_BG_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setLogoBg(preset.value)}
                        className={cn(
                          "px-3 py-1.5 rounded-md text-xs font-medium text-white border-2 transition-all",
                          logoBg === preset.value ? "border-foreground scale-105" : "border-transparent opacity-85",
                        )}
                        style={{ background: preset.value }}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <Button
                    type="submit"
                    disabled={submitLogoStatusRequest.isPending}
                    className="w-full sm:w-auto whitespace-normal h-auto min-h-10 py-2.5 text-center leading-snug"
                  >
                    {submitLogoStatusRequest.isPending ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin shrink-0" />
                        Submitting Promotion...
                      </>
                    ) : effective?.isPermanentAdmin ? (
                      `Publish ${privileges.logoStatusHours}-Hour App Logo Status`
                    ) : (
                      `Submit ${privileges.logoStatusHours}-Hour App Logo Promotion (1x / Month)`
                    )}
                  </Button>
                </div>
              </form>
            ) : (
              <p className="text-xs text-muted-foreground">
                Your 1 monthly App Logo Promotion for this active cycle has already been used or queued. Quota resets automatically upon your next monthly renewal.
              </p>
            )
          ) : (
            <p className="text-xs text-muted-foreground">
              Subscribe to Blue Tick (₹1/mo · 6h spotlight) or Golden Tick (₹2/mo · 12h spotlight) in Checkout below to unlock App Logo Status promotions.
            </p>
          )}
        </div>
      </SettingsAccordionSection>

      {/* Sub-Accordion 4: Subscribe / Upgrade / Renew & Payment Checkout (Starts CLOSED) */}
      <SettingsAccordionSection
        testId="verif-sub-checkout"
        title={isRenewalFlow ? "Upgrade or Renew Monthly Verification" : "Subscribe & Payment Checkout"}
        subtitle="Select Blue (₹1) or Golden (₹2), accept guidelines, and pay via Razorpay or Bank Transfer"
        statusLabel={`${activePlan.priceLabel}`}
        isOpen={openSubSection === "checkout"}
        onToggle={() => toggleSubSection("checkout")}
        icon={<CreditCard className="w-4 h-4 text-primary" />}
      >
        <div className="space-y-5 pt-2">
          {effective?.isPermanentAdmin ? (
            <p className="text-xs text-muted-foreground">
              Your channel holds the permanent App Admin Golden Tick at zero cost and zero expiration.
            </p>
          ) : hasPendingPurchase ? (
            <p className="text-xs text-muted-foreground">
              A payment verification request is already pending Admin review. You can submit a new order once the current review completes.
            </p>
          ) : (
            <>
              {/* Step 1: Plan Selector */}
              <div className="space-y-2.5">
                <Label className="text-sm font-semibold">
                  Step 1 · Select Monthly Verification Tick Plan
                </Label>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {(["blue", "gold"] as const).map((tierKey) => {
                    const plan = VERIFICATION_PLANS[tierKey];
                    const isSelected = selectedTier === tierKey;
                    return (
                      <button
                        key={tierKey}
                        type="button"
                        onClick={() => setSelectedTier(tierKey)}
                        data-testid={`select-tick-plan-${tierKey}`}
                        aria-pressed={isSelected}
                        className={cn(
                          "text-left rounded-xl border-2 p-4 transition-all space-y-2.5",
                          isSelected
                            ? tierKey === "gold"
                              ? "border-amber-500 bg-amber-500/10 shadow-sm"
                              : "border-sky-500 bg-sky-500/10 shadow-sm"
                            : "border-border hover:border-muted-foreground/50 bg-card",
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <VerificationBadge tier={tierKey} size="md" />
                            <span className="font-semibold text-sm">{plan.name}</span>
                          </div>
                          <span className="text-sm font-bold whitespace-nowrap">{plan.priceLabel}</span>
                        </div>
                        <p className="text-xs text-muted-foreground">{plan.shortDescription}</p>
                        <ul className="space-y-1 pt-1">
                          {plan.perks.map((perk) => (
                            <li key={perk} className="text-xs flex items-start gap-1.5 text-foreground/90">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                              <span>{perk}</span>
                            </li>
                          ))}
                        </ul>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 2: Mandatory Unchecked Checkboxes */}
              <div className="rounded-xl border border-border bg-muted/25 p-4 space-y-3">
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-primary" />
                  Step 2 · Verification Guidelines &amp; Terms Conditions
                </h3>
                <div className="space-y-2.5 pt-1">
                  <label
                    htmlFor="tick-guidelines-check"
                    className="flex items-start gap-2.5 text-xs sm:text-sm cursor-pointer select-none"
                  >
                    <Checkbox
                      id="tick-guidelines-check"
                      checked={guidelinesAccepted}
                      onCheckedChange={(v) => setGuidelinesAccepted(v === true)}
                      data-testid="tick-guidelines-checkbox"
                      className="mt-0.5"
                    />
                    <span>
                      I accept the Verification Guidelines (tick auto-removes after 1 calendar month; strictly 1x{" "}
                      {activePlan.logoStatusDurationHours}-hour App Logo promo deducted only when activated live).
                    </span>
                  </label>

                  <label
                    htmlFor="tick-terms-check"
                    className="flex items-start gap-2.5 text-xs sm:text-sm cursor-pointer select-none"
                  >
                    <Checkbox
                      id="tick-terms-check"
                      checked={termsAccepted}
                      onCheckedChange={(v) => setTermsAccepted(v === true)}
                      data-testid="tick-terms-checkbox"
                      className="mt-0.5"
                    />
                    <span>
                      I accept Terms &amp; Conditions ({VERIFICATION_TERMS_VERSION}) and confirm payment details are authentic (target 10–15 min Admin review).
                    </span>
                  </label>
                </div>
              </div>

              {/* Step 3: Payment Method Selector (Razorpay Checkout + Manual Bank Transfer) */}
              <div className="rounded-xl border border-border bg-card p-4 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold flex items-center gap-2">
                    <Wallet className="w-4 h-4 text-primary" />
                    Step 3 · Complete Payment ({activePlan.priceLabel})
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={paymentTab === "razorpay" ? "default" : "outline"}
                      onClick={() => setPaymentTab("razorpay")}
                      data-testid="payment-tab-razorpay"
                      className="h-8 text-xs gap-1.5"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      Razorpay Checkout
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={paymentTab === "bank_transfer" ? "default" : "outline"}
                      onClick={() => setPaymentTab("bank_transfer")}
                      data-testid="payment-tab-bank"
                      className="h-8 text-xs gap-1.5"
                    >
                      <Building2 className="w-3.5 h-3.5" />
                      Manual Bank Transfer
                    </Button>
                  </div>
                </div>

                {paymentTab === "razorpay" ? (
                  <div className="space-y-3 rounded-lg border border-border/80 bg-muted/20 p-4">
                    {!gatewayAvailability.razorpay ? (
                      <div className="space-y-2 text-xs">
                        <p className="font-semibold text-amber-700 dark:text-amber-300">
                          Razorpay Live Keys Not Provisioned Yet
                        </p>
                        <p className="text-muted-foreground">
                          Server Razorpay credentials (<code className="font-mono">RAZORPAY_KEY_ID</code> /{" "}
                          <code className="font-mono">RAZORPAY_KEY_SECRET</code>) are not active in this environment. Switch to{" "}
                          <button
                            type="button"
                            onClick={() => setPaymentTab("bank_transfer")}
                            className="underline font-semibold text-primary"
                          >
                            Manual Bank Transfer
                          </button>{" "}
                          to pay directly via IMPS/NEFT/RTGS/UPI with UTR reference.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <p className="text-xs text-muted-foreground">
                          Pay <strong>₹{activePlan.priceInr} INR</strong> securely via Razorpay UPI, Netbanking, or Card. Amount is locked server-side and verified via HMAC signature + webhook.
                        </p>
                        <div className="space-y-1.5">
                          <Label htmlFor="rzp-payer-email" className="text-xs">
                            Receipt &amp; Approval Email
                          </Label>
                          <Input
                            id="rzp-payer-email"
                            type="email"
                            value={payerEmail}
                            onChange={(e) => setPayerEmail(e.target.value)}
                            placeholder="you@example.com"
                          />
                        </div>
                        <Button
                          type="button"
                          onClick={() => void handleRazorpayCheckout()}
                          disabled={
                            razorpayBusy ||
                            createRazorpayOrder.isPending ||
                            !guidelinesAccepted ||
                            !termsAccepted
                          }
                          data-testid="razorpay-checkout-btn"
                          className="gap-2 w-full sm:w-auto"
                        >
                          {razorpayBusy || createRazorpayOrder.isPending ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" />
                              Opening Checkout...
                            </>
                          ) : (
                            <>
                              <CreditCard className="w-4 h-4" />
                              Pay ₹{activePlan.priceInr} with Razorpay
                            </>
                          )}
                        </Button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    {bankConfigured && bankSettings ? (
                      <div className="rounded-lg border border-primary/25 bg-primary/5 p-3.5 space-y-2 text-xs">
                        <p className="font-semibold text-foreground">
                          Transfer exactly ₹{activePlan.priceInr} to App Admin Official Bank Account:
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div className="flex items-center justify-between gap-2 bg-background/80 rounded px-2.5 py-1.5 border border-border/60">
                            <div>
                              <span className="text-muted-foreground block text-[11px]">Account Holder</span>
                              <span className="font-semibold">{bankSettings.account_holder_name}</span>
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              onClick={() => void handleCopyText("Account Holder", bankSettings.account_holder_name)}
                              aria-label="Copy Account Holder"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                          <div className="flex items-center justify-between gap-2 bg-background/80 rounded px-2.5 py-1.5 border border-border/60">
                            <div>
                              <span className="text-muted-foreground block text-[11px]">Account Number</span>
                              <span className="font-mono font-semibold">{bankSettings.account_number}</span>
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              onClick={() => void handleCopyText("Account Number", bankSettings.account_number)}
                              aria-label="Copy Account Number"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                          <div className="flex items-center justify-between gap-2 bg-background/80 rounded px-2.5 py-1.5 border border-border/60">
                            <div>
                              <span className="text-muted-foreground block text-[11px]">IFSC Code</span>
                              <span className="font-mono font-semibold">{bankSettings.ifsc_code}</span>
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              onClick={() => void handleCopyText("IFSC Code", bankSettings.ifsc_code)}
                              aria-label="Copy IFSC Code"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                          <div className="flex items-center justify-between gap-2 bg-background/80 rounded px-2.5 py-1.5 border border-border/60">
                            <div>
                              <span className="text-muted-foreground block text-[11px]">Bank &amp; Branch</span>
                              <span className="font-semibold">
                                {bankSettings.bank_name}
                                {bankSettings.branch_name ? ` · ${bankSettings.branch_name}` : ""}
                              </span>
                            </div>
                          </div>
                        </div>
                        {bankSettings.upi_id && (
                          <p className="text-[11px] text-muted-foreground">
                            Optional UPI ID:{" "}
                            <span className="font-mono font-medium text-foreground">{bankSettings.upi_id}</span>
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
                        App Admin bank account details have not been configured yet.
                      </div>
                    )}

                    {/* Quick-fill saved bank profiles */}
                    {savedProfiles.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-muted-foreground">Saved accounts:</span>
                        {savedProfiles.map((prof) => (
                          <Button
                            key={prof.accountNumber}
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 text-xs"
                            onClick={() => handleApplySavedProfile(prof.accountNumber)}
                          >
                            {prof.bankName} · {maskAccountNumber(prof.accountNumber)}
                          </Button>
                        ))}
                      </div>
                    )}

                    <form onSubmit={handleSubmitBankPayment} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="payer-account-number">Your Bank Account Number</Label>
                        <Input
                          id="payer-account-number"
                          inputMode="numeric"
                          value={payerAccountNumber}
                          onChange={(e) => handleAccountNumberChange(e.target.value)}
                          placeholder="Enter 9–18 digit account number"
                          data-testid="payer-account-number-input"
                          required
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="payer-ifsc-code" className="flex items-center justify-between">
                          <span>IFSC Code</span>
                          {ifscLookupBusy && <Loader2 className="w-3 h-3 animate-spin text-primary" />}
                        </Label>
                        <Input
                          id="payer-ifsc-code"
                          value={payerIfscCode}
                          onChange={(e) => handleIfscChange(e.target.value)}
                          placeholder="e.g. HDFC0001234"
                          maxLength={11}
                          className="uppercase font-mono"
                          data-testid="payer-ifsc-input"
                          required
                        />
                      </div>

                      {autoDetectedHint && (
                        <div
                          className="sm:col-span-2 text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-md px-3 py-1.5 flex items-center gap-2"
                          data-testid="bank-autodetect-banner"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{autoDetectedHint}</span>
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <Label htmlFor="payer-account-name">Account Holder Name</Label>
                        <Input
                          id="payer-account-name"
                          value={payerAccountName}
                          onChange={(e) => setPayerAccountName(e.target.value)}
                          placeholder="Name on your bank account"
                          data-testid="payer-account-name-input"
                          required
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="payer-bank-name">Bank Name</Label>
                        <Input
                          id="payer-bank-name"
                          value={payerBankName}
                          onChange={(e) => setPayerBankName(e.target.value)}
                          placeholder="Auto-fills from Account / IFSC"
                          data-testid="payer-bank-name-input"
                          required
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="payer-branch-name">Branch Name</Label>
                        <Input
                          id="payer-branch-name"
                          value={payerBranchName}
                          onChange={(e) => setPayerBranchName(e.target.value)}
                          placeholder="Auto-fills from IFSC"
                          data-testid="payer-branch-name-input"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="payer-utr-ref">Transaction UTR / Reference ID</Label>
                        <Input
                          id="payer-utr-ref"
                          value={utrReference}
                          onChange={(e) => setUtrReference(e.target.value.toUpperCase())}
                          placeholder="IMPS / NEFT / UPI Ref No."
                          className="uppercase font-mono"
                          data-testid="payer-utr-input"
                          required
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="payer-transfer-date">Transfer Date</Label>
                        <Input
                          id="payer-transfer-date"
                          type="date"
                          value={transferDate}
                          onChange={(e) => setTransferDate(e.target.value)}
                          required
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="payer-proof-ref">Optional Proof / Note</Label>
                        <Input
                          id="payer-proof-ref"
                          value={proofReference}
                          onChange={(e) => setProofReference(e.target.value)}
                          placeholder="Receipt URL or transfer note (never enter PIN/OTP)"
                          maxLength={180}
                        />
                      </div>

                      <div className="sm:col-span-2 space-y-1.5">
                        <Label htmlFor="payer-email">Email for Receipt, Activation &amp; Rejection Updates</Label>
                        <Input
                          id="payer-email"
                          type="email"
                          value={payerEmail}
                          onChange={(e) => setPayerEmail(e.target.value)}
                          placeholder="you@example.com"
                        />
                      </div>

                      <div className="sm:col-span-2 pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <p className="text-xs text-muted-foreground">
                          Selected: <strong className="text-foreground">{activePlan.name}</strong> ({activePlan.priceLabel})
                        </p>
                        <Button
                          type="submit"
                          disabled={
                            submitVerificationRequest.isPending ||
                            !guidelinesAccepted ||
                            !termsAccepted ||
                            !bankConfigured
                          }
                          data-testid="submit-verification-payment-btn"
                          className="gap-2 w-full sm:w-auto whitespace-normal h-auto min-h-10 py-2.5 text-center leading-snug"
                        >
                          {submitVerificationRequest.isPending ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                              Submitting Bank Transfer...
                            </>
                          ) : (
                            <>
                              <FileText className="w-4 h-4 shrink-0" />
                              Submit ₹{activePlan.priceInr} Bank Transfer for Verification
                            </>
                          )}
                        </Button>
                      </div>
                    </form>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </SettingsAccordionSection>

      {/* Receipt Inspection Modal */}
      <AlertDialog open={Boolean(receiptTarget)} onOpenChange={(o) => !o && setReceiptTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <Receipt className="w-4 h-4 text-primary" />
              Payment Receipt {receiptTarget?.receipt_number ? `#${receiptTarget.receipt_number}` : ""}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Authoritative payment &amp; verification summary stored by Sha-Verse.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {receiptTarget && (() => {
            const receiptRefund = refundByPurchaseId.get(receiptTarget.id);
            const receiptRefundRef = receiptRefund?.bank_refund_utr || receiptRefund?.provider_refund_id || null;
            return (
              <div className="space-y-2 text-xs rounded-lg border border-border bg-muted/30 p-3">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Plan</span>
                  <span className="font-semibold">
                    {receiptTarget.plan_slug === "gold" ? "Golden Tick (12h)" : "Blue Tick (6h)"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Amount</span>
                  <span className="font-semibold">₹{receiptTarget.amount_inr} INR</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Payment Method</span>
                  <span className="capitalize">{receiptTarget.payment_method.replace("_", " ")}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Payment Status</span>
                  <span className="capitalize">{receiptTarget.payment_status.replace("_", " ")}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Approval Status</span>
                  <span className="capitalize">{receiptTarget.approval_status}</span>
                </div>
                {(receiptTarget.utr_reference || receiptTarget.provider_payment_id) && (
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Reference ID</span>
                    <span className="font-mono break-all text-right">
                      {receiptTarget.utr_reference || receiptTarget.provider_payment_id}
                    </span>
                  </div>
                )}
                {receiptTarget.payer_account_number_masked && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Payer Account</span>
                    <span className="font-mono">
                      {receiptTarget.payer_account_number_masked} ({receiptTarget.payer_ifsc_code})
                    </span>
                  </div>
                )}
                {receiptRefund && (
                  <>
                    <div className="flex justify-between border-t border-border/60 pt-2">
                      <span className="text-muted-foreground">Refund Payout Status</span>
                      <span
                        className={cn(
                          "font-semibold",
                          receiptRefund.status === "processed" && receiptRefundRef
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-amber-600 dark:text-amber-400",
                        )}
                      >
                        {receiptRefund.status === "processed" && receiptRefundRef
                          ? "Refund Sent"
                          : "Awaiting Bank Transfer"}
                      </span>
                    </div>
                    {receiptRefundRef && (
                      <div className="flex justify-between gap-2">
                        <span className="text-muted-foreground">Refund UTR / Payout ID</span>
                        <span className="font-mono break-all text-right">{receiptRefundRef}</span>
                      </div>
                    )}
                  </>
                )}
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Submitted</span>
                  <span>{new Date(receiptTarget.created_at).toLocaleString()}</span>
                </div>
              </div>
            );
          })()}
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setReceiptTarget(null)}>Close</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Cancel Subscription Auto-Renew Modal */}
      <AlertDialog open={cancelConfirmOpen} onOpenChange={setCancelConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel Subscription Renewal?</AlertDialogTitle>
            <AlertDialogDescription>
              Your Verified Tick will stay active until the end of your current paid 1-calendar-month cycle and then expire automatically.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="cancel-sub-reason" className="text-xs">
              Optional feedback
            </Label>
            <Input
              id="cancel-sub-reason"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Optional reason..."
              maxLength={200}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelSubscription.isPending}>Keep Active</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmCancelRenewal}
              disabled={cancelSubscription.isPending}
            >
              {cancelSubscription.isPending ? "Updating..." : "Confirm Cancel Renewal"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
