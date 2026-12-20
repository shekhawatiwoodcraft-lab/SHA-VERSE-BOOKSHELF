import { useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BadgeCheck,
  Building2,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  History,
  IndianRupee,
  Loader2,
  Mail,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import {
  lookupIfscDetails,
  useAdminVerificationConsole,
  type AdminProfileStatusRow,
  type LogoStatusRequestRecord,
  type VerificationPromotionRecord,
  type VerificationPurchaseRecord,
  type VerificationRefundRecord,
  type VerificationRequestRecord,
} from "@/hooks/useVerificationSystem";
import { VerificationBadge } from "@/components/verification/VerificationBadge";
import { APP_LOGO_EXCLUSIVE_NOTICE } from "@/modules/verification/lib/dailyStatusRules";
import {
  isPurchaseOverdueSla,
  validateAdminReviewDecision,
  validateBankAccountSettings,
  validateManualRefundUtr,
  validatePromotionAdminAction,
  validatePurchaseAdminAction,
} from "@/modules/verification/lib/verificationRules";
import {
  normalizeAccountNumber,
  normalizeIfscCode,
} from "@/modules/verification/lib/bankDetection";
import { cn } from "@/lib/utils";

type ActionReasonTarget =
  | { kind: "purchase_reject"; purchase: VerificationPurchaseRecord }
  | { kind: "purchase_refund"; purchase: VerificationPurchaseRecord }
  | { kind: "promo_reject"; promo: VerificationPromotionRecord }
  | { kind: "promo_cancel"; promo: VerificationPromotionRecord }
  | { kind: "legacy_verification"; req: VerificationRequestRecord }
  | { kind: "legacy_logo"; req: LogoStatusRequestRecord }
  | { kind: "status_moderate"; statusRow: AdminProfileStatusRow };

type FilterTab = "pending" | "overdue" | "approved" | "rejected" | "all";

export function AdminVerificationPanel() {
  const { toast } = useToast();
  const {
    overview,
    isLoading,
    saveBankSettings,
    adminPurchaseAction,
    settleManualRefund,
    adminPromotionAction,
    moderateProfileStatus,
    runSchedulerTick,
    reviewVerificationRequest,
    reviewLogoStatusRequest,
  } = useAdminVerificationConsole();

  // Official Receiving Bank Account Settings state
  const [accountHolderName, setAccountHolderName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [ifscCode, setIfscCode] = useState("");
  const [bankName, setBankName] = useState("");
  const [branchName, setBranchName] = useState("");
  const [upiId, setUpiId] = useState("");
  const [instructions, setInstructions] = useState("");
  const [ifscBusy, setIfscBusy] = useState(false);

  const [statusFilter, setStatusFilter] = useState<FilterTab>("pending");
  const [reasonTarget, setReasonTarget] = useState<ActionReasonTarget | null>(null);
  const [reasonInput, setReasonInput] = useState("");
  const [refundUtrInput, setRefundUtrInput] = useState("");
  const [inspectedPurchase, setInspectedPurchase] = useState<VerificationPurchaseRecord | null>(null);
  const [settleTarget, setSettleTarget] = useState<VerificationRefundRecord | null>(null);
  const [settleUtrInput, setSettleUtrInput] = useState("");

  const copyField = async (label: string, value?: string | null) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: `${label} Copied`, description: value });
    } catch {
      toast({ title: "Copy Manually", description: value });
    }
  };

  useEffect(() => {
    const s = overview?.bankSettings;
    if (!s) return;
    setAccountHolderName((prev) => prev || s.account_holder_name || "");
    setAccountNumber((prev) => prev || s.account_number || "");
    setIfscCode((prev) => prev || s.ifsc_code || "");
    setBankName((prev) => prev || s.bank_name || "");
    setBranchName((prev) => prev || s.branch_name || "");
    setUpiId((prev) => prev || s.upi_id || "");
    setInstructions((prev) => prev || s.instructions || "");
  }, [overview?.bankSettings]);

  const handleAdminIfscChange = (raw: string) => {
    const clean = normalizeIfscCode(raw);
    setIfscCode(clean);
    if (clean.length === 4 || /^[A-Z]{4}0[A-Z0-9]{6}$/.test(clean)) {
      if (/^[A-Z]{4}0[A-Z0-9]{6}$/.test(clean)) setIfscBusy(true);
      void lookupIfscDetails(clean)
        .then((res) => {
          if (res?.bankName) setBankName(res.bankName);
          if (res?.branchName) setBranchName(res.branchName);
        })
        .finally(() => setIfscBusy(false));
    }
  };

  const handleSaveBankSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateBankAccountSettings({
      accountHolderName,
      accountNumber,
      ifscCode,
      bankName,
      branchName,
      upiId,
      instructions,
    });
    if (!check.ok) {
      toast({
        title: "Invalid Bank Account Details",
        description: check.error,
        variant: "destructive",
      });
      return;
    }

    try {
      await saveBankSettings.mutateAsync({
        accountHolderName,
        accountNumber,
        ifscCode,
        bankName,
        branchName,
        upiId,
        instructions,
      });
      toast({
        title: "Receiving Bank Account Saved",
        description: "Users purchasing Blue (₹750/mo) or Golden (₹950/mo) ticks now see these details live.",
      });
    } catch (err) {
      toast({
        title: "Save Failed",
        description: err instanceof Error ? err.message : "Could not save bank settings.",
        variant: "destructive",
      });
    }
  };

  const handlePurchaseQuickAction = async (
    purchase: VerificationPurchaseRecord,
    action: "verify_payment" | "approve",
  ) => {
    try {
      await adminPurchaseAction.mutateAsync({
        purchaseId: purchase.id,
        action,
      });
      toast({
        title: action === "verify_payment" ? "Bank Transfer Marked Paid" : "Verified Tick Activated Live",
        description:
          action === "verify_payment"
            ? "Payment recorded as verified. Click Approve & Activate to issue the channel badge."
            : `${purchase.channel_name || purchase.payer_account_holder_name || "Channel"} now displays the ${
                purchase.plan_slug === "gold" ? "Golden" : "Blue"
              } Verified Tick.`,
      });
    } catch (err) {
      toast({
        title: "Action Failed",
        description: err instanceof Error ? err.message : "Could not update purchase.",
        variant: "destructive",
      });
    }
  };

  const handlePromotionQuickAction = async (
    promo: VerificationPromotionRecord,
    action: "approve" | "reorder",
    newPosition?: number,
  ) => {
    try {
      await adminPromotionAction.mutateAsync({
        promotionId: promo.id,
        action,
        newPosition,
      });
      toast({
        title: action === "approve" ? "Promotion Approved" : "Queue Order Updated",
        description:
          action === "approve"
            ? `"${promo.title}" activated or scheduled cleanly in the App Logo FIFO queue.`
            : `Moved "${promo.title}" to queue position #${newPosition}.`,
      });
    } catch (err) {
      toast({
        title: "Promotion Action Failed",
        description: err instanceof Error ? err.message : "Could not update App Logo promotion.",
        variant: "destructive",
      });
    }
  };

  const handleConfirmReasonAction = async (e: React.MouseEvent) => {
    e.preventDefault();
    if (!reasonTarget) return;

    try {
      if (reasonTarget.kind === "purchase_reject" || reasonTarget.kind === "purchase_refund") {
        const action = reasonTarget.kind === "purchase_reject" ? "reject" : "refund";
        const check = validatePurchaseAdminAction({
          action,
          reason: reasonInput,
          refundUtr: action === "refund" ? refundUtrInput : undefined,
        });
        if (!check.ok || !check.data) {
          toast({ title: "Validation Required", description: check.error, variant: "destructive" });
          return;
        }
        const actionResult = await adminPurchaseAction.mutateAsync({
          purchaseId: reasonTarget.purchase.id,
          action,
          reason: check.data.reason ?? undefined,
          refundUtr: action === "refund" ? (check.data.refundUtr ?? undefined) : undefined,
        });

        if (action === "reject") {
          toast({
            title: "Purchase Rejected & Emailed",
            description: "Rejection reason recorded and queued directly to user's email.",
          });
        } else {
          const mode = actionResult?.payoutMode;
          if (mode === "razorpay_instant") {
            toast({
              title: "Instant Gateway Refund Sent",
              description: `Razorpay instant refund of ₹${reasonTarget.purchase.amount_inr} sent back to payer's original UPI/card/bank source.`,
            });
          } else if (mode === "razorpayx_imps") {
            toast({
              title: "Instant IMPS Bank Payout Sent",
              description: `RazorpayX IMPS transferred ₹${reasonTarget.purchase.amount_inr} straight back to the payer's bank account.`,
            });
          } else if (mode === "manual_bank") {
            toast({
              title: "Bank Refund UTR Recorded",
              description: `Refund UTR ${check.data.refundUtr} recorded, subscription cancelled, and confirmation emailed to the user.`,
            });
          } else {
            toast({
              title: "Saved as Pending Bank Transfer",
              description: `Subscription revoked, and ₹${reasonTarget.purchase.amount_inr} refund was saved under Pending Bank Refunds (no false transfer sent). Transfer to payer's A/C and submit UTR to settle.`,
            });
          }
        }
      } else if (reasonTarget.kind === "promo_reject" || reasonTarget.kind === "promo_cancel") {
        const action = reasonTarget.kind === "promo_reject" ? "reject" : "cancel";
        const check = validatePromotionAdminAction({ action, reason: reasonInput });
        if (!check.ok || !check.data) {
          toast({ title: "Reason Required", description: check.error, variant: "destructive" });
          return;
        }
        await adminPromotionAction.mutateAsync({
          promotionId: reasonTarget.promo.id,
          action,
          reason: check.data.reason ?? undefined,
        });
        toast({
          title: action === "reject" ? "Promotion Rejected" : "Promotion Cancelled",
          description:
            action === "reject"
              ? "Quota preserved (not deducted); user notified via email."
              : "Removed from live/queue slot cleanly.",
        });
      } else if (reasonTarget.kind === "status_moderate") {
        if (reasonInput.trim().length < 5) {
          toast({ title: "Reason Required", description: "Enter at least 5 characters.", variant: "destructive" });
          return;
        }
        await moderateProfileStatus.mutateAsync({
          statusId: reasonTarget.statusRow.id,
          reason: reasonInput.trim(),
        });
        toast({
          title: "User Status Removed",
          description: "The violating status has been moderated and logged in the audit trail.",
        });
      } else if (reasonTarget.kind === "legacy_verification") {
        const check = validateAdminReviewDecision({ decision: "reject", rejectionReason: reasonInput });
        if (!check.ok || !check.data) {
          toast({ title: "Valid Reason Required", description: check.error, variant: "destructive" });
          return;
        }
        await reviewVerificationRequest.mutateAsync({
          requestId: reasonTarget.req.id,
          decision: "reject",
          rejectionReason: check.data.rejectionReason ?? undefined,
        });
        toast({
          title: "Request Declined & Email Sent",
          description: "Your rejection reason has been recorded and emailed to the user.",
        });
      } else if (reasonTarget.kind === "legacy_logo") {
        const check = validateAdminReviewDecision({ decision: "reject", rejectionReason: reasonInput });
        if (!check.ok || !check.data) {
          toast({ title: "Valid Reason Required", description: check.error, variant: "destructive" });
          return;
        }
        await reviewLogoStatusRequest.mutateAsync({
          requestId: reasonTarget.req.id,
          decision: "reject",
          rejectionReason: check.data.rejectionReason ?? undefined,
        });
        toast({
          title: "Logo Status Declined & Email Sent",
          description: "Your rejection reason has been recorded and emailed to the user.",
        });
      }

      setReasonTarget(null);
      setReasonInput("");
      setRefundUtrInput("");
    } catch (err) {
      toast({
        title: "Action Failed",
        description: err instanceof Error ? err.message : "Could not complete admin action.",
        variant: "destructive",
      });
    }
  };

  const handleSettleRefund = async (useRazorpayX = false) => {
    if (!settleTarget) return;
    let cleanUtr: string | undefined;
    if (!useRazorpayX) {
      const check = validateManualRefundUtr(settleUtrInput);
      if (!check.ok || !check.data) {
        toast({
          title: "Valid Bank Refund UTR Required",
          description: check.error,
          variant: "destructive",
        });
        return;
      }
      cleanUtr = check.data;
    }

    try {
      const res = await settleManualRefund.mutateAsync({
        refundId: settleTarget.id,
        refundUtr: cleanUtr,
        useRazorpayX,
      });
      toast({
        title: res?.payoutMode === "razorpayx_imps" ? "Instant IMPS Payout Dispatched" : "Bank Refund Marked Sent",
        description:
          res?.payoutMode === "razorpayx_imps"
            ? `RazorpayX sent ₹${settleTarget.amount_inr} straight to the payer's bank account and emailed confirmation.`
            : `UTR ${cleanUtr} recorded on ₹${settleTarget.amount_inr} refund and confirmation emailed to user.`,
      });
      setSettleTarget(null);
      setSettleUtrInput("");
    } catch (err) {
      toast({
        title: "Refund Payout Failed",
        description: err instanceof Error ? err.message : "Could not settle bank refund.",
        variant: "destructive",
      });
    }
  };

  const handleRunScheduler = async () => {
    try {
      await runSchedulerTick.mutateAsync();
      toast({
        title: "Lifecycle & Queue Scheduler Synced",
        description: "Processed expirations, FIFO promotion queue transitions, and >15m overdue alerts.",
      });
    } catch (err) {
      toast({
        title: "Scheduler Error",
        description: err instanceof Error ? err.message : "Could not run scheduler tick.",
        variant: "destructive",
      });
    }
  };

  const allPurchases = overview?.purchases ?? [];
  const allPromotions = overview?.promotions ?? [];
  const kpis = overview?.kpis ?? null;
  const useV2Tables = !overview?.v2MigrationPending;

  const overduePurchases = allPurchases.filter(
    (p) =>
      p.is_overdue ||
      isPurchaseOverdueSla({
        createdAt: p.created_at,
        approvalStatus: p.approval_status,
        paymentStatus: p.payment_status,
      }),
  );

  const filteredPurchases = allPurchases.filter((p) => {
    if (statusFilter === "all") return true;
    if (statusFilter === "pending") {
      return p.approval_status === "pending" && p.payment_status !== "failed" && p.payment_status !== "cancelled";
    }
    if (statusFilter === "overdue") {
      return (
        p.is_overdue ||
        isPurchaseOverdueSla({
          createdAt: p.created_at,
          approvalStatus: p.approval_status,
          paymentStatus: p.payment_status,
        })
      );
    }
    if (statusFilter === "approved") return p.approval_status === "approved";
    return p.approval_status === "rejected" || p.payment_status === "refunded";
  });

  const filteredPromotions = allPromotions.filter((p) => {
    if (statusFilter === "all") return true;
    if (statusFilter === "pending" || statusFilter === "overdue") {
      return p.status === "pending" || p.status === "scheduled" || p.status === "active";
    }
    if (statusFilter === "approved") return p.status === "active" || p.status === "scheduled" || p.status === "expired";
    return p.status === "rejected" || p.status === "cancelled" || p.status === "failed";
  });

  const legacyVerificationRequests = (overview?.verificationRequests ?? []).filter((r) => {
    if (statusFilter === "all") return true;
    if (statusFilter === "pending" || statusFilter === "overdue") return r.status === "pending";
    if (statusFilter === "approved") return r.status === "approved" || r.status === "expired";
    return r.status === "rejected";
  });

  const legacyLogoRequests = (overview?.logoStatusRequests ?? []).filter((r) => {
    if (statusFilter === "all") return true;
    if (statusFilter === "pending" || statusFilter === "overdue") return r.status === "pending";
    if (statusFilter === "approved") return r.status === "live" || r.status === "approved" || r.status === "completed";
    return r.status === "rejected";
  });

  const pendingPurchaseCount = allPurchases.filter(
    (p) => p.approval_status === "pending" && p.payment_status !== "failed" && p.payment_status !== "cancelled",
  ).length;
  const pendingPromoCount = allPromotions.filter((p) => p.status === "pending").length;
  const scheduledPromos = allPromotions
    .filter((p) => p.status === "scheduled")
    .sort((a, b) => (a.queue_position ?? 999) - (b.queue_position ?? 999));

  const allRefunds = overview?.refunds ?? [];
  const pendingRefunds = allRefunds.filter(
    (r) =>
      r.status === "requested" ||
      (r.status === "processed" &&
        r.payment_method === "bank_transfer" &&
        !String(r.provider_refund_id || r.bank_refund_utr || "").trim()),
  );
  const completedRefunds = allRefunds.filter((r) => !pendingRefunds.includes(r));

  if (isLoading && !overview) {
    return (
      <Card className="p-8 flex items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading verification requests &amp; queue...
      </Card>
    );
  }

  return (
    <div className="space-y-6" data-testid="admin-verification-panel">
      {(overview?.migrationPending || overview?.v2MigrationPending) && (
        <Card className="p-4 border-amber-500/40 bg-amber-500/10 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="text-xs sm:text-sm space-y-1">
            <p className="font-semibold">Verification Tick v2 SQL Migrations Pending</p>
            <p className="text-muted-foreground">
              Run <code>20261218000000_verification_subscription_promo_complete.sql</code> and{" "}
              <code>20261218010000_verification_rpcs_and_emails.sql</code> in Supabase SQL Editor for Razorpay webhook tracking, FIFO promotion scheduling, KPI analytics, and refunds.
            </p>
          </div>
        </Card>
      )}

      {pendingRefunds.length > 0 && (
        <Card
          className="p-4 border-amber-500/60 bg-amber-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          data-testid="pending-bank-refunds-alert"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5 text-xs sm:text-sm">
              <p className="font-semibold text-amber-900 dark:text-amber-200">
                {pendingRefunds.length} Pending Bank Refund{pendingRefunds.length > 1 ? "s" : ""} (₹
                {pendingRefunds.reduce((sum, r) => sum + Number(r.amount_inr || 0), 0)}) — Action Required
              </p>
              <p className="text-xs text-muted-foreground">
                {overview?.payoutAvailability?.razorpayxImpsPayout
                  ? "Click Send Instant IMPS Payout in the Refunds & Bank Payout Ledger below to transfer money directly to the payer's bank account."
                  : "RazorpayX IMPS Payout is not configured yet, so bank transfers must be sent from your bank/UPI app and settled with the Bank Refund UTR in the Refunds Ledger below."}
              </p>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setSettleTarget(pendingRefunds[0])}
            className="shrink-0 gap-1.5 border-amber-600/40 text-amber-800 dark:text-amber-200"
          >
            <Send className="w-3.5 h-3.5" />
            Settle First Refund (₹{pendingRefunds[0].amount_inr})
          </Button>
        </Card>
      )}

      {/* 0. KPI Cards & Manual Scheduler Action */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold">Verification &amp; Subscription Management</h2>
            <VerificationBadge tier="gold" isPermanentAdmin size="md" showLabel />
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void handleRunScheduler()}
            disabled={runSchedulerTick.isPending}
            className="gap-1.5 h-8 text-xs"
            data-testid="admin-run-scheduler-btn"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", runSchedulerTick.isPending && "animate-spin")} />
            Run Daily Quota &amp; Expiry Tick
          </Button>
        </div>

        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>{APP_LOGO_EXCLUSIVE_NOTICE}</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <Card className="p-3.5">
            <Clock className="w-4 h-4 text-sky-500 mb-1" />
            <div className="text-xl font-bold">
              {kpis ? kpis.pending_verification : pendingPurchaseCount}
            </div>
            <div className="text-[11px] text-muted-foreground">Pending Approval</div>
          </Card>

          <Card
            className={cn(
              "p-3.5",
              (kpis?.overdue_sla_15m ?? overduePurchases.length) > 0 &&
                "border-destructive/50 bg-destructive/5",
            )}
          >
            <AlertTriangle
              className={cn(
                "w-4 h-4 mb-1",
                (kpis?.overdue_sla_15m ?? overduePurchases.length) > 0
                  ? "text-destructive"
                  : "text-muted-foreground",
              )}
            />
            <div className="text-xl font-bold">
              {kpis ? kpis.overdue_sla_15m : overduePurchases.length}
            </div>
            <div className="text-[11px] text-muted-foreground">Overdue (&gt;15m Target)</div>
          </Card>

          <Card className="p-3.5">
            <BadgeCheck className="w-4 h-4 text-primary mb-1" />
            <div className="text-xl font-bold">
              {kpis
                ? kpis.active_blue_subscriptions + kpis.active_gold_subscriptions
                : 0}
            </div>
            <div className="text-[11px] text-muted-foreground">
              Active Subs ({kpis?.active_blue_subscriptions ?? 0}B / {kpis?.active_gold_subscriptions ?? 0}G)
              {kpis?.expired_subscriptions ? ` · ${kpis.expired_subscriptions} exp` : ""}
            </div>
          </Card>

          <Card className="p-3.5">
            <Sparkles className="w-4 h-4 text-amber-500 mb-1" />
            <div className="text-xl font-bold">
              {kpis
                ? `${kpis.active_user_statuses ?? 0}/${kpis.expired_user_statuses ?? 0}`
                : `${(overview?.profileStatuses ?? []).filter((s) => s.status === "active").length}/0`}
            </div>
            <div className="text-[11px] text-muted-foreground">Active / Ended User Statuses</div>
          </Card>

          <Card className="p-3.5">
            <IndianRupee className="w-4 h-4 text-emerald-500 mb-1" />
            <div className="text-xl font-bold">
              ₹{kpis ? kpis.total_revenue_inr : 0}
            </div>
            <div className="text-[11px] text-muted-foreground">Approved Revenue</div>
          </Card>

          <Card className={cn("p-3.5", pendingRefunds.length > 0 && "border-amber-500/50 bg-amber-500/5")}>
            <RotateCcw className="w-4 h-4 text-muted-foreground mb-1" />
            <div className="text-xl font-bold">
              {kpis ? kpis.refunds_count : completedRefunds.length}
            </div>
            <div className="text-[11px] text-muted-foreground">
              Sent Refunds (₹{kpis?.refunds_inr ?? completedRefunds.reduce((s, r) => s + r.amount_inr, 0)})
              {pendingRefunds.length > 0 ? ` · ${pendingRefunds.length} pending` : ""}
            </div>
          </Card>
        </div>
      </section>

      {/* 1. App Admin Receiving Bank Account Setup */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Building2 className="w-4 h-4 text-primary" />
            Official App Admin Receiving Bank Account
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Users choosing Manual Bank Transfer inside Settings see these details for ₹750/mo (Blue Tick · 6h/day IST) and ₹950/mo (Golden Tick · 12h/day IST).
          </p>
        </div>

        <form onSubmit={handleSaveBankSettings} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div className="space-y-1">
            <Label htmlFor="admin-bank-holder" className="text-xs">Account Holder Name</Label>
            <Input
              id="admin-bank-holder"
              value={accountHolderName}
              onChange={(e) => setAccountHolderName(e.target.value)}
              placeholder="e.g. Sha-Verse Publications"
              required
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="admin-bank-acct" className="text-xs">Bank Account Number</Label>
            <Input
              id="admin-bank-acct"
              inputMode="numeric"
              value={accountNumber}
              onChange={(e) => setAccountNumber(normalizeAccountNumber(e.target.value))}
              placeholder="9–18 digits"
              required
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="admin-bank-ifsc" className="text-xs flex items-center justify-between">
              <span>IFSC Code</span>
              {ifscBusy && <Loader2 className="w-3 h-3 animate-spin" />}
            </Label>
            <Input
              id="admin-bank-ifsc"
              value={ifscCode}
              onChange={(e) => handleAdminIfscChange(e.target.value)}
              placeholder="SBIN0001234"
              maxLength={11}
              className="uppercase font-mono"
              required
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="admin-bank-name" className="text-xs">Bank Name</Label>
            <Input
              id="admin-bank-name"
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
              placeholder="Auto-fills from IFSC"
              required
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="admin-bank-branch" className="text-xs">Branch Name</Label>
            <Input
              id="admin-bank-branch"
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              placeholder="Branch"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="admin-bank-upi" className="text-xs">Optional UPI ID</Label>
            <Input
              id="admin-bank-upi"
              value={upiId}
              onChange={(e) => setUpiId(e.target.value)}
              placeholder="name@bank"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-3 space-y-1">
            <Label htmlFor="admin-bank-instructions" className="text-xs">Payment Instructions for Users</Label>
            <Input
              id="admin-bank-instructions"
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Transfer exact ₹750 or ₹950 and enter UTR reference..."
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <Button type="submit" disabled={saveBankSettings.isPending}>
              {saveBankSettings.isPending ? "Saving..." : "Save Official Bank Details"}
            </Button>
          </div>
        </form>
      </Card>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: "pending" as const, label: `Pending (${pendingPurchaseCount + pendingPromoCount})` },
            { id: "overdue" as const, label: `Overdue >15m (${overduePurchases.length})` },
            { id: "approved" as const, label: "Approved / Live" },
            { id: "rejected" as const, label: "Rejected / Refunded" },
            { id: "all" as const, label: "All History" },
          ].map((tab) => (
            <Button
              key={tab.id}
              type="button"
              size="sm"
              variant={statusFilter === tab.id ? "default" : "outline"}
              onClick={() => setStatusFilter(tab.id)}
              className="h-8 text-xs"
            >
              {tab.label}
            </Button>
          ))}
        </div>
      </div>

      {/* 2. Channel Subscription & Payment Verification Queue (v2 primary) */}
      {useV2Tables && (
        <section className="space-y-3">
          <h3 className="text-sm sm:text-base font-semibold flex items-center gap-2">
            <BadgeCheck className="w-4 h-4 text-sky-500" />
            Verification Subscription Purchases ({filteredPurchases.length})
          </h3>

          {filteredPurchases.length === 0 ? (
            <Card className="p-6 text-center text-xs sm:text-sm text-muted-foreground">
              No {statusFilter === "all" ? "" : statusFilter} subscription purchases in queue.
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredPurchases.map((p) => {
                const overdue =
                  p.is_overdue ||
                  isPurchaseOverdueSla({
                    createdAt: p.created_at,
                    approvalStatus: p.approval_status,
                    paymentStatus: p.payment_status,
                  });
                return (
                  <Card
                    key={p.id}
                    className={cn(
                      "p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4",
                      overdue && "border-destructive/50 bg-destructive/5",
                    )}
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <VerificationBadge tier={p.plan_slug} size="md" />
                        <span className="font-semibold text-sm">
                          {p.channel_name || p.payer_account_holder_name || "Creator Channel"}
                        </span>
                        <Badge variant="outline" className="text-xs font-mono">
                          ₹{p.amount_inr} · {p.plan_slug === "gold" ? "Golden 12h" : "Blue 6h"}
                        </Badge>
                        <Badge variant="outline" className="text-[11px] capitalize">
                          {p.payment_method.replace("_", " ")}: {p.payment_status.replace("_", " ")}
                        </Badge>
                        <Badge
                          variant={
                            p.approval_status === "approved"
                              ? "default"
                              : p.approval_status === "rejected"
                                ? "destructive"
                                : "secondary"
                          }
                          className="text-[11px] capitalize"
                        >
                          {p.approval_status}
                        </Badge>
                        {overdue && (
                          <Badge variant="destructive" className="text-[10px]">
                            OVERDUE &gt;15m
                          </Badge>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span>
                          <strong className="text-foreground">Holder / Payer:</strong>{" "}
                          {p.payer_account_name || p.payer_account_holder_name || p.user_display_name || "Online"}
                        </span>
                        {(p.payer_refund_account?.account_number || p.payer_account_number_masked || p.payer_account_last4) && (
                          <span className="font-mono">
                            <strong className="text-foreground font-sans">A/C:</strong>{" "}
                            {p.payer_refund_account?.account_number ||
                              p.payer_account_number_masked ||
                              `XXXX${p.payer_account_last4}`}
                          </span>
                        )}
                        {p.payer_ifsc_code && (
                          <span className="font-mono">
                            <strong className="text-foreground font-sans">IFSC:</strong>{" "}
                            {p.payer_ifsc_code} ({p.payer_bank_name})
                          </span>
                        )}
                        <span className="font-mono">
                          <strong className="text-foreground font-sans">Ref:</strong>{" "}
                          {p.utr_reference || p.provider_payment_id || p.provider_order_id || "—"}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                        {p.payer_email && (
                          <span className="inline-flex items-center gap-1">
                            <Mail className="w-3 h-3" /> {p.payer_email}
                          </span>
                        )}
                        {p.receipt_number && <span>Receipt #{p.receipt_number}</span>}
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" /> {new Date(p.created_at).toLocaleString()}
                        </span>
                      </div>

                      {p.rejection_reason && (
                        <p className="text-xs text-destructive pt-0.5">
                          Reason: {p.rejection_reason}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setInspectedPurchase(p)}
                        className="gap-1 h-8 text-xs"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Inspect
                      </Button>

                      {p.approval_status === "pending" &&
                        p.payment_method === "bank_transfer" &&
                        p.payment_status === "pending_verification" && (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={adminPurchaseAction.isPending}
                            onClick={() => void handlePurchaseQuickAction(p, "verify_payment")}
                            className="gap-1 h-8 text-xs"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            Verify Payment
                          </Button>
                        )}

                      {p.approval_status === "pending" && p.payment_status !== "failed" && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            disabled={adminPurchaseAction.isPending}
                            onClick={() => void handlePurchaseQuickAction(p, "approve")}
                            className="gap-1 h-8 text-xs"
                            data-testid={`approve-verif-${p.id}`}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Approve &amp; Activate
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            disabled={adminPurchaseAction.isPending}
                            onClick={() => {
                              setReasonTarget({ kind: "purchase_reject", purchase: p });
                              setReasonInput("");
                            }}
                            className="gap-1 h-8 text-xs"
                            data-testid={`reject-verif-${p.id}`}
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Reject + Email
                          </Button>
                        </>
                      )}

                      {(p.payment_status === "paid" || p.approval_status === "approved") &&
                        p.payment_status !== "refunded" && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={adminPurchaseAction.isPending}
                            onClick={() => {
                              setReasonTarget({ kind: "purchase_refund", purchase: p });
                              setReasonInput("");
                              setRefundUtrInput("");
                            }}
                            className="gap-1 h-8 text-xs text-amber-700 dark:text-amber-300"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Refund
                          </Button>
                        )}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Legacy Verification Payment Requests fallback when v2 tables are absent */}
      {!useV2Tables && (
        <section className="space-y-3">
          <h3 className="text-sm sm:text-base font-semibold flex items-center gap-2">
            <BadgeCheck className="w-4 h-4 text-sky-500" />
            Channel Tick Payment Requests ({legacyVerificationRequests.length})
          </h3>
          {legacyVerificationRequests.map((req) => (
            <Card key={req.id} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <VerificationBadge tier={req.requested_tier} size="md" />
                  <span className="font-semibold text-sm">{req.channel_name || req.payer_account_name}</span>
                  <Badge variant="outline">₹{req.amount_inr}</Badge>
                  <Badge className="capitalize">{req.status}</Badge>
                </div>
                <p className="text-xs text-muted-foreground font-mono">
                  {req.payer_account_name} · UTR: {req.utr_reference}
                </p>
              </div>
              {req.status === "pending" && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() =>
                      void reviewVerificationRequest.mutateAsync({ requestId: req.id, decision: "approve" })
                    }
                  >
                    Accept &amp; Activate Tick
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    onClick={() => {
                      setReasonTarget({ kind: "legacy_verification", req });
                      setReasonInput("");
                    }}
                  >
                    Decline + Email Reason
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </section>
      )}

      {/* 3. Active User Profile & Channel Statuses Moderation */}
      <section className="space-y-3" data-testid="admin-profile-statuses-section">
        <h3 className="text-sm sm:text-base font-semibold flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-sky-500" />
          User Profile &amp; Channel Statuses ({(overview?.profileStatuses ?? []).length})
        </h3>
        {(overview?.profileStatuses ?? []).length === 0 ? (
          <Card className="p-6 text-center text-xs sm:text-sm text-muted-foreground">
            No user or channel statuses posted yet.
          </Card>
        ) : (
          <div className="space-y-2.5">
            {(overview?.profileStatuses ?? []).slice(0, 30).map((st) => (
              <Card key={st.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <VerificationBadge
                      tier={st.plan_slug === "admin" ? "gold" : st.plan_slug}
                      isPermanentAdmin={st.plan_slug === "admin"}
                      size="sm"
                    />
                    <span className="font-semibold">{st.channel_name || st.user_display_name || "Creator"}</span>
                    <Badge variant="outline" className="capitalize text-[10px]">
                      {st.media_type}
                    </Badge>
                    <Badge
                      variant={st.status === "active" ? "default" : st.status === "moderated" ? "destructive" : "secondary"}
                      className="capitalize text-[10px]"
                    >
                      {st.status}
                    </Badge>
                    {(st.open_reports_count ?? 0) > 0 && (
                      <Badge variant="destructive" className="text-[10px]">
                        {st.open_reports_count} Report{(st.open_reports_count ?? 0) > 1 ? "s" : ""}
                      </Badge>
                    )}
                  </div>
                  <p className="text-foreground/90 break-words">
                    {st.text_content || st.caption || st.media_url || "Status media"}
                  </p>
                  {st.moderation_reason && (
                    <p className="text-destructive">Moderation Reason: {st.moderation_reason}</p>
                  )}
                </div>
                {st.status === "active" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    className="h-8 text-xs shrink-0 gap-1"
                    onClick={() => {
                      setReasonTarget({ kind: "status_moderate", statusRow: st });
                      setReasonInput("");
                    }}
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Remove &amp; Log
                  </Button>
                )}
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* 3A. Historical App Logo Status Archive (Locked: Official App Admin Only) */}
      <section className="space-y-3">
        <h3 className="text-sm sm:text-base font-semibold flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-amber-500" />
          App Logo Status (Official App Admin Only) · Legacy Queue ({useV2Tables ? filteredPromotions.length : legacyLogoRequests.length})
        </h3>

        {useV2Tables ? (
          filteredPromotions.length === 0 ? (
            <Card className="p-6 text-center text-xs sm:text-sm text-muted-foreground">
              No App Logo Status promotions matching filter.
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredPromotions.map((promo) => {
                const queueIdx = scheduledPromos.findIndex((s) => s.id === promo.id);
                return (
                  <Card key={promo.id} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <VerificationBadge tier={promo.plan_slug} size="sm" />
                        <span className="font-semibold text-sm">{promo.title}</span>
                        <Badge variant="outline" className="text-xs">
                          {promo.duration_hours}h App Logo
                        </Badge>
                        {promo.status === "scheduled" && promo.queue_position && (
                          <Badge variant="secondary" className="text-xs">
                            FIFO Queue #{promo.queue_position}
                          </Badge>
                        )}
                        <Badge
                          variant={
                            promo.status === "active"
                              ? "default"
                              : promo.status === "rejected" || promo.status === "cancelled"
                                ? "destructive"
                                : "secondary"
                          }
                          className="text-[11px] capitalize"
                        >
                          {promo.status}
                        </Badge>
                      </div>

                      <p className="text-xs text-muted-foreground">
                        Channel: <strong className="text-foreground">{promo.channel_name || "Verified Creator"}</strong> ·{" "}
                        {new Date(promo.created_at).toLocaleString()}
                        {promo.scheduled_start_at
                          ? ` · Scheduled: ${new Date(promo.scheduled_start_at).toLocaleString()}`
                          : ""}
                      </p>
                      {promo.text_content && <p className="text-xs text-foreground/90">{promo.text_content}</p>}
                      {promo.link_url && <p className="text-[11px] text-primary break-all">{promo.link_url}</p>}
                      {(promo.rejection_reason || promo.cancellation_reason) && (
                        <p className="text-xs text-destructive">
                          Reason: {promo.rejection_reason || promo.cancellation_reason}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {promo.status === "pending" && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            disabled={adminPromotionAction.isPending}
                            onClick={() => void handlePromotionQuickAction(promo, "approve")}
                            className="gap-1 h-8 text-xs"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Approve ({promo.duration_hours}h Live / Queue)
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            disabled={adminPromotionAction.isPending}
                            onClick={() => {
                              setReasonTarget({ kind: "promo_reject", promo });
                              setReasonInput("");
                            }}
                            className="gap-1 h-8 text-xs"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Reject + Email
                          </Button>
                        </>
                      )}

                      {promo.status === "scheduled" && queueIdx > 0 && (
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          className="h-8 w-8"
                          aria-label="Move promotion earlier in FIFO queue"
                          disabled={adminPromotionAction.isPending}
                          onClick={() =>
                            void handlePromotionQuickAction(
                              promo,
                              "reorder",
                              Math.max(1, (promo.queue_position ?? queueIdx + 1) - 1),
                            )
                          }
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </Button>
                      )}

                      {promo.status === "scheduled" && queueIdx >= 0 && queueIdx < scheduledPromos.length - 1 && (
                        <Button
                          type="button"
                          size="icon"
                          variant="outline"
                          className="h-8 w-8"
                          aria-label="Move promotion later in FIFO queue"
                          disabled={adminPromotionAction.isPending}
                          onClick={() =>
                            void handlePromotionQuickAction(
                              promo,
                              "reorder",
                              (promo.queue_position ?? queueIdx + 1) + 1,
                            )
                          }
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </Button>
                      )}

                      {(promo.status === "active" || promo.status === "scheduled") && (
                        <Button
                          type="button"
                          size="sm"
                          variant="destructive"
                          disabled={adminPromotionAction.isPending}
                          onClick={() => {
                            setReasonTarget({ kind: "promo_cancel", promo });
                            setReasonInput("");
                          }}
                          className="gap-1 h-8 text-xs"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Cancel Slot
                        </Button>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          )
        ) : (
          <div className="space-y-3">
            {legacyLogoRequests.map((req) => (
              <Card key={req.id} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <VerificationBadge tier={req.tier} size="sm" />
                    <span className="font-semibold text-sm">{req.title}</span>
                    <Badge className="capitalize">{req.status}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">{req.channel_name}</p>
                </div>
                {req.status === "pending" && (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() =>
                        void reviewLogoStatusRequest.mutateAsync({ requestId: req.id, decision: "approve" })
                      }
                    >
                      Accept ({req.duration_hours}h Live)
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => {
                        setReasonTarget({ kind: "legacy_logo", req });
                        setReasonInput("");
                      }}
                    >
                      Decline + Email Reason
                    </Button>
                  </div>
                )}
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* 3B. Refunds & Bank Payout Ledger */}
      {useV2Tables && allRefunds.length > 0 && (
        <section className="space-y-3" data-testid="admin-refunds-ledger">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm sm:text-base font-semibold flex items-center gap-2">
              <RotateCcw className="w-4 h-4 text-amber-500" />
              Refunds &amp; Bank Payout Ledger ({allRefunds.length})
            </h3>
            <span className="text-xs text-muted-foreground">
              {overview?.payoutAvailability?.razorpayxImpsPayout
                ? "RazorpayX Instant IMPS Active"
                : "Manual Bank Payout Mode (RazorpayX not configured)"}
            </span>
          </div>

          <div className="space-y-2.5">
            {allRefunds.map((rf) => {
              const needsTransfer =
                rf.status === "requested" ||
                (rf.status === "processed" &&
                  rf.payment_method === "bank_transfer" &&
                  !String(rf.provider_refund_id || rf.bank_refund_utr || "").trim());
              const refundRef = rf.provider_refund_id || rf.bank_refund_utr;
              return (
                <Card
                  key={rf.id}
                  className={cn(
                    "p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4",
                    needsTransfer && "border-amber-500/50 bg-amber-500/5",
                  )}
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm">
                        {rf.channel_name || rf.user_display_name || "Subscriber"}
                      </span>
                      <Badge variant="outline" className="font-mono text-xs">
                        ₹{rf.amount_inr} INR
                      </Badge>
                      <Badge variant="outline" className="text-[11px] capitalize">
                        {rf.payment_method.replace("_", " ")}
                      </Badge>
                      <Badge
                        variant={needsTransfer ? "secondary" : rf.status === "failed" ? "destructive" : "default"}
                        className={cn(
                          "text-[11px]",
                          needsTransfer && "bg-amber-500/20 text-amber-800 dark:text-amber-200 border-amber-500/40",
                        )}
                      >
                        {needsTransfer
                          ? "Awaiting Bank Transfer"
                          : rf.payout_mode === "razorpay_instant"
                            ? "Razorpay Instant Sent"
                            : rf.payout_mode === "razorpayx_imps"
                              ? "IMPS Payout Sent"
                              : "Bank Transfer Sent"}
                      </Badge>
                      {rf.receipt_number && (
                        <span className="text-[11px] font-mono text-muted-foreground">
                          Receipt #{rf.receipt_number}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span>
                        <strong className="text-foreground">Destination Bank:</strong>{" "}
                        {rf.payer_refund_account?.account_holder_name || "Payer"}{" "}
                        {rf.payer_refund_account?.account_number
                          ? `· ${rf.payer_refund_account.account_number}`
                          : rf.payer_account_last4
                            ? `· XXXX${rf.payer_account_last4} (older record)`
                            : ""}
                      </span>
                      {(rf.payer_refund_account?.ifsc_code || rf.payer_ifsc_code) && (
                        <span className="font-mono">
                          <strong className="text-foreground font-sans">IFSC:</strong>{" "}
                          {rf.payer_refund_account?.ifsc_code || rf.payer_ifsc_code}{" "}
                          {rf.payer_refund_account?.bank_name || rf.payer_bank_name
                            ? `(${rf.payer_refund_account?.bank_name || rf.payer_bank_name})`
                            : ""}
                        </span>
                      )}
                      <span className="font-mono">
                        <strong className="text-foreground font-sans">Refund Ref / UTR:</strong>{" "}
                        {refundRef || "Not transferred yet"}
                      </span>
                    </div>

                    <p className="text-xs text-muted-foreground">
                      <strong className="text-foreground">Reason:</strong> {rf.reason} ·{" "}
                      {new Date(rf.processed_at || rf.created_at).toLocaleString()}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {rf.payer_refund_account?.account_number && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs gap-1"
                        onClick={() =>
                          void copyField("Bank A/C", rf.payer_refund_account?.account_number)
                        }
                      >
                        <Copy className="w-3 h-3" />
                        Copy A/C
                      </Button>
                    )}
                    {needsTransfer && (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setSettleTarget(rf);
                          setSettleUtrInput("");
                        }}
                        className="h-8 text-xs gap-1.5"
                        data-testid={`settle-refund-${rf.id}`}
                      >
                        <Send className="w-3.5 h-3.5" />
                        Pay / Enter Refund UTR
                      </Button>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        </section>
      )}

      {/* 4. Verification Audit Logs */}
      {useV2Tables && (overview?.auditLogs?.length ?? 0) > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <History className="w-4 h-4 text-muted-foreground" />
            Verification Audit Logs ({overview?.auditLogs?.length ?? 0})
          </h3>
          <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
            {(overview?.auditLogs ?? []).slice(0, 30).map((log) => (
              <Card key={log.id} className="p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span>
                  <strong className="uppercase">{log.action}</strong> on{" "}
                  <span className="text-muted-foreground">{log.entity_type}</span>{" "}
                  {log.entity_id ? `(${log.entity_id.slice(0, 8)}...)` : ""}
                </span>
                <span className="text-muted-foreground">
                  {new Date(log.created_at).toLocaleString()}
                </span>
              </Card>
            ))}
          </div>
        </section>
      )}

      {/* Request Inspector Modal */}
      <AlertDialog
        open={Boolean(inspectedPurchase)}
        onOpenChange={(o) => !o && setInspectedPurchase(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Purchase Verification Inspector</AlertDialogTitle>
            <AlertDialogDescription>
              Full billing &amp; bank transfer record for audit verification.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {inspectedPurchase && (
            <div className="space-y-2 text-xs rounded-lg border border-border bg-muted/30 p-3">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Channel</span>
                <span className="font-semibold">{inspectedPurchase.channel_name || "—"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Plan &amp; Price</span>
                <span className="font-semibold">
                  {inspectedPurchase.plan_slug.toUpperCase()} · ₹{inspectedPurchase.amount_inr}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Payment Method</span>
                <span className="capitalize">{inspectedPurchase.payment_method.replace("_", " ")}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Account Holder</span>
                <span>
                  {inspectedPurchase.payer_refund_account?.account_holder_name ||
                    inspectedPurchase.payer_account_name ||
                    inspectedPurchase.payer_account_holder_name ||
                    "—"}
                </span>
              </div>
              <div className="flex justify-between items-center gap-2">
                <span className="text-muted-foreground">Account Number</span>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono">
                    {inspectedPurchase.payer_refund_account?.account_number ||
                      inspectedPurchase.payer_account_number_masked ||
                      (inspectedPurchase.payer_account_last4 ? `XXXX${inspectedPurchase.payer_account_last4}` : "—")}
                  </span>
                  {inspectedPurchase.payer_refund_account?.account_number && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-5 w-5"
                      onClick={() =>
                        void copyField("Account Number", inspectedPurchase.payer_refund_account?.account_number)
                      }
                    >
                      <Copy className="w-3 h-3" />
                    </Button>
                  )}
                </div>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">IFSC / Bank</span>
                <span>
                  {inspectedPurchase.payer_refund_account?.ifsc_code || inspectedPurchase.payer_ifsc_code || "—"} ·{" "}
                  {inspectedPurchase.payer_refund_account?.bank_name || inspectedPurchase.payer_bank_name || "—"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">UTR / Gateway ID</span>
                <span className="font-mono break-all text-right">
                  {inspectedPurchase.utr_reference || inspectedPurchase.provider_payment_id || "—"}
                </span>
              </div>
              {inspectedPurchase.transfer_date && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Transfer Date</span>
                  <span>{inspectedPurchase.transfer_date}</span>
                </div>
              )}
              {inspectedPurchase.proof_reference && (
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Proof / Note</span>
                  <span className="break-all text-right">{inspectedPurchase.proof_reference}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-muted-foreground">Receipt Number</span>
                <span className="font-mono">{inspectedPurchase.receipt_number || "Pending"}</span>
              </div>
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setInspectedPurchase(null)}>Close</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Mandatory Reason & Payout Mode Dialog (Rejection / Refund / Cancel) */}
      <AlertDialog
        open={Boolean(reasonTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setReasonTarget(null);
            setReasonInput("");
            setRefundUtrInput("");
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {reasonTarget?.kind === "purchase_refund"
                ? `Issue ₹${reasonTarget.purchase.amount_inr} Refund & Revoke Subscription`
                : reasonTarget?.kind === "promo_cancel"
                  ? "Cancel App Logo Promotion"
                  : "Decline Request & Email Reason"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Provide a clear reason (minimum 5 characters). This is recorded in audit logs and emailed directly to the user.
            </AlertDialogDescription>
          </AlertDialogHeader>

          {reasonTarget?.kind === "purchase_refund" && (
            <div className="space-y-3 text-xs">
              {reasonTarget.purchase.payment_method === "razorpay" ? (
                <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-emerald-900 dark:text-emerald-200">
                  <strong>Instant Gateway Refund:</strong> Razorpay Instant Refund API will send ₹
                  {reasonTarget.purchase.amount_inr} directly back to the payer&apos;s original UPI/card/bank source.
                </div>
              ) : overview?.payoutAvailability?.razorpayxImpsPayout ? (
                <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 space-y-1 text-emerald-900 dark:text-emerald-200">
                  <p>
                    <strong>RazorpayX Instant IMPS Active:</strong> Confirming will immediately initiate an IMPS payout of{" "}
                    <strong>₹{reasonTarget.purchase.amount_inr}</strong> to:
                  </p>
                  <p className="font-mono">
                    {reasonTarget.purchase.payer_refund_account?.account_holder_name ||
                      reasonTarget.purchase.payer_account_name ||
                      "Payer"}{" "}
                    · A/C:{" "}
                    {reasonTarget.purchase.payer_refund_account?.account_number ||
                      `XXXX${reasonTarget.purchase.payer_account_last4 || ""}`}{" "}
                    · IFSC: {reasonTarget.purchase.payer_refund_account?.ifsc_code || reasonTarget.purchase.payer_ifsc_code || "—"}
                  </p>
                </div>
              ) : (
                <div className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 space-y-2">
                  <p className="text-amber-900 dark:text-amber-200">
                    <strong>Manual Bank Payout Notice:</strong> Automatic RazorpayX IMPS is not configured yet, so clicking Confirm will NOT auto-transfer money out of your personal bank account.
                  </p>
                  <div className="rounded bg-background/80 border border-border p-2.5 space-y-1 font-mono text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span>
                        Holder:{" "}
                        {reasonTarget.purchase.payer_refund_account?.account_holder_name ||
                          reasonTarget.purchase.payer_account_name ||
                          "—"}
                      </span>
                      <span>Amount: ₹{reasonTarget.purchase.amount_inr}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>
                        A/C:{" "}
                        {reasonTarget.purchase.payer_refund_account?.account_number ||
                          `XXXX${reasonTarget.purchase.payer_account_last4 || ""} (older record)`}
                      </span>
                      {reasonTarget.purchase.payer_refund_account?.account_number && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-5 px-1.5 text-[10px]"
                          onClick={() =>
                            void copyField(
                              "Account Number",
                              reasonTarget.purchase.payer_refund_account?.account_number,
                            )
                          }
                        >
                          <Copy className="w-3 h-3 mr-1" /> Copy
                        </Button>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>
                        IFSC:{" "}
                        {reasonTarget.purchase.payer_refund_account?.ifsc_code ||
                          reasonTarget.purchase.payer_ifsc_code ||
                          "—"}
                      </span>
                      {(reasonTarget.purchase.payer_refund_account?.ifsc_code ||
                        reasonTarget.purchase.payer_ifsc_code) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-5 px-1.5 text-[10px]"
                          onClick={() =>
                            void copyField(
                              "IFSC",
                              reasonTarget.purchase.payer_refund_account?.ifsc_code ||
                                reasonTarget.purchase.payer_ifsc_code,
                            )
                          }
                        >
                          <Copy className="w-3 h-3 mr-1" /> Copy
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="admin-refund-utr" className="text-xs">
                      Bank Refund UTR (Optional — leave empty to save as Pending Transfer)
                    </Label>
                    <Input
                      id="admin-refund-utr"
                      value={refundUtrInput}
                      onChange={(e) => setRefundUtrInput(e.target.value.toUpperCase())}
                      placeholder="Enter IMPS / NEFT / UPI UTR after sending ₹..."
                      className="uppercase font-mono text-xs"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="admin-reject-reason" className="text-xs">
              Reason (emailed to user)
            </Label>
            <Textarea
              id="admin-reject-reason"
              value={reasonInput}
              onChange={(e) => setReasonInput(e.target.value)}
              placeholder="e.g., Bank UTR could not be matched or refund requested by user."
              rows={3}
              maxLength={500}
              data-testid="admin-rejection-reason-input"
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmReasonAction}
              disabled={reasonInput.trim().length < 5 || adminPurchaseAction.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="admin-confirm-reject-btn"
            >
              {reasonTarget?.kind === "purchase_refund"
                ? reasonTarget.purchase.payment_method === "razorpay" ||
                  overview?.payoutAvailability?.razorpayxImpsPayout ||
                  refundUtrInput.trim().length >= 6
                  ? "Send Refund & Notify User"
                  : "Record Pending Refund"
                : "Confirm & Notify User"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Settle Pending Bank Refund Dialog */}
      <AlertDialog
        open={Boolean(settleTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setSettleTarget(null);
            setSettleUtrInput("");
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Settle ₹{settleTarget?.amount_inr ?? ""} Bank Refund
            </AlertDialogTitle>
            <AlertDialogDescription>
              Transfer ₹{settleTarget?.amount_inr ?? ""} back to the payer&apos;s source bank account and record the payout reference so the user receives confirmation.
            </AlertDialogDescription>
          </AlertDialogHeader>

          {settleTarget && (
            <div className="space-y-3 text-xs">
              <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1.5 font-mono">
                <div className="flex justify-between">
                  <span className="font-sans text-muted-foreground">Account Holder</span>
                  <span className="font-sans font-semibold">
                    {settleTarget.payer_refund_account?.account_holder_name ||
                      settleTarget.user_display_name ||
                      "Subscriber"}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-sans text-muted-foreground">Account Number</span>
                  <div className="flex items-center gap-1">
                    <span>
                      {settleTarget.payer_refund_account?.account_number ||
                        (settleTarget.payer_account_last4
                          ? `XXXX${settleTarget.payer_account_last4} (older record)`
                          : "Ask user for A/C number")}
                    </span>
                    {settleTarget.payer_refund_account?.account_number && (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-5 w-5"
                        onClick={() =>
                          void copyField("Account Number", settleTarget.payer_refund_account?.account_number)
                        }
                      >
                        <Copy className="w-3 h-3" />
                      </Button>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-sans text-muted-foreground">IFSC / Bank</span>
                  <div className="flex items-center gap-1">
                    <span>
                      {settleTarget.payer_refund_account?.ifsc_code || settleTarget.payer_ifsc_code || "—"}{" "}
                      {settleTarget.payer_refund_account?.bank_name || settleTarget.payer_bank_name
                        ? `· ${settleTarget.payer_refund_account?.bank_name || settleTarget.payer_bank_name}`
                        : ""}
                    </span>
                    {(settleTarget.payer_refund_account?.ifsc_code || settleTarget.payer_ifsc_code) && (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-5 w-5"
                        onClick={() =>
                          void copyField(
                            "IFSC",
                            settleTarget.payer_refund_account?.ifsc_code || settleTarget.payer_ifsc_code,
                          )
                        }
                      >
                        <Copy className="w-3 h-3" />
                      </Button>
                    )}
                  </div>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-muted-foreground">Original Receipt / UTR</span>
                  <span>
                    {settleTarget.receipt_number || "—"} / {settleTarget.utr_reference || "—"}
                  </span>
                </div>
              </div>

              {overview?.payoutAvailability?.razorpayxImpsPayout &&
                settleTarget.payer_refund_account?.account_number && (
                  <Button
                    type="button"
                    className="w-full gap-1.5"
                    disabled={settleManualRefund.isPending}
                    onClick={() => void handleSettleRefund(true)}
                  >
                    <Send className="w-3.5 h-3.5" />
                    Send ₹{settleTarget.amount_inr} Instantly via RazorpayX IMPS
                  </Button>
                )}

              <div className="space-y-1.5">
                <Label htmlFor="settle-bank-utr" className="text-xs">
                  Manual Bank Refund UTR / IMPS Transaction Reference
                </Label>
                <Input
                  id="settle-bank-utr"
                  value={settleUtrInput}
                  onChange={(e) => setSettleUtrInput(e.target.value.toUpperCase())}
                  placeholder="Enter 6–40 char UTR after transferring ₹ from your bank app"
                  className="uppercase font-mono"
                  data-testid="settle-refund-utr-input"
                />
              </div>
            </div>
          )}

          <AlertDialogFooter>
            <AlertDialogCancel>Close</AlertDialogCancel>
            <Button
              type="button"
              disabled={settleManualRefund.isPending || settleUtrInput.trim().length < 6}
              onClick={() => void handleSettleRefund(false)}
              data-testid="confirm-settle-refund-btn"
            >
              {settleManualRefund.isPending ? "Saving..." : "Mark Bank Refund Sent"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
