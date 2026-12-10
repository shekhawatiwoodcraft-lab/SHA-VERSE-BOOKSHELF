import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import { registerAccountDeletionRoutes } from "./deleteAccountServer";

async function withServer(
  opts: {
    authenticatedUserId?: string;
    supabaseSecretKey?: string;
    rpcOk?: boolean;
    authDeleteStatus?: number;
  },
  run: (baseUrl: string, calls: Array<{ url: string; method: string }>) => Promise<void>,
) {
  const app = express();
  app.use(express.json());
  const calls: Array<{ url: string; method: string }> = [];

  registerAccountDeletionRoutes(app, {
    verifyStrictAuth: async (req) => {
      if (!opts.authenticatedUserId || !req.headers.authorization) {
        return { authenticated: false, error: "Invalid token" };
      }
      return {
        authenticated: true,
        userId: opts.authenticatedUserId,
        token: req.headers.authorization.replace("Bearer ", ""),
      };
    },
    checkRateLimit: () => true,
    getAllowedOrigins: () => new Set(["http://localhost:3000"]),
    supabaseUrl: "https://example.supabase.co",
    supabaseAnonKey: "anon-key",
    supabaseSecretKey: opts.supabaseSecretKey ?? "",
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method || "GET").toUpperCase();
      calls.push({ url, method });

      if (url.includes("/rest/v1/rpc/delete_user_account")) {
        return new Response(opts.rpcOk === false ? JSON.stringify({ message: "relation missing" }) : "null", {
          status: opts.rpcOk === false ? 400 : 200,
        });
      }
      if (url.includes("/auth/v1/admin/users/")) {
        return new Response("{}", { status: opts.authDeleteStatus ?? 200 });
      }
      if (url.includes("/storage/v1/object/list/")) {
        return new Response("[]", { status: 200 });
      }
      return new Response("[]", { status: 200 });
    }) as typeof fetch,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  try {
    await run(`http://127.0.0.1:${port}`, calls);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("POST /api/account/delete rejects unauthenticated requests with 401", async () => {
  await withServer({ supabaseSecretKey: "secret-key" }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/account/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmation: "DELETE" }),
    });
    assert.equal(res.status, 401);
  });
});

test("POST /api/account/delete validates DELETE confirmation string", async () => {
  await withServer(
    { authenticatedUserId: "user-123", supabaseSecretKey: "secret-key" },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/account/delete`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer valid-jwt",
        },
        body: JSON.stringify({ confirmation: "wrong" }),
      });
      assert.equal(res.status, 400);
    },
  );
});

test("POST /api/account/delete returns 501 ADMIN_KEY_NOT_CONFIGURED when service key is unset", async () => {
  await withServer(
    { authenticatedUserId: "user-123", supabaseSecretKey: "" },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/account/delete`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer valid-jwt",
        },
        body: JSON.stringify({ confirmation: "DELETE" }),
      });
      assert.equal(res.status, 501);
      const body = (await res.json()) as { code?: string };
      assert.equal(body.code, "ADMIN_KEY_NOT_CONFIGURED");
    },
  );
});

test("POST /api/account/delete cleans storage, DB, and deletes authenticated user via admin API", async () => {
  await withServer(
    { authenticatedUserId: "user-123", supabaseSecretKey: "secret-key", rpcOk: false },
    async (baseUrl, calls) => {
      const res = await fetch(`${baseUrl}/api/account/delete`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer valid-jwt",
        },
        body: JSON.stringify({ confirmation: "delete" }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { ok?: boolean; method?: string };
      assert.equal(body.ok, true);
      assert.equal(body.method, "server_admin");

      assert.ok(
        calls.some((c) => c.method === "DELETE" && c.url.includes("/auth/v1/admin/users/user-123")),
      );
      assert.ok(
        calls.some((c) => c.method === "DELETE" && c.url.includes("/rest/v1/profiles?id=eq.user-123")),
      );
    },
  );
});
