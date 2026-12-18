import crypto from "node:crypto";

export interface RazorpayGatewayConfig {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  razorpayxAccountNumber?: string;
}

export interface RazorpayOrderCreateResult {
  id: string;
  amount: number;
  currency: "INR";
  receipt: string;
  status: string;
}

export interface RazorpayRefundResult {
  id: string;
  payment_id: string;
  amount: number;
  currency: string;
  status: string;
  speed_processed?: "instant" | "normal";
  speed_requested?: "optimum" | "normal";
}

export interface RazorpayXPayoutResult {
  id: string;
  entity?: string;
  fund_account_id?: string;
  amount: number;
  currency: string;
  mode: "IMPS" | "NEFT" | "RTGS" | "UPI" | string;
  status: string;
  utr?: string | null;
  reference_id?: string | null;
}

export function isRazorpayConfigured(config: Partial<RazorpayGatewayConfig>): boolean {
  return Boolean(config.keyId?.trim() && config.keySecret?.trim());
}

export function isRazorpayXPayoutConfigured(config: Partial<RazorpayGatewayConfig>): boolean {
  return Boolean(
    config.keyId?.trim() &&
      config.keySecret?.trim() &&
      config.razorpayxAccountNumber?.trim(),
  );
}

export function verifyRazorpayPaymentSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret: string;
}): boolean {
  const { orderId, paymentId, signature, keySecret } = params;
  if (!orderId || !paymentId || !signature || !keySecret) return false;
  const expected = crypto
    .createHmac("sha256", keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");

  const sigBuf = Buffer.from(signature.trim().toLowerCase(), "utf8");
  const expBuf = Buffer.from(expected.toLowerCase(), "utf8");
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export function verifyRazorpayWebhookSignature(params: {
  rawBody: string | Buffer;
  signature: string;
  webhookSecret: string;
}): boolean {
  const { rawBody, signature, webhookSecret } = params;
  if (!rawBody || !signature || !webhookSecret) return false;
  const expected = crypto
    .createHmac("sha256", webhookSecret)
    .update(rawBody)
    .digest("hex");

  const sigBuf = Buffer.from(signature.trim().toLowerCase(), "utf8");
  const expBuf = Buffer.from(expected.toLowerCase(), "utf8");
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export async function createRazorpayOrder(params: {
  keyId: string;
  keySecret: string;
  amountPaise: number;
  receipt: string;
  notes: Record<string, string>;
  fetchImpl?: typeof fetch;
}): Promise<RazorpayOrderCreateResult> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const auth = Buffer.from(`${params.keyId}:${params.keySecret}`).toString("base64");
  const resp = await fetchImpl("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${auth}`,
    },
    body: JSON.stringify({
      amount: params.amountPaise,
      currency: "INR",
      receipt: params.receipt,
      payment_capture: 1,
      notes: params.notes,
    }),
  });

  const payload = (await resp.json().catch(() => null)) as
    | (RazorpayOrderCreateResult & { error?: { description?: string } })
    | null;

  if (!resp.ok || !payload?.id) {
    throw new Error(
      payload?.error?.description || `Razorpay order creation failed (HTTP ${resp.status}).`,
    );
  }
  return payload;
}

export async function refundRazorpayPayment(params: {
  keyId: string;
  keySecret: string;
  paymentId: string;
  amountPaise: number;
  speed?: "optimum" | "normal";
  notes?: Record<string, string>;
  fetchImpl?: typeof fetch;
}): Promise<RazorpayRefundResult> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const auth = Buffer.from(`${params.keyId}:${params.keySecret}`).toString("base64");
  const requestedSpeed = params.speed ?? "optimum";

  const callRefund = async (speed: "optimum" | "normal") => {
    const resp = await fetchImpl(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(params.paymentId)}/refund`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Basic ${auth}`,
        },
        body: JSON.stringify({
          amount: params.amountPaise,
          speed,
          notes: params.notes || {},
        }),
      },
    );
    const payload = (await resp.json().catch(() => null)) as
      | (RazorpayRefundResult & { error?: { description?: string; field?: string } })
      | null;
    return { resp, payload };
  };

  let { resp, payload } = await callRefund(requestedSpeed);

  // If instant/optimum speed is rejected for this payment method/merchant, fall back to normal speed
  if (
    !resp.ok &&
    requestedSpeed === "optimum" &&
    resp.status === 400 &&
    /speed|optimum|instant/i.test(String(payload?.error?.description || payload?.error?.field || ""))
  ) {
    ({ resp, payload } = await callRefund("normal"));
  }

  if (!resp.ok || !payload?.id) {
    throw new Error(
      payload?.error?.description || `Razorpay refund failed (HTTP ${resp.status}).`,
    );
  }
  return payload;
}

/**
 * Initiates an instant IMPS bank payout via RazorpayX Composite Payouts API
 * so direct bank-transfer payments can be refunded back to the payer's exact
 * bank account + IFSC in real time.
 */
export async function createRazorpayXPayout(params: {
  keyId: string;
  keySecret: string;
  sourceAccountNumber: string;
  amountPaise: number;
  referenceId: string;
  idempotencyKey: string;
  narration?: string;
  recipient: {
    name: string;
    accountNumber: string;
    ifscCode: string;
    email?: string | null;
    userId: string;
  };
  fetchImpl?: typeof fetch;
}): Promise<RazorpayXPayoutResult> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const auth = Buffer.from(`${params.keyId}:${params.keySecret}`).toString("base64");
  const cleanName = params.recipient.name.replace(/[^a-zA-Z0-9 .]/g, " ").trim().slice(0, 50) || "Subscriber";
  const cleanNarration = (params.narration || "ShaVerse Refund").replace(/[^a-zA-Z0-9 ]/g, " ").trim().slice(0, 30);

  const resp = await fetchImpl("https://api.razorpay.com/v1/payouts", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${auth}`,
      "X-Payout-Idempotency": params.idempotencyKey.slice(0, 36),
    },
    body: JSON.stringify({
      account_number: params.sourceAccountNumber.trim(),
      amount: params.amountPaise,
      currency: "INR",
      mode: "IMPS",
      purpose: "refund",
      queue_if_low_balance: false,
      reference_id: params.referenceId.slice(0, 40),
      narration: cleanNarration,
      fund_account: {
        account_type: "bank_account",
        bank_account: {
          name: cleanName,
          ifsc: params.recipient.ifscCode.trim().toUpperCase(),
          account_number: params.recipient.accountNumber.replace(/[^0-9]/g, ""),
        },
        contact: {
          name: cleanName,
          email: params.recipient.email || undefined,
          contact: "9999999999",
          type: "customer",
          reference_id: params.recipient.userId.slice(0, 40),
        },
      },
    }),
  });

  const payload = (await resp.json().catch(() => null)) as
    | (RazorpayXPayoutResult & { error?: { description?: string } })
    | null;

  if (!resp.ok || !payload?.id) {
    throw new Error(
      payload?.error?.description || `RazorpayX IMPS payout failed (HTTP ${resp.status}).`,
    );
  }
  return payload;
}
