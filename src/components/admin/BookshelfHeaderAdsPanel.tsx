import { useState, useRef } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/use-toast";
import {
  AlertTriangle,
  Copy,
  Eye,
  ImagePlus,
  Loader2,
  Megaphone,
  MousePointerClick,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import {
  uploadHeaderAdImage,
  useAdminBookshelfHeaderAds,
} from "@/hooks/useBookshelfHeaderAd";
import {
  DEFAULT_HEADER_AD_GRADIENT,
  HEADER_AD_THEMES,
  isHeaderAdActive,
  validateHeaderAdInput,
  type BookshelfHeaderAd,
  type HeaderAdMode,
} from "@/lib/ads/headerBrandAd";
import BookshelfHeaderBrand from "@/components/bookshelf/BookshelfHeaderBrand";
import { cn } from "@/lib/utils";

const DURATION_OPTIONS = [
  { label: "Always On (until paused)", hours: 0 },
  { label: "1 Hour", hours: 1 },
  { label: "6 Hours", hours: 6 },
  { label: "24 Hours", hours: 24 },
  { label: "7 Days", hours: 24 * 7 },
  { label: "30 Days", hours: 24 * 30 },
] as const;

const MODE_OPTIONS: Array<{ value: HeaderAdMode; label: string; desc: string }> = [
  { value: "text", label: "Name Takeover", desc: "Replace Bookshelf text with sponsor/event name" },
  { value: "cobrand", label: "Bookshelf × Brand", desc: "Keep Bookshelf name + sponsor chip next to it" },
  { value: "image", label: "Doodle Artwork", desc: "Show custom brand banner/artwork like Google Doodle" },
];

export default function BookshelfHeaderAdsPanel() {
  const { user } = useAuth();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { ads, schemaMissing, isLoading, createAd, updateAd, toggleAdActive, deleteAd } =
    useAdminBookshelfHeaderAds();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [adMode, setAdMode] = useState<HeaderAdMode>("text");
  const [headline, setHeadline] = useState("");
  const [tagline, setTagline] = useState("");
  const [badgeLabel, setBadgeLabel] = useState("Ad");
  const [imageUrl, setImageUrl] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [accentGradient, setAccentGradient] = useState<string>(DEFAULT_HEADER_AD_GRADIENT);
  const [durationHours, setDurationHours] = useState<number>(24);
  const [isActive, setIsActive] = useState(true);
  const [uploadingImage, setUploadingImage] = useState(false);

  const resetForm = () => {
    setEditingId(null);
    setAdMode("text");
    setHeadline("");
    setTagline("");
    setBadgeLabel("Ad");
    setImageUrl("");
    setLinkUrl("");
    setAccentGradient(DEFAULT_HEADER_AD_GRADIENT);
    setDurationHours(24);
    setIsActive(true);
  };

  const startEdit = (ad: BookshelfHeaderAd) => {
    setEditingId(ad.id);
    setAdMode(ad.ad_mode);
    setHeadline(ad.headline);
    setTagline(ad.tagline || "");
    setBadgeLabel(ad.badge_label ?? "");
    setImageUrl(ad.image_url || "");
    setLinkUrl(ad.link_url || "");
    setAccentGradient(ad.accent_gradient || DEFAULT_HEADER_AD_GRADIENT);
    setDurationHours(0);
    setIsActive(ad.is_active);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    setUploadingImage(true);
    try {
      const url = await uploadHeaderAdImage(user.id, file);
      setImageUrl(url);
      toast({ title: "Image Uploaded", description: "Brand artwork ready to preview." });
    } catch (err) {
      toast({
        title: "Upload Failed",
        description: err instanceof Error ? err.message : "Could not upload image.",
        variant: "destructive",
      });
    } finally {
      setUploadingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const input = {
      ad_mode: adMode,
      headline,
      tagline: tagline || null,
      badge_label: badgeLabel,
      image_url: imageUrl || null,
      link_url: linkUrl || null,
      accent_gradient: accentGradient,
      is_active: isActive,
      duration_hours: durationHours > 0 ? durationHours : null,
    };

    const check = validateHeaderAdInput(input);
    if (!check.valid) {
      toast({ title: "Check Details", description: check.error, variant: "destructive" });
      return;
    }

    try {
      if (editingId) {
        await updateAd.mutateAsync({ id: editingId, input });
        toast({ title: "Header Ad Updated", description: "Changes synced live to Bookshelf." });
      } else {
        await createAd.mutateAsync(input);
        toast({ title: "Header Ad Published", description: "Visible in the Bookshelf name slot." });
      }
      resetForm();
    } catch (err) {
      toast({
        title: "Save Failed",
        description: err instanceof Error ? err.message : "Could not save header ad.",
        variant: "destructive",
      });
    }
  };

  const handleToggle = async (ad: BookshelfHeaderAd) => {
    try {
      await toggleAdActive.mutateAsync({ id: ad.id, isActive: !ad.is_active });
      toast({
        title: !ad.is_active ? "Header Ad Activated" : "Header Ad Paused",
        description: !ad.is_active
          ? "Now showing in the Bookshelf header."
          : "Reverted to standard Bookshelf title unless another ad is active.",
      });
    } catch (err) {
      toast({
        title: "Update Failed",
        description: err instanceof Error ? err.message : "Could not toggle status.",
        variant: "destructive",
      });
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteAd.mutateAsync(id);
      if (editingId === id) resetForm();
      toast({ title: "Deleted", description: "Header ad removed." });
    } catch (err) {
      toast({
        title: "Delete Failed",
        description: err instanceof Error ? err.message : "Could not delete ad.",
        variant: "destructive",
      });
    }
  };

  const copyMigrationNotice = () => {
    void navigator.clipboard?.writeText(
      "Run supabase/migrations/20261209000000_bookshelf_header_ads.sql in Supabase SQL Editor or execute: npx supabase db push",
    );
    toast({ title: "Copied", description: "Migration path copied to clipboard." });
  };

  const previewAd: BookshelfHeaderAd = {
    id: editingId || "preview",
    owner_id: user?.id || "preview-owner",
    ad_mode: adMode,
    headline: headline.trim() || (adMode === "cobrand" ? "Sponsor Name" : "Summer Book Fest"),
    tagline: tagline.trim() || null,
    badge_label: badgeLabel.trim() || null,
    image_url: imageUrl.trim() || null,
    link_url: linkUrl.trim() || null,
    accent_gradient: accentGradient,
    is_active: true,
    expires_at: null,
    views_count: 0,
    clicks_count: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  const isSaving = createAd.isPending || updateAd.isPending;

  return (
    <div className="space-y-6">
      {schemaMissing && (
        <Card className="p-4 border-amber-500/40 bg-amber-500/10 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm space-y-1">
              <p className="font-semibold">Header Brand Ads SQL Migration Required</p>
              <p className="text-muted-foreground">
                Run <code>supabase/migrations/20261209000000_bookshelf_header_ads.sql</code> in
                Supabase SQL Editor (or run <code>npx supabase db push</code>) to store &amp; publish
                Bookshelf header ads live.
              </p>
            </div>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={copyMigrationNotice} className="shrink-0 gap-1.5">
            <Copy className="w-3.5 h-3.5" />
            Copy Path
          </Button>
        </Card>
      )}

      {/* Live Preview */}
      <Card className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary" />
            <h2 className="font-semibold text-sm sm:text-base">
              Live Bookshelf Header Preview (Google-Style Brand Slot)
            </h2>
          </div>
          <Badge variant="outline" className="text-[11px]">
            Preview
          </Badge>
        </div>

        <div className="rounded-xl border bg-card/90 px-3 sm:px-4 py-2.5 flex items-center justify-between gap-3 overflow-hidden">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <img
              src="/icons/icon-512x512.png"
              alt="Sha-Verse: Bookshelf"
              className="w-9 h-9 rounded-full object-contain bg-white p-0.5 border shrink-0"
            />
            <BookshelfHeaderBrand previewAd={previewAd} />
          </div>
          <div className="hidden sm:flex items-center gap-2 shrink-0 text-xs text-muted-foreground">
            <span className="px-3 py-1.5 rounded-md border bg-background/80">Search books...</span>
            <span className="w-8 h-8 rounded-full bg-muted inline-flex items-center justify-center">+</span>
          </div>
        </div>
      </Card>

      {/* Create / Edit Form */}
      <Card className="p-4 sm:p-5">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold flex items-center gap-2 text-sm sm:text-base">
              <Megaphone className="w-4 h-4 text-primary" />
              {editingId ? "Edit Bookshelf Name Ad" : "Create Bookshelf Name Ad"}
            </h3>
            {editingId && (
              <Button type="button" variant="ghost" size="sm" onClick={resetForm} className="gap-1">
                <X className="w-3.5 h-3.5" />
                Cancel Edit
              </Button>
            )}
          </div>

          {/* Style Mode */}
          <div className="space-y-2">
            <Label className="text-xs font-medium text-muted-foreground">Display Style</Label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setAdMode(opt.value)}
                  className={cn(
                    "text-left p-3 rounded-lg border transition-colors",
                    adMode === opt.value
                      ? "border-primary bg-primary/5"
                      : "border-border hover:bg-muted/40",
                  )}
                >
                  <div className="font-semibold text-xs sm:text-sm">{opt.label}</div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="header-ad-headline">
                {adMode === "image" ? "Alt / Short Label (optional)" : "Display Name / Ad Title *"}
              </Label>
              <Input
                id="header-ad-headline"
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
                placeholder={adMode === "cobrand" ? "e.g. ExamPrep+" : "e.g. Summer Reading Fest"}
                maxLength={48}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="header-ad-badge">Badge Text (optional)</Label>
              <Input
                id="header-ad-badge"
                value={badgeLabel}
                onChange={(e) => setBadgeLabel(e.target.value)}
                placeholder="Ad, Sponsored, Event, or leave blank"
                maxLength={16}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="header-ad-tagline">Desktop Tagline (optional)</Label>
              <Input
                id="header-ad-tagline"
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                placeholder="e.g. 50% off new releases"
                maxLength={60}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="header-ad-link">Click Action Link (optional)</Label>
              <Input
                id="header-ad-link"
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://... or /bookshelf/book/..."
              />
            </div>
          </div>

          {/* Artwork / Image */}
          <div className="space-y-2">
            <Label htmlFor="header-ad-image">
              {adMode === "image" ? "Doodle / Brand Banner Image *" : "Small Brand Icon / Logo (optional)"}
            </Label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleImageUpload}
                className="hidden"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={uploadingImage}
                onClick={() => fileInputRef.current?.click()}
                className="gap-1.5 shrink-0"
              >
                {uploadingImage ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ImagePlus className="w-3.5 h-3.5" />
                )}
                Upload Image
              </Button>
              <Input
                id="header-ad-image"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="Or paste https://... image URL"
                className="flex-1 min-w-[200px]"
              />
              {imageUrl && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Clear image"
                  onClick={() => setImageUrl("")}
                >
                  <X className="w-4 h-4" />
                </Button>
              )}
            </div>
          </div>

          {/* Gradient & Schedule */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
            <div className="space-y-2">
              <Label className="text-xs text-muted-foreground">Color Theme</Label>
              <div className="flex flex-wrap gap-2">
                {HEADER_AD_THEMES.map((theme) => (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => setAccentGradient(theme.gradient)}
                    title={theme.name}
                    aria-label={theme.name}
                    className={cn(
                      "w-7 h-7 rounded-full border-2 transition-transform",
                      accentGradient === theme.gradient
                        ? "border-foreground scale-110"
                        : "border-transparent",
                    )}
                    style={{ background: theme.gradient }}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="header-ad-duration" className="text-xs text-muted-foreground">
                Display Duration
              </Label>
              <select
                id="header-ad-duration"
                value={durationHours}
                onChange={(e) => setDurationHours(Number(e.target.value))}
                className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                {DURATION_OPTIONS.map((opt) => (
                  <option key={opt.hours} value={opt.hours}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <Switch checked={isActive} onCheckedChange={setIsActive} />
              <span>Active on Bookshelf immediately</span>
            </label>

            <Button type="submit" disabled={isSaving || schemaMissing} className="gap-1.5">
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              {editingId ? "Save Changes" : "Publish Header Ad"}
            </Button>
          </div>
        </form>
      </Card>

      {/* Saved Ads List */}
      <div className="space-y-2.5">
        <h3 className="font-semibold text-sm">Saved Bookshelf Name Ads ({ads.length})</h3>
        {isLoading ? (
          <Card className="p-6 flex items-center justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
          </Card>
        ) : ads.length === 0 ? (
          <Card className="p-6 text-center text-sm text-muted-foreground">
            No Bookshelf header ads created yet. Publish one above to customize the Bookshelf header slot.
          </Card>
        ) : (
          ads.map((ad) => {
            const liveNow = isHeaderAdActive(ad);
            return (
              <Card
                key={ad.id}
                className="p-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-sm truncate">
                      {ad.headline || "(Doodle Artwork)"}
                    </span>
                    <Badge variant={liveNow ? "default" : "secondary"}>
                      {liveNow ? "Live" : ad.is_active ? "Expired" : "Paused"}
                    </Badge>
                    <Badge variant="outline" className="text-[11px]">
                      {ad.ad_mode}
                    </Badge>
                    {ad.badge_label && (
                      <Badge variant="outline" className="text-[11px]">
                        {ad.badge_label}
                      </Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <Eye className="w-3.5 h-3.5" />
                      {ad.views_count} views
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MousePointerClick className="w-3.5 h-3.5" />
                      {ad.clicks_count} clicks
                    </span>
                    {ad.expires_at && (
                      <span>Expires {new Date(ad.expires_at).toLocaleString()}</span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Switch
                    checked={ad.is_active}
                    onCheckedChange={() => void handleToggle(ad)}
                    aria-label={`Toggle ${ad.headline || "ad"}`}
                  />
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label="Edit header ad"
                    onClick={() => startEdit(ad)}
                  >
                    <Pencil className="w-4 h-4" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label="Delete header ad"
                    className="text-destructive hover:text-destructive"
                    onClick={() => void handleDelete(ad.id)}
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </Card>
            );
          })
        )}
      </div>
    </div>
  );
}
