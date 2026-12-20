import { useCallback, useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { resolveClientApiUrl } from "@/lib/ai/apiBase";
import CloudflareR2StorageCard from "@/components/admin/CloudflareR2StorageCard";
import {
  CheckCircle2,
  Copy,
  Database,
  HardDrive,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";

interface CompressionCapabilities {
  ghostscript: boolean;
  ghostscriptVersion: string | null;
  qpdf: boolean;
  sharp: boolean;
  pillow: boolean;
  jszip: boolean;
  redisBullMq: boolean;
  sevenZipOrUnrar: boolean;
}

interface RecentOptimizationJob {
  id: string;
  book_id: string;
  format: string;
  status: string;
  stage?: string;
  original_size_bytes?: number | null;
  optimized_size_bytes?: number | null;
  savings_bytes?: number | null;
  savings_percent?: number | null;
  kept_original?: boolean;
  deduplicated?: boolean;
  linearized?: boolean;
  error_message?: string | null;
  updated_at?: string;
}

interface CompressionSummaryStats {
  totalJobs: number;
  completedJobs: number;
  pendingOrOptimizing: number;
  failedJobs: number;
  deduplicatedCount: number;
  totalOriginalBytes: number;
  totalOptimizedBytes: number;
  totalSavedBytes: number;
  recentJobs: RecentOptimizationJob[];
}

interface BatchReportItem {
  bookId: string;
  title: string;
  action: "queued" | "skipped" | "dry_run_candidate";
  reason?: string;
  jobId?: string;
}

interface BatchOptimizationReport {
  dryRun: boolean;
  scanned: number;
  queued: number;
  skipped: number;
  estimatedOrSavedBytes: number;
  items: BatchReportItem[];
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export default function StorageOptimizationPanel() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [runningBatch, setRunningBatch] = useState<"dry" | "live" | "covers" | null>(null);
  const [capabilities, setCapabilities] = useState<CompressionCapabilities | null>(null);
  const [stats, setStats] = useState<CompressionSummaryStats | null>(null);
  const [batchReport, setBatchReport] = useState<BatchOptimizationReport | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) {
        setErrorMessage("Sign in as an administrator to view compression telemetry.");
        return;
      }

      const resp = await fetch(resolveClientApiUrl("/api/compression/admin/summary"), {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!resp.ok) {
        const body = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Failed to load compression stats (${resp.status}).`);
      }

      const data = (await resp.json()) as {
        capabilities?: CompressionCapabilities;
        stats?: CompressionSummaryStats;
      };
      setCapabilities(data.capabilities ?? null);
      setStats(data.stats ?? null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not load storage optimization telemetry.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const runBatchAction = async (mode: "dry" | "live" | "covers") => {
    setRunningBatch(mode);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) throw new Error("Authentication required.");

      const resp = await fetch(resolveClientApiUrl("/api/compression/admin/batch"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          limit: 50,
          dryRun: mode === "dry",
          coversOnly: mode === "covers",
        }),
      });
      const payload = (await resp.json().catch(() => ({}))) as {
        report?: BatchOptimizationReport;
        error?: string;
      };
      if (!resp.ok || !payload.report) {
        throw new Error(payload.error || "Batch compression request failed.");
      }

      setBatchReport(payload.report);
      toast({
        title: mode === "dry" ? "Dry-Run Scan Complete" : "Optimization Batch Queued",
        description:
          mode === "dry"
            ? `Scanned ${payload.report.scanned} books (${payload.report.skipped} already optimized or skipped).`
            : `Queued ${payload.report.queued} books safely in background workers.`,
      });
      if (mode !== "dry") {
        void loadSummary();
      }
    } catch (err) {
      toast({
        title: "Batch Action Failed",
        description: err instanceof Error ? err.message : "Could not start optimization batch.",
        variant: "destructive",
      });
    } finally {
      setRunningBatch(null);
    }
  };

  const copyMigrationCommand = () => {
    void navigator.clipboard?.writeText(
      "npx supabase db push # Applies supabase/migrations/20261209120000_book_compression_pipeline.sql",
    );
    toast({ title: "Copied", description: "Migration command copied to clipboard." });
  };

  const savedPercent =
    stats && stats.totalOriginalBytes > 0
      ? Math.round((stats.totalSavedBytes / stats.totalOriginalBytes) * 100)
      : 0;

  const capabilityList = capabilities
    ? [
        {
          name: "Ghostscript PDF",
          ok: capabilities.ghostscript,
          detail: capabilities.ghostscriptVersion || "missing",
        },
        {
          name: "qpdf Linearize",
          ok: capabilities.qpdf,
          detail: capabilities.qpdf ? "Fast Web View" : "optional",
        },
        {
          name: "EPUB / JSZip",
          ok: capabilities.jszip,
          detail: "ZIP_STORED spec",
        },
        {
          name: "Sharp WebP",
          ok: capabilities.sharp,
          detail: capabilities.sharp ? "libvips" : "optional",
        },
        {
          name: "Python Pillow",
          ok: capabilities.pillow,
          detail: capabilities.pillow ? "fallback" : "optional",
        },
        {
          name: "BullMQ / Redis",
          ok: capabilities.redisBullMq,
          detail: capabilities.redisBullMq ? "Redis queue" : "bounded worker pool",
        },
      ]
    : [];

  return (
    <div className="space-y-6">
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <h2 className="font-semibold text-base sm:text-lg flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-primary shrink-0" />
              Automated Compression &amp; Storage Optimization
            </h2>
            <p className="text-xs sm:text-sm text-muted-foreground">
              Zero-data-loss pipeline with staging uploads, SHA-256 deduplication, 150 DPI PDF optimization, EPUB OCF repackaging, and 300px WebP thumbnails.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadSummary()}
              disabled={loading}
              className="gap-1.5"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              Refresh
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={copyMigrationCommand}
              className="gap-1.5"
            >
              <Copy className="w-3.5 h-3.5" />
              Migration SQL
            </Button>
          </div>
        </div>

        {/* Engine capabilities */}
        {capabilityList.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {capabilityList.map((cap) => (
              <Badge
                key={cap.name}
                variant={cap.ok ? "secondary" : "outline"}
                className="gap-1.5 py-1 px-2.5 text-xs font-medium"
              >
                {cap.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-muted-foreground" />
                )}
                <span>{cap.name}</span>
                <span className="text-[10px] text-muted-foreground">({cap.detail})</span>
              </Badge>
            ))}
          </div>
        )}

        {errorMessage && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {errorMessage}
          </div>
        )}
      </Card>

      {/* Cloudflare R2 Hybrid Zero-Egress PDF Storage */}
      <CloudflareR2StorageCard />

      {/* Aggregate Savings KPIs */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <HardDrive className="w-4 h-4 text-primary" />
            <span>Storage Saved</span>
          </div>
          <div className="text-xl sm:text-2xl font-bold">
            {formatBytes(stats?.totalSavedBytes ?? 0)}
          </div>
          <p className="text-[11px] text-muted-foreground">
            {savedPercent}% avg footprint reduction
          </p>
        </Card>

        <Card className="p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Database className="w-4 h-4 text-primary" />
            <span>Original vs Final</span>
          </div>
          <div className="text-lg sm:text-xl font-bold truncate">
            {formatBytes(stats?.totalOptimizedBytes ?? 0)}
          </div>
          <p className="text-[11px] text-muted-foreground">
            Down from {formatBytes(stats?.totalOriginalBytes ?? 0)}
          </p>
        </Card>

        <Card className="p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Layers className="w-4 h-4 text-primary" />
            <span>Deduplicated Blobs</span>
          </div>
          <div className="text-xl sm:text-2xl font-bold">{stats?.deduplicatedCount ?? 0}</div>
          <p className="text-[11px] text-muted-foreground">SHA-256 instant reuse hits</p>
        </Card>

        <Card className="p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="w-4 h-4 text-primary" />
            <span>Jobs Status</span>
          </div>
          <div className="text-xl sm:text-2xl font-bold">
            {stats?.completedJobs ?? 0} / {stats?.totalJobs ?? 0}
          </div>
          <p className="text-[11px] text-muted-foreground">
            {stats?.pendingOrOptimizing ?? 0} active · {stats?.failedJobs ?? 0} failed
          </p>
        </Card>
      </section>

      {/* Zero-Downtime Batch Actions */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold text-sm sm:text-base">Zero-Downtime Existing Library Optimizer</h3>
            <p className="text-xs text-muted-foreground">
              Safely scans existing uploaded books and keeps originals untouched whenever savings are below 5%.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={runningBatch !== null}
              onClick={() => void runBatchAction("dry")}
              className="gap-1.5"
            >
              {runningBatch === "dry" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ScanSearch className="w-3.5 h-3.5" />
              )}
              Dry-Run Scan
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={runningBatch !== null}
              onClick={() => void runBatchAction("covers")}
              className="gap-1.5"
            >
              {runningBatch === "covers" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              Optimize Covers Only
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={runningBatch !== null}
              onClick={() => void runBatchAction("live")}
              className="gap-1.5"
            >
              {runningBatch === "live" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              Optimize Existing Books
            </Button>
          </div>
        </div>

        {batchReport && (
          <div className="rounded-lg border bg-muted/30 p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center gap-3 font-medium">
              <span>{batchReport.dryRun ? "Dry-Run Preview" : "Queued Batch"}</span>
              <Badge variant="outline">Scanned: {batchReport.scanned}</Badge>
              {!batchReport.dryRun && <Badge variant="default">Queued: {batchReport.queued}</Badge>}
              <Badge variant="secondary">Skipped: {batchReport.skipped}</Badge>
            </div>
            {batchReport.items.length > 0 && (
              <div className="max-h-48 overflow-y-auto divide-y divide-border/60">
                {batchReport.items.slice(0, 20).map((item) => (
                  <div key={item.bookId} className="py-1.5 flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{item.title}</span>
                    <Badge variant="outline" className="text-[10px] shrink-0">
                      {item.action === "dry_run_candidate" ? "ready" : item.reason || item.action}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Recent Optimization Jobs */}
      <Card className="p-4 sm:p-5 space-y-3">
        <h3 className="font-semibold text-sm sm:text-base">Recent Optimization Jobs</h3>
        {loading ? (
          <div className="py-8 flex items-center justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
          </div>
        ) : !stats?.recentJobs?.length ? (
          <div className="py-6 text-center text-xs sm:text-sm text-muted-foreground">
            No compression jobs recorded yet. Upload a book or run a batch optimization scan above.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {stats.recentJobs.map((job) => (
              <div
                key={job.id}
                className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {job.book_id.slice(0, 8)}...
                    </span>
                    <Badge variant="outline" className="uppercase text-[10px]">
                      {job.format}
                    </Badge>
                    <Badge
                      variant={
                        job.status === "COMPLETED"
                          ? "default"
                          : job.status === "FAILED"
                            ? "destructive"
                            : "secondary"
                      }
                      className="text-[10px]"
                    >
                      {job.status}
                    </Badge>
                    {job.deduplicated && (
                      <Badge variant="secondary" className="text-[10px]">
                        SHA-256 Dedup
                      </Badge>
                    )}
                    {job.linearized && (
                      <Badge variant="outline" className="text-[10px]">
                        Fast Web View
                      </Badge>
                    )}
                    {job.kept_original && (
                      <Badge variant="outline" className="text-[10px]">
                        Kept Original
                      </Badge>
                    )}
                  </div>
                  {job.error_message && (
                    <p className="text-[11px] text-destructive truncate max-w-md">{job.error_message}</p>
                  )}
                </div>

                <div className="text-right shrink-0 space-y-0.5">
                  <div className="font-semibold">
                    {job.original_size_bytes
                      ? `${formatBytes(job.original_size_bytes)} -> ${formatBytes(job.optimized_size_bytes || job.original_size_bytes)}`
                      : job.stage || "queued"}
                  </div>
                  {typeof job.savings_percent === "number" && job.savings_percent > 0 && (
                    <div className="text-[11px] text-emerald-600 font-medium">
                      Saved {job.savings_percent}% ({formatBytes(job.savings_bytes || 0)})
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
