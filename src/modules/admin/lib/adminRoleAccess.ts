import { isOwnerEmail } from "@/modules/bookshelf/lib/uploadAccess";

export type AppRole = "admin" | "moderator" | "user";

export interface AdminManagedUser {
  user_id: string;
  username: string;
  display_name: string;
  email?: string | null;
  avatar_url: string | null;
  provider: string | null;
  is_deactivated: boolean;
  created_at: string;
  is_root_owner?: boolean;
  roles: string[];
}

export interface RoleTransitionCheck {
  allowed: boolean;
  reason?: string;
}

const VALID_ROLES = new Set<AppRole>(["admin", "moderator", "user"]);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeRoleEmail(email?: string | null): string {
  return (email ?? "").trim().toLowerCase();
}

export function isValidRoleAssignmentEmail(email?: string | null): boolean {
  const normalized = normalizeRoleEmail(email);
  return normalized.length >= 5 && normalized.length <= 254 && EMAIL_REGEX.test(normalized);
}

export function isValidAppRole(role?: string | null): role is AppRole {
  return typeof role === "string" && VALID_ROLES.has(role as AppRole);
}

export function isRootOwnerAccount(params: {
  email?: string | null;
  isRootOwner?: boolean | null;
}): boolean {
  return Boolean(params.isRootOwner) || isOwnerEmail(params.email);
}

export function resolvePrimaryRole(params: {
  roles?: string[] | null;
  email?: string | null;
  isRootOwner?: boolean | null;
}): AppRole {
  if (isRootOwnerAccount({ email: params.email, isRootOwner: params.isRootOwner })) {
    return "admin";
  }
  const normalizedRoles = (params.roles || []).map((r) => String(r || "").toLowerCase());
  if (normalizedRoles.includes("admin")) return "admin";
  if (normalizedRoles.includes("moderator")) return "moderator";
  return "user";
}

export function canAssignRoleTransition(params: {
  actorUserId?: string | null;
  targetUserId?: string | null;
  targetEmail?: string | null;
  targetIsRootOwner?: boolean | null;
  nextRole: string;
}): RoleTransitionCheck {
  if (!isValidAppRole(params.nextRole)) {
    return {
      allowed: false,
      reason: "Invalid role selected. Choose admin, moderator, or user.",
    };
  }

  if (
    isRootOwnerAccount({
      email: params.targetEmail,
      isRootOwner: params.targetIsRootOwner,
    }) &&
    params.nextRole !== "admin"
  ) {
    return {
      allowed: false,
      reason: "Root App Owner role is permanently protected and cannot be revoked.",
    };
  }

  if (
    params.actorUserId &&
    params.targetUserId &&
    params.actorUserId === params.targetUserId &&
    params.nextRole !== "admin"
  ) {
    return {
      allowed: false,
      reason: "You cannot revoke your own App Admin access while signed in.",
    };
  }

  return { allowed: true };
}

export function getRoleDisplayLabel(params: {
  roles?: string[] | null;
  email?: string | null;
  isRootOwner?: boolean | null;
}): "Root Owner" | "App Admin" | "Moderator" | "User" {
  if (isRootOwnerAccount({ email: params.email, isRootOwner: params.isRootOwner })) {
    return "Root Owner";
  }
  const role = resolvePrimaryRole(params);
  if (role === "admin") return "App Admin";
  if (role === "moderator") return "Moderator";
  return "User";
}

export function filterAdminUsers(
  users: AdminManagedUser[],
  searchQuery: string,
  roleFilter: "all" | AppRole = "all",
): AdminManagedUser[] {
  const q = searchQuery.trim().toLowerCase();
  return users.filter((user) => {
    const primaryRole = resolvePrimaryRole({
      roles: user.roles,
      email: user.email,
      isRootOwner: user.is_root_owner,
    });
    if (roleFilter !== "all" && primaryRole !== roleFilter) {
      return false;
    }
    if (!q) return true;
    const haystacks = [
      user.display_name,
      user.username,
      user.email || "",
      user.user_id,
      getRoleDisplayLabel({
        roles: user.roles,
        email: user.email,
        isRootOwner: user.is_root_owner,
      }),
    ];
    return haystacks.some((val) => val.toLowerCase().includes(q));
  });
}

export function summarizeRoleCounts(users: AdminManagedUser[]): {
  total: number;
  admins: number;
  moderators: number;
  standardUsers: number;
} {
  let admins = 0;
  let moderators = 0;
  let standardUsers = 0;

  for (const user of users) {
    const role = resolvePrimaryRole({
      roles: user.roles,
      email: user.email,
      isRootOwner: user.is_root_owner,
    });
    if (role === "admin") admins += 1;
    else if (role === "moderator") moderators += 1;
    else standardUsers += 1;
  }

  return {
    total: users.length,
    admins,
    moderators,
    standardUsers,
  };
}
