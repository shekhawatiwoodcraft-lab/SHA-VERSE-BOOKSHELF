import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { SEO } from "@/components/seo/SEO";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
} from "lucide-react";
import { useAdminPanel } from "@/hooks/useAdminPanel";
import BookshelfHeaderAdsPanel from "@/components/admin/BookshelfHeaderAdsPanel";
import StorageOptimizationPanel from "@/components/admin/StorageOptimizationPanel";
import {
  filterAdminUsers,
  getRoleDisplayLabel,
  isRootOwnerAccount,
  resolvePrimaryRole,
  summarizeRoleCounts,
  type AppRole,
} from "@/modules/admin/lib/adminRoleAccess";

export default function AdminPanel() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const admin = useAdminPanel();
  const [userSearch, setUserSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | AppRole>("all");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<AppRole>("admin");

  const filteredUsers = useMemo(
    () => filterAdminUsers(admin.users, userSearch, roleFilter),
    [admin.users, userSearch, roleFilter],
  );

  const roleCounts = useMemo(() => summarizeRoleCounts(admin.users), [admin.users]);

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
        title: params.role === "admin" ? "App Admin Access Granted" : "Role Updated",
        description:
          params.role === "admin"
            ? `${params.displayName} now has full App Admin access.`
            : `${params.displayName} is now "${params.role}".`,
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
        title: inviteRole === "admin" ? "App Admin Added" : "Role Assigned",
        description:
          inviteRole === "admin"
            ? `${result?.email || inviteEmail.trim()} now has full App Admin access across Admin Panel, Library Workspace, and Upload tools.`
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
      <SEO title="Admin Console — Sha-Verse Bookshelf" description="Role management, content moderation, analytics, and audit logs." path="/admin" />

      <header className="sticky top-0 z-40 bg-card/85 backdrop-blur-lg border-b border-border">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" onClick={() => navigate("/bookshelf")} aria-label="Back to Bookshelf">
              <ArrowLeft className="w-5 h-5" />
            </Button>
            <div>
              <h1 className="text-lg sm:text-xl font-bold flex items-center gap-2">
                <Shield className="w-5 h-5 text-primary" />
                Platform Admin Console
              </h1>
              <p className="text-xs text-muted-foreground">RBAC Governance, Moderation &amp; Audit Trail</p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => navigate("/dashboard")}>
            Library Workspace
          </Button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        {admin.schemaMissing && (
          <Card className="p-4 border-amber-500/40 bg-amber-500/10 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm space-y-1">
              <p className="font-semibold">Admin RPCs Pending SQL Migration</p>
              <p className="text-muted-foreground">
                Run <code>supabase/migrations/20261120000000_bookshelf_management_complete.sql</code> and <code>supabase/migrations/20261215000000_complete_app_admin_delegation.sql</code> in Supabase SQL Editor to enable full admin management.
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

        <Tabs defaultValue="users" className="space-y-4">
          <TabsList className="flex-wrap h-auto justify-start">
            <TabsTrigger value="users">Users &amp; Roles ({admin.users.length})</TabsTrigger>
            <TabsTrigger value="header-ads">Header Name Ads</TabsTrigger>
            <TabsTrigger value="compression">Storage Optimizer</TabsTrigger>
            <TabsTrigger value="reports">Moderation Reports ({admin.reports.length})</TabsTrigger>
            <TabsTrigger value="audit">Audit Logs ({admin.auditLogs.length})</TabsTrigger>
          </TabsList>

          <TabsContent value="users" className="space-y-4">
            {/* Delegate App Admin Access by Email */}
            <Card className="p-4 sm:p-5 space-y-3 border-primary/25 bg-primary/5" data-testid="grant-app-admin-card">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <div className="space-y-1">
                  <h2 className="text-sm sm:text-base font-semibold flex items-center gap-2">
                    <UserPlus className="w-4 h-4 text-primary" />
                    Grant App Admin Access to Any Registered User
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Anyone granted <strong>App Admin</strong> gets complete access to Admin Panel, Library Workspace, Bulk Upload, Header Name Ads, App Status Promotions, Storage Optimizer, and can promote or manage other users.
                  </p>
                </div>
                <Badge variant="outline" className="self-start shrink-0 text-[11px]">
                  {roleCounts.admins} {roleCounts.admins === 1 ? "Admin" : "Admins"} Active
                </Badge>
              </div>

              <form onSubmit={handlePromoteByEmail} className="grid grid-cols-1 sm:grid-cols-[1fr_170px_auto] gap-2.5 items-end">
                <div className="space-y-1">
                  <Label htmlFor="admin-promote-email" className="text-xs">User Email Address</Label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <Input
                      id="admin-promote-email"
                      type="email"
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                      placeholder="teammate@gmail.com"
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
                    <option value="admin">App Admin (Full Access)</option>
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
                  {inviteRole === "admin" ? "Make App Admin" : "Assign Role"}
                </Button>
              </form>

              {admin.emailDelegationMissing && !admin.schemaMissing && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  Tip: Run <code>supabase/migrations/20261215000000_complete_app_admin_delegation.sql</code> in Supabase SQL Editor to display user emails directly in this table and unlock SQL email lookup.
                </p>
              )}
            </Card>

            {/* Search & Role Filter Controls */}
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

            <div className="space-y-2">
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

                return (
                  <Card key={u.user_id} className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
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
                          <Badge variant="secondary" className="text-[10px]">
                            {roleLabel}
                          </Badge>
                        ) : null}
                        {isSelf && (
                          <Badge variant="outline" className="text-[10px]">
                            You
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground truncate">
                        {u.email ? `${u.email} · ` : ""}
                        Provider: {u.provider || "email"} · Joined {new Date(u.created_at).toLocaleDateString()}
                        {u.is_deactivated ? " · Deactivated" : ""}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {!isRoot && !isSelf && (
                        <Button
                          type="button"
                          size="sm"
                          variant={currentRole === "admin" ? "outline" : "default"}
                          disabled={admin.setUserRole.isPending}
                          onClick={() =>
                            void handleRoleChange({
                              userId: u.user_id,
                              email: u.email,
                              isRootOwner: u.is_root_owner,
                              displayName: u.display_name || u.username,
                              role: currentRole === "admin" ? "user" : "admin",
                            })
                          }
                          className="h-9 text-xs gap-1"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          {currentRole === "admin" ? "Revoke Admin" : "Make App Admin"}
                        </Button>
                      )}
                      <select
                        aria-label={`Role for ${u.username}`}
                        value={currentRole}
                        disabled={roleLocked || admin.setUserRole.isPending}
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
                        className="h-9 rounded-md border border-input bg-background px-2.5 text-xs disabled:opacity-60"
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
              return (
                <Card key={log.id} className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-semibold">{log.action}</span> on{" "}
                    <span className="text-muted-foreground">{log.target_type}</span>{" "}
                    {targetEmail ? `(${targetEmail})` : log.target_id ? `(${log.target_id})` : ""}
                    {assignedRole ? ` → ${assignedRole}` : ""}
                  </div>
                  <span className="text-muted-foreground">{new Date(log.created_at).toLocaleString()}</span>
                </Card>
              );
            })}
            {admin.auditLogs.length === 0 && (
              <Card className="p-6 text-center text-sm text-muted-foreground">No audit events logged yet.</Card>
            )}
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}
