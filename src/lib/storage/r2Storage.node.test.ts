import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {
  buildR2PdfObjectKey,
  decideHybridStorageTarget,
  R2StorageClient,
  sanitizeR2ObjectKey,
} from "./r2Client";
import { registerR2StorageRoutes } from "./r2Routes";

const ADMIN_UUID = "11111111-1111-4111-8111-111111111111";
const USER_UUID = "22222222-2222-4222-8222-222222222222";
const BOOK_UUID = "33333333-3333-4333-8333-333333333333";

function makeConfiguredR2(fetchImpl: typeof fetch, mode: "auto" | "always" | "off" = "auto", thresholdBooks = 2000) {
  return new R2StorageClient({
    accountId: "abc123def456",
    accessKeyId: "AKIAEXAMPLE123",
    secretAccessKey: "SECRETEXAMPLE456",
    bucketName: "shaverse-books",
    publicBaseUrl: "https://books.shaverse.test",
    mode,
    thresholdBooks,
    fetchImpl,
  });
}

async function startTestApp(r2: R2StorageClient, fetchImpl: typeof fetch) {
  const app = express();
  app.use(express.json());
  registerR2StorageRoutes(app, {
    r2,
    verifyStrictAuth: async (req) => {
      const auth = req.headers.authorization;
      if (auth === "Bearer admin-token") {
        return { authenticated: true, userId: ADMIN_UUID, token: "admin-token" };
      }
      if (auth === "Bearer user-token") {
        return { authenticated: true, userId: USER_UUID, token: "user-token" };
      }
      return { authenticated: false, error: "Unauthorized" };
    },
    checkRateLimit: () => true,
    getAllowedOrigins: () => new Set(["http://localhost:3000"]),
    supabaseUrl: "https://example.supabase.co",
    supabaseAnonKey: "anon-key",
    supabaseSecretKey: "service-role-key",
    fetchImpl,
  });
  const server = app.listen(0);
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test("sanitizeR2ObjectKey & parseR2PublicUrl block path traversal and spoofed hosts", () => {
  assert.equal(sanitizeR2ObjectKey("/books/user/a.pdf"), "books/user/a.pdf");
  assert.throws(() => sanitizeR2ObjectKey("../secret.pdf"));
  assert.throws(() => sanitizeR2ObjectKey("books/../../etc/passwd"));
  assert.throws(() => sanitizeR2ObjectKey(""));

  const r2 = makeConfiguredR2(async () => new Response("", { status: 200 }));
  assert.equal(
    r2.parseR2PublicUrl("https://books.shaverse.test/books/u1/pdfs/sample.pdf"),
    "books/u1/pdfs/sample.pdf",
  );
  assert.equal(
    r2.parseR2PublicUrl("https://evil.example.com/books/u1/pdfs/sample.pdf"),
    null,
  );
  assert.equal(
    r2.parseR2PublicUrl("https://books.shaverse.test/books/../secret.pdf"),
    null,
  );

  const built = buildR2PdfObjectKey({ ownerId: USER_UUID, fileName: "My Book!!.pdf", suffix: "abc123" });
  assert.ok(built.startsWith(`books/${USER_UUID}/pdfs/`));
  assert.ok(built.endsWith("_abc123_My_Book__.pdf"));
});

test("decideHybridStorageTarget routes accurately based on config, mode, and 2,000-book threshold", () => {
  assert.equal(
    decideHybridStorageTarget({ configured: false, mode: "always", thresholdBooks: 2000, currentBookCount: 5000 }).target,
    "supabase",
  );
  assert.equal(
    decideHybridStorageTarget({ configured: true, mode: "off", thresholdBooks: 2000, currentBookCount: 5000 }).target,
    "supabase",
  );
  assert.equal(
    decideHybridStorageTarget({ configured: true, mode: "auto", thresholdBooks: 2000, currentBookCount: 1500 }).target,
    "supabase",
  );
  assert.equal(
    decideHybridStorageTarget({ configured: true, mode: "auto", thresholdBooks: 2000, currentBookCount: 2000 }).target,
    "r2",
  );
  assert.equal(
    decideHybridStorageTarget({ configured: true, mode: "always", thresholdBooks: 2000, currentBookCount: 10 }).target,
    "r2",
  );
});

test("createPresignedPutUrl produces valid deterministic AWS4-HMAC-SHA256 R2 presigned URL", () => {
  const r2 = makeConfiguredR2(async () => new Response("", { status: 200 }));
  const fixedDate = new Date("2026-12-19T10:00:00.000Z");
  const signed = r2.createPresignedPutUrl({
    objectKey: `books/${USER_UUID}/pdfs/test.pdf`,
    contentType: "application/pdf",
    expiresInSeconds: 900,
    now: fixedDate,
  });
  assert.ok(signed.uploadUrl.startsWith("https://abc123def456.r2.cloudflarestorage.com/shaverse-books/"));
  assert.ok(signed.uploadUrl.includes("X-Amz-Algorithm=AWS4-HMAC-SHA256"));
  assert.ok(signed.uploadUrl.includes("20261219%2Fauto%2Fs3%2Faws4_request"));
  assert.match(signed.uploadUrl, /X-Amz-Signature=[a-f0-9]{64}/);
  assert.equal(signed.publicUrl, `https://books.shaverse.test/books/${USER_UUID}/pdfs/test.pdf`);
});

test("POST /api/storage/r2/presign-upload falls back to supabase when unconfigured and signs R2 when active", async () => {
  // Unconfigured fallback
  const unconfigured = new R2StorageClient({});
  const app1 = await startTestApp(unconfigured, async () => new Response("", { status: 200 }));
  try {
    const unauth = await fetch(`${app1.baseUrl}/api/storage/r2/presign-upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileName: "book.pdf", contentType: "application/pdf", fileSizeBytes: 1000 }),
    });
    assert.equal(unauth.status, 401);

    const fb = await fetch(`${app1.baseUrl}/api/storage/r2/presign-upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer user-token" },
      body: JSON.stringify({ fileName: "book.pdf", contentType: "application/pdf", fileSizeBytes: 1000 }),
    });
    assert.equal(fb.status, 200);
    const fbJson = (await fb.json()) as { uploadTo: string; reason: string };
    assert.equal(fbJson.uploadTo, "supabase");
    assert.equal(fbJson.reason, "r2_not_configured");
  } finally {
    await app1.close();
  }

  // Configured auto mode at 2,500 books -> routes to R2!
  const configured = makeConfiguredR2(async () => new Response("", { status: 200 }), "auto", 2000);
  const app2 = await startTestApp(configured, async (url, init) => {
    if (String(url).includes("/rest/v1/books?select=id&limit=1") && init?.method === "HEAD") {
      return new Response("", { status: 200, headers: { "content-range": "0-0/2500" } });
    }
    return new Response("[]", { status: 200 });
  });
  try {
    const badMime = await fetch(`${app2.baseUrl}/api/storage/r2/presign-upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer user-token" },
      body: JSON.stringify({ fileName: "notes.exe", contentType: "application/octet-stream", fileSizeBytes: 1000 }),
    });
    assert.equal(badMime.status, 400);

    const tooBig = await fetch(`${app2.baseUrl}/api/storage/r2/presign-upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer user-token" },
      body: JSON.stringify({
        fileName: "huge.pdf",
        contentType: "application/pdf",
        fileSizeBytes: 120 * 1024 * 1024,
      }),
    });
    assert.equal(tooBig.status, 413);

    const ok = await fetch(`${app2.baseUrl}/api/storage/r2/presign-upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer user-token" },
      body: JSON.stringify({ fileName: "godaan.pdf", contentType: "application/pdf", fileSizeBytes: 2_000_000 }),
    });
    assert.equal(ok.status, 200);
    const okJson = (await ok.json()) as { uploadTo: string; uploadUrl: string; publicUrl: string };
    assert.equal(okJson.uploadTo, "r2");
    assert.ok(okJson.uploadUrl.includes("X-Amz-Signature="));
    assert.ok(okJson.publicUrl.startsWith(`https://books.shaverse.test/books/${USER_UUID}/pdfs/`));
  } finally {
    await app2.close();
  }
});

test("POST /api/storage/r2/admin/migrate-batch enforces admin auth, HEAD-verifies byte size, and updates DB pointer safely", async () => {
  const samplePdf = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n", "latin1");
  let r2PutCalled = false;
  let r2HeadCalled = false;
  let patchedBookUrl: string | null = null;

  const r2 = makeConfiguredR2(async (url, init) => {
    if (init?.method === "PUT") {
      r2PutCalled = true;
      return new Response("", { status: 200 });
    }
    if (init?.method === "HEAD") {
      r2HeadCalled = true;
      return new Response("", {
        status: 200,
        headers: { "content-length": String(samplePdf.byteLength) },
      });
    }
    return new Response(String(url), { status: 200 });
  }, "always");

  const appSrv = await startTestApp(r2, async (url, init) => {
    const u = String(url);
    if (u.endsWith("/auth/v1/user")) {
      const hdr = (init?.headers as Record<string, string>)?.Authorization || "";
      if (hdr.includes("admin-token")) {
        return new Response(JSON.stringify({ id: ADMIN_UUID, email: "shashaaiteam@gmail.com" }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: USER_UUID, email: "reader@example.com" }), { status: 200 });
    }
    if (u.endsWith("/rest/v1/rpc/is_admin")) {
      return new Response(JSON.stringify(false), { status: 200 });
    }
    if (u.includes("/rest/v1/books?select=id,title,book_url")) {
      return new Response(
        JSON.stringify([
          {
            id: BOOK_UUID,
            title: "Premchand Classic",
            book_url: "https://example.supabase.co/storage/v1/object/public/books/u1/classic.pdf",
            channels: { user_id: USER_UUID },
          },
        ]),
        { status: 200 },
      );
    }
    if (u === "https://example.supabase.co/storage/v1/object/public/books/u1/classic.pdf") {
      return new Response(samplePdf, { status: 200, headers: { "Content-Type": "application/pdf" } });
    }
    if (u.includes(`/rest/v1/books?id=eq.${BOOK_UUID}`) && init?.method === "PATCH") {
      const body = JSON.parse(String(init.body || "{}")) as { book_url?: string };
      patchedBookUrl = body.book_url ?? null;
      return new Response("[]", { status: 200 });
    }
    return new Response("[]", { status: 200 });
  });

  try {
    const nonAdmin = await fetch(`${appSrv.baseUrl}/api/storage/r2/admin/migrate-batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer user-token" },
      body: JSON.stringify({ limit: 5 }),
    });
    assert.equal(nonAdmin.status, 403);

    const migrated = await fetch(`${appSrv.baseUrl}/api/storage/r2/admin/migrate-batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer admin-token" },
      body: JSON.stringify({ limit: 5, dryRun: false }),
    });
    assert.equal(migrated.status, 200);
    const json = (await migrated.json()) as { migrated: number; keptSupabaseBackups: boolean };
    assert.equal(json.migrated, 1);
    assert.equal(json.keptSupabaseBackups, true);
    assert.equal(r2PutCalled, true);
    assert.equal(r2HeadCalled, true);
    assert.ok(patchedBookUrl?.startsWith(`https://books.shaverse.test/books/${USER_UUID}/migrated/`));
  } finally {
    await appSrv.close();
  }
});

test("POST /api/storage/r2/delete enforces owner prefix and refuses deleting in-use objects", async () => {
  let deleteCalled = false;
  const r2 = makeConfiguredR2(async (_url, init) => {
    if (init?.method === "DELETE") {
      deleteCalled = true;
      return new Response(null, { status: 204 });
    }
    return new Response("", { status: 200 });
  }, "always");

  const otherUrl = `https://books.shaverse.test/books/${ADMIN_UUID}/pdfs/other.pdf`;
  const ownUrl = `https://books.shaverse.test/books/${USER_UUID}/pdfs/mine.pdf`;
  let inUse = true;

  const appSrv = await startTestApp(r2, async (url) => {
    const u = String(url);
    if (u.endsWith("/auth/v1/user")) {
      return new Response(JSON.stringify({ id: USER_UUID, email: "reader@example.com" }), { status: 200 });
    }
    if (u.endsWith("/rest/v1/rpc/is_admin")) {
      return new Response(JSON.stringify(false), { status: 200 });
    }
    if (u.includes("/rest/v1/books?select=id&book_url=eq.")) {
      return new Response(JSON.stringify(inUse ? [{ id: BOOK_UUID }] : []), { status: 200 });
    }
    return new Response("[]", { status: 200 });
  });

  try {
    // User cannot delete another user's object
    const forbidden = await fetch(`${appSrv.baseUrl}/api/storage/r2/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer user-token" },
      body: JSON.stringify({ publicUrl: otherUrl }),
    });
    assert.equal(forbidden.status, 403);
    assert.equal(deleteCalled, false);

    // Refuses deletion while still referenced in DB
    const conflict = await fetch(`${appSrv.baseUrl}/api/storage/r2/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer user-token" },
      body: JSON.stringify({ publicUrl: ownUrl }),
    });
    assert.equal(conflict.status, 409);
    assert.equal(deleteCalled, false);

    // Succeeds once unreferenced
    inUse = false;
    const ok = await fetch(`${appSrv.baseUrl}/api/storage/r2/delete`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer user-token" },
      body: JSON.stringify({ publicUrl: ownUrl }),
    });
    assert.equal(ok.status, 200);
    assert.equal(deleteCalled, true);
  } finally {
    await appSrv.close();
  }
});
