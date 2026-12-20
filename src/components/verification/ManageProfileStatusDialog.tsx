import { useCallback, useEffect, useRef, useState } from "react";
import {
  Loader2,
  ImagePlus,
  Video,
  Type,
  ShieldAlert,
  Clock,
  Trash2,
  X,
  Link2,
  Upload,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/components/ui/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { useRegisterBackOverlay } from "@/lib/navigation";
import { uploadProfileStatusMedia, useMyProfileStatus } from "@/hooks/useProfileStatuses";
import {
  APP_LOGO_EXCLUSIVE_NOTICE,
  PROFILE_STATUS_BG_PRESETS,
  formatCountdownToIstMidnight,
  formatRemainingQuota,
  formatUsedQuota,
  validateProfileStatusInput,
  validateStatusMediaFile,
  type ProfileStatusMediaType,
} from "@/modules/verification/lib/dailyStatusRules";
import { cn } from "@/lib/utils";

interface ManageProfileStatusDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ManageProfileStatusDialog({
  open,
  onOpenChange,
}: ManageProfileStatusDialogProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { summary, isLoading, publishStatus, removeStatus } = useMyProfileStatus();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [mediaType, setMediaType] = useState<ProfileStatusMediaType>("image");
  const [selectedFile, setSelectedFile] = useState<{
    file: File;
    previewUrl: string;
    detectedType: "image" | "video";
  } | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  const [textContent, setTextContent] = useState("");
  const [backgroundColor, setBackgroundColor] = useState<string>(PROFILE_STATUS_BG_PRESETS[0].value);
  const [caption, setCaption] = useState("");
  const [linkUrl, setLinkUrl] = useState("");

  const clearSelectedFile = useCallback(() => {
    setSelectedFile((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  const resetAndClose = useCallback(() => {
    clearSelectedFile();
    setTextContent("");
    setCaption("");
    setLinkUrl("");
    onOpenChange(false);
  }, [clearSelectedFile, onOpenChange]);

  useRegisterBackOverlay(open, "manage-profile-status-dialog", resetAndClose);

  useEffect(() => {
    return () => {
      if (selectedFile) URL.revokeObjectURL(selectedFile.previewUrl);
    };
  }, [selectedFile]);

  const allowance = summary?.allowance_seconds ?? 0;
  const used = summary?.used_seconds ?? 0;
  const remaining = summary?.remaining_seconds ?? 0;
  const pct = allowance > 0 ? Math.min(100, Math.round((used / allowance) * 100)) : 0;
  const isBusy = isUploading || publishStatus.isPending;

  const handlePickFromGallery = (targetType: "image" | "video") => {
    setMediaType(targetType);
    window.setTimeout(() => {
      fileInputRef.current?.click();
    }, 0);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const check = validateStatusMediaFile({ type: file.type, size: file.size, name: file.name });
    if (!check.ok) {
      toast({
        title: "Unsupported Media",
        description: check.error,
        variant: "destructive",
      });
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    clearSelectedFile();
    setMediaType(check.mediaType);
    setSelectedFile({
      file,
      previewUrl: URL.createObjectURL(file),
      detectedType: check.mediaType,
    });
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id) {
      toast({
        title: "Sign In Required",
        description: "Please sign in to publish a status.",
        variant: "destructive",
      });
      return;
    }

    let uploadedUrl: string | null = null;
    let finalMediaType: ProfileStatusMediaType = mediaType;

    if (mediaType === "image" || mediaType === "video") {
      if (!selectedFile) {
        toast({
          title: "Select From Gallery",
          description: `Please select an ${mediaType} from your gallery first.`,
          variant: "destructive",
        });
        return;
      }
      finalMediaType = selectedFile.detectedType;
      setIsUploading(true);
      try {
        const uploaded = await uploadProfileStatusMedia(user.id, selectedFile.file);
        uploadedUrl = uploaded.url;
        finalMediaType = uploaded.mediaType;
      } catch (err) {
        setIsUploading(false);
        toast({
          title: "Gallery Upload Failed",
          description: err instanceof Error ? err.message : "Could not upload selected file.",
          variant: "destructive",
        });
        return;
      }
      setIsUploading(false);
    }

    const validation = validateProfileStatusInput({
      mediaType: finalMediaType,
      textContent: finalMediaType === "text" ? textContent : null,
      mediaUrl: uploadedUrl,
      backgroundColor,
      caption,
      linkUrl,
    });
    if (!validation.ok) {
      toast({
        title: "Check Status Content",
        description: validation.error,
        variant: "destructive",
      });
      return;
    }

    try {
      await publishStatus.mutateAsync(validation.data);
      toast({
        title: summary?.active_status ? "Status Replaced" : "Status Published",
        description: "Live on your own Profile Icon and Channel Profile Icon within today's IST allowance.",
      });
      resetAndClose();
    } catch (err) {
      toast({
        title: "Could Not Publish Status",
        description: err instanceof Error ? err.message : "Please try again.",
        variant: "destructive",
      });
    }
  };

  const handleRemoveActive = async () => {
    if (!summary?.active_status) return;
    try {
      await removeStatus.mutateAsync(summary.active_status.id);
      toast({
        title: "Status Removed",
        description: "Used display time remains counted toward today's cumulative IST limit.",
      });
    } catch (err) {
      toast({
        title: "Remove Failed",
        description: err instanceof Error ? err.message : "Could not remove status.",
        variant: "destructive",
      });
    }
  };

  const fileAccept = mediaType === "video" ? "video/*" : "image/*";

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : resetAndClose())}>
      <DialogContent
        data-testid="manage-profile-status-dialog"
        className="fixed inset-0 left-0 top-0 translate-x-0 translate-y-0 z-[80] w-screen max-w-none sm:max-w-none md:max-w-none h-[100dvh] rounded-none border-0 p-0 gap-0 flex flex-col bg-background overflow-hidden [&>button.absolute]:hidden"
      >
        {/* Top Header — single clean close button, safe-area padded */}
        <header
          className="px-4 sm:px-6 pb-3 border-b border-border bg-card/95 backdrop-blur flex items-center justify-between gap-3 shrink-0"
          style={{
            paddingTop:
              "calc(0.875rem + max(env(safe-area-inset-top, 0px), var(--safe-area-top, 0px)))",
          }}
        >
          <div className="min-w-0">
            <DialogTitle className="text-base sm:text-lg font-bold truncate">
              Create Profile &amp; Channel Status
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground truncate">
              Select image or video from gallery, or write a text status.
            </DialogDescription>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={resetAndClose}
            disabled={isBusy}
            aria-label="Close status creator"
            data-testid="close-status-creator"
            className="h-10 w-10 rounded-full shrink-0 text-muted-foreground hover:text-foreground"
          >
            <X className="w-5 h-5" />
          </Button>
        </header>

        {/* Scrollable Full-Screen Body */}
        <form
          id="profile-status-form"
          onSubmit={handleSubmit}
          className="flex-1 min-h-0 flex flex-col overflow-hidden"
        >
          <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-6">
            <div className="max-w-2xl mx-auto space-y-4 sm:space-y-5">
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-2.5 text-xs">
                <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>{APP_LOGO_EXCLUSIVE_NOTICE}</span>
              </div>

              {isLoading && !summary ? (
                <div className="py-16 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="w-5 h-5 animate-spin" />
                  Checking IST daily allowance...
                </div>
              ) : summary?.migrationPending ? (
                <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/10 text-xs">
                  Run <code>20261219000000_profile_channel_status_daily_quota_and_app_logo_lockdown.sql</code> in Supabase SQL Editor to activate Profile &amp; Channel Status.
                </div>
              ) : !summary?.eligible ? (
                <div className="p-6 rounded-xl border border-border bg-muted/40 text-sm text-center space-y-1.5">
                  <p className="font-semibold">Active Verification Subscription Required</p>
                  <p className="text-xs text-muted-foreground">
                    Subscribe to Blue Tick (₹750/mo · 6h/day IST) or Golden Tick (₹950/mo · 12h/day IST) in Account &amp; Settings to unlock your Profile &amp; Channel Status.
                  </p>
                </div>
              ) : (
                <>
                  {/* Cumulative Daily Allowance Summary */}
                  <div className="p-3.5 rounded-xl border border-border bg-muted/30 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-emerald-600" />
                        {formatRemainingQuota(remaining)}
                      </span>
                      <span className="text-muted-foreground">
                        {formatUsedQuota(used, allowance)}
                      </span>
                    </div>
                    <Progress value={pct} className="h-2" />
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>IST Date: {summary.usage_date_ist}</span>
                      <span>{formatCountdownToIstMidnight()}</span>
                    </div>
                  </div>

                  {summary.active_status && (
                    <div className="p-3.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 flex items-center justify-between gap-3">
                      <div className="min-w-0 text-xs">
                        <p className="font-semibold text-emerald-700 dark:text-emerald-400">
                          Currently Live on Your Profile &amp; Channel Icon
                        </p>
                        <p className="text-muted-foreground truncate">
                          {summary.active_status.text_content || summary.active_status.caption || summary.active_status.media_type}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={removeStatus.isPending || isBusy}
                        onClick={() => void handleRemoveActive()}
                        className="h-8 text-xs gap-1 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </Button>
                    </div>
                  )}

                  {/* Hidden gallery file input */}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={fileAccept}
                    onChange={handleFileChange}
                    className="hidden"
                    data-testid="status-gallery-input"
                  />

                  {/* Mode Selector: Image | Video | Text */}
                  <div className="grid grid-cols-3 gap-2">
                    {([
                      { key: "image", label: "Image", icon: ImagePlus },
                      { key: "video", label: "Video", icon: Video },
                      { key: "text", label: "Text", icon: Type },
                    ] as const).map(({ key, label, icon: Icon }) => (
                      <Button
                        key={key}
                        type="button"
                        size="sm"
                        variant={mediaType === key ? "default" : "outline"}
                        onClick={() => {
                          if (key === "text") {
                            clearSelectedFile();
                            setMediaType("text");
                          } else if (mediaType !== key) {
                            clearSelectedFile();
                            setMediaType(key);
                          }
                        }}
                        className="h-10 gap-1.5 text-xs sm:text-sm font-semibold"
                      >
                        <Icon className="w-4 h-4" />
                        {label}
                      </Button>
                    ))}
                  </div>

                  {/* Content Preview / Picker */}
                  {mediaType === "text" ? (
                    <div className="space-y-3">
                      <div
                        className="w-full min-h-[260px] sm:min-h-[320px] rounded-2xl p-6 flex items-center justify-center shadow-inner"
                        style={{ background: backgroundColor }}
                      >
                        <Textarea
                          id="status-text-content"
                          value={textContent}
                          onChange={(e) => setTextContent(e.target.value)}
                          placeholder="Write your status update..."
                          maxLength={350}
                          required
                          className="bg-transparent border-0 text-white placeholder:text-white/70 text-center text-xl sm:text-3xl font-bold resize-none focus-visible:ring-0 min-h-[160px]"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-xs text-muted-foreground mr-1">Background:</span>
                        {PROFILE_STATUS_BG_PRESETS.map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => setBackgroundColor(preset.value)}
                            aria-label={`Select ${preset.label} background`}
                            className={cn(
                              "w-8 h-8 rounded-full border-2 transition-transform",
                              backgroundColor === preset.value
                                ? "border-foreground scale-110"
                                : "border-transparent",
                            )}
                            style={{ background: preset.value }}
                          />
                        ))}
                      </div>
                    </div>
                  ) : selectedFile ? (
                    <div className="space-y-2.5">
                      <div className="relative w-full min-h-[260px] sm:min-h-[360px] max-h-[52vh] rounded-2xl overflow-hidden bg-black border border-border flex items-center justify-center">
                        {selectedFile.detectedType === "video" ? (
                          <video
                            src={selectedFile.previewUrl}
                            controls
                            playsInline
                            className="w-full max-h-[52vh] object-contain"
                          />
                        ) : (
                          <img
                            src={selectedFile.previewUrl}
                            alt="Selected status preview"
                            className="w-full max-h-[52vh] object-contain"
                          />
                        )}
                        <button
                          type="button"
                          onClick={clearSelectedFile}
                          disabled={isBusy}
                          aria-label="Remove selected media"
                          className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/75 text-white flex items-center justify-center hover:bg-black"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="truncate">
                          {selectedFile.file.name} · {formatFileSize(selectedFile.file.size)}
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => handlePickFromGallery(mediaType)}
                          className="h-8 text-xs shrink-0"
                        >
                          Change {mediaType === "video" ? "Video" : "Image"}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handlePickFromGallery(mediaType)}
                      data-testid="select-status-from-gallery"
                      className="w-full min-h-[240px] sm:min-h-[300px] rounded-2xl border-2 border-dashed border-border hover:border-[#25D366] bg-muted/30 hover:bg-muted/50 flex flex-col items-center justify-center gap-3 p-6 transition-colors cursor-pointer"
                    >
                      <div className="w-14 h-14 rounded-full bg-[#25D366]/15 text-[#16a34a] flex items-center justify-center">
                        <Upload className="w-7 h-7" />
                      </div>
                      <div className="text-center space-y-1">
                        <p className="text-sm sm:text-base font-semibold text-foreground">
                          Select {mediaType === "video" ? "Video" : "Image"} from Gallery
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {mediaType === "video"
                            ? "MP4, WebM, MOV supported (up to 50 MB)"
                            : "JPG, PNG, WebP supported (auto-compressed for fast loading)"}
                        </p>
                      </div>
                    </button>
                  )}

                  {/* Optional Caption & Link */}
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="status-caption" className="text-xs">
                        Caption (Optional)
                      </Label>
                      <Input
                        id="status-caption"
                        value={caption}
                        onChange={(e) => setCaption(e.target.value)}
                        maxLength={220}
                        placeholder="Short caption shown below your status"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="status-link" className="text-xs flex items-center gap-1">
                        <Link2 className="w-3.5 h-3.5" />
                        Link URL (Optional)
                      </Label>
                      <Input
                        id="status-link"
                        type="url"
                        value={linkUrl}
                        onChange={(e) => setLinkUrl(e.target.value)}
                        placeholder="https://..."
                      />
                    </div>
                  </div>

                  <p className="text-[11px] text-muted-foreground">
                    Replacing or removing a status never resets today&apos;s cumulative IST usage. Your tick badge remains visible even if today&apos;s quota reaches zero.
                  </p>
                </>
              )}
            </div>
          </div>

          {/* Sticky Bottom Publish Bar — safe-area padded */}
          {summary?.eligible && !summary.migrationPending && (
            <footer
              className="px-4 sm:px-6 pt-3 border-t border-border bg-card/95 backdrop-blur shrink-0"
              style={{
                paddingBottom:
                  "calc(0.875rem + max(env(safe-area-inset-bottom, 0px), var(--safe-area-bottom, 0px)))",
              }}
            >
              <div className="max-w-2xl mx-auto flex items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={resetAndClose}
                  disabled={isBusy}
                  className="flex-1 h-11 font-semibold"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={isBusy || remaining <= 0}
                  className="flex-[1.6] h-11 font-semibold bg-[#25D366] hover:bg-[#1ebe5d] text-white"
                >
                  {isUploading ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Uploading...
                    </>
                  ) : publishStatus.isPending ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Publishing...
                    </>
                  ) : remaining <= 0 ? (
                    "Daily IST Limit Reached"
                  ) : summary.active_status ? (
                    "Replace Status"
                  ) : (
                    "Publish Status"
                  )}
                </Button>
              </div>
            </footer>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
