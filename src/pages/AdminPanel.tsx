import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { SEO } from "@/components/seo/SEO";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  ArrowLeft,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Users,
  BookOpen,
  Flag,
  Activity,
  Loader2,
  AlertTriangle,
  UserPlus,
  Crown,
  Mail,
  Ban,
  CheckCircle2,
  Trash2,
  UserCog,
} from "lucide-react";
import { useAdminPanel, type AdminUserRow } from "@/hooks/useAdminPanel";
import BookshelfHeaderAdsPanel from "@/components/admin/BookshelfHeaderAdsPanel";
import StorageOptimizationPanel from "@/components/admin/StorageOptimizationPanel";
import { AdminVerificationPanel } from "@/components/admin/AdminVerificationPanel";
import { AdminPushNotificationsPanel } from "@/components/admin/AdminPushNotificationsPanel";
import { AdminVerificationAlertBell } from "@/components/verification/AdminVerificationAlertBell";
import { useAdminVerificationConsole } from "@/hooks/useVerificationSystem";
import {
  filterAdminUsers,
  getRoleDisplayLabel,
  isRootOwnerAccount,
  resolvePrimaryRole,
  summarizeRoleCounts,
  type AdminUserFilter,
  type AppRole,
} from "@/modules/admin/lib/adminRoleAccess";

export default function AdminPanel() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const admin = useAdminPanel();
  const { overview: verificationOverview } = useAdminVerificationConsole();
  const [userSearch, setUserSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<AdminUserFilter>("all");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<AppRole>("admin");

  // Ban confirmation modal state
  const [banTarget, setBanTarget] = useState<AdminUserRow | null>(null);
  const [banReasonInput, setBanReasonInput] = useState("");

  // Permanent delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<AdminUserRow | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");

  const filteredUsers = useMemo(
    () => filterAdminUsers(admin.users, userSearch, roleFilter),
    [admin.users, userSearch, roleFilter],
  );

  const roleCounts = useMemo(() => summarizeRoleCounts(admin.users), [admin.users]);

  const rawTab = searchParams.get("tab") || "users";
  const allowedTabs = ["users", "verification", "notifications", "header-ads", "compression", "reports", "audit"] as const;
  const activeTab = (allowedTabs as readonly string[]).includes(rawTab) ? rawTab : "users";
  const v2PurchasesPending =
    verificationOverview?.purchases?.filter(
      (p) => p.approval_status === "pending" && p.payment_status !== "failed" && p.payment_status !== "cancelled",
    ).length ?? 0;
  const v2PromosPending =
    verificationOverview?.promotions?.filter((p) => p.status === "pending").length ?? 0;
  const legacyPending =
    (verificationOverview?.verificationRequests?.filter((r) => r.status === "pending").length ?? 0) +
    (verificationOverview?.logoStatusRequests?.filter((r) => r.status === "pending").length ?? 0);
  const pendingVerifTotal =
    v2PurchasesPending + v2PromosPending > 0 || !verificationOverview?.v2MigrationPending
      ? v2PurchasesPending + v2PromosPending
      : legacyPending;

  if (admin.ownerLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-primary" />
      </div>
    );
  }

  if (!admin.isAppOwner) {
    return (
      <div className="min-h-screen bg-gradient-subtle flex items-center justify-center p-4">
        <Card className="max-w-md w-full p-6 text-center space-y-4">
          <ShieldAlert className="w-12 h-12 text-destructive mx-auto" />
          <h1 className="text-xl font-bold">Access Denied</h1>
          <p className="text-sm text-muted-foreground">
            This console is restricted to platform Administrators and Super Admins.
          </p>
          <Button onClick={() => navigate("/bookshelf")}>Return to Bookshelf</Button>
        </Card>
      </div>
    );
  }

  const handleRoleChange = async (params: {
    userId: string;
    email?: string | null;
    isRootOwner?: boolean | null;
    displayName: string;
    role: AppRole;
  }) => {
    try {
      await admin.setUserRole.mutateAsync({
        targetUserId: params.userId,
        targetEmail: params.email,
        targetIsRootOwner: params.isRootOwner,
        role: params.role,
      });
      toast({
        title:
          params.role === "admin"
            ? "App Admin Access Granted"
            : params.role === "moderator"
              ? "Moderator Assigned"
              : "Role Updated",
        description:
          params.role === "admin"
            ? `${params.displayName} now has full App Admin authority in real time.`
            : params.role === "moderator"
              ? `${params.displayName} is now a Moderator.`
              : `${params.displayName} set to standard User.`,
      });
    } catch (err) {
      toast({
        title: "Role Update Failed",
        description: err instanceof Error ? err.message : "Could not update role.",
        variant: "destructive",
      });
    }
  };

  const handlePromoteByEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const result = await admin.setUserRoleByEmail.mutateAsync({
        email: inviteEmail,
        role: inviteRole,
      });
      setInviteEmail("");
      toast({
        title:
          inviteRole === "admin"
            ? "App Admin Added"
            : inviteRole === "moderator"
              ? "Moderator Added"
              : "Role Assigned",
        description:
          inviteRole === "admin"
            ? `${result?.email || inviteEmail.trim()} now has full App Admin authority across the entire app.`
            : `${result?.email || inviteEmail.trim()} assigned role "${inviteRole}".`,
      });
    } catch (err) {
      toast({
        title: "Could Not Assign Role",
        description: err instanceof Error ? err.message : "Failed to assign role by email.",
        variant: "destructive",
      });
    }
  };

  const handleConfirmBan = async () => {
    if (!banTarget) return;
    const willBan = !banTarget.is_banned;
    try {
      await admin.banUser.mutateAsync({
        targetUserId: banTarget.user_id,
        targetEmail: banTarget.email,
        targetIsRootOwner: banTarget.is_root_owner,
        banned: willBan,
        reason: willBan ? banReasonInput : undefined,
      });
      toast({
        title: willBan ? "User Banned Immediately" : "User Unbanned",
        description: willBan
          ? `${banTarget.display_name || banTarget.username} has been banned and signed out of all active devices.`
          : `${banTarget.display_name || banTarget.username} can now access the platform again.`,
      });
      setBanTarget(null);
      setBanReasonInput("");
    } catch (err) {
      toast({
        title: willBan ? "Ban Failed" : "Unban Failed",
        description: err instanceof Error ? err.message : "Could not update user ban status.",
        variant: "destructive",
      });
    }
  };

  const handleConfirmDeleteAccount = async (e: React.MouseEvent) => {
    e.preventDefault();
    if (!deleteTarget || deleteConfirmText.trim().toUpperCase() !== "DELETE") return;
    try {
      const label = deleteTarget.email || deleteTarget.display_name || deleteTarget.username;
      await admin.deleteUserAccount.mutateAsync({
        targetUserId: deleteTarget.user_id,
        targetEmail: deleteTarget.email,
        targetIsRootOwner: deleteTarget.is_root_owner,
      });
      toast({
        title: "Account Completely Deleted",
        description: `${label}'s account, books, channels, and sessions were permanently removed in real time.`,
      });
      setDeleteTarget(null);
      setDeleteConfirmText("");
    } catch (err) {
      toast({
        title: "Account Deletion Failed",
        description: err instanceof Error ? err.message : "Could not delete user account.",
        variant: "destructive",
      });
    }
  };

  const handleReportStatus = async (reportId: string, status: "pending" | "reviewing" | "resolved" | "rejected") => {
    try {
      await admin.updateReportStatus.mutateAsync({ reportId, status });
      toast({ title: "Report Updated", description: `Report marked as ${status}.` });
    } catch (err) {
      toast({
        title: "Moderation Update Failed",
        description: err instanceof Error ? err.message : "Could not update report.",
        variant: "destructive",
      });
    }
  };

  return (
    <div className="min-h-screen bg-gradient-subtle pb-16">
      <SEO title="Admin Console — Sha-Verse Bookshelf" description="Role management, user ban & deletion authority, content moderation, and audit logs." path="/admin" />

      <header className="sticky top-0 z-40 bg-card/85 backdrop-blur-lg border-b border-border">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 py-3 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <Button variant="ghost" size="icon" className="shrink-0" onClick={() => navigate("/bookshelf")} aria-label="Back to Bookshelf">
              <ArrowLeft className="w-5 h-5" />
            </Button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-xl font-bold flex items-center gap-1.5 sm:gap-2 truncate">
                <Shield className="w-4 h-4 sm:w-5 sm:h-5 text-primary shrink-0" />
                <span className="truncate">Admin Console</span>
              </h1>
              <p className="text-[11px] sm:text-xs text-muted-foreground truncate">
                Real-Time User, Role, Ban &amp; Tick Authority
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <AdminVerificationAlertBell />
            <Button variant="outline" size="sm" onClick={() => navigate("/dashboard")}>
              <span className="hidden sm:inline">Library&nbsp;</span>Workspace
            </Button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        {(admin.schemaMissing || admin.emailDelegationMissing || !admin.banSupported) && (
          <Card className="p-4 border-amber-500/40 bg-amber-500/10 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm space-y-1">
              <p className="font-semibold">Admin Authority SQL Migration Pending in Supabase</p>
              <p className="text-muted-foreground">
                Run <code>supabase/migrations/20261216000000_admin_full_user_authority.sql</code> in Supabase Dashboard → SQL Editor to activate email listing, instant user ban/unban, and complete account deletion across all sessions.
              </p>
            </div>
          </Card>
        )}

        <section className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {[
            { label: "Users", value: admin.stats?.total_users ?? 0, icon: Users },
            { label: "Books", value: admin.stats?.total_books ?? 0, icon: BookOpen },
            { label: "Author Channels", value: admin.stats?.total_channels ?? 0, icon: Users },
            { label: "Shelves", value: admin.stats?.total_shelves ?? 0, icon: BookOpen },
            { label: "Read Sessions", value: admin.stats?.total_reading_sessions ?? 0, icon: Activity },
            { label: "Pending Reports", value: admin.stats?.pending_reports ?? 0, icon: Flag },
            { label: "Active Devices", value: admin.stats?.active_sessions ?? 0, icon: Shield },
          ].map((item) => (
            <Card key={item.label} className="p-3.5">
              <item.icon className="w-4 h-4 text-primary mb-1" />
              <div className="text-xl font-bold">{item.value}</div>
              <div className="text-[11px] text-muted-foreground">{item.label}</div>
            </Card>
          ))}
        </section>

        <Tabs
          value={activeTab}
          onValueChange={(nextTab) => setSearchParams({ tab: nextTab }, { replace: true })}
          className="space-y-4"
        >
          <TabsList className="flex-wrap h-auto justify-start">
            <TabsTrigger value="users">Users &amp; Authority ({admin.users.length})</TabsTrigger>
            <TabsTrigger value="verification" data-testid="admin-tab-verification">
              Tick Verification &amp; Promotion Requests ({pendingVerifTotal})
            </TabsTrigger>
            <TabsTrigger value="notifications" data-testid="admin-tab-notifications">
              Push Notifications
            </TabsTrigger>
            <TabsTrigger value="header-ads">Header Name Ads</TabsTrigger>
            <TabsTrigger value="compression">Storage Optimizer</TabsTrigger>
            <TabsTrigger value="reports">Moderation Reports ({admin.reports.length})</TabsTrigger>
            <TabsTrigger value="audit">Audit Logs ({admin.auditLogs.length})</TabsTrigger>
          </TabsList>

          <TabsContent value="users" className="space-y-4">
            {/* Delegate App Admin / Moderator by Email */}
            <Card className="p-4 sm:p-5 space-y-3 border-primary/25 bg-primary/5" data-testid="grant-app-admin-card">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <div className="space-y-1">
                  <h2 className="text-sm sm:text-base font-semibold flex items-center gap-2">
                    <UserPlus className="w-4 h-4 text-primary" />
                    Assign App Admin or Moderator by Email
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Promote any registered user to <strong>App Admin</strong> (full platform authority) or <strong>Moderator</strong> in real time. Below, you can also ban/unban or completely delete any user account instantly.
                  </p>
                </div>
                <Badge variant="outline" className="self-start shrink-0 text-[11px]">
                  {roleCounts.admins} {roleCounts.admins === 1 ? "Admin" : "Admins"} Active
                </Badge>
              </div>

              <form onSubmit={handlePromoteByEmail} className="grid grid-cols-1 sm:grid-cols-[1fr_190px_auto] gap-2.5 items-end">
                <div className="space-y-1">
                  <Label htmlFor="admin-promote-email" className="text-xs">User Email Address</Label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <Input
                      id="admin-promote-email"
                      type="email"
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                      placeholder="user@gmail.com"
                      className="pl-9 bg-background"
                      required
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="admin-promote-role" className="text-xs">Role to Assign</Label>
                  <select
                    id="admin-promote-role"
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as AppRole)}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-2.5 text-xs sm:text-sm"
                  >
                    <option value="admin">App Admin (Full Authority)</option>
                    <option value="moderator">Moderator</option>
                    <option value="user">Standard User</option>
                  </select>
                </div>
                <Button
                  type="submit"
                  disabled={!inviteEmail.trim() || admin.setUserRoleByEmail.isPending}
                  className="gap-1.5"
                >
                  {admin.setUserRoleByEmail.isPending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  {inviteRole === "admin"
                    ? "Make App Admin"
                    : inviteRole === "moderator"
                      ? "Make Moderator"
                      : "Assign Role"}
                </Button>
              </form>
            </Card>

            {/* Search & Role/Status Filter Controls */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <Input
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search by name, @username, or email..."
                className="max-w-sm"
              />
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { key: "all" as const, label: `All (${roleCounts.total})` },
                  { key: "admin" as const, label: `App Admins (${roleCounts.admins})` },
                  { key: "moderator" as const, label: `Moderators (${roleCounts.moderators})` },
                  { key: "user" as const, label: `Users (${roleCounts.standardUsers})` },
                  { key: "banned" as const, label: `Banned (${roleCounts.banned})` },
                ].map((item) => (
                  <Button
                    key={item.key}
                    type="button"
                    size="sm"
                    variant={roleFilter === item.key ? "default" : "outline"}
                    onClick={() => setRoleFilter(item.key)}
                    className="h-8 text-xs"
                  >
                    {item.label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              {filteredUsers.map((u) => {
                const currentRole = resolvePrimaryRole({
                  roles: u.roles,
                  email: u.email,
                  isRootOwner: u.is_root_owner,
                });
                const roleLabel = getRoleDisplayLabel({
                  roles: u.roles,
                  email: u.email,
                  isRootOwner: u.is_root_owner,
                });
                const isRoot = isRootOwnerAccount({
                  email: u.email,
                  isRootOwner: u.is_root_owner,
                });
                const isSelf = Boolean(admin.currentUserId && admin.currentUserId === u.user_id);
                const roleLocked = isRoot || isSelf;
                const actionDisabled = roleLocked || admin.setUserRole.isPending || admin.banUser.isPending || admin.deleteUserAccount.isPending;

                return (
                  <Card
                    key={u.user_id}
                    className={`p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                      u.is_banned ? "border-destructive/50 bg-destructive/5" : ""
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-sm truncate">
                          {u.display_name}{" "}
                          <span className="text-muted-foreground font-normal">@{u.username}</span>
                        </p>
                        {isRoot ? (
                          <Badge className="gap-1 text-[10px]">
                            <Crown className="w-3 h-3" />
                            Root Owner
                          </Badge>
                        ) : currentRole === "admin" ? (
                          <Badge variant="default" className="gap-1 text-[10px]">
                            <ShieldCheck className="w-3 h-3" />
                            App Admin
                          </Badge>
                        ) : currentRole === "moderator" ? (
                          <Badge variant="secondary" className="gap-1 text-[10px]">
                            <UserCog className="w-3 h-3" />
                            {roleLabel}
                          </Badge>
                        ) : null}
                        {u.is_banned && (
                          <Badge variant="destructive" className="gap-1 text-[10px]">
                            <Ban className="w-3 h-3" />
                            Banned
                          </Badge>
                        )}
                        {u.is_deactivated && !u.is_banned && (
                          <Badge variant="outline" className="text-[10px]">
                            Deactivated
                          </Badge>
                        )}
                        {isSelf && (
                          <Badge variant="outline" className="text-[10px]">
                            You
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground truncate">
                        {u.email ? `${u.email} · ` : ""}
                        Provider: {u.provider || "email"} · Joined {new Date(u.created_at).toLocaleDateString()}
                      </p>
                      {u.is_banned && u.ban_reason && (
                        <p className="text-xs text-destructive">
                          Ban reason: {u.ban_reason}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {!roleLocked && (
                        <>
                          {currentRole !== "moderator" && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={actionDisabled}
                              onClick={() =>
                                void handleRoleChange({
                                  userId: u.user_id,
                                  email: u.email,
                                  isRootOwner: u.is_root_owner,
                                  displayName: u.display_name || u.username,
                                  role: "moderator",
                                })
                              }
                              className="h-8 text-xs gap-1"
                            >
                              <UserCog className="w-3.5 h-3.5" />
                              Make Moderator
                            </Button>
                          )}

                          <Button
                            type="button"
                            size="sm"
                            variant={currentRole === "admin" ? "outline" : "default"}
                            disabled={actionDisabled}
                            onClick={() =>
                              void handleRoleChange({
                                userId: u.user_id,
                                email: u.email,
                                isRootOwner: u.is_root_owner,
                                displayName: u.display_name || u.username,
                                role: currentRole === "admin" ? "user" : "admin",
                              })
                            }
                            className="h-8 text-xs gap-1"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            {currentRole === "admin" ? "Revoke Admin" : "Make Admin"}
                          </Button>

                          <Button
                            type="button"
                            size="sm"
                            variant={u.is_banned ? "outline" : "secondary"}
                            disabled={actionDisabled}
                            onClick={() => {
                              setBanTarget(u);
                              setBanReasonInput("");
                            }}
                            className={`h-8 text-xs gap-1 ${
                              u.is_banned
                                ? "border-emerald-500/50 text-emerald-700 dark:text-emerald-300"
                                : "text-amber-700 dark:text-amber-300"
                            }`}
                          >
                            {u.is_banned ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Unban
                              </>
                            ) : (
                              <>
                                <Ban className="w-3.5 h-3.5" />
                                Ban User
                              </>
                            )}
                          </Button>

                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            disabled={actionDisabled}
                            onClick={() => {
                              setDeleteTarget(u);
                              setDeleteConfirmText("");
                            }}
                            className="h-8 text-xs gap-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </Button>
                        </>
                      )}

                      <select
                        aria-label={`Role for ${u.username}`}
                        value={currentRole}
                        disabled={actionDisabled}
                        title={
                          isRoot
                            ? "Root App Owner role is permanently protected"
                            : isSelf
                              ? "You cannot change your own active admin role"
                              : `Change role for ${u.display_name || u.username}`
                        }
                        onChange={(e) =>
                          void handleRoleChange({
                            userId: u.user_id,
                            email: u.email,
                            isRootOwner: u.is_root_owner,
                            displayName: u.display_name || u.username,
                            role: e.target.value as AppRole,
                          })
                        }
                        className="h-8 rounded-md border border-input bg-background px-2.5 text-xs disabled:opacity-60"
                      >
                        <option value="user">User</option>
                        <option value="moderator">Moderator</option>
                        <option value="admin">App Admin</option>
                      </select>
                    </div>
                  </Card>
                );
              })}
              {filteredUsers.length === 0 && (
                <Card className="p-6 text-center text-sm text-muted-foreground">No matching users loaded.</Card>
              )}
            </div>
          </TabsContent>

          <TabsContent value="verification">
            <AdminVerificationPanel />
          </TabsContent>

          <TabsContent value="header-ads">
            <BookshelfHeaderAdsPanel />
          </TabsContent>

          <TabsContent value="compression">
            <StorageOptimizationPanel />
          </TabsContent>

          <TabsContent value="reports" className="space-y-3">
            {admin.reports.map((report) => (
              <Card key={report.id} className="p-4 flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 max-w-2xl">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm">{report.book?.title || "Reported Book"}</span>
                    <Badge variant={report.status === "pending" ? "destructive" : "secondary"}>{report.status}</Badge>
                  </div>
                  <p className="text-xs font-medium text-foreground/85">Reason: {report.reason}</p>
                  {report.description && <p className="text-xs text-muted-foreground">{report.description}</p>}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(["reviewing", "resolved", "rejected"] as const).map((status) => (
                    <Button
                      key={status}
                      size="sm"
                      variant={report.status === status ? "default" : "outline"}
                      onClick={() => void handleReportStatus(report.id, status)}
                    >
                      {status}
                    </Button>
                  ))}
                </div>
              </Card>
            ))}
            {admin.reports.length === 0 && (
              <Card className="p-6 text-center text-sm text-muted-foreground">No user reports to review.</Card>
            )}
          </TabsContent>

          <TabsContent value="audit" className="space-y-2">
            {admin.auditLogs.map((log) => {
              const targetEmail =
                typeof log.metadata?.target_email === "string" ? log.metadata.target_email : "";
              const assignedRole =
                typeof log.metadata?.role === "string" ? log.metadata.role : "";
              const banReason =
                typeof log.metadata?.reason === "string" ? log.metadata.reason : "";
              return (
                <Card key={log.id} className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-semibold">{log.action}</span> on{" "}
                    <span className="text-muted-foreground">{log.target_type}</span>{" "}
                    {targetEmail ? `(${targetEmail})` : log.target_id ? `(${log.target_id})` : ""}
                    {assignedRole ? ` → ${assignedRole}` : ""}
                    {banReason ? ` · ${banReason}` : ""}
                  </div>
                  <span className="text-muted-foreground">{new Date(log.created_at).toLocaleString()}</span>
                </Card>
              );
            })}
            {admin.auditLogs.length === 0 && (
              <Card className="p-6 text-center text-sm text-muted-foreground">No audit events logged yet.</Card>
            )}
          </TabsContent>

          <TabsContent value="notifications" className="space-y-4">
            <AdminPushNotificationsPanel />
          </TabsContent>
        </Tabs>
      </main>

      {/* Instant Ban / Unban Dialog */}
      <AlertDialog
        open={Boolean(banTarget)}
        onOpenChange={(open) => {
          if (!open && !admin.banUser.isPending) {
            setBanTarget(null);
            setBanReasonInput("");
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {banTarget?.is_banned ? "Unban User Account?" : "Ban User Immediately?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {banTarget?.is_banned
                ? `Restore access for ${banTarget?.display_name || banTarget?.username} (${banTarget?.email || "registered user"}). They will be able to sign in again immediately.`
                : `Banning ${banTarget?.display_name || banTarget?.username} (${banTarget?.email || "registered user"}) will immediately terminate all active sessions and block future sign-ins until unbanned.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {!banTarget?.is_banned && (
            <div className="space-y-1.5">
              <Label htmlFor="admin-ban-reason" className="text-xs">
                Ban Reason (optional)
              </Label>
              <Input
                id="admin-ban-reason"
                value={banReasonInput}
                onChange={(e) => setBanReasonInput(e.target.value)}
                placeholder="e.g., Spam, copyright abuse, or policy violation"
                maxLength={250}
              />
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={admin.banUser.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void handleConfirmBan();
              }}
              disabled={admin.banUser.isPending}
              className={
                banTarget?.is_banned
                  ? ""
                  : "bg-destructive text-destructive-foreground hover:bg-destructive/90"
              }
            >
              {admin.banUser.isPending ? "Updating..." : banTarget?.is_banned ? "Confirm Unban" : "Ban Immediately"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Complete Permanent Account Deletion Dialog */}
      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !admin.deleteUserAccount.isPending) {
            setDeleteTarget(null);
            setDeleteConfirmText("");
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-destructive">
              Permanently Delete User Account?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This immediately signs out{" "}
              <strong>{deleteTarget?.display_name || deleteTarget?.username}</strong>{" "}
              {deleteTarget?.email ? `(${deleteTarget.email}) ` : ""}and permanently erases their
              profile, shelves, notes, uploaded books, author channel, storage files, and login credentials. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="admin-delete-confirm" className="text-xs">
              Type <strong>DELETE</strong> to confirm permanent deletion
            </Label>
            <Input
              id="admin-delete-confirm"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder="DELETE"
              autoComplete="off"
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={admin.deleteUserAccount.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => void handleConfirmDeleteAccount(e)}
              disabled={
                deleteConfirmText.trim().toUpperCase() !== "DELETE" ||
                admin.deleteUserAccount.isPending
              }
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {admin.deleteUserAccount.isPending ? "Deleting..." : "Delete Account Completely"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
