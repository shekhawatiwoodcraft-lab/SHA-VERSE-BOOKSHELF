// Supabase Edge Function: send-push
// Invoked by pg_net webhook or scheduled cron to process public.notification_queue
// using server-side FCM HTTP v1 / Web Push VAPID secrets stored in Supabase Vault/Secrets.
//
// Required secrets (set via `supabase secrets set ...`):
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//   APP_SERVER_PUSH_DISPATCH_URL   (e.g. https://your-app.com/api/notifications/dispatch)
//   PUSH_WEBHOOK_SECRET

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  const webhookSecret = Deno.env.get("PUSH_WEBHOOK_SECRET") || "";
  const dispatchUrl = Deno.env.get("APP_SERVER_PUSH_DISPATCH_URL") || "";

  if (!webhookSecret || !dispatchUrl) {
    return new Response(
      JSON.stringify({
        ok: false,
        status: "not_configured",
        message: "Configure APP_SERVER_PUSH_DISPATCH_URL and PUSH_WEBHOOK_SECRET in Supabase Function secrets.",
      }),
      { status: 503, headers: { "Content-Type": "application/json" } },
    );
  }

  // Forward verified dispatch tick to the Node push engine (handles FCM HTTP v1 + RFC 8291 Web Push + retries).
  const incomingSecret = req.headers.get("x-push-webhook-secret") || "";
  if (incomingSecret !== webhookSecret) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const resp = await fetch(dispatchUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-push-webhook-secret": webhookSecret,
      },
      body: JSON.stringify({ trigger: "supabase-edge-function" }),
    });
    const text = await resp.text();
    return new Response(text, {
      status: resp.status,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }),
      { status: 502, headers: { "Content-Type": "application/json" } },
    );
  }
});
