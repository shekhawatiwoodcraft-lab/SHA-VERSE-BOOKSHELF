import { useEffect, useState } from "react";
import { Flag, Loader2, ExternalLink, Clock, Trash2, Edit3, X } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { VerificationBadge } from "@/components/verification/VerificationBadge";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/components/ui/use-toast";
import { useRegisterBackOverlay } from "@/lib/navigation";
import {
  useMyProfileStatus,
  type ProfileStatusDirectoryEntry,
} from "@/hooks/useProfileStatuses";
import {
  formatRemainingQuota,
  sanitizeSafeHttpUrl,
} from "@/modules/verification/lib/dailyStatusRules";

interface ProfileStatusViewerProps {
  status: ProfileStatusDirectoryEntry | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRequestManage?: () => void;
}

export function ProfileStatusViewer({
  status,
  open,
  onOpenChange,
  onRequestManage,
}: ProfileStatusViewerProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { removeStatus, reportStatus } = useMyProfileStatus();
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());

  useRegisterBackOverlay(open, "profile-status-viewer", () => onOpenChange(false));

  useEffect(() => {
    if (!open) {
      setReportOpen(false);
      setReportReason("");
      return;
    }
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [open]);

  if (!status) return null;

  const isOwner = Boolean(user?.id && user.id === status.user_id);
  const displayName = status.channel_name || status.user_display_name || "Verified Creator";
  const avatarUrl = status.channel_avatar_url || status.user_avatar_url || "";
  const safeLink = sanitizeSafeHttpUrl(status.link_url);
  const safeMediaUrl = sanitizeSafeHttpUrl(status.media_url);
  const remainingSec = Math.max(0, Math.floor((Date.parse(status.expires_at) - nowMs) / 1000));

  const handleRemove = async () => {
    try {
      await removeStatus.mutateAsync(status.id);
      toast({
        title: "Status Removed",
        description: "Today's used status time remains recorded and resets at midnight IST.",
      });
      onOpenChange(false);
    } catch (err) {
      toast({
        title: "Could Not Remove Status",
        description: err instanceof Error ? err.message : "Please try again.",
        variant: "destructive",
      });
    }
  };

  const handleReportSubmit = async () => {
    if (reportReason.trim().length < 5) {
      toast({
        title: "Reason Required",
        description: "Please describe why you are reporting this status (min 5 characters).",
        variant: "destructive",
      });
      return;
    }
    try {
      await reportStatus.mutateAsync({ statusId: status.id, reason: reportReason.trim() });
      toast({
        title: "Report Submitted",
        description: "App Admin will review this status promptly.",
      });
      setReportOpen(false);
      setReportReason("");
    } catch (err) {
      toast({
        title: "Report Failed",
        description: err instanceof Error ? err.message : "Could not submit report.",
        variant: "destructive",
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        data-testid="profile-status-viewer"
        className="fixed inset-0 left-0 top-0 translate-x-0 translate-y-0 z-[80] w-screen max-w-none sm:max-w-none md:max-w-none h-[100dvh] rounded-none border-0 p-0 gap-0 flex flex-col bg-black text-white overflow-hidden [&>button.absolute]:hidden"
      >
        {/* Top bar — single clean close icon, safe-area padded */}
        <header
          className="relative z-20 px-4 sm:px-6 pb-3 bg-gradient-to-b from-black/85 via-black/55 to-transparent flex items-center justify-between gap-3 shrink-0"
          style={{
            paddingTop:
              "calc(0.75rem + max(env(safe-area-inset-top, 0px), var(--safe-area-top, 0px)))",
          }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <Avatar className="w-10 h-10 border border-white/25 shrink-0">
              <AvatarImage src={avatarUrl} className="object-cover" />
              <AvatarFallback className="bg-slate-800 text-white text-sm font-semibold">
                {displayName.charAt(0)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 text-left">
              <DialogTitle className="text-sm sm:text-base font-semibold text-white flex items-center gap-1.5 truncate">
                <span className="truncate">{displayName}</span>
                <VerificationBadge
                  tier={status.verification_tier || (status.plan_slug === "admin" ? "gold" : status.plan_slug)}
                  isPermanentAdmin={Boolean(status.is_permanent_admin || status.plan_slug === "admin")}
                  size="sm"
                />
              </DialogTitle>
              <p className="text-[11px] sm:text-xs text-white/75 flex items-center gap-1">
                <Clock className="w-3 h-3" />
                {formatRemainingQuota(remainingSec)}
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onOpenChange(false)}
            aria-label="Close status viewer"
            data-testid="close-status-viewer"
            className="text-white hover:text-white hover:bg-white/15 h-10 w-10 rounded-full shrink-0"
          >
            <X className="w-5 h-5" />
          </Button>
        </header>

        {/* Full-screen centered status stage */}
        <main
          className="relative flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden"
          style={status.media_type === "text" ? { background: status.background_color } : undefined}
        >
          {status.media_type === "image" && safeMediaUrl && (
            <img
              src={safeMediaUrl}
              alt={status.caption || `${displayName}'s status`}
              className="w-full h-full object-contain select-none"
            />
          )}
          {status.media_type === "video" && safeMediaUrl && (
            <video
              src={safeMediaUrl}
              controls
              autoPlay
              playsInline
              className="w-full h-full object-contain bg-black"
            />
          )}
          {status.media_type === "text" && (
            <div className="w-full max-w-3xl px-6 sm:px-10 text-center">
              <p className="text-2xl sm:text-4xl md:text-5xl font-bold leading-relaxed text-white break-words drop-shadow-md">
                {status.text_content}
              </p>
            </div>
          )}
        </main>

        {/* Bottom bar — caption, link, owner/viewer actions, safe-area padded */}
        <footer
          className="relative z-20 px-4 sm:px-6 pt-3 bg-gradient-to-t from-black/90 via-black/65 to-transparent space-y-2.5 shrink-0"
          style={{
            paddingBottom:
              "calc(0.875rem + max(env(safe-area-inset-bottom, 0px), var(--safe-area-bottom, 0px)))",
          }}
        >
          <div className="max-w-3xl mx-auto space-y-2.5">
            {status.caption && (
              <p className="text-sm sm:text-base text-white/95 text-center leading-snug break-words">
                {status.caption}
              </p>
            )}
            {safeLink && (
              <div className="flex justify-center">
                <a
                  href={safeLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-sky-300 hover:text-sky-200 hover:underline break-all"
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  {safeLink}
                </a>
              </div>
            )}

            {reportOpen && (
              <div className="space-y-2 p-3 rounded-xl bg-black/75 border border-white/15">
                <Textarea
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  placeholder="Describe copyright, spam, or policy issue..."
                  rows={2}
                  className="bg-slate-950/90 border-slate-700 text-white text-xs sm:text-sm"
                />
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setReportOpen(false)}
                    className="text-xs text-white/80 hover:text-white hover:bg-white/10 h-8"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    onClick={() => void handleReportSubmit()}
                    disabled={reportStatus.isPending}
                    className="text-xs h-8"
                  >
                    {reportStatus.isPending && <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />}
                    Submit Report
                  </Button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-1">
              <span className="text-[11px] text-white/55">
                Profile &amp; Channel Icon Status
              </span>
              <div className="flex items-center gap-2">
                {isOwner ? (
                  <>
                    {onRequestManage && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          onOpenChange(false);
                          onRequestManage();
                        }}
                        className="h-8 text-xs gap-1.5"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Replace
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      onClick={() => void handleRemove()}
                      disabled={removeStatus.isPending}
                      className="h-8 text-xs gap-1.5"
                    >
                      {removeStatus.isPending ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      Remove
                    </Button>
                  </>
                ) : (
                  user && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setReportOpen((p) => !p)}
                      className="h-8 text-xs text-white/85 hover:text-white hover:bg-white/15 gap-1.5"
                    >
                      <Flag className="w-3.5 h-3.5" />
                      Report
                    </Button>
                  )
                )}
              </div>
            </div>
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
