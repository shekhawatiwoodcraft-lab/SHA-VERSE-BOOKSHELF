import type { Express, Request, Response } from "express";
import type { StrictAuthResult } from "../promotions/statusViewsApi";
import { APP_OWNER_EMAIL } from "../../modules/bookshelf/lib/uploadAccess";
import {
  canAssignRoleTransition,
  canBanOrUnbanUser,
  canDeleteUserAccountByAdmin,
  isRootOwnerAccount,
  isValidAppRole,
  isValidRoleAssignmentEmail,
  normalizeRoleEmail,
  type AdminManagedUser,
  type AppRole,
} from "../../modules/admin/lib/adminRoleAccess";
import {
  cleanupUserStorageWithAdminKey,
  cleanupUserTablesWithAdminKey,
} from "../account/deleteAccountServer";

export interface AdminRoutesDeps {
  verifyStrictAuth: (req: Request) => Promise<StrictAuthResult>;
  checkRateLimit: (key: string, maxReq?: number) => boolean;
  getAllowedOrigins: () => Set<string>;
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseSecretKey: string;
  fetchImpl?: typeof fetch;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

async function lookupTargetAuthEmail(params: {
  baseUrl: string;
  secretKey?: string;
  userId: string;
  fetchImpl: typeof fetch;
}): Promise<string | null> {
  const { baseUrl, secretKey, userId, fetchImpl } = params;
  if (!secretKey || !userId) return null;
  try {
    const resp = await fetchImpl(`${baseUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
      headers: {
        apikey: secretKey,
        Authorization: `Bearer ${secretKey}`,
      },
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { email?: string; user?: { email?: string } };
    return data.email || data.user?.email || null;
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
        const hasBanSupport = rows.length === 0 || Object.prototype.hasOwnProperty.call(rows[0], "is_banned");
        if ((hasEmailSupport && hasBanSupport) || !supabaseSecretKey) {
          return res.json({
            users: rows,
            emailSupported: hasEmailSupport,
            banSupported: hasBanSupport,
            source: "rpc",
          });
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
              banned_until?: string | null;
              app_metadata?: { provider?: string };
              user_metadata?: { full_name?: string; name?: string };
            }>;
          };

          let profilesResp = await fetchImpl(
            `${baseUrl}/rest/v1/profiles?select=id,username,display_name,avatar_url,provider,is_deactivated,is_banned,banned_at,ban_reason,created_at&limit=500`,
            {
              headers: {
                apikey: supabaseSecretKey,
                Authorization: `Bearer ${supabaseSecretKey}`,
              },
            },
          );
          if (!profilesResp.ok) {
            profilesResp = await fetchImpl(
              `${baseUrl}/rest/v1/profiles?select=id,username,display_name,avatar_url,provider,is_deactivated,created_at&limit=500`,
              {
                headers: {
                  apikey: supabaseSecretKey,
                  Authorization: `Bearer ${supabaseSecretKey}`,
                },
              },
            );
          }

          const rolesResp = await fetchImpl(`${baseUrl}/rest/v1/user_roles?select=user_id,role&limit=1000`, {
            headers: {
              apikey: supabaseSecretKey,
              Authorization: `Bearer ${supabaseSecretKey}`,
            },
          });

          const profiles = profilesResp.ok
            ? ((await profilesResp.json()) as Array<{
                id: string;
                username?: string;
                display_name?: string;
                avatar_url?: string | null;
                provider?: string | null;
                is_deactivated?: boolean;
                is_banned?: boolean;
                banned_at?: string | null;
                ban_reason?: string | null;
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

          const nowMs = Date.now();
          const merged: AdminManagedUser[] = (authData.users || []).map((u) => {
            const p = profileMap.get(u.id);
            const email = u.email || null;
            const rootOwner = isRootOwnerAccount({ email });
            const roles = rootOwner ? ["admin"] : roleMap.get(u.id) || ["user"];
            const authBanned = Boolean(u.banned_until && Date.parse(u.banned_until) > nowMs);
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
              is_banned: Boolean(p?.is_banned) || authBanned,
              banned_at: p?.banned_at ?? null,
              ban_reason: p?.ban_reason ?? null,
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

          return res.json({ users: merged, emailSupported: true, banSupported: true, source: "admin_api" });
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

    let resolvedTargetEmail = cleanEmail || undefined;
    if (!resolvedTargetEmail && cleanTargetUserId && supabaseSecretKey) {
      resolvedTargetEmail =
        (await lookupTargetAuthEmail({
          baseUrl,
          secretKey: supabaseSecretKey,
          userId: cleanTargetUserId,
          fetchImpl,
        })) || undefined;
    }

    const transition = canAssignRoleTransition({
      actorUserId: auth.userId,
      targetUserId: cleanTargetUserId || undefined,
      targetEmail: resolvedTargetEmail,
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
            error: "Run SQL migration 20261216000000_admin_full_user_authority.sql in Supabase to enable promoting by email.",
            code: "MIGRATION_PENDING",
          });
        }

        const lookupResp = await fetchImpl(`${baseUrl}/auth/v1/admin/users?page=1&per_page=1000`, {
          headers: {
            apikey: supabaseSecretKey,
            Authorization: `Bearer ${supabaseSecretKey}`,
          },
        });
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

  app.post("/api/admin/users/:userId/ban", async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }

    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit(`admin_ban:${auth.userId}`, 60)) {
      return res.status(429).json({ error: "Too many ban updates. Please wait a moment.", code: "RATE_LIMITED" });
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

    const rawId = Array.isArray(req.params.userId) ? req.params.userId[0] : req.params.userId;
    const targetUserId = String(rawId || "").trim();
    if (!targetUserId || !UUID_REGEX.test(targetUserId)) {
      return res.status(400).json({ error: "Valid target user ID is required.", code: "INVALID_USER_ID" });
    }

    const body = (req.body || {}) as { banned?: boolean; reason?: string; targetEmail?: string };
    const banned = body.banned !== false;
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "";

    let targetEmail = body.targetEmail ? normalizeRoleEmail(body.targetEmail) : null;
    if (!targetEmail && supabaseSecretKey) {
      targetEmail = await lookupTargetAuthEmail({
        baseUrl,
        secretKey: supabaseSecretKey,
        userId: targetUserId,
        fetchImpl,
      });
    }

    const guard = canBanOrUnbanUser({
      actorUserId: auth.userId,
      targetUserId,
      targetEmail,
      banned,
    });
    if (!guard.allowed) {
      return res.status(400).json({ error: guard.reason, code: "BAN_GUARD_REJECTED" });
    }

    try {
      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/admin_set_user_ban`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({
          p_target_user_id: targetUserId,
          p_banned: banned,
          p_reason: reason || null,
        }),
      });
      const rpcBody = (await parseJsonSafe(rpcResp)) as Record<string, unknown> | null;

      if (supabaseSecretKey) {
        await fetchImpl(`${baseUrl}/auth/v1/admin/users/${encodeURIComponent(targetUserId)}`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            apikey: supabaseSecretKey,
            Authorization: `Bearer ${supabaseSecretKey}`,
          },
          body: JSON.stringify({ ban_duration: banned ? "876000h" : "none" }),
        }).catch(() => undefined);

        if (banned) {
          await fetchImpl(`${baseUrl}/auth/v1/admin/users/${encodeURIComponent(targetUserId)}/logout`, {
            method: "POST",
            headers: {
              apikey: supabaseSecretKey,
              Authorization: `Bearer ${supabaseSecretKey}`,
            },
          }).catch(() => undefined);
        }
      }

      if (rpcResp.ok) {
        return res.json({
          success: true,
          user_id: targetUserId,
          is_banned: banned,
          ban_reason: reason || null,
          ...(rpcBody && typeof rpcBody === "object" && !Array.isArray(rpcBody) ? rpcBody : {}),
        });
      }

      if (isMissingRpcError(rpcResp.status, rpcBody as { code?: string; message?: string } | null)) {
        if (!supabaseSecretKey) {
          return res.status(503).json({
            error: "Run SQL migration 20261216000000_admin_full_user_authority.sql in Supabase to enable instant user banning.",
            code: "MIGRATION_PENDING",
          });
        }

        const profilePatchResp = await fetchImpl(
          `${baseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(targetUserId)}`,
          {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              apikey: supabaseSecretKey,
              Authorization: `Bearer ${supabaseSecretKey}`,
              Prefer: "return=minimal",
            },
            body: JSON.stringify({
              is_banned: banned,
              banned_at: banned ? new Date().toISOString() : null,
              ban_reason: banned ? reason || null : null,
              banned_by: banned ? auth.userId : null,
            }),
          },
        );
        if (!profilePatchResp.ok) {
          // If is_banned column doesn't exist yet on profiles, fall back to is_deactivated + session wipe
          await fetchImpl(`${baseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(targetUserId)}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              apikey: supabaseSecretKey,
              Authorization: `Bearer ${supabaseSecretKey}`,
              Prefer: "return=minimal",
            },
            body: JSON.stringify({
              is_deactivated: banned,
              deactivated_at: banned ? new Date().toISOString() : null,
            }),
          });
        }

        if (banned) {
          await fetchImpl(`${baseUrl}/rest/v1/user_sessions?user_id=eq.${encodeURIComponent(targetUserId)}`, {
            method: "DELETE",
            headers: {
              apikey: supabaseSecretKey,
              Authorization: `Bearer ${supabaseSecretKey}`,
            },
          }).catch(() => undefined);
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
            action: banned ? "ban_user" : "unban_user",
            target_type: "user",
            target_id: targetUserId,
            metadata: { banned, reason: reason || "", target_email: targetEmail || "" },
          }),
        }).catch(() => undefined);

        return res.json({
          success: true,
          user_id: targetUserId,
          is_banned: banned,
          ban_reason: reason || null,
        });
      }

      return res.status(rpcResp.status >= 400 ? rpcResp.status : 400).json({
        error: (rpcBody?.message as string) || "Could not update user ban status.",
        code: (rpcBody?.code as string) || "BAN_UPDATE_FAILED",
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to update user ban status.",
        code: "ADMIN_BAN_ERROR",
      });
    }
  });

  const handleAdminDeleteUser = async (req: Request, res: Response) => {
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }

    const auth = await verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId || !auth.token) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit(`admin_delete_user:${auth.userId}`, 30)) {
      return res.status(429).json({ error: "Too many deletion requests. Please wait a moment.", code: "RATE_LIMITED" });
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

    const rawId = Array.isArray(req.params.userId) ? req.params.userId[0] : req.params.userId;
    const targetUserId = String(rawId || "").trim();
    if (!targetUserId || !UUID_REGEX.test(targetUserId)) {
      return res.status(400).json({ error: "Valid target user ID is required.", code: "INVALID_USER_ID" });
    }

    let targetEmail =
      typeof req.body?.targetEmail === "string" ? normalizeRoleEmail(req.body.targetEmail) : null;
    if (!targetEmail && supabaseSecretKey) {
      targetEmail = await lookupTargetAuthEmail({
        baseUrl,
        secretKey: supabaseSecretKey,
        userId: targetUserId,
        fetchImpl,
      });
    }

    const guard = canDeleteUserAccountByAdmin({
      actorUserId: auth.userId,
      targetUserId,
      targetEmail,
    });
    if (!guard.allowed) {
      return res.status(400).json({ error: guard.reason, code: "DELETE_GUARD_REJECTED" });
    }

    try {
      if (supabaseSecretKey) {
        await cleanupUserStorageWithAdminKey({
          supabaseUrl: baseUrl,
          serviceKey: supabaseSecretKey,
          userId: targetUserId,
          fetchImpl,
        });

        await fetchImpl(`${baseUrl}/rest/v1/audit_logs`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: supabaseSecretKey,
            Authorization: `Bearer ${supabaseSecretKey}`,
          },
          body: JSON.stringify({
            actor_id: auth.userId,
            action: "delete_user_account",
            target_type: "user",
            target_id: targetUserId,
            metadata: { target_email: targetEmail || "" },
          }),
        }).catch(() => undefined);

        await cleanupUserTablesWithAdminKey({
          supabaseUrl: baseUrl,
          serviceKey: supabaseSecretKey,
          userId: targetUserId,
          fetchImpl,
        });

        const authDeleteRes = await fetchImpl(
          `${baseUrl}/auth/v1/admin/users/${encodeURIComponent(targetUserId)}`,
          {
            method: "DELETE",
            headers: {
              apikey: supabaseSecretKey,
              Authorization: `Bearer ${supabaseSecretKey}`,
            },
          },
        );
        if (!authDeleteRes.ok && authDeleteRes.status !== 404) {
          const text = await authDeleteRes.text().catch(() => "");
          return res.status(500).json({
            error: `Could not complete auth deletion (${authDeleteRes.status}): ${text.slice(0, 160)}`,
            code: "AUTH_DELETE_FAILED",
          });
        }

        return res.json({ success: true, user_id: targetUserId, method: "server_admin" });
      }

      const rpcResp = await fetchImpl(`${baseUrl}/rest/v1/rpc/admin_delete_user_account`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({ p_target_user_id: targetUserId }),
      });
      const rpcBody = (await parseJsonSafe(rpcResp)) as Record<string, unknown> | null;
      if (rpcResp.ok) {
        return res.json({
          success: true,
          user_id: targetUserId,
          method: "rpc",
          ...(rpcBody && typeof rpcBody === "object" && !Array.isArray(rpcBody) ? rpcBody : {}),
        });
      }

      if (isMissingRpcError(rpcResp.status, rpcBody as { code?: string; message?: string } | null)) {
        return res.status(503).json({
          error: "Run SQL migration 20261216000000_admin_full_user_authority.sql in Supabase to enable full admin account deletion.",
          code: "MIGRATION_PENDING",
        });
      }

      return res.status(rpcResp.status >= 400 ? rpcResp.status : 400).json({
        error: (rpcBody?.message as string) || "Could not delete user account.",
        code: (rpcBody?.code as string) || "DELETE_USER_FAILED",
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to delete user account.",
        code: "ADMIN_DELETE_ERROR",
      });
    }
  };

  app.delete("/api/admin/users/:userId", handleAdminDeleteUser);
  app.post("/api/admin/users/:userId/delete", handleAdminDeleteUser);
}
