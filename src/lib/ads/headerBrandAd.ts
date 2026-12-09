export type HeaderAdMode = "text" | "image" | "cobrand";

export interface BookshelfHeaderAd {
  id: string;
  owner_id: string;
  ad_mode: HeaderAdMode;
  headline: string;
  tagline: string | null;
  badge_label: string | null;
  image_url: string | null;
  link_url: string | null;
  accent_gradient: string;
  is_active: boolean;
  expires_at: string | null;
  views_count: number;
  clicks_count: number;
  created_at: string;
  updated_at: string;
}

export interface HeaderAdInput {
  ad_mode: HeaderAdMode;
  headline: string;
  tagline?: string | null;
  badge_label?: string | null;
  image_url?: string | null;
  link_url?: string | null;
  accent_gradient?: string | null;
  is_active?: boolean;
  duration_hours?: number | null;
}

export const HEADER_AD_THEMES = [
  {
    id: "royal",
    name: "Royal Brand",
    gradient: "linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)",
  },
  {
    id: "google-festive",
    name: "Festive Multi",
    gradient: "linear-gradient(90deg, #4285f4 0%, #ea4335 35%, #fbbc05 68%, #34a853 100%)",
  },
  {
    id: "sunset",
    name: "Warm Sunset",
    gradient: "linear-gradient(135deg, #f97316 0%, #db2777 100%)",
  },
  {
    id: "emerald",
    name: "Emerald",
    gradient: "linear-gradient(135deg, #059669 0%, #0d9488 100%)",
  },
  {
    id: "gold",
    name: "Amber Gold",
    gradient: "linear-gradient(135deg, #d97706 0%, #dc2626 100%)",
  },
  {
    id: "midnight",
    name: "Midnight",
    gradient: "linear-gradient(135deg, #0f172a 0%, #312e81 100%)",
  },
] as const;

export const DEFAULT_HEADER_AD_GRADIENT = HEADER_AD_THEMES[0].gradient;

/**
 * Validates and normalizes destination/media URLs so unsafe schemes
 * (javascript:, data:, vbscript:, protocol-relative //) are rejected.
 */
export function sanitizeHeaderAdUrl(
  rawUrl?: string | null,
  options: { allowRelative?: boolean } = { allowRelative: true },
): string | null {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return null;

  if (options.allowRelative && trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function isHeaderAdActive(
  ad: Pick<BookshelfHeaderAd, "is_active" | "expires_at"> | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!ad || !ad.is_active) return false;
  if (!ad.expires_at) return true;
  const expiresMs = Date.parse(ad.expires_at);
  if (!Number.isFinite(expiresMs)) return false;
  return expiresMs > nowMs;
}

export function pickActiveHeaderAd(
  ads: readonly BookshelfHeaderAd[] | null | undefined,
  nowMs: number = Date.now(),
): BookshelfHeaderAd | null {
  if (!ads || ads.length === 0) return null;
  const active = ads.filter((ad) => isHeaderAdActive(ad, nowMs));
  if (active.length === 0) return null;

  active.sort((a, b) => {
    const aTime = Date.parse(a.updated_at || a.created_at) || 0;
    const bTime = Date.parse(b.updated_at || b.created_at) || 0;
    return bTime - aTime;
  });

  return active[0];
}

export function computeHeaderAdExpiresAt(
  durationHours?: number | null,
  nowMs: number = Date.now(),
): string | null {
  if (durationHours === null || durationHours === undefined || durationHours <= 0) {
    return null;
  }
  const safeHours = Math.min(durationHours, 24 * 365);
  return new Date(nowMs + safeHours * 3600 * 1000).toISOString();
}

export function validateHeaderAdInput(input: HeaderAdInput): {
  valid: boolean;
  error?: string;
} {
  const headline = input.headline.trim();
  const imageUrl = (input.image_url || "").trim();

  if (input.ad_mode === "image") {
    if (!imageUrl) {
      return { valid: false, error: "Please upload or provide a Doodle/Brand image URL." };
    }
    if (!sanitizeHeaderAdUrl(imageUrl, { allowRelative: true })) {
      return { valid: false, error: "Image URL must start with https://, http://, or /." };
    }
  } else if (!headline) {
    return { valid: false, error: "Display name / headline is required." };
  }

  if (headline.length > 48) {
    return { valid: false, error: "Display name must be 48 characters or fewer so it fits cleanly in the header." };
  }

  if (input.tagline && input.tagline.trim().length > 60) {
    return { valid: false, error: "Tagline must be 60 characters or fewer." };
  }

  if (input.badge_label && input.badge_label.trim().length > 16) {
    return { valid: false, error: "Badge label must be 16 characters or fewer." };
  }

  if (input.link_url && input.link_url.trim()) {
    const safeLink = sanitizeHeaderAdUrl(input.link_url, { allowRelative: true });
    if (!safeLink) {
      return { valid: false, error: "Action link must be a valid https://, http://, or /path URL." };
    }
  }

  return { valid: true };
}
