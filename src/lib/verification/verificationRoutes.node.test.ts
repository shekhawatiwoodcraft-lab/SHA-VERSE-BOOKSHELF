import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import express from "express";
import { APP_OWNER_EMAIL } from "../../modules/bookshelf/lib/uploadAccess";
import { registerVerificationRoutes } from "./verificationRoutes";

const OWNER_UUID = "11111111-1111-4111-8111-111111111111";
const ORDINARY_ADMIN_UUID = "99999999-9999-4999-8999-999999999999";
const READER_UUID = "22222222-2222-4222-8222-222222222222";
const REQ_UUID = "33333333-3333-4333-8333-333333333333";
const PURCHASE_UUID = "44444444-4444-4444-8444-444444444444";
const PROMO_UUID = "55555555-5555-4555-8555-555555555555";
const STATUS_UUID = "88888888-8888-4888-8888-888888888888";

async function startTestApp(
  fetchImpl: typeof fetch,
  gatewayOverrides?: {
    razorpayKeyId?: string;
    razorpayKeySecret?: string;
    razorpayWebhookSecret?: string;
    razorpayxAccountNumber?: string;
    supabaseSecretKey?: string;
  },
) {
  const app = express();
  app.use(
    express.json({
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );
  registerVerificationRoutes(app, {
    verifyStrictAuth: async (req) => {
      const auth = req.headers.authorization;
      if (auth === "Bearer admin-token") {
        return { authenticated: true, userId: OWNER_UUID, token: "admin-token" };
      }
      if (auth === "Bearer ordinary-admin-token") {
        return { authenticated: true, userId: ORDINARY_ADMIN_UUID, token: "ordinary-admin-token" };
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
    supabaseSecretKey: gatewayOverrides?.supabaseSecretKey ?? "",
    razorpayKeyId: gatewayOverrides?.razorpayKeyId,
    razorpayKeySecret: gatewayOverrides?.razorpayKeySecret,
    razorpayWebhookSecret: gatewayOverrides?.razorpayWebhookSecret,
    razorpayxAccountNumber: gatewayOverrides?.razorpayxAccountNumber,
    fetchImpl: async (url, init) => {
      const u = String(url);
      if (u.endsWith("/auth/v1/user")) {
        const hdr = (init?.headers as Record<string, string>)?.Authorization || "";
        if (hdr.includes("admin-token") && !hdr.includes("ordinary-admin-token")) {
          return new Response(JSON.stringify({ id: OWNER_UUID, email: APP_OWNER_EMAIL }), { status: 200 });
        }
        if (hdr.includes("ordinary-admin-token")) {
          return new Response(JSON.stringify({ id: ORDINARY_ADMIN_UUID, email: "delegated@example.com" }), { status: 200 });
        }
        return new Response(JSON.stringify({ id: READER_UUID, email: "reader@example.com" }), { status: 200 });
      }
      if (u.endsWith("/rest/v1/rpc/is_admin")) {
        const body = JSON.parse(String(init?.body || "{}")) as { _user_id?: string };
        return new Response(
          JSON.stringify(body._user_id === OWNER_UUID || body._user_id === ORDINARY_ADMIN_UUID),
          { status: 200 },
        );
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

test("GET /api/verification/plans returns Blue ₹750 & Golden ₹950, IST daily quota, and Official App Admin authority notice", async () => {
  const appSrv = await startTestApp(async () => new Response("[]", { status: 200 }));
  try {
    const resp = await fetch(`${appSrv.baseUrl}/api/verification/plans`);
    assert.equal(resp.status, 200);
    const body = (await resp.json()) as {
      plans: Array<{ tier?: string; slug?: string; priceInr?: number; price_inr?: number }>;
      gatewayAvailability: { razorpay: boolean; bankTransfer: boolean };
      appLogoAuthority?: string;
      quotaTimezone?: string;
    };
    assert.equal(body.plans.length, 2);
    assert.equal(body.plans[0].priceInr ?? body.plans[0].price_inr, 750);
    assert.equal(body.plans[1].priceInr ?? body.plans[1].price_inr, 950);
    assert.equal(body.gatewayAvailability.razorpay, false);
    assert.equal(body.gatewayAvailability.bankTransfer, true);
    assert.equal(body.appLogoAuthority, "official_app_admin_only");
    assert.equal(body.quotaTimezone, "Asia/Kolkata");
  } finally {
    await appSrv.close();
  }
});

test("POST /api/verification/orders returns 503 when unconfigured, and verifies Razorpay HMAC signatures when configured", async () => {
  const unconfiguredApp = await startTestApp(async () => new Response("{}", { status: 200 }));
  try {
    const resp = await fetch(`${unconfiguredApp.baseUrl}/api/verification/orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer reader-token" },
      body: JSON.stringify({ planSlug: "blue", guidelinesAccepted: true, termsAccepted: true }),
    });
    assert.equal(resp.status, 503);
    const errBody = (await resp.json()) as { code: string };
    assert.equal(errBody.code, "GATEWAY_NOT_CONFIGURED");
  } finally {
    await unconfiguredApp.close();
  }

  let recordedStatus: string | null = null;
  const rzpSecret = "test_rzp_secret_123";
  const webhookSecret = "test_wh_secret_456";
  const configuredApp = await startTestApp(
    async (url, init) => {
      const u = String(url);
      if (u.includes("/rest/v1/verification_purchases?")) {
        return new Response(JSON.stringify([{ id: PURCHASE_UUID, user_id: READER_UUID }]), { status: 200 });
      }
      if (u.endsWith("/rest/v1/rpc/record_razorpay_payment_event")) {
        const body = JSON.parse(String(init?.body || "{}")) as { p_status?: string };
        recordedStatus = body.p_status ?? null;
        return new Response(JSON.stringify({ purchase_id: PURCHASE_UUID, payment_status: recordedStatus }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    },
    {
      razorpayKeyId: "rzp_test_key",
      razorpayKeySecret: rzpSecret,
      razorpayWebhookSecret: webhookSecret,
      supabaseSecretKey: "service-role-secret",
    },
  );

  try {
    // 1. Tampered payment signature rejected
    const badVerify = await fetch(`${configuredApp.baseUrl}/api/verification/payments/razorpay/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer reader-token" },
      body: JSON.stringify({
        razorpay_order_id: "order_ABC",
        razorpay_payment_id: "pay_XYZ",
        razorpay_signature: "0000000000000000",
      }),
    });
    assert.equal(badVerify.status, 400);

    // 2. Valid HMAC payment signature verified
    const validSig = crypto
      .createHmac("sha256", rzpSecret)
      .update("order_ABC|pay_XYZ")
      .digest("hex");
    const goodVerify = await fetch(`${configuredApp.baseUrl}/api/verification/payments/razorpay/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer reader-token" },
      body: JSON.stringify({
        razorpay_order_id: "order_ABC",
        razorpay_payment_id: "pay_XYZ",
        razorpay_signature: validSig,
      }),
    });
    assert.equal(goodVerify.status, 200);
    assert.equal(recordedStatus, "paid");

    // 3. Invalid webhook signature rejected
    const badWebhook = await fetch(`${configuredApp.baseUrl}/api/verification/webhooks/razorpay`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-razorpay-signature": "bad_sig" },
      body: JSON.stringify({ event: "payment.captured" }),
    });
    assert.equal(badWebhook.status, 401);

    // 4. Valid webhook signature accepted
    const whPayload = JSON.stringify({
      event: "payment.captured",
      payload: { payment: { entity: { id: "pay_WH1", order_id: "order_WH1" } } },
    });
    const whSig = crypto.createHmac("sha256", webhookSecret).update(whPayload).digest("hex");
    const goodWebhook = await fetch(`${configuredApp.baseUrl}/api/verification/webhooks/razorpay`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-razorpay-signature": whSig },
      body: whPayload,
    });
    assert.equal(goodWebhook.status, 200);
  } finally {
    await configuredApp.close();
  }
});

test("GET /api/verification/ifsc/:code returns directory result and falls back to offline prefix", async () => {
  const appSrv = await startTestApp(async (url) => {
    if (String(url).startsWith("https://ifsc.razorpay.com/HDFC0001234")) {
      return new Response(
        JSON.stringify({
          IFSC: "HDFC0001234",
          BANK: "HDFC Bank",
          BRANCH: "Mumbai Fort",
          CITY: "Mumbai",
          STATE: "Maharashtra",
        }),
        { status: 200 },
      );
    }
    return new Response("Not Found", { status: 404 });
  });

  try {
    const exact = await fetch(`${appSrv.baseUrl}/api/verification/ifsc/HDFC0001234`);
    assert.equal(exact.status, 200);
    const exactBody = (await exact.json()) as { bankName: string; branchName: string };
    assert.equal(exactBody.bankName, "HDFC Bank");
    assert.equal(exactBody.branchName, "Mumbai Fort");

    const fallback = await fetch(`${appSrv.baseUrl}/api/verification/ifsc/SBIN0009999`);
    assert.equal(fallback.status, 200);
    const fallbackBody = (await fallback.json()) as { bankName: string; source: string };
    assert.equal(fallbackBody.bankName, "State Bank of India");
    assert.equal(fallbackBody.source, "ifsc_prefix");

    const invalid = await fetch(`${appSrv.baseUrl}/api/verification/ifsc/12`);
    assert.equal(invalid.status, 400);
  } finally {
    await appSrv.close();
  }
});

test("POST /api/verification/requests rejects missing checkboxes or invalid bank fields", async () => {
  let calledRpc = false;
  const appSrv = await startTestApp(async (url) => {
    if (String(url).endsWith("/rest/v1/rpc/submit_verification_request")) {
      calledRpc = true;
      return new Response(JSON.stringify({ id: REQ_UUID, status: "pending" }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  });

  try {
    const missingChecks = await fetch(`${appSrv.baseUrl}/api/verification/requests`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer reader-token",
      },
      body: JSON.stringify({
        requestedTier: "blue",
        payerAccountName: "Aarav Sharma",
        payerAccountNumber: "50100123456789",
        payerIfscCode: "HDFC0001234",
        payerBankName: "HDFC Bank",
        utrReference: "UTR987654321",
        guidelinesAccepted: false,
        termsAccepted: true,
      }),
    });
    assert.equal(missingChecks.status, 400);
    assert.equal(calledRpc, false);

    const valid = await fetch(`${appSrv.baseUrl}/api/verification/requests`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer reader-token",
      },
      body: JSON.stringify({
        requestedTier: "gold",
        payerAccountName: "Aarav Sharma",
        payerAccountNumber: "50100123456789",
        payerIfscCode: "HDFC0001234",
        payerBankName: "HDFC Bank",
        utrReference: "UTR987654321",
        guidelinesAccepted: true,
        termsAccepted: true,
      }),
    });
    assert.equal(valid.status, 201);
    assert.equal(calledRpc, true);
  } finally {
    await appSrv.close();
  }
});

test("Admin v2 purchase/promotion routes and legacy routes enforce admin auth and mandatory rejection reasons", async () => {
  let lastAction: string | null = null;
  let reviewedReason: string | null = null;
  const appSrv = await startTestApp(async (url, init) => {
    if (String(url).endsWith("/rest/v1/rpc/admin_process_verification_purchase")) {
      const payload = JSON.parse(String(init?.body || "{}")) as { p_action?: string; p_reason?: string | null };
      lastAction = payload.p_action ?? null;
      reviewedReason = payload.p_reason ?? null;
      return new Response(JSON.stringify({ purchase_id: PURCHASE_UUID, action: lastAction }), { status: 200 });
    }
    if (String(url).endsWith("/rest/v1/rpc/admin_manage_verification_promotion")) {
      const payload = JSON.parse(String(init?.body || "{}")) as { p_action?: string };
      lastAction = payload.p_action ?? null;
      return new Response(JSON.stringify({ promotion_id: PROMO_UUID, action: lastAction }), { status: 200 });
    }
    if (String(url).endsWith("/rest/v1/rpc/admin_review_verification_request")) {
      const payload = JSON.parse(String(init?.body || "{}")) as { p_rejection_reason?: string | null };
      reviewedReason = payload.p_rejection_reason ?? null;
      return new Response(JSON.stringify({ id: REQ_UUID, status: "rejected", rejection_reason: reviewedReason }), {
        status: 200,
      });
    }
    return new Response("{}", { status: 404 });
  });

  try {
    const readerAttempt = await fetch(`${appSrv.baseUrl}/api/verification/admin/overview`, {
      headers: { Authorization: "Bearer reader-token" },
    });
    assert.equal(readerAttempt.status, 403);

    const badPurchaseReject = await fetch(
      `${appSrv.baseUrl}/api/verification/admin/purchases/${PURCHASE_UUID}/action`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer admin-token" },
        body: JSON.stringify({ action: "reject", reason: "no" }),
      },
    );
    assert.equal(badPurchaseReject.status, 400);

    const validPurchaseApprove = await fetch(
      `${appSrv.baseUrl}/api/verification/admin/purchases/${PURCHASE_UUID}/action`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer admin-token" },
        body: JSON.stringify({ action: "approve" }),
      },
    );
    assert.equal(validPurchaseApprove.status, 200);
    assert.equal(lastAction, "approve");

    // Paid subscriber cannot submit App Logo Status
    const readerLogoAttempt = await fetch(`${appSrv.baseUrl}/api/verification/logo-status`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer reader-token" },
      body: JSON.stringify({ title: "Hijack", textContent: "Trying to hijack app logo" }),
    });
    assert.equal(readerLogoAttempt.status, 403);
    assert.equal(((await readerLogoAttempt.json()) as { code: string }).code, "APP_LOGO_ADMIN_ONLY");

    // Ordinary delegated admin CANNOT modify App Logo Status promotions or legacy logo reviews
    const ordinaryAdminPromoAttempt = await fetch(
      `${appSrv.baseUrl}/api/verification/admin/promotions/${PROMO_UUID}/action`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer ordinary-admin-token" },
        body: JSON.stringify({ action: "reorder", newPosition: 1 }),
      },
    );
    assert.equal(ordinaryAdminPromoAttempt.status, 403);
    assert.equal(((await ordinaryAdminPromoAttempt.json()) as { code: string }).code, "APP_LOGO_ADMIN_ONLY");

    const ordinaryAdminLegacyLogoAttempt = await fetch(
      `${appSrv.baseUrl}/api/verification/admin/logo-status/${REQ_UUID}/review`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer ordinary-admin-token" },
        body: JSON.stringify({ decision: "approve" }),
      },
    );
    assert.equal(ordinaryAdminLegacyLogoAttempt.status, 403);
    assert.equal(((await ordinaryAdminLegacyLogoAttempt.json()) as { code: string }).code, "APP_LOGO_ADMIN_ONLY");

    // Official App Admin retains access
    const validPromoReorder = await fetch(
      `${appSrv.baseUrl}/api/verification/admin/promotions/${PROMO_UUID}/action`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer admin-token" },
        body: JSON.stringify({ action: "reorder", newPosition: 2 }),
      },
    );
    assert.equal(validPromoReorder.status, 200);
    assert.equal(lastAction, "reorder");

    const validLegacyReject = await fetch(`${appSrv.baseUrl}/api/verification/admin/requests/${REQ_UUID}/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer admin-token" },
      body: JSON.stringify({
        decision: "reject",
        rejectionReason: "UTR reference could not be matched with statement.",
      }),
    });
    assert.equal(validLegacyReject.status, 200);
    assert.equal(reviewedReason, "UTR reference could not be matched with statement.");
  } finally {
    await appSrv.close();
  }
});

test("GET /api/verification/directory returns permanent App Admin Golden Tick and active subscriber ticks even if RPC is absent", async () => {
  const futureExpiry = new Date(Date.now() + 86_400_000).toISOString();
  const appSrv = await startTestApp(async (url) => {
    const s = String(url);
    if (s.endsWith("/rest/v1/rpc/get_verified_channels_directory")) {
      return new Response(JSON.stringify({ code: "PGRST202" }), { status: 404 });
    }
    if (s.includes("/rest/v1/user_roles?")) {
      return new Response(JSON.stringify([{ user_id: "admin-user-1" }]), { status: 200 });
    }
    if (s.includes("/auth/v1/admin/users")) {
      return new Response(
        JSON.stringify({ users: [{ id: "owner-user-1", email: "shashaaiteam@gmail.com" }] }),
        { status: 200 },
      );
    }
    if (s.includes("/rest/v1/channels?")) {
      return new Response(
        JSON.stringify([
          { id: "ch-owner", user_id: "owner-user-1", created_at: "2026-01-01T00:00:00Z" },
          { id: "ch-admin", user_id: "admin-user-1", created_at: "2026-01-01T00:00:00Z" },
          { id: "ch-blue", user_id: "reader-user-1", created_at: "2026-01-01T00:00:00Z" },
        ]),
        { status: 200 },
      );
    }
    if (s.includes("/rest/v1/verification_subscriptions?")) {
      return new Response(
        JSON.stringify([
          {
            channel_id: "ch-blue",
            user_id: "reader-user-1",
            plan_slug: "blue",
            started_at: "2026-12-01T00:00:00Z",
            expires_at: futureExpiry,
          },
        ]),
        { status: 200 },
      );
    }
    return new Response("[]", { status: 200 });
  }, { supabaseSecretKey: "service-role-key" });

  try {
    const resp = await fetch(`${appSrv.baseUrl}/api/verification/directory`);
    assert.equal(resp.status, 200);
    const body = (await resp.json()) as {
      channels: Array<{ channel_id: string; verification_tier: string; is_permanent_admin: boolean }>;
    };
    const byId = new Map(body.channels.map((c) => [c.channel_id, c]));
    assert.equal(byId.get("ch-owner")?.verification_tier, "gold");
    assert.equal(byId.get("ch-owner")?.is_permanent_admin, true);
    assert.equal(byId.get("ch-admin")?.verification_tier, "gold");
    assert.equal(byId.get("ch-admin")?.is_permanent_admin, true);
    assert.equal(byId.get("ch-blue")?.verification_tier, "blue");
    assert.equal(byId.get("ch-blue")?.is_permanent_admin, false);
  } finally {
    await appSrv.close();
  }
});

test("POST /api/verification/admin/purchases/:id/action refund handles honest manual_pending, manual_bank UTR, RazorpayX IMPS, and Razorpay optimum refund", async () => {
  const REFUND_UUID = "66666666-6666-4666-8666-666666666666";
  let lastRpcRefundId: string | null | undefined;
  let lastPayoutBody: Record<string, unknown> | null = null;
  let lastPayoutIdempotency: string | null = null;
  let lastRazorpayRefundSpeed: string | null = null;
  let currentPurchaseMock: Record<string, unknown> = {
    id: PURCHASE_UUID,
    user_id: READER_UUID,
    payment_method: "bank_transfer",
    amount_inr: 1,
    receipt_number: "SV-20261218-9F7648",
    payer_account_name: "9521",
    payer_ifsc_code: "AUBL0002217",
    payer_bank_name: "AU Small Finance Bank",
    payer_email: "9521ali@gmail.com",
  };

  const appUnconfiguredX = await startTestApp(
    async (url, init) => {
      const s = String(url);
      if (s.includes(`/rest/v1/verification_purchases?select=*&id=eq.${PURCHASE_UUID}`)) {
        return new Response(JSON.stringify([currentPurchaseMock]), { status: 200 });
      }
      if (s.endsWith("/rest/v1/rpc/admin_process_verification_purchase")) {
        const body = JSON.parse(String(init?.body || "{}")) as { p_refund_id?: string | null };
        lastRpcRefundId = body.p_refund_id;
        return new Response(JSON.stringify({ purchase_id: PURCHASE_UUID, refund_id: REFUND_UUID }), { status: 200 });
      }
      return new Response("[]", { status: 200 });
    },
    { supabaseSecretKey: "service-role-key" },
  );

  try {
    // 1. bank_transfer without RazorpayX and without refundUtr -> manual_pending (p_refund_id: null)
    const pendingRes = await fetch(
      `${appUnconfiguredX.baseUrl}/api/verification/admin/purchases/${PURCHASE_UUID}/action`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer admin-token" },
        body: JSON.stringify({ action: "refund", reason: "Refunding bank transfer to user." }),
      },
    );
    assert.equal(pendingRes.status, 200);
    const pendingJson = (await pendingRes.json()) as { payoutMode: string; instantRefundSent: boolean };
    assert.equal(pendingJson.payoutMode, "manual_pending");
    assert.equal(pendingJson.instantRefundSent, false);
    assert.equal(lastRpcRefundId, null);

    // 2. bank_transfer with explicit refundUtr -> manual_bank (uppercased UTR forwarded as p_refund_id)
    const manualUtrRes = await fetch(
      `${appUnconfiguredX.baseUrl}/api/verification/admin/purchases/${PURCHASE_UUID}/action`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer admin-token" },
        body: JSON.stringify({
          action: "refund",
          reason: "Returned purchase amount via IMPS.",
          refundUtr: "imps77889900",
        }),
      },
    );
    assert.equal(manualUtrRes.status, 200);
    const manualUtrJson = (await manualUtrRes.json()) as { payoutMode: string; instantRefundSent: boolean };
    assert.equal(manualUtrJson.payoutMode, "manual_bank");
    assert.equal(manualUtrJson.instantRefundSent, true);
    assert.equal(lastRpcRefundId, "IMPS77889900");
  } finally {
    await appUnconfiguredX.close();
  }

  // 3. bank_transfer with RazorpayX configured -> calls /v1/payouts with IMPS & forwards pout_...
  // 4. razorpay payment -> calls /v1/payments/:id/refund with speed: "optimum"
  const appWithGateways = await startTestApp(
    async (url, init) => {
      const s = String(url);
      if (s.includes(`/rest/v1/verification_purchases?select=*&id=eq.${PURCHASE_UUID}`)) {
        return new Response(JSON.stringify([currentPurchaseMock]), { status: 200 });
      }
      if (s.includes("/rest/v1/verification_payout_accounts?")) {
        return new Response(
          JSON.stringify([
            {
              account_holder_name: "9521",
              account_number: "2301234567890123",
              ifsc_code: "AUBL0002217",
              bank_name: "AU Small Finance Bank",
              payer_email: "9521ali@gmail.com",
            },
          ]),
          { status: 200 },
        );
      }
      if (s === "https://api.razorpay.com/v1/payouts") {
        lastPayoutBody = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
        lastPayoutIdempotency =
          ((init?.headers as Record<string, string>) || {})["X-Payout-Idempotency"] || null;
        return new Response(JSON.stringify({ id: "pout_IMPS123456", status: "processing", mode: "IMPS" }), {
          status: 200,
        });
      }
      if (s === "https://api.razorpay.com/v1/payments/pay_RZP999/refund") {
        const body = JSON.parse(String(init?.body || "{}")) as { speed?: string };
        lastRazorpayRefundSpeed = body.speed ?? null;
        return new Response(JSON.stringify({ id: "rfnd_OPT999", status: "processed" }), { status: 200 });
      }
      if (s.endsWith("/rest/v1/rpc/admin_process_verification_purchase")) {
        const body = JSON.parse(String(init?.body || "{}")) as { p_refund_id?: string | null };
        lastRpcRefundId = body.p_refund_id;
        return new Response(JSON.stringify({ purchase_id: PURCHASE_UUID }), { status: 200 });
      }
      return new Response("[]", { status: 200 });
    },
    {
      razorpayKeyId: "rzp_live_key",
      razorpayKeySecret: "rzp_live_secret",
      razorpayxAccountNumber: "2323230099887766",
      supabaseSecretKey: "service-role-key",
    },
  );

  try {
    const impsRes = await fetch(
      `${appWithGateways.baseUrl}/api/verification/admin/purchases/${PURCHASE_UUID}/action`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer admin-token" },
        body: JSON.stringify({ action: "refund", reason: "Instant IMPS payout refund." }),
      },
    );
    assert.equal(impsRes.status, 200);
    const impsJson = (await impsRes.json()) as { payoutMode: string; instantRefundSent: boolean };
    assert.equal(impsJson.payoutMode, "razorpayx_imps");
    assert.equal(impsJson.instantRefundSent, true);
    assert.equal(lastRpcRefundId, "pout_IMPS123456");
    assert.equal((lastPayoutBody as { mode?: string } | null)?.mode, "IMPS");
    assert.equal((lastPayoutBody as { amount?: number } | null)?.amount, 100);
    assert.equal(lastPayoutIdempotency, `refund_${PURCHASE_UUID}`.slice(0, 36));
    assert.ok((lastPayoutIdempotency?.length ?? 0) <= 36);

    currentPurchaseMock = {
      id: PURCHASE_UUID,
      user_id: READER_UUID,
      payment_method: "razorpay",
      provider_payment_id: "pay_RZP999",
      amount_inr: 2,
    };
    const rzpRes = await fetch(
      `${appWithGateways.baseUrl}/api/verification/admin/purchases/${PURCHASE_UUID}/action`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer admin-token" },
        body: JSON.stringify({ action: "refund", reason: "Instant Razorpay refund." }),
      },
    );
    assert.equal(rzpRes.status, 200);
    const rzpJson = (await rzpRes.json()) as { payoutMode: string; instantRefundSent: boolean };
    assert.equal(rzpJson.payoutMode, "razorpay_instant");
    assert.equal(lastRazorpayRefundSpeed, "optimum");
    assert.equal(lastRpcRefundId, "rfnd_OPT999");
  } finally {
    await appWithGateways.close();
  }
});

test("POST /api/verification/admin/refunds/:id/settle settles pending refund via manual UTR or 1-click RazorpayX IMPS", async () => {
  const REFUND_UUID = "77777777-7777-4777-8777-777777777777";
  let settlePayload: Record<string, unknown> | null = null;
  let impsCalled = false;

  const appSrv = await startTestApp(
    async (url, init) => {
      const s = String(url);
      if (s.includes(`/rest/v1/verification_refunds?select=*&id=eq.${REFUND_UUID}`)) {
        return new Response(
          JSON.stringify([
            {
              id: REFUND_UUID,
              purchase_id: PURCHASE_UUID,
              user_id: READER_UUID,
              amount_inr: 1,
              payment_method: "bank_transfer",
              status: "requested",
              provider_refund_id: null,
            },
          ]),
          { status: 200 },
        );
      }
      if (s.includes(`/rest/v1/verification_purchases?select=*&id=eq.${PURCHASE_UUID}`)) {
        return new Response(
          JSON.stringify([
            {
              id: PURCHASE_UUID,
              user_id: READER_UUID,
              receipt_number: "SV-20261218-9F7648",
              payer_account_name: "9521",
              payer_ifsc_code: "AUBL0002217",
            },
          ]),
          { status: 200 },
        );
      }
      if (s.includes("/rest/v1/verification_payout_accounts?")) {
        return new Response(
          JSON.stringify([
            {
              account_holder_name: "9521",
              account_number: "2301234567890123",
              ifsc_code: "AUBL0002217",
              bank_name: "AU Small Finance Bank",
              payer_email: "9521ali@gmail.com",
            },
          ]),
          { status: 200 },
        );
      }
      if (s === "https://api.razorpay.com/v1/payouts") {
        impsCalled = true;
        return new Response(JSON.stringify({ id: "pout_SETTLE99", status: "queued" }), { status: 200 });
      }
      if (s.endsWith("/rest/v1/rpc/admin_settle_manual_refund")) {
        settlePayload = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
        return new Response(JSON.stringify({ id: REFUND_UUID, status: "processed" }), { status: 200 });
      }
      return new Response("[]", { status: 200 });
    },
    {
      razorpayKeyId: "rzp_live_key",
      razorpayKeySecret: "rzp_live_secret",
      razorpayxAccountNumber: "2323230099887766",
      supabaseSecretKey: "service-role-key",
    },
  );

  try {
    // 1. Settle via manual bank UTR
    const manualRes = await fetch(`${appSrv.baseUrl}/api/verification/admin/refunds/${REFUND_UUID}/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer admin-token" },
      body: JSON.stringify({ refundUtr: "utr55667788" }),
    });
    assert.equal(manualRes.status, 200);
    assert.equal((settlePayload as { p_refund_utr?: string } | null)?.p_refund_utr, "UTR55667788");
    assert.equal((settlePayload as { p_payout_mode?: string } | null)?.p_payout_mode, "manual_bank");

    // 2. Settle via 1-click RazorpayX IMPS
    const impsRes = await fetch(`${appSrv.baseUrl}/api/verification/admin/refunds/${REFUND_UUID}/settle`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer admin-token" },
      body: JSON.stringify({ useRazorpayX: true }),
    });
    assert.equal(impsRes.status, 200);
    assert.equal(impsCalled, true);
    assert.equal((settlePayload as { p_refund_utr?: string } | null)?.p_refund_utr, "pout_SETTLE99");
    assert.equal((settlePayload as { p_payout_mode?: string } | null)?.p_payout_mode, "razorpayx_imps");
  } finally {
    await appSrv.close();
  }
});

test("Profile & Channel Status routes enforce validation, auth, report, and admin moderation", async () => {
  let publishedPayload: Record<string, unknown> | null = null;
  let removedId: string | null = null;
  let reportedReason: string | null = null;
  let moderatedReason: string | null = null;

  const appSrv = await startTestApp(async (url, init) => {
    const s = String(url);
    if (s.endsWith("/rest/v1/rpc/get_active_profile_statuses_directory")) {
      return new Response(
        JSON.stringify([
          { id: STATUS_UUID, user_id: READER_UUID, media_type: "text", text_content: "New chapter out!", plan_slug: "blue" },
        ]),
        { status: 200 },
      );
    }
    if (s.endsWith("/rest/v1/rpc/get_my_daily_status_summary")) {
      return new Response(
        JSON.stringify({
          eligible: true,
          plan_slug: "blue",
          allowance_seconds: 21600,
          used_seconds: 1800,
          remaining_seconds: 19800,
          is_running: false,
        }),
        { status: 200 },
      );
    }
    if (s.includes("/rest/v1/profile_statuses?")) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (s.endsWith("/rest/v1/rpc/publish_profile_status")) {
      publishedPayload = JSON.parse(String(init?.body || "{}")) as Record<string, unknown>;
      return new Response(JSON.stringify({ status: { id: STATUS_UUID }, remaining_seconds: 19800 }), { status: 200 });
    }
    if (s.endsWith("/rest/v1/rpc/remove_own_profile_status")) {
      const b = JSON.parse(String(init?.body || "{}")) as { p_status_id?: string };
      removedId = b.p_status_id ?? null;
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    if (s.endsWith("/rest/v1/rpc/report_profile_status")) {
      const b = JSON.parse(String(init?.body || "{}")) as { p_reason?: string };
      reportedReason = b.p_reason ?? null;
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    if (s.endsWith("/rest/v1/rpc/admin_moderate_profile_status")) {
      const b = JSON.parse(String(init?.body || "{}")) as { p_reason?: string };
      moderatedReason = b.p_reason ?? null;
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    return new Response("[]", { status: 200 });
  });

  try {
    // Public directory
    const dirRes = await fetch(`${appSrv.baseUrl}/api/verification/statuses/directory`);
    assert.equal(dirRes.status, 200);
    const dirJson = (await dirRes.json()) as { statuses: Array<{ id: string }> };
    assert.equal(dirJson.statuses.length, 1);

    // Unauthenticated /me rejected
    const unauthMe = await fetch(`${appSrv.baseUrl}/api/verification/statuses/me`);
    assert.equal(unauthMe.status, 401);

    // Authenticated /me returns IST quota summary
    const meRes = await fetch(`${appSrv.baseUrl}/api/verification/statuses/me`, {
      headers: { Authorization: "Bearer reader-token" },
    });
    assert.equal(meRes.status, 200);
    const meJson = (await meRes.json()) as { allowance_seconds: number; remaining_seconds: number };
    assert.equal(meJson.allowance_seconds, 21600);
    assert.equal(meJson.remaining_seconds, 19800);

    // Unsafe javascript: URL rejected
    const badUrlRes = await fetch(`${appSrv.baseUrl}/api/verification/statuses`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer reader-token" },
      body: JSON.stringify({
        mediaType: "text",
        textContent: "Check this out",
        linkUrl: "javascript:alert(1)",
      }),
    });
    assert.equal(badUrlRes.status, 400);

    // Valid text status published
    const pubRes = await fetch(`${appSrv.baseUrl}/api/verification/statuses`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer reader-token" },
      body: JSON.stringify({
        mediaType: "text",
        textContent: "New poetry chapter live now!",
        linkUrl: "https://sha-verse.com/books/1",
      }),
    });
    assert.equal(pubRes.status, 201);
    assert.equal((publishedPayload as { p_media_type?: string } | null)?.p_media_type, "text");

    // Delete own status
    const delRes = await fetch(`${appSrv.baseUrl}/api/verification/statuses/${STATUS_UUID}`, {
      method: "DELETE",
      headers: { Authorization: "Bearer reader-token" },
    });
    assert.equal(delRes.status, 200);
    assert.equal(removedId, STATUS_UUID);

    // Report status
    const repRes = await fetch(`${appSrv.baseUrl}/api/verification/statuses/${STATUS_UUID}/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer reader-token" },
      body: JSON.stringify({ reason: "Unauthorized copyright material" }),
    });
    assert.equal(repRes.status, 201);
    assert.equal(reportedReason, "Unauthorized copyright material");

    // Reader cannot moderate
    const readerMod = await fetch(`${appSrv.baseUrl}/api/verification/admin/statuses/${STATUS_UUID}/moderate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer reader-token" },
      body: JSON.stringify({ reason: "Attempting unauthorized moderation" }),
    });
    assert.equal(readerMod.status, 403);

    // Admin moderation requires >= 5 char reason
    const shortReasonMod = await fetch(`${appSrv.baseUrl}/api/verification/admin/statuses/${STATUS_UUID}/moderate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer ordinary-admin-token" },
      body: JSON.stringify({ reason: "bad" }),
    });
    assert.equal(shortReasonMod.status, 400);

    // Admin moderation succeeds with valid reason (both ordinary & official admin may moderate user statuses)
    const okMod = await fetch(`${appSrv.baseUrl}/api/verification/admin/statuses/${STATUS_UUID}/moderate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer ordinary-admin-token" },
      body: JSON.stringify({ reason: "Removed for violating community guidelines" }),
    });
    assert.equal(okMod.status, 200);
    assert.equal(moderatedReason, "Removed for violating community guidelines");
  } finally {
    await appSrv.close();
  }
});

test("Per-viewer profile status seen routes strictly isolate seen state per user ID", async () => {
  const viewsByToken = new Map<string, Set<string>>();

  const appSrv = await startTestApp(async (url, init) => {
    const s = String(url);
    const hdr = ((init?.headers as Record<string, string> | undefined)?.Authorization) || "";
    if (s.endsWith("/rest/v1/rpc/record_profile_status_view")) {
      const b = JSON.parse(String(init?.body || "{}")) as { p_status_id?: string };
      const set = viewsByToken.get(hdr) ?? new Set<string>();
      if (b.p_status_id) set.add(b.p_status_id);
      viewsByToken.set(hdr, set);
      return new Response(
        JSON.stringify({ success: true, status_id: b.p_status_id }),
        { status: 200 },
      );
    }
    if (s.endsWith("/rest/v1/rpc/get_my_viewed_profile_status_ids")) {
      const ids = Array.from(viewsByToken.get(hdr) ?? []);
      return new Response(JSON.stringify(ids), { status: 200 });
    }
    return new Response("[]", { status: 200 });
  });

  try {
    // 1. Unauthenticated requests rejected
    const unauthGet = await fetch(`${appSrv.baseUrl}/api/verification/statuses/viewed`);
    assert.equal(unauthGet.status, 401);

    const unauthPost = await fetch(`${appSrv.baseUrl}/api/verification/statuses/${STATUS_UUID}/view`, {
      method: "POST",
    });
    assert.equal(unauthPost.status, 401);

    // 2. Invalid status ID rejected
    const badIdPost = await fetch(`${appSrv.baseUrl}/api/verification/statuses/not-a-uuid/view`, {
      method: "POST",
      headers: { Authorization: "Bearer reader-token" },
    });
    assert.equal(badIdPost.status, 400);

    // 3. Reader views STATUS_UUID
    const readerView = await fetch(`${appSrv.baseUrl}/api/verification/statuses/${STATUS_UUID}/view`, {
      method: "POST",
      headers: { Authorization: "Bearer reader-token" },
    });
    assert.equal(readerView.status, 200);
    const readerViewJson = (await readerView.json()) as { viewerUserId: string; statusId: string };
    assert.equal(readerViewJson.viewerUserId, READER_UUID);
    assert.equal(readerViewJson.statusId, STATUS_UUID);

    // 4. Reader sees STATUS_UUID as viewed
    const readerSeenRes = await fetch(`${appSrv.baseUrl}/api/verification/statuses/viewed`, {
      headers: { Authorization: "Bearer reader-token" },
    });
    assert.equal(readerSeenRes.status, 200);
    const readerSeenJson = (await readerSeenRes.json()) as { viewerUserId: string; viewedIds: string[] };
    assert.equal(readerSeenJson.viewerUserId, READER_UUID);
    assert.deepEqual(readerSeenJson.viewedIds, [STATUS_UUID]);

    // 5. Ordinary admin (different user ID) MUST still see [] (unseen green ring)
    const otherSeenRes = await fetch(`${appSrv.baseUrl}/api/verification/statuses/viewed`, {
      headers: { Authorization: "Bearer ordinary-admin-token" },
    });
    assert.equal(otherSeenRes.status, 200);
    const otherSeenJson = (await otherSeenRes.json()) as { viewerUserId: string; viewedIds: string[] };
    assert.equal(otherSeenJson.viewerUserId, ORDINARY_ADMIN_UUID);
    assert.deepEqual(otherSeenJson.viewedIds, []);
  } finally {
    await appSrv.close();
  }
});

