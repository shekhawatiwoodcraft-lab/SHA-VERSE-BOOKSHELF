import { createClient } from "npm:@supabase/supabase-js@2";

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function computeHmacSha256Hex(secret: string, rawBody: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuffer = await crypto.subtle.sign("HMAC", key, enc.encode(rawBody));
  return Array.from(new Uint8Array(sigBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  const webhookSecret = Deno.env.get("RAZORPAY_WEBHOOK_SECRET")?.trim();
  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.trim();
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();

  if (!webhookSecret || !supabaseUrl || !serviceKey) {
    return new Response(
      JSON.stringify({ error: "Razorpay webhook secrets are not configured on Edge runtime." }),
      { status: 503, headers: { "Content-Type": "application/json" } },
    );
  }

  const rawBody = await req.text();
  const signature = req.headers.get("x-razorpay-signature")?.trim() || "";
  if (!signature) {
    return new Response(JSON.stringify({ error: "Missing x-razorpay-signature header" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const expectedSig = await computeHmacSha256Hex(webhookSecret, rawBody);
  if (!timingSafeEqualHex(signature.toLowerCase(), expectedSig.toLowerCase())) {
    return new Response(JSON.stringify({ error: "Invalid webhook signature" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON payload" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const eventType = String(payload.event || "");
  const paymentEntity = (payload.payload as { payment?: { entity?: Record<string, unknown> } })
    ?.payment?.entity;
  const refundEntity = (payload.payload as { refund?: { entity?: Record<string, unknown> } })
    ?.refund?.entity;

  const orderId = String(paymentEntity?.order_id || "");
  const paymentId = String(paymentEntity?.id || refundEntity?.payment_id || "");
  const refundId = refundEntity?.id ? String(refundEntity.id) : null;
  const eventId = req.headers.get("x-razorpay-event-id")?.trim() || `${eventType}:${paymentId || orderId}:${refundId || "0"}`;

  let status: "paid" | "failed" | "refunded" | null = null;
  if (eventType === "payment.captured" || eventType === "order.paid") {
    status = "paid";
  } else if (eventType === "payment.failed") {
    status = "failed";
  } else if (eventType === "refund.processed") {
    status = "refunded";
  }

  if (!status || (!orderId && !paymentId)) {
    return new Response(JSON.stringify({ ignored: true, eventType }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  const adminClient = createClient(supabaseUrl, serviceKey);
  const { data, error } = await adminClient.rpc("record_razorpay_payment_event", {
    p_provider_order_id: orderId || null,
    p_provider_payment_id: paymentId || null,
    p_idempotency_key: eventId,
    p_event_type: eventType,
    p_status: status,
    p_signature_verified: true,
    p_raw_payload: payload,
    p_provider_refund_id: refundId,
  });

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Trigger email delivery queue best-effort
  await fetch(`${supabaseUrl.replace(/\/+$/, "")}/functions/v1/process-email-queue`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${serviceKey}`,
    },
    body: JSON.stringify({ source: "razorpay_webhook" }),
  }).catch(() => undefined);

  return new Response(JSON.stringify({ ok: true, result: data }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
