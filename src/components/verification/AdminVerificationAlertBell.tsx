import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { BellRing } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/use-toast";
import { useAppOwner } from "@/hooks/useAppOwner";
import { useAdminVerificationConsole } from "@/hooks/useVerificationSystem";
import { isPurchaseOverdueSla } from "@/modules/verification/lib/verificationRules";

/**
 * Private real-time alert bell rendered EXCLUSIVELY for App Admins.
 * Non-admin users receive zero visibility or queries from this component.
 */
export function AdminVerificationAlertBell() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { isAppOwner } = useAppOwner();
  const { overview } = useAdminVerificationConsole();
  const prevPendingRef = useRef<number | null>(null);

  const pendingPurchases =
    overview?.purchases?.filter(
      (p) =>
        p.approval_status === "pending" &&
        p.payment_status !== "failed" &&
        p.payment_status !== "cancelled",
    ) ?? [];
  const pendingPromos =
    overview?.promotions?.filter((p) => p.status === "pending") ?? [];

  const legacyPending =
    (overview?.verificationRequests?.filter((r) => r.status === "pending").length ?? 0) +
    (overview?.logoStatusRequests?.filter((r) => r.status === "pending").length ?? 0);

  const totalPending = overview?.v2MigrationPending
    ? legacyPending
    : pendingPurchases.length + pendingPromos.length;

  const overdueCount = pendingPurchases.filter(
    (p) =>
      p.is_overdue ||
      isPurchaseOverdueSla({
        createdAt: p.created_at,
        approvalStatus: p.approval_status,
        paymentStatus: p.payment_status,
      }),
  ).length;

  useEffect(() => {
    if (!isAppOwner || overview === undefined) return;
    if (prevPendingRef.current !== null && totalPending > prevPendingRef.current) {
      toast({
        title: "New Verification Request Received",
        description: `${totalPending} verification / promotion request(s) awaiting your Admin review.`,
      });
    }
    prevPendingRef.current = totalPending;
  }, [isAppOwner, overview, totalPending, toast]);

  if (!isAppOwner) return null;

  return (
    <Button
      type="button"
      variant={overdueCount > 0 ? "destructive" : totalPending > 0 ? "default" : "ghost"}
      size="sm"
      onClick={() => navigate("/admin?tab=verification")}
      aria-label={`Admin verification notifications (${totalPending} pending${overdueCount > 0 ? `, ${overdueCount} overdue` : ""})`}
      title="Admin Tick Verification & Promotion Queue"
      data-testid="admin-verification-alert-bell"
      className="relative h-9 px-2.5 gap-1.5 rounded-full shrink-0"
    >
      <BellRing className="w-4 h-4" />
      <span className="hidden md:inline text-xs font-medium">
        {overdueCount > 0
          ? `${totalPending} Pending (${overdueCount} Overdue)`
          : totalPending > 0
            ? `${totalPending} Pending`
            : "Ticks"}
      </span>
      {totalPending > 0 && (
        <span className="md:hidden inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-amber-400 text-amber-950 text-[10px] font-bold">
          {totalPending}
        </span>
      )}
    </Button>
  );
}
