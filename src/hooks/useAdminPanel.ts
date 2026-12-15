import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { isSchemaMissingError } from "@/integrations/supabase/config";
import { useAuth } from "@/contexts/AuthContext";
import { useAppOwner } from "@/hooks/useAppOwner";
import { useRealtimeScope } from "@/hooks/useRealtimeScope";
import { resolveClientApiUrl } from "@/lib/ai/apiBase";
import {
  canAssignRoleTransition,
  isValidRoleAssignmentEmail,
  normalizeRoleEmail,
  type AdminManagedUser,
  type AppRole,
} from "@/modules/admin/lib/adminRoleAccess";

export interface PlatformAdminStats {
  total_users: number;
  total_books: number;
  total_channels: number;
  total_shelves: number;
  total_reading_sessions: number;
  pending_reports: number;
  active_sessions: number;
}

export type AdminUserRow = AdminManagedUser;

export interface BookReportAdminRow {
  id: string;
  book_id: string;
  reporter_id: string;
  reason: string;
  description: string | null;
  contact_email: string | null;
  status: "pending" | "reviewing" | "resolved" | "rejected";
  admin_notes: string | null;
  created_at: string;
  book?: {
    id: string;
    title: string;
    author: string;
  } | null;
}

export interface AuditLogRow {
  id: string;
  actor_id: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

function isMissingFunctionError(err: unknown): boolean {
  const code = (err as { code?: string })?.code || "";
  const msg = err instanceof Error ? err.message : String((err as { message?: string })?.message || "");
  return code === "PGRST202" || /could not find the function/i.test(msg);
}

export function useAdminPanel() {
  const { user, session } = useAuth();
  const { isAppOwner, isLoading: ownerLoading } = useAppOwner();
  const queryClient = useQueryClient();

  useRealtimeScope([
    isAppOwner ? "admin" : null,
    isAppOwner ? "global:books" : null,
    isAppOwner ? "profiles:public" : null,
  ]);

  const statsQuery = useQuery({
    queryKey: ["admin-platform-stats"],
    enabled: isAppOwner,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_get_platform_stats" as never);
      if (error) {
        if (isSchemaMissingError(error)) return { stats: null as PlatformAdminStats | null, schemaMissing: true };
        throw error;
      }
      return { stats: data as PlatformAdminStats, schemaMissing: false };
    },
  });

  const usersQuery = useQuery({
    queryKey: ["admin-users-roles"],
    enabled: isAppOwner,
    queryFn: async () => {
      const token = session?.access_token;
      if (token) {
        try {
          const resp = await fetch(resolveClientApiUrl("/api/admin/users"), {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          });
          if (resp.ok) {
            const payload = (await resp.json()) as {
              users?: AdminUserRow[];
              emailSupported?: boolean;
            };
            if (Array.isArray(payload.users)) {
              return {
                rows: payload.users,
                schemaMissing: false,
                emailDelegationMissing: payload.emailSupported === false,
              };
            }
          }
        } catch {
          // Fall back cleanly to direct Supabase RPC when running without Express proxy
        }
      }

      const { data, error } = await supabase.rpc("admin_list_users_with_roles" as never);
      if (error) {
        if (isSchemaMissingError(error)) {
          return {
            rows: [] as AdminUserRow[],
            schemaMissing: true,
            emailDelegationMissing: true,
          };
        }
        throw error;
      }
      const rows = (data || []) as AdminUserRow[];
      const hasEmailCol = rows.length === 0 || Object.prototype.hasOwnProperty.call(rows[0], "email");
      return {
        rows,
        schemaMissing: false,
        emailDelegationMissing: !hasEmailCol,
      };
    },
  });

  const reportsQuery = useQuery({
    queryKey: ["admin-book-reports"],
    enabled: isAppOwner,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("book_reports")
        .select("id, book_id, reporter_id, reason, description, contact_email, status, admin_notes, created_at, book:books(id, title, author)")
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) {
        if (isSchemaMissingError(error)) return { rows: [] as BookReportAdminRow[], schemaMissing: true };
        throw error;
      }
      return { rows: (data || []) as unknown as BookReportAdminRow[], schemaMissing: false };
    },
  });

  const auditLogsQuery = useQuery({
    queryKey: ["admin-audit-logs"],
    enabled: isAppOwner,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("audit_logs" as never)
        .select("*")
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) {
        if (isSchemaMissingError(error)) return { rows: [] as AuditLogRow[], schemaMissing: true };
        throw error;
      }
      return { rows: (data || []) as AuditLogRow[], schemaMissing: false };
    },
  });

  const invalidateAfterRoleChange = () => {
    void queryClient.invalidateQueries({ queryKey: ["admin-users-roles"] });
    void queryClient.invalidateQueries({ queryKey: ["admin-audit-logs"] });
    void queryClient.invalidateQueries({ queryKey: ["admin-platform-stats"] });
    void queryClient.invalidateQueries({ queryKey: ["app-owner-check"] });
  };

  const setUserRole = useMutation({
    mutationFn: async ({
      targetUserId,
      targetEmail,
      targetIsRootOwner,
      role,
    }: {
      targetUserId: string;
      targetEmail?: string | null;
      targetIsRootOwner?: boolean | null;
      role: AppRole;
    }) => {
      const guard = canAssignRoleTransition({
        actorUserId: user?.id,
        targetUserId,
        targetEmail,
        targetIsRootOwner,
        nextRole: role,
      });
      if (!guard.allowed) {
        throw new Error(guard.reason || "This role change is not permitted.");
      }

      const { error } = await supabase.rpc("admin_set_user_role" as never, {
        p_target_user_id: targetUserId,
        p_role: role,
      } as never);

      if (!error) return;

      // Fallback through backend route if available
      const token = session?.access_token;
      if (token) {
        const resp = await fetch(resolveClientApiUrl("/api/admin/roles"), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "X-Requested-With": "XMLHttpRequest",
          },
          body: JSON.stringify({ targetUserId, role }),
        });
        if (resp.ok) return;
        const body = (await resp.json().catch(() => null)) as { error?: string } | null;
        if (body?.error) throw new Error(body.error);
      }

      throw error;
    },
    onSuccess: invalidateAfterRoleChange,
  });

  const setUserRoleByEmail = useMutation({
    mutationFn: async ({ email, role }: { email: string; role: AppRole }) => {
      const cleanEmail = normalizeRoleEmail(email);
      if (!isValidRoleAssignmentEmail(cleanEmail)) {
        throw new Error("Please enter a valid user email address.");
      }

      const guard = canAssignRoleTransition({
        actorUserId: user?.id,
        targetEmail: cleanEmail,
        nextRole: role,
      });
      if (!guard.allowed) {
        throw new Error(guard.reason || "This role assignment is not permitted.");
      }

      const { data, error } = await supabase.rpc("admin_set_user_role_by_email" as never, {
        p_email: cleanEmail,
        p_role: role,
      } as never);

      if (!error) {
        return data as { success?: boolean; user_id?: string; email?: string; role?: AppRole };
      }

      const token = session?.access_token;
      if (token && isMissingFunctionError(error)) {
        const resp = await fetch(resolveClientApiUrl("/api/admin/roles"), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "X-Requested-With": "XMLHttpRequest",
          },
          body: JSON.stringify({ email: cleanEmail, role }),
        });
        const body = (await resp.json().catch(() => null)) as {
          success?: boolean;
          user_id?: string;
          email?: string;
          role?: AppRole;
          error?: string;
        } | null;
        if (resp.ok) {
          return body || { success: true, email: cleanEmail, role };
        }
        if (body?.error) throw new Error(body.error);
      }

      if (isMissingFunctionError(error)) {
        throw new Error(
          "Email-based promotion needs SQL migration 20261215000000_complete_app_admin_delegation.sql in Supabase (or select the user from the list below).",
        );
      }

      throw error;
    },
    onSuccess: invalidateAfterRoleChange,
  });

  const updateReportStatus = useMutation({
    mutationFn: async ({
      reportId,
      status,
      adminNotes,
    }: {
      reportId: string;
      status: "pending" | "reviewing" | "resolved" | "rejected";
      adminNotes?: string;
    }) => {
      const { error } = await supabase
        .from("book_reports")
        .update({
          status,
          admin_notes: adminNotes?.trim() || null,
          reviewed_at: new Date().toISOString(),
        } as never)
        .eq("id", reportId);
      if (error) throw error;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-book-reports"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-platform-stats"] });
    },
  });

  const schemaMissing = Boolean(
    statsQuery.data?.schemaMissing ||
      usersQuery.data?.schemaMissing ||
      reportsQuery.data?.schemaMissing ||
      auditLogsQuery.data?.schemaMissing,
  );

  return {
    currentUserId: user?.id ?? null,
    currentUserEmail: user?.email ?? null,
    isAppOwner,
    ownerLoading,
    stats: statsQuery.data?.stats ?? null,
    users: usersQuery.data?.rows ?? [],
    reports: reportsQuery.data?.rows ?? [],
    auditLogs: auditLogsQuery.data?.rows ?? [],
    schemaMissing,
    emailDelegationMissing: Boolean(usersQuery.data?.emailDelegationMissing),
    isLoading:
      ownerLoading ||
      (isAppOwner && (statsQuery.isLoading || usersQuery.isLoading || reportsQuery.isLoading)),
    setUserRole,
    setUserRoleByEmail,
    updateReportStatus,
  };
}
