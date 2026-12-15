import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { APP_OWNER_EMAIL } from "../../modules/bookshelf/lib/uploadAccess";
import { registerAdminRoutes } from "./adminRoutes";

async function startTestApp(fetchImpl: typeof fetch, adminUserId = "owner-1", adminEmail = APP_OWNER_EMAIL) {
  const app = express();
  app.use(express.json());
  registerAdminRoutes(app, {
    verifyStrictAuth: async (req) => {
      const auth = req.headers.authorization;
      if (auth === "Bearer admin-token") {
        return { authenticated: true, userId: adminUserId, token: "admin-token" };
      }
      if (auth === "Bearer reader-token") {
        return { authenticated: true, userId: "reader-1", token: "reader-token" };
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
        return new Response(JSON.stringify({ id: "reader-1", email: "reader@example.com" }), { status: 200 });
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

test("POST /api/admin/roles blocks root owner demotion & self-demotion, allows promoting user to admin by email", async () => {
  let calledEmailRpc = false;
  const appSrv = await startTestApp(async (url, init) => {
    if (String(url).endsWith("/rest/v1/rpc/admin_set_user_role_by_email")) {
      calledEmailRpc = true;
      const payload = JSON.parse(String(init?.body || "{}")) as { p_email?: string; p_role?: string };
      return new Response(
        JSON.stringify({
          success: true,
          user_id: "user-99",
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
      body: JSON.stringify({ targetUserId: "owner-1", role: "moderator" }),
    });
    assert.equal(selfDemote.status, 400);

    const promote = await fetch(`${appSrv.baseUrl}/api/admin/roles`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer admin-token",
      },
      body: JSON.stringify({ email: "NewAdmin@Gmail.com", role: "admin" }),
    });
    assert.equal(promote.status, 200);
    const json = (await promote.json()) as { success?: boolean; email?: string; role?: string };
    assert.equal(calledEmailRpc, true);
    assert.equal(json.success, true);
    assert.equal(json.email, "newadmin@gmail.com");
    assert.equal(json.role, "admin");
  } finally {
    await appSrv.close();
  }
});
