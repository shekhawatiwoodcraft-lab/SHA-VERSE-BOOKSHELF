#!/usr/bin/env tsx
/**
 * Zero-Downtime Batch Storage Optimization Script
 * Safely compresses existing PDF, EPUB, CBZ/CBR books and generates WebP covers + 300px thumbnails
 * across Supabase Storage without interrupting live readers.
 *
 * Usage:
 *   npx tsx scripts/batch-compress-books.ts --dry-run
 *   npx tsx scripts/batch-compress-books.ts --limit 50 --concurrency 2
 *   npx tsx scripts/batch-compress-books.ts --covers-only --limit 100
 *   npx tsx scripts/batch-compress-books.ts --books-only --user-id <uuid>
 */
import "dotenv/config";
import { resolveSupabaseConfig } from "../src/integrations/supabase/config";
import { BookOptimizationManager } from "../src/lib/compression/optimizationManager";

function parseArgs(argv: string[]) {
  const args = new Map<string, string | boolean>();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const eqIdx = token.indexOf("=");
    if (eqIdx > 0) {
      args.set(token.slice(2, eqIdx), token.slice(eqIdx + 1));
    } else {
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        args.set(token.slice(2), next);
        i += 1;
      } else {
        args.set(token.slice(2), true);
      }
    }
  }
  return {
    dryRun: Boolean(args.get("dry-run")),
    booksOnly: Boolean(args.get("books-only")),
    coversOnly: Boolean(args.get("covers-only")),
    limit: Number(args.get("limit") || 25),
    concurrency: Number(args.get("concurrency") || 2),
    userIdFilter: typeof args.get("user-id") === "string" ? String(args.get("user-id")) : undefined,
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const resolved = resolveSupabaseConfig({
    url: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL,
    key: process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    jwksUrl: process.env.SUPABASE_JWKS_URL,
  });
  const secretKey =
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    "";

  if (!resolved.url || !secretKey) {
    console.error(
      "Missing SUPABASE_URL or SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY in environment.",
    );
    process.exit(1);
  }

  const manager = new BookOptimizationManager({
    supabaseUrl: resolved.url,
    supabaseAnonKey: resolved.publishableKey,
    supabaseSecretKey: secretKey,
    concurrency: Math.max(1, Math.min(6, Number.isFinite(opts.concurrency) ? opts.concurrency : 2)),
  });

  const caps = await manager.getCapabilities();
  console.log("[BatchOptimizer] Engine capabilities:", caps);
  console.log("[BatchOptimizer] Options:", opts);

  const report = await manager.triggerBatchOptimization({
    limit: opts.limit,
    dryRun: opts.dryRun,
    booksOnly: opts.booksOnly,
    coversOnly: opts.coversOnly,
    userIdFilter: opts.userIdFilter,
  });

  console.log(
    `[BatchOptimizer] Scanned=${report.scanned} Queued=${report.queued} Skipped=${report.skipped} DryRun=${report.dryRun}`,
  );

  if (opts.dryRun || report.queued === 0) {
    console.table(report.items);
    await manager.close();
    return;
  }

  const jobIds = report.items
    .map((item) => item.jobId)
    .filter((id): id is string => typeof id === "string");

  // Poll bounded worker pool until every queued book completes safely
  const start = Date.now();
  while (Date.now() - start < 30 * 60_000) {
    const remaining = jobIds.filter((id) => {
      const j = manager.getJob(id);
      return j && (j.status === "PENDING" || j.status === "OPTIMIZING");
    });
    if (remaining.length === 0) break;
    await new Promise((r) => setTimeout(r, 1000));
  }

  let savedBytes = 0;
  for (const id of jobIds) {
    const j = manager.getJob(id);
    if (!j) continue;
    savedBytes += j.savingsBytes || 0;
    console.log(
      ` - [${j.status}] book=${j.bookId} fmt=${j.format} ${j.originalSizeBytes}->${j.optimizedSizeBytes}B saved=${j.savingsPercent}% dedup=${j.deduplicated} keptOriginal=${j.keptOriginal}`,
    );
  }
  console.log(`[BatchOptimizer] Total saved: ${(savedBytes / (1024 * 1024)).toFixed(2)} MB`);
  await manager.close();
}

main().catch((err) => {
  console.error("[BatchOptimizer] Fatal error:", err);
  process.exit(1);
});
