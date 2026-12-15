import type { Express, Request, Response } from "express";
import type { StrictAuthResult } from "../promotions/statusViewsApi";
import { APP_OWNER_EMAIL } from "../../modules/bookshelf/lib/uploadAccess";
import {
  canAssignRoleTransition,
  isRootOwnerAccount,
  isValidAppRole,
  isValidRoleAssignmentEmail,
  normalizeRoleEmail,
  type AdminManagedUser,
  type AppRole,
} from "../../modules/admin/lib/adminRoleAccess";

export interface AdminRoutesDeps {
  verifyStrictAuth: (req: Request) => Promise<StrictAuthResult>;
  checkRateLimit: (key: string, maxReq?: number) => boolean;
  getAllowedOrigins: () => Set<string>;
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseSecretKey: string;
  fetchImpl?: typeof fetch;
}

function isSameOriginMutationAllowed(req: Request, allowedOrigins: Set<string>): boolean {
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.trim()) {
    return allowedOrigins.has(origin.trim());
  }
  const hasCustomHeader = req.headers["x-requested-with"] === "XMLHttpRequest";
  const hasBearer =
    typeof req.headers.authorization === "string" && req.headers.authorization.startsWith("Bearer ");
  return hasCustomHeader || hasBearer || req.headers.origin === undefined;
}

function isMissingRpcError(status: number, body: { code?: string; message?: string } | null): boolean {
  return (
    status === 404 ||
    body?.code === "PGRST202" ||
    /could not find the function/i.test(String(body?.message || ""))
  );
}

async function parseJsonSafe(resp: globalThis.Response): Promise<Record<string, unknown> | unknown[] | null> {
  try {
    const text = await resp.text();
    if (!text) return null;
    return JSON.parse(text) as Record<string, unknown> | unknown[];
  } catch {
    return null;
  }
}

export async function isCallerAdminServer(params: {
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseSecretKey?: string;
  userToken?: string | null;
  userId?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  const {
    supabaseUrl,
    supabaseAnonKey,
    supabaseSecretKey,
    userToken,
    userId,
    fetchImpl = fetch,
  } = params;
  const baseUrl = supabaseUrl.replace(/\/+$/, "");
  if (!baseUrl || !supabaseAnonKey || !userToken) return false;

  try {
    const userResp = await fetchImpl(`${baseUrl}/auth/v1/user`, {
      headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${userToken}` },
    });
    if (userResp.ok) {
      const userJson = (await userResp.json()) as { email?: string; id?: string };
      if (normalizeRoleEmail(userJson.email) === APP_OWNER_EMAIL) {
        return true;
      }
      const resolvedId = userJson.id || userId || "";
      if (resolvedId) {
        const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/is_admin`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${userToken}`,
          },
          body: JSON.stringify({ _user_id: resolvedId }),
        });
        if (rpcResp.ok) {
          const isAdm = (await rpcResp.json()) as boolean;
          if (isAdm) return true;
        }
      }
    }
  } catch {
    // Fallback below if secret key is configured
  }

  if (supabaseSecretKey && userId) {
    try {
      const roleResp = await fetchImpl(
        `${baseUrl}/rest/v1/user_roles?user_id=eq.${encodeURIComponent(userId)}&role=eq.admin&select=role&limit=1`,
        {
          headers: {
            apikey: supabaseSecretKey,
            Authorization: `Bearer ${supabaseSecretKey}`,
          },
        },
      );
      if (roleResp.ok) {
        const rows = (await roleResp.json()) as Array<{ role?: string }>;
        if (Array.isArray(rows) && rows.length > 0) return true;
      }
    } catch {
      /* ignore */
    }
  }

  return false;
}

export function registerAdminRoutes(app: Express, deps: AdminRoutesDeps): void {
  const {
    verifyStrictAuth,
    checkRateLimit,
    getAllowedOrigins,
    supabaseUrl,
    supabaseAnonKey,
    supabaseSecretKey,
    fetchImpl = fetch,
  } = deps;
  const baseUrl = supabaseUrl.replace(/\/+$/, "");

  app.get("/api/admin/users", async (req: Request, res: Response) => {
    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit(`admin_users:${auth.userId}`, 90)) {
      return res.status(429).json({ error: "Too many admin requests.", code: "RATE_LIMITED" });
    }

    const isAdmin = await isCallerAdminServer({
      supabaseUrl: baseUrl,
      supabaseAnonKey,
      supabaseSecretKey,
      userToken: auth.token,
      userId: auth.userId,
      fetchImpl,
    });
    if (!isAdmin) {
      return res.status(403).json({ error: "Admin authorization required.", code: "FORBIDDEN" });
    }

    try {
      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/admin_list_users_with_roles`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: "{}",
      });
      const rpcPayload = await parseJsonSafe(rpcResp);

      if (rpcResp.ok && Array.isArray(rpcPayload)) {
        const rows = rpcPayload as AdminManagedUser[];
        const hasEmailSupport = rows.length === 0 || Object.prototype.hasOwnProperty.call(rows[0], "email");
        if (hasEmailSupport || !supabaseSecretKey) {
          return res.json({ users: rows, emailSupported: hasEmailSupport, source: "rpc" });
        }
      }

      if (supabaseSecretKey) {
        const authUsersResp = await fetchImpl(`${baseUrl}/auth/v1/admin/users?page=1&per_page=500`, {
          headers: {
            apikey: supabaseSecretKey,
            Authorization: `Bearer ${supabaseSecretKey}`,
          },
        });
        if (authUsersResp.ok) {
          const authData = (await authUsersResp.json()) as {
            users?: Array<{
              id: string;
              email?: string;
              created_at?: string;
              app_metadata?: { provider?: string };
              user_metadata?: { full_name?: string; name?: string };
            }>;
          };
          const [profilesResp, rolesResp] = await Promise.all([
            fetchImpl(
              `${baseUrl}/rest/v1/profiles?select=id,username,display_name,avatar_url,provider,is_deactivated,created_at&limit=500`,
              {
                headers: {
                  apikey: supabaseSecretKey,
                  Authorization: `Bearer ${supabaseSecretKey}`,
                },
              },
            ),
            fetchImpl(`${baseUrl}/rest/v1/user_roles?select=user_id,role&limit=1000`, {
              headers: {
                apikey: supabaseSecretKey,
                Authorization: `Bearer ${supabaseSecretKey}`,
              },
            }),
          ]);

          const profiles = profilesResp.ok
            ? ((await profilesResp.json()) as Array<{
                id: string;
                username?: string;
                display_name?: string;
                avatar_url?: string | null;
                provider?: string | null;
                is_deactivated?: boolean;
                created_at?: string;
              }>)
            : [];
          const roleRows = rolesResp.ok
            ? ((await rolesResp.json()) as Array<{ user_id: string; role: string }>)
            : [];

          const profileMap = new Map(profiles.map((p) => [p.id, p]));
          const roleMap = new Map<string, string[]>();
          for (const rr of roleRows) {
            const list = roleMap.get(rr.user_id) || [];
            list.push(rr.role);
            roleMap.set(rr.user_id, list);
          }

          const merged: AdminManagedUser[] = (authData.users || []).map((u) => {
            const p = profileMap.get(u.id);
            const email = u.email || null;
            const rootOwner = isRootOwnerAccount({ email });
            const roles = rootOwner ? ["admin"] : roleMap.get(u.id) || ["user"];
            return {
              user_id: u.id,
              username: p?.username || (email ? email.split("@")[0] : "reader"),
              display_name:
                p?.display_name ||
                u.user_metadata?.full_name ||
                u.user_metadata?.name ||
                (email ? email.split("@")[0] : "Sha-Verse Reader"),
              email,
              avatar_url: p?.avatar_url ?? null,
              provider: p?.provider || u.app_metadata?.provider || "email",
              is_deactivated: Boolean(p?.is_deactivated),
              created_at: p?.created_at || u.created_at || new Date().toISOString(),
              is_root_owner: rootOwner,
              roles,
            };
          });

          merged.sort((a, b) => {
            if (a.is_root_owner !== b.is_root_owner) return a.is_root_owner ? -1 : 1;
            const aAdmin = a.roles.includes("admin");
            const bAdmin = b.roles.includes("admin");
            if (aAdmin !== bAdmin) return aAdmin ? -1 : 1;
            return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
          });

          return res.json({ users: merged, emailSupported: true, source: "admin_api" });
        }
      }

      const errObj = !Array.isArray(rpcPayload)
        ? (rpcPayload as { code?: string; message?: string } | null)
        : null;
      return res.status(rpcResp.status >= 400 ? rpcResp.status : 500).json({
        error: errObj?.message || "Failed to load platform users.",
        code: errObj?.code || "ADMIN_USERS_FAILED",
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to load users.",
        code: "ADMIN_USERS_ERROR",
      });
    }
  });

  app.post("/api/admin/roles", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }

    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit(`admin_roles:${auth.userId}`, 60)) {
      return res.status(429).json({ error: "Too many role updates. Please wait a moment.", code: "RATE_LIMITED" });
    }

    const isAdmin = await isCallerAdminServer({
      supabaseUrl: baseUrl,
      supabaseAnonKey,
      supabaseSecretKey,
      userToken: auth.token,
      userId: auth.userId,
      fetchImpl,
    });
    if (!isAdmin) {
      return res.status(403).json({ error: "Admin authorization required.", code: "FORBIDDEN" });
    }

    const body = (req.body || {}) as {
      targetUserId?: string;
      email?: string;
      role?: string;
    };
    const role = typeof body.role === "string" ? body.role.trim().toLowerCase() : "";
    if (!isValidAppRole(role)) {
      return res.status(400).json({ error: "Invalid role. Choose admin, moderator, or user.", code: "INVALID_ROLE" });
    }

    const cleanEmail = body.email ? normalizeRoleEmail(body.email) : "";
    const cleanTargetUserId = typeof body.targetUserId === "string" ? body.targetUserId.trim() : "";

    if (!cleanEmail && !cleanTargetUserId) {
      return res.status(400).json({
        error: "Provide either targetUserId or a registered user email address.",
        code: "MISSING_TARGET",
      });
    }
    if (cleanEmail && !isValidRoleAssignmentEmail(cleanEmail)) {
      return res.status(400).json({ error: "Please enter a valid email address.", code: "INVALID_EMAIL" });
    }

    const transition = canAssignRoleTransition({
      actorUserId: auth.userId,
      targetUserId: cleanTargetUserId || undefined,
      targetEmail: cleanEmail || undefined,
      nextRole: role as AppRole,
    });
    if (!transition.allowed) {
      return res.status(400).json({ error: transition.reason, code: "ROLE_GUARD_REJECTED" });
    }

    try {
      if (cleanEmail) {
        const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/admin_set_user_role_by_email`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${auth.token}`,
          },
          body: JSON.stringify({ p_email: cleanEmail, p_role: role }),
        });
        const rpcBody = (await parseJsonSafe(rpcResp)) as Record<string, unknown> | null;
        if (rpcResp.ok) {
          return res.json({
            success: true,
            user_id: rpcBody?.user_id || cleanTargetUserId,
            email: rpcBody?.email || cleanEmail,
            role,
          });
        }

        if (!isMissingRpcError(rpcResp.status, rpcBody as { code?: string; message?: string } | null)) {
          return res.status(rpcResp.status >= 400 ? rpcResp.status : 400).json({
            error: (rpcBody?.message as string) || "Could not update role for that email.",
            code: (rpcBody?.code as string) || "ROLE_UPDATE_FAILED",
          });
        }

        if (!supabaseSecretKey) {
          return res.status(503).json({
            error: "Run SQL migration 20261215000000_complete_app_admin_delegation.sql in Supabase to enable promoting by email.",
            code: "MIGRATION_PENDING",
          });
        }

        // Admin API fallback when migration is pending but service key is configured
        const lookupResp = await fetchImpl(
          `${baseUrl}/auth/v1/admin/users?page=1&per_page=1000`,
          {
            headers: {
              apikey: supabaseSecretKey,
              Authorization: `Bearer ${supabaseSecretKey}`,
            },
          },
        );
        if (!lookupResp.ok) {
          return res.status(502).json({ error: "Unable to query user accounts." });
        }
        const lookupData = (await lookupResp.json()) as {
          users?: Array<{ id: string; email?: string }>;
        };
        const matched = (lookupData.users || []).find(
          (u) => normalizeRoleEmail(u.email) === cleanEmail,
        );
        if (!matched?.id) {
          return res.status(404).json({
            error: `No registered account found for "${cleanEmail}". Ask them to sign in once first.`,
            code: "USER_NOT_FOUND",
          });
        }

        const guarded = canAssignRoleTransition({
          actorUserId: auth.userId,
          targetUserId: matched.id,
          targetEmail: matched.email,
          nextRole: role as AppRole,
        });
        if (!guarded.allowed) {
          return res.status(400).json({ error: guarded.reason, code: "ROLE_GUARD_REJECTED" });
        }

        await fetchImpl(`${baseUrl}/rest/v1/user_roles?user_id=eq.${encodeURIComponent(matched.id)}`, {
          method: "DELETE",
          headers: {
            apikey: supabaseSecretKey,
            Authorization: `Bearer ${supabaseSecretKey}`,
          },
        });
        const insertResp = await fetchImpl(`${baseUrl}/rest/v1/user_roles`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: supabaseSecretKey,
            Authorization: `Bearer ${supabaseSecretKey}`,
            Prefer: "return=minimal",
          },
          body: JSON.stringify({ user_id: matched.id, role }),
        });
        if (!insertResp.ok) {
          return res.status(500).json({ error: "Failed to persist new role." });
        }

        await fetchImpl(`${baseUrl}/rest/v1/audit_logs`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: supabaseSecretKey,
            Authorization: `Bearer ${supabaseSecretKey}`,
          },
          body: JSON.stringify({
            actor_id: auth.userId,
            action: "set_user_role_by_email",
            target_type: "user",
            target_id: matched.id,
            metadata: { role, target_email: matched.email || cleanEmail },
          }),
        }).catch(() => undefined);

        return res.json({
          success: true,
          user_id: matched.id,
          email: matched.email || cleanEmail,
          role,
        });
      }

      // Target by user ID
      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/admin_set_user_role`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({ p_target_user_id: cleanTargetUserId, p_role: role }),
      });
      const rpcBody = (await parseJsonSafe(rpcResp)) as Record<string, unknown> | null;
      if (!rpcResp.ok) {
        return res.status(rpcResp.status >= 400 ? rpcResp.status : 400).json({
          error: (rpcBody?.message as string) || "Could not update user role.",
          code: (rpcBody?.code as string) || "ROLE_UPDATE_FAILED",
        });
      }

      return res.json({ success: true, user_id: cleanTargetUserId, role });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to update role.",
        code: "ADMIN_ROLE_ERROR",
      });
    }
  });
}
