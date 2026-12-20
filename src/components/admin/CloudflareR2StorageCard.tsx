import { useCallback, useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { resolveClientApiUrl } from "@/lib/ai/apiBase";
import {
  ArrowRightLeft,
  CheckCircle2,
  Cloud,
  Copy,
  Database,
  Loader2,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
} from "lucide-react";

interface R2StatusResponse {
  configured: boolean;
  mode: "off" | "auto" | "always";
  thresholdBooks: number;
  bucketName: string | null;
  publicBaseUrl: string | null;
  activeTarget: "r2" | "supabase";
  routingReason: string;
  counts: {
    totalBooks: number;
    r2BookCount: number;
    supabaseBookCount: number;
    externalBookCount: number;
  };
  estimates: {
    libraryFootprintGb: number;
    r2MonthlyEgressGbSaved: number;
    estimatedMonthlySavingsUsd: number;
  };
  requiredEnvVars: string[];
}

interface R2MigrationReport {
  dryRun: boolean;
  scanned: number;
  candidates: number;
  migrated: number;
  migratedBytes: number;
  keptSupabaseBackups: boolean;
  items: Array<{
    bookId: string;
    title: string;
    action: "migrated" | "dry_run_candidate" | "skipped" | "failed";
    sizeBytes?: number;
    r2Url?: string;
    reason?: string;
  }>;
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

export default function CloudflareR2StorageCard() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState<"dry" | "migrate" | null>(null);
  const [status, setStatus] = useState<R2StatusResponse | null>(null);
  const [report, setReport] = useState<R2MigrationReport | null>(null);
  const [showSetup, setShowSetup] = useState(false);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) return;
      const resp = await fetch(resolveClientApiUrl("/api/storage/r2/status"), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (resp.ok) {
        setStatus((await resp.json()) as R2StatusResponse);
      }
    } catch {
      /* keep silent when backend is offline */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const runMigration = async (mode: "dry" | "migrate") => {
    setRunning(mode);
    try {
      const { data: sess } = await supabase.auth.getSession();
      const token = sess.session?.access_token;
      if (!token) throw new Error("Authentication required.");
      const resp = await fetch(resolveClientApiUrl("/api/storage/r2/admin/migrate-batch"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          limit: 25,
          dryRun: mode === "dry",
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as R2MigrationReport & { error?: string };
      if (!resp.ok) {
        throw new Error(data.error || "R2 migration request failed.");
      }
      setReport(data);
      toast({
        title: mode === "dry" ? "R2 Dry-Run Complete" : "Batch Moved to Cloudflare R2",
        description:
          mode === "dry"
            ? `${data.candidates} Supabase PDFs ready for safe migration.`
            : `${data.migrated} PDFs verified & switched to ₹0 egress R2 (${formatBytes(data.migratedBytes)}).`,
      });
      if (mode === "migrate") {
        void loadStatus();
      }
    } catch (err) {
      toast({
        title: "R2 Action Failed",
        description: err instanceof Error ? err.message : "Could not run R2 migration.",
        variant: "destructive",
      });
    } finally {
      setRunning(null);
    }
  };

  const copyEnvTemplate = () => {
    const template = [
      "R2_ACCOUNT_ID=",
      "R2_ACCESS_KEY_ID=",
      "R2_SECRET_ACCESS_KEY=",
      "R2_BUCKET_NAME=shaverse-books",
      "R2_PUBLIC_BASE_URL=https://books.yourdomain.com",
      "R2_STORAGE_MODE=auto",
      "R2_MIGRATION_THRESHOLD_BOOKS=2000",
    ].join("\n");
    void navigator.clipboard?.writeText(template);
    toast({ title: "Copied", description: "Cloudflare R2 env variable template copied." });
  };

  return (
    <Card className="p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-sm sm:text-base flex items-center gap-2">
              <Cloud className="w-4 h-4 text-primary shrink-0" />
              Cloudflare R2 Hybrid PDF Storage (₹0 Egress)
            </h3>
            {status && (
              <Badge variant={status.configured ? "default" : "outline"} className="text-[10px]">
                {status.configured ? "Connected" : "Fallback: Supabase"}
              </Badge>
            )}
            {status && (
              <Badge variant="secondary" className="text-[10px]">
                Mode: {status.mode === "auto" ? `Auto @ ${status.thresholdBooks.toLocaleString()}+ books` : status.mode}
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Keeps book metadata, covers, and users in Supabase while automatically routing PDFs to Cloudflare R2 so thousands of downloads cost ₹0 bandwidth.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadStatus()}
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
            onClick={() => setShowSetup((v) => !v)}
          >
            {showSetup ? "Hide Setup" : "Setup Keys"}
          </Button>
        </div>
      </div>

      {status && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="rounded-lg border bg-muted/20 p-3 space-y-0.5">
            <div className="text-muted-foreground flex items-center gap-1">
              <Database className="w-3.5 h-3.5" />
              Total Books
            </div>
            <div className="text-lg font-bold">{status.counts.totalBooks.toLocaleString()}</div>
            <div className="text-[10px] text-muted-foreground">
              Est. ~{status.estimates.libraryFootprintGb} GB footprint
            </div>
          </div>

          <div className="rounded-lg border bg-muted/20 p-3 space-y-0.5">
            <div className="text-muted-foreground flex items-center gap-1">
              <Cloud className="w-3.5 h-3.5 text-emerald-600" />
              On Cloudflare R2
            </div>
            <div className="text-lg font-bold">{status.counts.r2BookCount.toLocaleString()}</div>
            <div className="text-[10px] text-emerald-600 font-medium">₹0 egress fees</div>
          </div>

          <div className="rounded-lg border bg-muted/20 p-3 space-y-0.5">
            <div className="text-muted-foreground flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              On Supabase
            </div>
            <div className="text-lg font-bold">{status.counts.supabaseBookCount.toLocaleString()}</div>
            <div className="text-[10px] text-muted-foreground">
              Active target: <span className="font-semibold uppercase">{status.activeTarget}</span>
            </div>
          </div>

          <div className="rounded-lg border bg-muted/20 p-3 space-y-0.5">
            <div className="text-muted-foreground">Est. Egress Saved/mo</div>
            <div className="text-lg font-bold">{status.estimates.r2MonthlyEgressGbSaved} GB</div>
            <div className="text-[10px] text-muted-foreground">
              ~${status.estimates.estimatedMonthlySavingsUsd}/mo saved
            </div>
          </div>
        </div>
      )}

      {showSetup && (
        <div className="rounded-lg border bg-muted/30 p-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">Add these server-side secrets in AI Studio Secrets / hosting env:</span>
            <Button type="button" variant="outline" size="sm" onClick={copyEnvTemplate} className="h-7 gap-1 text-[11px]">
              <Copy className="w-3 h-3" />
              Copy Template
            </Button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono text-[11px] text-muted-foreground">
            <span>R2_ACCOUNT_ID</span>
            <span>R2_ACCESS_KEY_ID</span>
            <span>R2_SECRET_ACCESS_KEY</span>
            <span>R2_BUCKET_NAME=shaverse-books</span>
            <span>R2_PUBLIC_BASE_URL=https://books.yourdomain.com</span>
            <span>R2_STORAGE_MODE=auto (or always)</span>
            <span>R2_MIGRATION_THRESHOLD_BOOKS=2000</span>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Until these keys are added, uploads continue working normally on Supabase Storage with zero interruption. Once configured, PDFs automatically route to R2 when your library reaches the threshold (or immediately with <span className="font-mono">R2_STORAGE_MODE=always</span>).
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <p className="text-[11px] text-muted-foreground">
          Safe zero-downtime migration verifies every PDF header and byte size in R2 before updating database links, keeping Supabase copies as backup.
        </p>
        <div className="flex flex-wrap gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={running !== null}
            onClick={() => void runMigration("dry")}
            className="gap-1.5"
          >
            {running === "dry" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ScanSearch className="w-3.5 h-3.5" />}
            Preview Eligible PDFs
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={running !== null || !status?.configured}
            onClick={() => void runMigration("migrate")}
            className="gap-1.5"
          >
            {running === "migrate" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ArrowRightLeft className="w-3.5 h-3.5" />
            )}
            Migrate 25 PDFs to R2
          </Button>
        </div>
      </div>

      {report && (
        <div className="rounded-lg border bg-muted/20 p-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 font-medium">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>{report.dryRun ? "Migration Preview" : "Migration Completed"}</span>
            <Badge variant="outline">Candidates: {report.candidates}</Badge>
            {!report.dryRun && <Badge variant="default">Migrated: {report.migrated}</Badge>}
            {!report.dryRun && <Badge variant="secondary">{formatBytes(report.migratedBytes)}</Badge>}
            {report.keptSupabaseBackups && <Badge variant="outline">Supabase Backups Kept</Badge>}
          </div>
          {report.items.length > 0 && (
            <div className="max-h-40 overflow-y-auto divide-y divide-border/60">
              {report.items.slice(0, 20).map((item) => (
                <div key={item.bookId} className="py-1.5 flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{item.title}</span>
                  <Badge
                    variant={item.action === "failed" ? "destructive" : "outline"}
                    className="text-[10px] shrink-0"
                  >
                    {item.action === "migrated" && item.sizeBytes
                      ? `R2 · ${formatBytes(item.sizeBytes)}`
                      : item.reason || item.action}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
