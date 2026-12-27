import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { SEO } from "@/components/seo/SEO";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  AlertTriangle,
  ArrowLeft,
  BadgeCheck,
  Bell,
  Loader2,
  Lock,
  Palette,
  Trash2,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useAppOwner } from "@/hooks/useAppOwner";
import { useAppTheme } from "@/contexts/AppThemeContext";
import { useUserVerificationPortal } from "@/hooks/useVerificationSystem";
import { ThemeSelectorPanel } from "@/components/settings/ThemeSelectorPanel";
import { SettingsAccordionSection } from "@/components/settings/SettingsAccordionSection";
import { VerificationTickStorePanel } from "@/components/settings/VerificationTickStorePanel";
import { NotificationSettingsPanel } from "@/components/settings/NotificationSettingsPanel";
import { VerificationBadge } from "@/components/verification/VerificationBadge";
import { supabase } from "@/integrations/supabase/client";
import {
  deleteAuthenticatedUserAccount,
  isDeleteConfirmationValid,
} from "@/lib/auth/deleteAccount";

export default function Settings() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user, signOut } = useAuth();
  const { isAppOwner } = useAppOwner();
  const { activeTheme, themes } = useAppTheme();
  const { portal } = useUserVerificationPortal();
  const { toast } = useToast();

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [updatingPassword, setUpdatingPassword] = useState(false);

  const [openSection, setOpenSection] = useState<
    "verification" | "notifications" | "themes" | "security" | "lifecycle" | null
  >(() => {
    const s = searchParams.get("section");
    if (s === "notifications" || s === "verification" || s === "themes" || s === "security" || s === "lifecycle") {
      return s;
    }
    return null;
  });

  useEffect(() => {
    const s = searchParams.get("section");
    if (s === "notifications" || s === "verification" || s === "themes" || s === "security" || s === "lifecycle") {
      setOpenSection(s);
    }
  }, [searchParams]);

  const toggleSection = (key: "verification" | "notifications" | "themes" | "security" | "lifecycle") => {
    setOpenSection((prev) => (prev === key ? null : key));
  };

  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleteErrorMsg, setDeleteErrorMsg] = useState<string | null>(null);
  const [processingAccountAction, setProcessingAccountAction] = useState(false);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 6) {
      toast({
        title: "Weak Password",
        description: "Password must be at least 6 characters.",
        variant: "destructive",
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      toast({
        title: "Mismatch",
        description: "Passwords do not match.",
        variant: "destructive",
      });
      return;
    }
    setUpdatingPassword(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setNewPassword("");
      setConfirmPassword("");
      toast({ title: "Password Changed", description: "Your password has been updated." });
    } catch (err) {
      toast({
        title: "Password Update Failed",
        description: err instanceof Error ? err.message : "Could not change password.",
        variant: "destructive",
      });
    } finally {
      setUpdatingPassword(false);
    }
  };

  const handleDeactivateAccount = async () => {
    setProcessingAccountAction(true);
    try {
      const { error } = await supabase.rpc("deactivate_my_account");
      if (error) throw error;
      toast({
        title: "Account Deactivated",
        description: "You can reactivate anytime by signing back in.",
      });
      setDeactivateOpen(false);
      await signOut();
    } catch (err) {
      toast({
        title: "Deactivation Failed",
        description: err instanceof Error ? err.message : "Please try again later.",
        variant: "destructive",
      });
    } finally {
      setProcessingAccountAction(false);
    }
  };

  const handleOpenDeleteDialog = () => {
    setDeleteConfirmText("");
    setDeleteErrorMsg(null);
    setDeleteOpen(true);
  };

  const handleDeleteDialogOpenChange = (open: boolean) => {
    if (processingAccountAction) return;
    setDeleteOpen(open);
    if (!open) {
      setDeleteConfirmText("");
      setDeleteErrorMsg(null);
    }
  };

  const handleDeleteAccount = async (e?: React.MouseEvent) => {
    e?.preventDefault();
    if (!user?.id || !isDeleteConfirmationValid(deleteConfirmText) || processingAccountAction) {
      return;
    }

    setProcessingAccountAction(true);
    setDeleteErrorMsg(null);

    try {
      const result = await deleteAuthenticatedUserAccount(user.id, deleteConfirmText);
      setDeleteOpen(false);
      setDeleteConfirmText("");
      toast({
        title: result.status === "deleted" ? "Account Deleted" : "Account Erased & Closed",
        description: result.message,
      });
      await signOut();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Could not delete your account. Please try again.";
      setDeleteErrorMsg(message);
      toast({
        title: "Deletion Failed",
        description: message,
        variant: "destructive",
      });
    } finally {
      setProcessingAccountAction(false);
    }
  };

  const effectiveVerif = portal?.effective;
  const verificationStatusSummary = effectiveVerif?.isPermanentAdmin
    ? "Admin Golden Tick Active"
    : effectiveVerif?.isActive
      ? effectiveVerif.tier === "gold"
        ? "Golden Tick Active"
        : "Blue Tick Active"
      : portal?.requests?.some((r) => r.status === "pending")
        ? "Pending Review"
        : "Blue ₹750 · Gold ₹950 / mo";

  return (
    <div className="min-h-screen bg-gradient-subtle pb-16">
      <SEO
        title="Account & Settings — Sha-Verse Bookshelf"
        description="Manage channel verification ticks, eye-comfort themes, password, and account settings."
        path="/settings"
      />

      <header className="sticky top-0 z-40 bg-card/85 backdrop-blur-lg border-b border-border">
        <div className="max-w-4xl mx-auto px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <Button variant="ghost" size="icon" onClick={() => navigate("/bookshelf")} aria-label="Back to Bookshelf">
              <ArrowLeft className="w-5 h-5" />
            </Button>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-bold truncate">Account &amp; Settings</h1>
              <p className="text-xs text-muted-foreground truncate">{user?.email || user?.phone}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isAppOwner && (
              <>
                <Button variant="outline" size="sm" onClick={() => navigate("/admin?tab=verification")} className="hidden sm:inline-flex">
                  Admin Panel
                </Button>
                <Button variant="outline" size="sm" onClick={() => navigate("/dashboard")}>
                  Workspace
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-6 space-y-4">
        {/* All Account & Settings sections start CLOSED by default; only one section opens at a time */}
        <SettingsAccordionSection
          testId="settings-section-verification"
          title="Blue Tick & Golden Tick Verification"
          subtitle="Blue Tick (₹750/mo · 6h/day IST status) or Golden Tick (₹950/mo · 12h/day IST status)"
          statusLabel={verificationStatusSummary}
          isOpen={openSection === "verification"}
          onToggle={() => toggleSection("verification")}
          icon={
            effectiveVerif?.tier && effectiveVerif.tier !== "none" ? (
              <VerificationBadge
                tier={effectiveVerif.tier}
                isPermanentAdmin={effectiveVerif.isPermanentAdmin}
                size="md"
              />
            ) : (
              <BadgeCheck className="w-5 h-5 text-sky-500" />
            )
          }
        >
          <VerificationTickStorePanel />
        </SettingsAccordionSection>

        <SettingsAccordionSection
          testId="settings-section-notifications"
          title="Push & In-App Notifications"
          subtitle="Manage real-time alerts, lock-screen previews, quiet hours, and per-category preferences"
          statusLabel="Push · In-App"
          isOpen={openSection === "notifications"}
          onToggle={() => toggleSection("notifications")}
          icon={<Bell className="w-5 h-5 text-primary" />}
        >
          <NotificationSettingsPanel />
        </SettingsAccordionSection>

        <SettingsAccordionSection
          testId="settings-section-themes"
          title="Background & Eye-Comfort Themes"
          subtitle={`Choose any matte paper, nature pastel, dim dusk, or dark theme (${themes.length} Themes)`}
          statusLabel={activeTheme.name}
          isOpen={openSection === "themes"}
          onToggle={() => toggleSection("themes")}
          icon={<Palette className="w-5 h-5 text-primary" />}
        >
          <ThemeSelectorPanel embedded />
        </SettingsAccordionSection>

        <SettingsAccordionSection
          testId="settings-section-security"
          title="Security & Password"
          subtitle="Update your account sign-in password"
          isOpen={openSection === "security"}
          onToggle={() => toggleSection("security")}
          icon={<Lock className="w-5 h-5 text-primary" />}
        >
          <form onSubmit={handleChangePassword} className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            <div className="space-y-1.5">
              <Label htmlFor="settings-new-pass">New Password</Label>
              <Input
                id="settings-new-pass"
                type="password"
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 6 characters"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="settings-confirm-pass">Confirm Password</Label>
              <Input
                id="settings-confirm-pass"
                type="password"
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                required
              />
            </div>
            <div className="sm:col-span-2">
              <Button type="submit" disabled={updatingPassword}>
                {updatingPassword ? "Updating..." : "Change Password"}
              </Button>
            </div>
          </form>
        </SettingsAccordionSection>

        <SettingsAccordionSection
          testId="settings-section-lifecycle"
          title="Account Lifecycle (Deactivate / Delete)"
          subtitle="Pause your profile temporarily or permanently erase your account"
          isOpen={openSection === "lifecycle"}
          onToggle={() => toggleSection("lifecycle")}
          borderClassName="border-destructive/40"
          titleClassName="text-destructive"
          icon={<AlertTriangle className="w-5 h-5 text-destructive" />}
        >
          <div className="space-y-4 pt-2">
            <p className="text-xs sm:text-sm text-muted-foreground">
              Deactivating pauses your profile until your next login. Permanent deletion removes your profile, shelves, and personal data permanently.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button type="button" variant="outline" onClick={() => setDeactivateOpen(true)}>
                Deactivate Account
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={handleOpenDeleteDialog}
                className="gap-1.5"
                data-testid="open-delete-account-btn"
              >
                <Trash2 className="w-4 h-4" />
                Delete Account Permanently
              </Button>
            </div>
          </div>
        </SettingsAccordionSection>
      </main>

      <AlertDialog open={deactivateOpen} onOpenChange={setDeactivateOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate your account?</AlertDialogTitle>
            <AlertDialogDescription>
              Your active sessions will be signed out immediately. You can reactivate anytime simply by logging back in.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={processingAccountAction}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeactivateAccount} disabled={processingAccountAction}>
              {processingAccountAction ? "Deactivating..." : "Deactivate"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={deleteOpen} onOpenChange={handleDeleteDialogOpenChange}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Permanently delete account?</AlertDialogTitle>
            <AlertDialogDescription>
              This action is irreversible. Type <strong>DELETE</strong> below to confirm permanent account deletion.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-3">
            <Input
              value={deleteConfirmText}
              onChange={(e) => {
                setDeleteConfirmText(e.target.value);
                if (deleteErrorMsg) setDeleteErrorMsg(null);
              }}
              placeholder="Type DELETE to confirm"
              autoComplete="off"
              disabled={processingAccountAction}
              data-testid="delete-confirm-input"
            />
            {deleteErrorMsg && (
              <p className="text-xs text-destructive" role="alert">
                {deleteErrorMsg}
              </p>
            )}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={processingAccountAction}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteAccount}
              disabled={processingAccountAction || !isDeleteConfirmationValid(deleteConfirmText)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="confirm-permanent-delete-btn"
            >
              {processingAccountAction ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Deleting...
                </>
              ) : (
                "Confirm Permanent Delete"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
