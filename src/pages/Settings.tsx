import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { SEO } from "@/components/seo/SEO";
import { Card } from "@/components/ui/card";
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
  Loader2,
  Lock,
  Trash2,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useAppOwner } from "@/hooks/useAppOwner";
import { ThemeSelectorPanel } from "@/components/settings/ThemeSelectorPanel";
import { supabase } from "@/integrations/supabase/client";
import {
  deleteAuthenticatedUserAccount,
  isDeleteConfirmationValid,
} from "@/lib/auth/deleteAccount";

export default function Settings() {
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const { isAppOwner } = useAppOwner();
  const { toast } = useToast();

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [updatingPassword, setUpdatingPassword] = useState(false);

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

  return (
    <div className="min-h-screen bg-gradient-subtle pb-16">
      <SEO
        title="Account & Settings — Sha-Verse Bookshelf"
        description="Manage your eye-comfort theme, password, and account settings."
        path="/settings"
      />

      <header className="sticky top-0 z-40 bg-card/85 backdrop-blur-lg border-b border-border">
        <div className="max-w-4xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" onClick={() => navigate("/bookshelf")} aria-label="Back to Bookshelf">
              <ArrowLeft className="w-5 h-5" />
            </Button>
            <div>
              <h1 className="text-lg sm:text-xl font-bold">Account &amp; Settings</h1>
              <p className="text-xs text-muted-foreground">{user?.email || user?.phone}</p>
            </div>
          </div>
          {isAppOwner && (
            <Button variant="outline" size="sm" onClick={() => navigate("/dashboard")}>
              Workspace
            </Button>
          )}
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-6 space-y-6">
        {/* Background & Eye-Comfort Theme Studio (30 Themes) */}
        <ThemeSelectorPanel />

        {/* Security / Change Password */}
        <Card className="p-5 space-y-4">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <Lock className="w-4 h-4 text-primary" />
            Security &amp; Password
          </h2>
          <form onSubmit={handleChangePassword} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
        </Card>

        {/* Account Lifecycle */}
        <Card className="p-5 border-destructive/40 space-y-4">
          <h2 className="text-base font-semibold text-destructive flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" />
            Account Lifecycle (Deactivate / Delete)
          </h2>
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
        </Card>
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
