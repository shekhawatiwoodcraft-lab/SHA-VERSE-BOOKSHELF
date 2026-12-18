import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { APP_OWNER_EMAIL } from "../../modules/bookshelf/lib/uploadAccess";
import { registerAdminRoutes } from "./adminRoutes";

const OWNER_UUID = "11111111-1111-4111-8111-111111111111";
const READER_UUID = "22222222-2222-4222-8222-222222222222";
const TARGET_UUID = "33333333-3333-4333-8333-333333333333";

async function startTestApp(fetchImpl: typeof fetch, adminUserId = OWNER_UUID, adminEmail = APP_OWNER_EMAIL) {
  const app = express();
  app.use(express.json());
  registerAdminRoutes(app, {
    verifyStrictAuth: async (req) => {
      const auth = req.headers.authorization;
      if (auth === "Bearer admin-token") {
        return { authenticated: true, userId: adminUserId, token: "admin-token" };
      }
      if (auth === "Bearer reader-token") {
        return { authenticated: true, userId: READER_UUID, token: "reader-token" };
      }
      return { authenticated: false, error: "Unauthorized" };
    },
    checkRateLimit: () => true,
    getAllowedOrigins: () => new Set(["http://localhost:3000"]),
    supabaseUrl: "https://example.supabase.co",
    supabaseAnonKey: "anon-key",
    supabaseSecretKey: "",
    fetchImpl: async (url, init) => {
      const u = String(url);
      if (u.endsWith("/auth/v1/user")) {
        const hdr = (init?.headers as Record<string, string>)?.Authorization || "";
        if (hdr.includes("admin-token")) {
          return new Response(JSON.stringify({ id: adminUserId, email: adminEmail }), { status: 200 });
        }
        return new Response(JSON.stringify({ id: READER_UUID, email: "reader@example.com" }), { status: 200 });
      }
      if (u.endsWith("/rest/v1/rpc/is_admin")) {
        const body = JSON.parse(String(init?.body || "{}")) as { _user_id?: string };
        return new Response(JSON.stringify(body._user_id === adminUserId), { status: 200 });
      }
      return fetchImpl(url, init);
    },
  });

  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test("POST /api/admin/roles blocks unauthenticated and non-admin callers", async () => {
  const appSrv = await startTestApp(async () => new Response("{}", { status: 200 }));
  try {
    const unauth = await fetch(`${appSrv.baseUrl}/api/admin/roles`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "someone@example.com", role: "admin" }),
    });
    assert.equal(unauth.status, 401);

    const nonAdmin = await fetch(`${appSrv.baseUrl}/api/admin/roles`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer reader-token",
      },
      body: JSON.stringify({ email: "someone@example.com", role: "admin" }),
    });
    assert.equal(nonAdmin.status, 403);
  } finally {
    await appSrv.close();
  }
});

test("POST /api/admin/roles blocks root owner demotion & self-demotion, allows promoting user to admin and moderator", async () => {
  let lastPayload: Record<string, unknown> | null = null;
  const appSrv = await startTestApp(async (url, init) => {
    if (String(url).endsWith("/rest/v1/rpc/admin_set_user_role_by_email")) {
      const payload = JSON.parse(String(init?.body || "{}")) as { p_email?: string; p_role?: string };
      lastPayload = payload;
      return new Response(
        JSON.stringify({
          success: true,
          user_id: TARGET_UUID,
          email: payload.p_email,
          role: payload.p_role,
        }),
        { status: 200 },
      );
    }
    return new Response("{}", { status: 404 });
  });

  try {
    const demoteRoot = await fetch(`${appSrv.baseUrl}/api/admin/roles`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer admin-token",
      },
      body: JSON.stringify({ email: APP_OWNER_EMAIL, role: "user" }),
    });
    assert.equal(demoteRoot.status, 400);

    const selfDemote = await fetch(`${appSrv.baseUrl}/api/admin/roles`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer admin-token",
      },
      body: JSON.stringify({ targetUserId: OWNER_UUID, role: "moderator" }),
    });
    assert.equal(selfDemote.status, 400);

    const promoteAdmin = await fetch(`${appSrv.baseUrl}/api/admin/roles`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer admin-token",
      },
      body: JSON.stringify({ email: "NewAdmin@Gmail.com", role: "admin" }),
    });
    assert.equal(promoteAdmin.status, 200);
    const jsonAdmin = (await promoteAdmin.json()) as { success?: boolean; email?: string; role?: string };
    assert.equal(jsonAdmin.success, true);
    assert.equal(jsonAdmin.email, "newadmin@gmail.com");
    assert.equal(jsonAdmin.role, "admin");

    const promoteMod = await fetch(`${appSrv.baseUrl}/api/admin/roles`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer admin-token",
      },
      body: JSON.stringify({ email: "ModUser@Gmail.com", role: "moderator" }),
    });
    assert.equal(promoteMod.status, 200);
    assert.equal(lastPayload?.p_role, "moderator");
  } finally {
    await appSrv.close();
  }
});

test("POST /api/admin/users/:userId/ban enforces auth, guards root/self, and bans/unbans targets", async () => {
  let banCalls = 0;
  const appSrv = await startTestApp(async (url, init) => {
    if (String(url).endsWith("/rest/v1/rpc/admin_set_user_ban")) {
      banCalls += 1;
      const body = JSON.parse(String(init?.body || "{}")) as { p_banned?: boolean; p_reason?: string };
      return new Response(
        JSON.stringify({
          success: true,
          user_id: TARGET_UUID,
          is_banned: body.p_banned,
          ban_reason: body.p_reason,
        }),
        { status: 200 },
      );
    }
    return new Response("{}", { status: 404 });
  });

  try {
    const nonAdminBan = await fetch(`${appSrv.baseUrl}/api/admin/users/${TARGET_UUID}/ban`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer reader-token",
      },
      body: JSON.stringify({ banned: true }),
    });
    assert.equal(nonAdminBan.status, 403);

    const selfBan = await fetch(`${appSrv.baseUrl}/api/admin/users/${OWNER_UUID}/ban`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer admin-token",
      },
      body: JSON.stringify({ banned: true }),
    });
    assert.equal(selfBan.status, 400);

    const rootBan = await fetch(`${appSrv.baseUrl}/api/admin/users/${TARGET_UUID}/ban`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer admin-token",
      },
      body: JSON.stringify({ banned: true, targetEmail: APP_OWNER_EMAIL }),
    });
    assert.equal(rootBan.status, 400);

    const banTarget = await fetch(`${appSrv.baseUrl}/api/admin/users/${TARGET_UUID}/ban`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer admin-token",
      },
      body: JSON.stringify({ banned: true, reason: "Policy violation" }),
    });
    assert.equal(banTarget.status, 200);
    const banJson = (await banTarget.json()) as { success?: boolean; is_banned?: boolean };
    assert.equal(banJson.success, true);
    assert.equal(banJson.is_banned, true);
    assert.equal(banCalls, 1);
  } finally {
    await appSrv.close();
  }
});

test("DELETE /api/admin/users/:userId enforces auth, guards root/self, and deletes target user", async () => {
  let deletedRpcCalled = false;
  const appSrv = await startTestApp(async (url) => {
    if (String(url).endsWith("/rest/v1/rpc/admin_delete_user_account")) {
      deletedRpcCalled = true;
      return new Response(JSON.stringify({ success: true, user_id: TARGET_UUID }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  });

  try {
    const nonAdminDel = await fetch(`${appSrv.baseUrl}/api/admin/users/${TARGET_UUID}`, {
      method: "DELETE",
      headers: { Authorization: "Bearer reader-token" },
    });
    assert.equal(nonAdminDel.status, 403);

    const selfDel = await fetch(`${appSrv.baseUrl}/api/admin/users/${OWNER_UUID}`, {
      method: "DELETE",
      headers: { Authorization: "Bearer admin-token" },
    });
    assert.equal(selfDel.status, 400);

    const delTarget = await fetch(`${appSrv.baseUrl}/api/admin/users/${TARGET_UUID}`, {
      method: "DELETE",
      headers: { Authorization: "Bearer admin-token" },
    });
    assert.equal(delTarget.status, 200);
    const delJson = (await delTarget.json()) as { success?: boolean; user_id?: string };
    assert.equal(delJson.success, true);
    assert.equal(deletedRpcCalled, true);
  } finally {
    await appSrv.close();
  }
});
