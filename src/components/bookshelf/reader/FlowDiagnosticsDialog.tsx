import {
  AlertTriangle,
  CheckCircle2,
  FileImage,
  Info,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
  BookReadingDiagnostics,
  DiagnosticCategory,
} from "@/lib/reader/readingDiagnostics";

interface FlowDiagnosticsDialogProps {
  open: boolean;
  diagnostics: BookReadingDiagnostics;
  isPdf: boolean;
  theme: {
    chromeBg: string;
    bg: string;
    text: string;
    border: string;
  };
  onClose: () => void;
  onOpenOriginalPage?: (page: number) => void;
  onReprocess?: () => void;
}

const CATEGORY_LABELS: Record<DiagnosticCategory, string> = {
  extraction: "Extraction",
  ocr: "OCR",
  unicode: "Unicode / Encoding",
  font: "Font Rendering",
  paragraph: "Paragraphs",
};

export default function FlowDiagnosticsDialog({
  open,
  diagnostics,
  isPdf,
  theme,
  onClose,
  onOpenOriginalPage,
  onReprocess,
}: FlowDiagnosticsDialogProps) {
  if (!open) return null;

  const statusMeta =
    diagnostics.status === "verified"
      ? {
          icon: CheckCircle2,
          colorClass: "text-emerald-600 dark:text-emerald-400",
          bgClass: "bg-emerald-500/10 border-emerald-500/30",
        }
      : diagnostics.status === "image_fallback"
        ? {
            icon: FileImage,
            colorClass: "text-amber-600 dark:text-amber-400",
            bgClass: "bg-amber-500/10 border-amber-500/30",
          }
        : {
            icon: AlertTriangle,
            colorClass: "text-sky-600 dark:text-sky-400",
            bgClass: "bg-sky-500/10 border-sky-500/30",
          };

  const StatusIcon = statusMeta.icon;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Flow Mode Quality Diagnostics"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: theme.chromeBg,
          borderColor: theme.border,
          color: theme.text,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: theme.border }}
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-semibold">Flow Mode Quality Check</h3>
          </div>
          <button
            type="button"
            aria-label="Close diagnostics"
            onClick={onClose}
            className="rounded-lg p-1 opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          <div className={`flex items-start gap-2.5 rounded-xl border p-3 ${statusMeta.bgClass}`}>
            <StatusIcon className={`mt-0.5 h-4 w-4 shrink-0 ${statusMeta.colorClass}`} />
            <div className="min-w-0">
              <div className={`text-xs font-semibold ${statusMeta.colorClass}`}>
                {diagnostics.badgeLabel}
              </div>
              <p className="mt-0.5 leading-relaxed opacity-85">{diagnostics.summary}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div
              className="rounded-lg border px-2.5 py-2 text-center"
              style={{ borderColor: theme.border, backgroundColor: theme.bg }}
            >
              <div className="text-sm font-bold">{diagnostics.stats.digitalPages}</div>
              <div className="text-[10px] opacity-70">Digital</div>
            </div>
            <div
              className="rounded-lg border px-2.5 py-2 text-center"
              style={{ borderColor: theme.border, backgroundColor: theme.bg }}
            >
              <div className="text-sm font-bold">{diagnostics.stats.ocrPages}</div>
              <div className="text-[10px] opacity-70">OCR</div>
            </div>
            <div
              className="rounded-lg border px-2.5 py-2 text-center"
              style={{ borderColor: theme.border, backgroundColor: theme.bg }}
            >
              <div className="text-sm font-bold">{diagnostics.stats.imageFallbackPages}</div>
              <div className="text-[10px] opacity-70">Image Pages</div>
            </div>
            <div
              className="rounded-lg border px-2.5 py-2 text-center"
              style={{ borderColor: theme.border, backgroundColor: theme.bg }}
            >
              <div className="text-sm font-bold">
                {diagnostics.stats.retentionBasis === "unavailable" ||
                diagnostics.stats.retentionPercent === null
                  ? "N/A"
                  : diagnostics.stats.retentionBasis === "estimated"
                    ? `~${diagnostics.stats.retentionPercent}%`
                    : `${diagnostics.stats.retentionPercent}%`}
              </div>
              <div className="text-[10px] opacity-70">
                {diagnostics.stats.retentionBasis === "unavailable" ? "Source Check" : "Text Kept"}
              </div>
            </div>
          </div>

          {diagnostics.rootCauses.length > 0 ? (
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide opacity-65">
                Root Cause Breakdown
              </div>
              {diagnostics.rootCauses.map((rc, idx) => (
                <div
                  key={`${rc.category}-${idx}`}
                  className="rounded-lg border p-2.5"
                  style={{ borderColor: theme.border, backgroundColor: theme.bg }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{rc.title}</span>
                    <span className="text-[10px] font-medium opacity-65">
                      {CATEGORY_LABELS[rc.category]}
                    </span>
                  </div>
                  <p className="mt-1 leading-relaxed opacity-80">{rc.message}</p>
                  {isPdf && onOpenOriginalPage && rc.pages && rc.pages.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {rc.pages.slice(0, 8).map((page) => (
                        <button
                          key={page}
                          type="button"
                          className="rounded border px-1.5 py-0.5 text-[10px] font-medium hover:bg-primary/10"
                          style={{ borderColor: theme.border }}
                          onClick={() => {
                            onOpenOriginalPage(page);
                            onClose();
                          }}
                        >
                          Page {page}
                        </button>
                      ))}
                      {rc.pages.length > 8 && (
                        <span className="px-1 py-0.5 text-[10px] opacity-60">
                          +{rc.pages.length - 8} more
                        </span>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div
              className="flex items-center gap-2 rounded-lg border p-3 opacity-85"
              style={{ borderColor: theme.border, backgroundColor: theme.bg }}
            >
              <Info className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
              <span>No extraction, OCR, Unicode, font, or paragraph warnings detected.</span>
            </div>
          )}

          <p className="text-[11px] leading-relaxed opacity-65">
            Original words are preserved as extracted — no AI rewriting alters book text. Whenever
            a page cannot be decoded reliably, Original Page Image fallback prevents garbled words.
          </p>
        </div>

        <div
          className="flex flex-wrap items-center justify-end gap-2 border-t px-4 py-3"
          style={{ borderColor: theme.border }}
        >
          {isPdf && onReprocess && (
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5 text-xs"
              onClick={() => {
                onReprocess();
                onClose();
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Reprocess Flow
            </Button>
          )}
          {isPdf && onOpenOriginalPage && (
            <Button
              size="sm"
              variant="outline"
              className="text-xs"
              onClick={() => {
                onOpenOriginalPage(diagnostics.fallbackPages[0] ?? diagnostics.reviewPages[0] ?? 1);
                onClose();
              }}
            >
              Open Original PDF
            </Button>
          )}
          <Button size="sm" className="text-xs" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </div>
  );
}
