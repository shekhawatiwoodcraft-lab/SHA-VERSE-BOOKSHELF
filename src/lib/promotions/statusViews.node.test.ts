import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import express from "express";
import type { AddressInfo } from "node:net";
import { PGlite } from "@electric-sql/pglite";
import {
  ANON_DEVICE_COOKIE_NAME,
  ANON_DEVICE_HEADER_NAME,
  buildAnonDeviceSetCookie,
  buildClearAnonDeviceCookie,
  isTrustedMutationRequest,
  isValidUuid,
  parseCookieHeader,
  signDeviceUuid,
  verifySignedDeviceToken,
} from "./deviceIdentity";
import {
  clearStoredDeviceToken,
  fetchViewedStatusIds,
  getOrCreateClientDeviceUuid,
  getStoredDeviceToken,
  postStatusView,
  saveStoredDeviceToken,
} from "./statusViewsClient";
import {
  registerStatusViewRoutes,
  type StatusViewsBackendExecutor,
  type StrictAuthResult,
} from "./statusViewsApi";

const TEST_SIGNING_SECRET = "test-signing-secret-for-status-views-32bytes";

function extractCookieValue(setCookieHeaders: string[], name: string): string | null {
  for (const header of setCookieHeaders) {
    const firstPart = header.split(";")[0] || "";
    const eqIdx = firstPart.indexOf("=");
    if (eqIdx <= 0) continue;
    if (firstPart.slice(0, eqIdx).trim() === name) {
      return decodeURIComponent(firstPart.slice(eqIdx + 1).trim());
    }
  }
  return null;
}

async function createPgliteTestHarness() {
  const pg = new PGlite();

  await pg.exec(`
    DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE TABLE IF NOT EXISTS auth.users (
      id uuid PRIMARY KEY
    );
    CREATE OR REPLACE FUNCTION auth.uid()
    RETURNS uuid
    LANGUAGE sql
    STABLE
    AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;

    CREATE TABLE IF NOT EXISTS public.app_promotions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id uuid NOT NULL,
      media_url text NOT NULL DEFAULT '',
      media_type text NOT NULL DEFAULT 'text',
      views_count integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours')
    );

    CREATE TABLE IF NOT EXISTS public.app_promotion_views (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      promotion_id uuid NOT NULL REFERENCES public.app_promotions(id) ON DELETE CASCADE,
      viewer_id uuid NOT NULL,
      viewed_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (promotion_id, viewer_id)
    );
  `);

  const migrationPath = path.resolve(
    process.cwd(),
    "supabase/migrations/20261128100000_unique_status_view_tracking.sql",
  );
  const migrationSql = fs.readFileSync(migrationPath, "utf8");
  await pg.exec(migrationSql);

  // Serialize transaction access cleanly over single WASM PGlite connection while keeping Express HTTP parallel
  let dbQueue: Promise<unknown> = Promise.resolve();
  const runSerialized = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = dbQueue.then(fn, fn);
    dbQueue = next.catch(() => undefined);
    return next;
  };

  const validTokens = new Map<string, string>();
  const registerUser = async (token: string): Promise<string> => {
    const userId = crypto.randomUUID();
    validTokens.set(token, userId);
    await runSerialized(async () => {
      await pg.query("INSERT INTO auth.users (id) VALUES ($1) ON CONFLICT DO NOTHING", [userId]);
    });
    return userId;
  };

  const verifyStrictAuth = async (req: express.Request): Promise<StrictAuthResult> => {
    const raw = req.headers.authorization;
    if (!raw || !raw.trim()) return { authenticated: false };
    if (!raw.startsWith("Bearer ")) {
      return { authenticated: false, error: "Invalid Authorization header format" };
    }
    const token = raw.slice(7).trim();
    const userId = validTokens.get(token);
    if (!userId) {
      return { authenticated: false, error: "Invalid or expired session token" };
    }
    return { authenticated: true, userId, token };
  };

  const executor: StatusViewsBackendExecutor = {
    async recordStatusView({ statusId, userId, anonymousDeviceId }) {
      return runSerialized(() =>
        pg.transaction(async (tx) => {
          await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
          const res = await tx.query<{ result: Record<string, unknown> }>(
            "SELECT public.record_status_view($1::uuid, $2::uuid) AS result",
            [statusId, anonymousDeviceId],
          );
          const payload = res.rows[0]?.result ?? {};
          const success = Boolean(payload.success);
          const errMsg = typeof payload.error === "string" ? payload.error : undefined;
          let httpStatus = 200;
          if (!success) {
            httpStatus = /expired/i.test(errMsg || "") ? 410 : /not found/i.test(errMsg || "") ? 404 : 400;
          }
          return {
            httpStatus,
            body: {
              success,
              counted: Boolean(payload.counted),
              status_id: String(payload.status_id || statusId),
              total_views: Number(payload.total_views || 0),
              identity_type: payload.identity_type === "authenticated" ? "authenticated" : "anonymous",
              message: typeof payload.message === "string" ? payload.message : undefined,
              error: errMsg,
            },
          };
        }),
      );
    },

    async getViewedStatusIds({ userId, anonymousDeviceId }) {
      return runSerialized(() =>
        pg.transaction(async (tx) => {
          await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
          const res = await tx.query<{ ids: string[] }>(
            "SELECT public.get_my_status_views($1::uuid) AS ids",
            [anonymousDeviceId],
          );
          return Array.isArray(res.rows[0]?.ids) ? res.rows[0].ids : [];
        }),
      );
    },

    async reconcileAnonymousViews({ userId, anonymousDeviceId }) {
      return runSerialized(() =>
        pg.transaction(async (tx) => {
          await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [userId]);
          const res = await tx.query<{ cnt: number }>(
            "SELECT public.reconcile_anonymous_status_views($1::uuid) AS cnt",
            [anonymousDeviceId],
          );
          return Number(res.rows[0]?.cnt || 0);
        }),
      );
    },

    async getAuthoritativeStatusViews({ statusId }) {
      return runSerialized(async () => {
        const res = await pg.query<{ id: string; views_count: number }>(
          "SELECT id, views_count FROM public.app_promotions WHERE id = $1::uuid",
          [statusId],
        );
        if (res.rows.length === 0) return { found: false, total_views: 0 };
        return { found: true, total_views: Number(res.rows[0].views_count || 0) };
      });
    },
  };

  const app = express();
  app.use(express.json());
  const rateBuckets = new Map<string, number>();

  registerStatusViewRoutes(app, {
    verifyStrictAuth,
    checkRateLimit: (key, max = 500) => {
      const next = (rateBuckets.get(key) ?? 0) + 1;
      rateBuckets.set(key, next);
      return next <= max;
    },
    deviceSigningSecret: TEST_SIGNING_SECRET,
    getAllowedOrigins: () => new Set(["http://localhost:3000"]),
    executor,
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const ownerId = await registerUser("token-owner");

  const createStatus = async (options?: { expired?: boolean }): Promise<string> => {
    const id = crypto.randomUUID();
    const expiresClause = options?.expired ? "now() - interval '1 hour'" : "now() + interval '24 hours'";
    await runSerialized(async () => {
      await pg.query(
        `INSERT INTO public.app_promotions (id, owner_id, media_url, media_type, views_count, expires_at)
         VALUES ($1::uuid, $2::uuid, '', 'text', 0, ${expiresClause})`,
        [id, ownerId],
      );
    });
    return id;
  };

  return {
    pg,
    baseUrl,
    registerUser,
    createStatus,
    runSerialized,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pg.close();
    },
  };
}

// ----------------------------------------------------------------------------
// 1. Identity signing, validation, cookie attributes & CSRF protection
// ----------------------------------------------------------------------------

test("device identity UUID validation, HMAC signing, cookie attributes, and CSRF checks", () => {
  const validId = crypto.randomUUID();
  assert.equal(isValidUuid(validId), true);
  assert.equal(isValidUuid("00000000-0000-0000-0000-000000000000"), false);
  assert.equal(isValidUuid("not-a-uuid"), false);

  const signed = signDeviceUuid(validId, TEST_SIGNING_SECRET);
  assert.deepEqual(verifySignedDeviceToken(signed, TEST_SIGNING_SECRET), {
    valid: true,
    deviceUuid: validId,
  });

  // Tampering fails verification cleanly
  assert.equal(verifySignedDeviceToken(`${validId}.tamperedSig`, TEST_SIGNING_SECRET).valid, false);
  assert.equal(verifySignedDeviceToken(signed, "wrong-secret").valid, false);

  const cookieStr = buildAnonDeviceSetCookie(signed);
  assert.match(cookieStr, /HttpOnly/);
  assert.match(cookieStr, /Secure/);
  assert.match(cookieStr, /SameSite=None/);
  assert.match(cookieStr, /Partitioned/);

  const httpCookieStr = buildAnonDeviceSetCookie(signed, { isSecure: false });
  assert.match(httpCookieStr, /HttpOnly/);
  assert.match(httpCookieStr, /SameSite=Lax/);
  assert.doesNotMatch(httpCookieStr, /; Secure/);

  const clearCookieStr = buildClearAnonDeviceCookie({ isSecure: true });
  assert.match(clearCookieStr, /Max-Age=0/);

  const parsed = parseCookieHeader(`other=1; ${ANON_DEVICE_COOKIE_NAME}=${encodeURIComponent(signed)}`);
  assert.equal(parsed[ANON_DEVICE_COOKIE_NAME], signed);

  assert.equal(
    isTrustedMutationRequest({
      originHeader: "https://evil.example.com",
      hostHeader: "localhost:3000",
      requestedWithHeader: "XMLHttpRequest",
      allowedOrigins: new Set(["http://localhost:3000"]),
    }),
    false,
  );
  assert.equal(
    isTrustedMutationRequest({
      originHeader: "http://localhost:3000",
      hostHeader: "localhost:3000",
      requestedWithHeader: "XMLHttpRequest",
      allowedOrigins: new Set(["http://localhost:3000"]),
    }),
    true,
  );
});

// ----------------------------------------------------------------------------
// 2. Authenticated User Uniqueness (reopens, refreshes, tabs, devices, logout)
// ----------------------------------------------------------------------------

test("authenticated user counts exactly 1 view across reopens, refreshes, tabs, devices, and relogins; independent per status", async () => {
  const h = await createPgliteTestHarness();
  try {
    await h.registerUser("token-alice");
    const status1 = await h.createStatus();
    const status2 = await h.createStatus();
    const status3 = await h.createStatus();

    const postAsAlice = (statusId: string, bodyExtra?: Record<string, unknown>) =>
      fetch(`${h.baseUrl}/api/statuses/${statusId}/view`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Authorization: "Bearer token-alice",
        },
        body: JSON.stringify(bodyExtra ?? {}),
      });

    // First open counts as 1
    const first = await postAsAlice(status1, { user_id: crypto.randomUUID() }); // forged body user_id must be ignored
    assert.equal(first.status, 200);
    const firstJson = (await first.json()) as { counted: boolean; total_views: number; identity_type: string };
    assert.equal(firstJson.counted, true);
    assert.equal(firstJson.total_views, 1);
    assert.equal(firstJson.identity_type, "authenticated");

    // 10 repeated opens / refreshes / multi-tab / multi-device requests remain 1
    for (let i = 0; i < 10; i++) {
      const repeat = await postAsAlice(status1);
      assert.equal(repeat.status, 200);
      const repeatJson = (await repeat.json()) as { counted: boolean; total_views: number };
      assert.equal(repeatJson.counted, false);
      assert.equal(repeatJson.total_views, 1);
    }

    // Independent counts for other distinct statuses
    const s2 = (await (await postAsAlice(status2)).json()) as { counted: boolean; total_views: number };
    const s3 = (await (await postAsAlice(status3)).json()) as { counted: boolean; total_views: number };
    assert.equal(s2.counted, true);
    assert.equal(s2.total_views, 1);
    assert.equal(s3.counted, true);
    assert.equal(s3.total_views, 1);

    const viewedRes = await fetch(`${h.baseUrl}/api/statuses/viewed`, {
      headers: { Authorization: "Bearer token-alice" },
    });
    const viewedJson = (await viewedRes.json()) as { viewedIds: string[] };
    assert.equal(new Set(viewedJson.viewedIds).size, 3);
  } finally {
    await h.close();
  }
});

// ----------------------------------------------------------------------------
// 3. Logged-Out / Anonymous Device Uniqueness (Auth Screen Logo & Multi-Device)
// ----------------------------------------------------------------------------

test("logged-out anonymous device cookie counts exactly once across repeats and reloads, while distinct devices count independently", async () => {
  const h = await createPgliteTestHarness();
  try {
    const status1 = await h.createStatus();
    const status2 = await h.createStatus();

    // Device 1 first view -> mints persistent signed HttpOnly cookie & counts 1
    const d1First = await fetch(`${h.baseUrl}/api/statuses/${status1}/view`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
      body: "{}",
    });
    assert.equal(d1First.status, 200);
    const setCookies = d1First.headers.getSetCookie();
    const device1Token = extractCookieValue(setCookies, ANON_DEVICE_COOKIE_NAME);
    assert.ok(device1Token, "Expected signed sv_anon_device Set-Cookie");
    const d1FirstJson = (await d1First.json()) as { counted: boolean; total_views: number; identity_type: string };
    assert.equal(d1FirstJson.counted, true);
    assert.equal(d1FirstJson.total_views, 1);
    assert.equal(d1FirstJson.identity_type, "anonymous");

    // Device 1 repeats 20 times -> still 1
    for (let i = 0; i < 20; i++) {
      const r = await fetch(`${h.baseUrl}/api/statuses/${status1}/view`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: `${ANON_DEVICE_COOKIE_NAME}=${encodeURIComponent(device1Token)}`,
        },
        body: "{}",
      });
      const rJson = (await r.json()) as { counted: boolean; total_views: number };
      assert.equal(rJson.counted, false);
      assert.equal(rJson.total_views, 1);
    }

    // Device 1 views distinct status 2 -> independent count = 1
    const d1s2 = await fetch(`${h.baseUrl}/api/statuses/${status2}/view`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: `${ANON_DEVICE_COOKIE_NAME}=${encodeURIComponent(device1Token)}`,
      },
      body: "{}",
    });
    const d1s2Json = (await d1s2.json()) as { counted: boolean; total_views: number };
    assert.equal(d1s2Json.counted, true);
    assert.equal(d1s2Json.total_views, 1);

    // Distinct Device 2 views status 1 -> total becomes 2
    const d2First = await fetch(`${h.baseUrl}/api/statuses/${status1}/view`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
      body: "{}",
    });
    const d2Json = (await d2First.json()) as { counted: boolean; total_views: number };
    assert.equal(d2Json.counted, true);
    assert.equal(d2Json.total_views, 2);
  } finally {
    await h.close();
  }
});

// ----------------------------------------------------------------------------
// 4. Login Reconciliation, Same-Device Logout, and Multi-Account Isolation
// ----------------------------------------------------------------------------

test("login reconciliation prevents double counting, preserves logout uniqueness, and isolates switched accounts", async () => {
  const h = await createPgliteTestHarness();
  try {
    await h.registerUser("token-user-a");
    await h.registerUser("token-user-b");
    const status101 = await h.createStatus();
    const status102 = await h.createStatus();

    // User A already viewed status 102 from another device
    await fetch(`${h.baseUrl}/api/statuses/${status102}/view`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Authorization: "Bearer token-user-a",
      },
      body: "{}",
    });

    // Logged out on Device 1: views status 101 & status 102
    const anon101 = await fetch(`${h.baseUrl}/api/statuses/${status101}/view`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
      body: "{}",
    });
    const deviceToken = extractCookieValue(anon101.headers.getSetCookie(), ANON_DEVICE_COOKIE_NAME)!;
    assert.equal(((await anon101.json()) as { total_views: number }).total_views, 1);

    const anon102 = await fetch(`${h.baseUrl}/api/statuses/${status102}/view`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Cookie: `${ANON_DEVICE_COOKIE_NAME}=${encodeURIComponent(deviceToken)}`,
      },
      body: "{}",
    });
    assert.equal(((await anon102.json()) as { total_views: number }).total_views, 2);

    // Device 1 logs in as User A -> reconcile anonymous views into User A cleanly
    const reconcileRes = await fetch(`${h.baseUrl}/api/statuses/reconcile-device`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Authorization: "Bearer token-user-a",
        Cookie: `${ANON_DEVICE_COOKIE_NAME}=${encodeURIComponent(deviceToken)}`,
      },
      body: "{}",
    });
    assert.equal(reconcileRes.status, 200);

    // Status 101 remains 1; Status 102 deduplicates down from 2 -> 1 because it's the same person!
    const count101AfterLogin = (await (
      await fetch(`${h.baseUrl}/api/statuses/${status101}/views`)
    ).json()) as { total_views: number };
    const count102AfterLogin = (await (
      await fetch(`${h.baseUrl}/api/statuses/${status102}/views`)
    ).json()) as { total_views: number };
    assert.equal(count101AfterLogin.total_views, 1);
    assert.equal(count102AfterLogin.total_views, 1);

    // User A opens status 101 while logged in -> still 1
    const userA101 = (await (
      await fetch(`${h.baseUrl}/api/statuses/${status101}/view`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Authorization: "Bearer token-user-a",
          Cookie: `${ANON_DEVICE_COOKIE_NAME}=${encodeURIComponent(deviceToken)}`,
        },
        body: "{}",
      })
    ).json()) as { counted: boolean; total_views: number };
    assert.equal(userA101.counted, false);
    assert.equal(userA101.total_views, 1);

    // User A logs out on Device 1 and views status 101 again on the auth screen -> still 1!
    const afterLogout101 = (await (
      await fetch(`${h.baseUrl}/api/statuses/${status101}/view`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Cookie: `${ANON_DEVICE_COOKIE_NAME}=${encodeURIComponent(deviceToken)}`,
        },
        body: "{}",
      })
    ).json()) as { counted: boolean; total_views: number };
    assert.equal(afterLogout101.counted, false);
    assert.equal(afterLogout101.total_views, 1);

    // User B logs in on Device 1 -> does NOT inherit User A's views & counts independently
    const userBViewed = (await (
      await fetch(`${h.baseUrl}/api/statuses/viewed`, {
        headers: {
          Authorization: "Bearer token-user-b",
          Cookie: `${ANON_DEVICE_COOKIE_NAME}=${encodeURIComponent(deviceToken)}`,
        },
      })
    ).json()) as { viewedIds: string[] };
    assert.equal(userBViewed.viewedIds.includes(status101), false);

    const userB101 = (await (
      await fetch(`${h.baseUrl}/api/statuses/${status101}/view`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Authorization: "Bearer token-user-b",
          Cookie: `${ANON_DEVICE_COOKIE_NAME}=${encodeURIComponent(deviceToken)}`,
        },
        body: "{}",
      })
    ).json()) as { counted: boolean; total_views: number };
    assert.equal(userB101.counted, true);
    assert.equal(userB101.total_views, 2);
  } finally {
    await h.close();
  }
});

// ----------------------------------------------------------------------------
// 5. High-Concurrency Race Tests (100 simultaneous requests)
// ----------------------------------------------------------------------------

test("100 concurrent authenticated and 100 concurrent anonymous requests register exactly 1 view each, while 10 distinct identities count 10", async () => {
  const h = await createPgliteTestHarness();
  try {
    await h.registerUser("token-race-auth");
    const statusAuthRace = await h.createStatus();
    const statusAnonRace = await h.createStatus();
    const statusMultiAuth = await h.createStatus();
    const statusMultiAnon = await h.createStatus();

    // 100 concurrent requests for same authenticated user
    const authResponses = await Promise.all(
      Array.from({ length: 100 }, () =>
        fetch(`${h.baseUrl}/api/statuses/${statusAuthRace}/view`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
            Authorization: "Bearer token-race-auth",
          },
          body: "{}",
        }).then((r) => r.json() as Promise<{ counted: boolean; total_views: number }>),
      ),
    );
    assert.equal(authResponses.filter((r) => r.counted).length, 1);
    const authAuthoritative = (await (
      await fetch(`${h.baseUrl}/api/statuses/${statusAuthRace}/views`)
    ).json()) as { total_views: number };
    assert.equal(authAuthoritative.total_views, 1);

    // 100 concurrent requests for same anonymous device cookie
    const signedAnon = signDeviceUuid(crypto.randomUUID(), TEST_SIGNING_SECRET);
    const anonResponses = await Promise.all(
      Array.from({ length: 100 }, () =>
        fetch(`${h.baseUrl}/api/statuses/${statusAnonRace}/view`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
            Cookie: `${ANON_DEVICE_COOKIE_NAME}=${encodeURIComponent(signedAnon)}`,
          },
          body: "{}",
        }).then((r) => r.json() as Promise<{ counted: boolean; total_views: number }>),
      ),
    );
    assert.equal(anonResponses.filter((r) => r.counted).length, 1);
    const anonAuthoritative = (await (
      await fetch(`${h.baseUrl}/api/statuses/${statusAnonRace}/views`)
    ).json()) as { total_views: number };
    assert.equal(anonAuthoritative.total_views, 1);

    // 10 distinct authenticated users concurrently -> 10 views
    const tenUsers = await Promise.all(
      Array.from({ length: 10 }, async (_, idx) => {
        const tok = `token-multi-${idx}`;
        await h.registerUser(tok);
        return tok;
      }),
    );
    await Promise.all(
      tenUsers.map((tok) =>
        fetch(`${h.baseUrl}/api/statuses/${statusMultiAuth}/view`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
            Authorization: `Bearer ${tok}`,
          },
          body: "{}",
        }),
      ),
    );
    const multiAuthCount = (await (
      await fetch(`${h.baseUrl}/api/statuses/${statusMultiAuth}/views`)
    ).json()) as { total_views: number };
    assert.equal(multiAuthCount.total_views, 10);

    // 10 distinct anonymous devices concurrently -> 10 views
    await Promise.all(
      Array.from({ length: 10 }, () => {
        const devCookie = signDeviceUuid(crypto.randomUUID(), TEST_SIGNING_SECRET);
        return fetch(`${h.baseUrl}/api/statuses/${statusMultiAnon}/view`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
            Cookie: `${ANON_DEVICE_COOKIE_NAME}=${encodeURIComponent(devCookie)}`,
          },
          body: "{}",
        });
      }),
    );
    const multiAnonCount = (await (
      await fetch(`${h.baseUrl}/api/statuses/${statusMultiAnon}/views`)
    ).json()) as { total_views: number };
    assert.equal(multiAnonCount.total_views, 10);
  } finally {
    await h.close();
  }
});

// ----------------------------------------------------------------------------
// 6. Database Constraint Integrity & API Security Rejection Tests
// ----------------------------------------------------------------------------

test("enforces XOR SQL check constraints and rejects invalid UUIDs, expired/missing statuses, forged tokens, tampered cookies, and untrusted origins", async () => {
  const h = await createPgliteTestHarness();
  try {
    const activeStatus = await h.createStatus();
    const expiredStatus = await h.createStatus({ expired: true });

    // SQL CHECK constraint blocks both-null and both-non-null direct inserts
    await h.runSerialized(async () => {
      await assert.rejects(
        () =>
          h.pg.query(
            "INSERT INTO public.app_promotion_views (promotion_id, viewer_id, anonymous_device_id) VALUES ($1::uuid, NULL, NULL)",
            [activeStatus],
          ),
        /chk_app_promotion_views_single_identity/,
      );
      await assert.rejects(
        () =>
          h.pg.query(
            "INSERT INTO public.app_promotion_views (promotion_id, viewer_id, anonymous_device_id) VALUES ($1::uuid, $2::uuid, $3::uuid)",
            [activeStatus, crypto.randomUUID(), crypto.randomUUID()],
          ),
        /chk_app_promotion_views_single_identity/,
      );
    });

    // Invalid UUID
    const badUuidRes = await fetch(`${h.baseUrl}/api/statuses/not-a-valid-uuid/view`, {
      method: "POST",
      headers: { "X-Requested-With": "XMLHttpRequest" },
    });
    assert.equal(badUuidRes.status, 400);

    // Non-existent status
    const missingRes = await fetch(`${h.baseUrl}/api/statuses/${crypto.randomUUID()}/view`, {
      method: "POST",
      headers: { "X-Requested-With": "XMLHttpRequest" },
    });
    assert.equal(missingRes.status, 404);

    // Expired status
    const expiredRes = await fetch(`${h.baseUrl}/api/statuses/${expiredStatus}/view`, {
      method: "POST",
      headers: { "X-Requested-With": "XMLHttpRequest" },
    });
    assert.equal(expiredRes.status, 410);

    // Forged Bearer token -> 401 (never downgraded to anonymous)
    const badAuthRes = await fetch(`${h.baseUrl}/api/statuses/${activeStatus}/view`, {
      method: "POST",
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        Authorization: "Bearer forged-invalid-jwt",
      },
    });
    assert.equal(badAuthRes.status, 401);

    // Tampered device cookie -> 400 + clears stale cookie cleanly
    const badCookieRes = await fetch(`${h.baseUrl}/api/statuses/${activeStatus}/view`, {
      method: "POST",
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        Cookie: `${ANON_DEVICE_COOKIE_NAME}=${crypto.randomUUID()}.tampered`,
      },
    });
    assert.equal(badCookieRes.status, 400);
    assert.match(badCookieRes.headers.getSetCookie().join("; "), /Max-Age=0/);

    // Cross-origin CSRF without trusted origin -> 403
    const csrfRes = await fetch(`${h.baseUrl}/api/statuses/${activeStatus}/view`, {
      method: "POST",
      headers: {
        Origin: "https://attacker.example",
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    assert.equal(csrfRes.status, 403);
  } finally {
    await h.close();
  }
});

// ----------------------------------------------------------------------------
// 7. Cross-Platform Header-Only Tracking & Multi-Device Reconciliation
// ----------------------------------------------------------------------------

test("tracks unique views via x-sv-device-token header without cookies (Web/Tablet/Capacitor) and preserves multi-device reconciliation on logout", async () => {
  const h = await createPgliteTestHarness();
  try {
    await h.registerUser("token-multi-dev-user");
    const statusId = await h.createStatus();

    // Phone 1 (cookie-less / ITP / Capacitor WebView): GET viewed mints signed header token
    const p1Get = await fetch(`${h.baseUrl}/api/statuses/viewed`);
    assert.equal(p1Get.status, 200);
    const p1Token = p1Get.headers.get("X-SV-Device-Token") || "";
    assert.ok(p1Token.includes("."));

    // Phone 1 views status via header only -> 1 view
    const p1View1 = (await (
      await fetch(`${h.baseUrl}/api/statuses/${statusId}/view`, {
        method: "POST",
        headers: {
          "X-Requested-With": "XMLHttpRequest",
          [ANON_DEVICE_HEADER_NAME]: p1Token,
        },
        body: "{}",
      })
    ).json()) as { counted: boolean; total_views: number };
    assert.equal(p1View1.counted, true);
    assert.equal(p1View1.total_views, 1);

    // Phone 1 reopens 5 times without cookies -> still 1
    for (let i = 0; i < 5; i++) {
      const repeat = (await (
        await fetch(`${h.baseUrl}/api/statuses/${statusId}/view`, {
          method: "POST",
          headers: {
            "X-Requested-With": "XMLHttpRequest",
            [ANON_DEVICE_HEADER_NAME]: p1Token,
          },
          body: "{}",
        })
      ).json()) as { counted: boolean; total_views: number };
      assert.equal(repeat.counted, false);
      assert.equal(repeat.total_views, 1);
    }

    // Tablet / Phone 2 guest views same status -> count becomes 2
    const p2Get = await fetch(`${h.baseUrl}/api/statuses/viewed`);
    const p2Token = p2Get.headers.get("X-SV-Device-Token") || "";
    const p2View = (await (
      await fetch(`${h.baseUrl}/api/statuses/${statusId}/view`, {
        method: "POST",
        headers: {
          "X-Requested-With": "XMLHttpRequest",
          [ANON_DEVICE_HEADER_NAME]: p2Token,
        },
        body: "{}",
      })
    ).json()) as { counted: boolean; total_views: number };
    assert.equal(p2View.counted, true);
    assert.equal(p2View.total_views, 2);

    // Same user logs in on Phone 1 -> reconciles Phone 1 (total still 2)
    const r1 = await fetch(`${h.baseUrl}/api/statuses/reconcile-device`, {
      method: "POST",
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        Authorization: "Bearer token-multi-dev-user",
        [ANON_DEVICE_HEADER_NAME]: p1Token,
      },
      body: "{}",
    });
    assert.equal(r1.status, 200);

    // Same user ALSO logs in on Tablet / Phone 2 -> merges Tablet into user row (total deduplicates 2 -> 1!)
    const r2 = await fetch(`${h.baseUrl}/api/statuses/reconcile-device`, {
      method: "POST",
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        Authorization: "Bearer token-multi-dev-user",
        [ANON_DEVICE_HEADER_NAME]: p2Token,
      },
      body: "{}",
    });
    assert.equal(r2.status, 200);

    const countAfterBoth = (await (
      await fetch(`${h.baseUrl}/api/statuses/${statusId}/views`)
    ).json()) as { total_views: number };
    assert.equal(countAfterBoth.total_views, 1);

    // Logging back out on EITHER Phone 1 OR Tablet / Phone 2 keeps viewed state and prevents duplicate views
    for (const devToken of [p1Token, p2Token]) {
      const viewedAfterLogout = (await (
        await fetch(`${h.baseUrl}/api/statuses/viewed`, {
          headers: { [ANON_DEVICE_HEADER_NAME]: devToken },
        })
      ).json()) as { viewedIds: string[] };
      assert.equal(viewedAfterLogout.viewedIds.includes(statusId), true);

      const reopenAfterLogout = (await (
        await fetch(`${h.baseUrl}/api/statuses/${statusId}/view`, {
          method: "POST",
          headers: {
            "X-Requested-With": "XMLHttpRequest",
            [ANON_DEVICE_HEADER_NAME]: devToken,
          },
          body: "{}",
        })
      ).json()) as { counted: boolean; total_views: number };
      assert.equal(reopenAfterLogout.counted, false);
      assert.equal(reopenAfterLogout.total_views, 1);
    }
  } finally {
    await h.close();
  }
});

test("client device token storage persists across web and tablet browsers and keeps fallback UUID across token reset", () => {
  const store = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
    crypto: {
      randomUUID: () => crypto.randomUUID(),
    },
  };

  try {
    clearStoredDeviceToken();
    assert.equal(getStoredDeviceToken(), null);

    const uuid = crypto.randomUUID();
    const signed = signDeviceUuid(uuid, TEST_SIGNING_SECRET);
    saveStoredDeviceToken(signed);
    assert.equal(getStoredDeviceToken(), signed);
    assert.equal(getOrCreateClientDeviceUuid(), uuid);

    // Clearing a rejected signed token (e.g., server HMAC secret rotated next day) preserves stable fallback UUID
    clearStoredDeviceToken();
    assert.equal(getStoredDeviceToken(), null);
    assert.equal(getOrCreateClientDeviceUuid(), uuid);
  } finally {
    clearStoredDeviceToken();
    (globalThis as Record<string, unknown>).window = prevWindow;
  }
});

test("statusViewsClient enables Supabase fallback on 401/403/404/HTML failures while keeping domain 410/404-status-missing final", async () => {
  const prevFetch = globalThis.fetch;
  const statusId = crypto.randomUUID();

  try {
    for (const status of [401, 403, 404, 405, 500, 503]) {
      globalThis.fetch = (async () =>
        new Response(status === 404 ? "<html>Not Found</html>" : JSON.stringify({ error: "fail" }), {
          status,
          headers: { "Content-Type": status === 404 ? "text/html" : "application/json" },
        })) as typeof fetch;

      const postRes = await postStatusView(statusId, "token-1");
      assert.equal(postRes.ok, false);
      assert.equal(postRes.unavailable, true, `Expected postStatusView unavailable=true for HTTP ${status}`);

      const getRes = await fetchViewedStatusIds("token-1");
      assert.equal(getRes.ok, false);
      assert.equal(getRes.unavailable, true, `Expected fetchViewedStatusIds unavailable=true for HTTP ${status}`);
    }

    // Explicit business rejection (410 expired or API 404 Status not found) does NOT trigger unavailable fallback
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ success: false, status_id: statusId, error: "Status has expired" }), {
        status: 410,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;
    const expiredRes = await postStatusView(statusId, "token-1");
    assert.equal(expiredRes.unavailable, false);

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ success: false, status_id: statusId, error: "Status not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;
    const missingRes = await postStatusView(statusId, "token-1");
    assert.equal(missingRes.unavailable, false);
  } finally {
    globalThis.fetch = prevFetch;
  }
});
