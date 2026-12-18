import { createClient } from "npm:@supabase/supabase-js@2";

Deno.serve(async (req: Request) => {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.trim();
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();

  if (!supabaseUrl || !serviceKey) {
    return new Response(
      JSON.stringify({ error: "Supabase service credentials missing" }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }

  const authHeader = req.headers.get("Authorization") || "";
  if (authHeader !== `Bearer ${serviceKey}`) {
    return new Response(
      JSON.stringify({ error: "Unauthorized: service role bearer token required" }),
      { status: 401, headers: { "Content-Type": "application/json" } },
    );
  }

  const adminClient = createClient(supabaseUrl, serviceKey);
  const { data, error } = await adminClient.rpc("process_verification_lifecycle_ticks");

  if (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  await fetch(`${supabaseUrl.replace(/\/+$/, "")}/functions/v1/process-email-queue`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${serviceKey}`,
    },
    body: JSON.stringify({ source: "verification_scheduler" }),
  }).catch(() => undefined);

  return new Response(JSON.stringify({ ok: true, ticks: data }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
