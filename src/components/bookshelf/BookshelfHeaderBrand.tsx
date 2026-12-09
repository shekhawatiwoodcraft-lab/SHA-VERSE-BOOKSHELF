import { ExternalLink } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useActiveBookshelfHeaderAd } from "@/hooks/useBookshelfHeaderAd";
import {
  DEFAULT_HEADER_AD_GRADIENT,
  sanitizeHeaderAdUrl,
  type BookshelfHeaderAd,
} from "@/lib/ads/headerBrandAd";
import { cn } from "@/lib/utils";

interface BookshelfHeaderBrandProps {
  /** Optional override used for live previews inside the Admin Console. */
  previewAd?: BookshelfHeaderAd | null;
  className?: string;
}

export default function BookshelfHeaderBrand({
  previewAd,
  className,
}: BookshelfHeaderBrandProps) {
  const navigate = useNavigate();
  const isPreview = previewAd !== undefined;
  const { activeAd: liveAd, trackClick } = useActiveBookshelfHeaderAd({ enabled: !isPreview });
  const ad = isPreview ? previewAd : liveAd;

  if (!ad) {
    return (
      <h1
        className={cn(
          "text-xl sm:text-2xl font-bold bg-gradient-primary bg-clip-text text-transparent truncate",
          className,
        )}
      >
        Bookshelf
      </h1>
    );
  }

  const safeLink = sanitizeHeaderAdUrl(ad.link_url, { allowRelative: true });
  const safeImage = sanitizeHeaderAdUrl(ad.image_url, { allowRelative: true });
  const badgeText = ad.badge_label?.trim() || "";
  const tagline = ad.tagline?.trim() || "";
  const gradient = ad.accent_gradient || DEFAULT_HEADER_AD_GRADIENT;

  const handleTrackClick = () => {
    if (!isPreview && ad.id) {
      trackClick(ad.id);
    }
  };

  const innerContent = (
    <>
      {ad.ad_mode === "image" && safeImage ? (
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <img
            src={safeImage}
            alt={ad.headline || "Bookshelf"}
            className="h-7 sm:h-9 w-auto max-w-[125px] sm:max-w-[205px] object-contain rounded-md shrink-0"
            draggable={false}
          />
          {ad.headline.trim() && (
            <span
              className="hidden md:inline text-sm font-bold bg-clip-text text-transparent truncate max-w-[160px]"
              style={{ backgroundImage: gradient }}
            >
              {ad.headline}
            </span>
          )}
        </span>
      ) : ad.ad_mode === "cobrand" ? (
        <span className="inline-flex flex-col sm:flex-row sm:items-center gap-0.5 sm:gap-1.5 min-w-0 leading-none">
          <span className="text-[10px] sm:text-2xl font-bold bg-gradient-primary bg-clip-text text-transparent shrink-0 leading-none sm:leading-normal">
            Bookshelf
          </span>
          <span className="text-xs text-muted-foreground font-semibold shrink-0 hidden sm:inline">
            ×
          </span>
          <span
            className="inline-flex items-center gap-1 min-w-0 max-w-[118px] sm:max-w-[190px] px-2 py-0.5 rounded-full text-[11px] sm:text-xs font-bold text-white shadow-xs leading-tight"
            style={{ background: gradient }}
          >
            {safeImage && (
              <img
                src={safeImage}
                alt=""
                className="w-3 h-3 sm:w-3.5 sm:h-3.5 rounded-full object-cover shrink-0 bg-white/20"
                draggable={false}
              />
            )}
            <span className="truncate">{ad.headline || "Featured"}</span>
          </span>
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 sm:gap-1.5 min-w-0">
          {safeImage && (
            <img
              src={safeImage}
              alt=""
              className="w-5 h-5 sm:w-7 sm:h-7 rounded-md object-contain shrink-0"
              draggable={false}
            />
          )}
          <span
            className="text-[15px] sm:text-2xl font-extrabold leading-tight bg-clip-text text-transparent truncate"
            style={{ backgroundImage: gradient }}
          >
            {ad.headline || "Bookshelf"}
          </span>
        </span>
      )}

      {tagline && (
        <span className="hidden lg:inline text-xs font-medium text-muted-foreground truncate max-w-[160px]">
          · {tagline}
        </span>
      )}

      {badgeText && (
        <span className="shrink-0 rounded border border-border/80 bg-muted/80 px-1 sm:px-1.5 py-0.5 text-[9px] sm:text-[10px] font-semibold uppercase tracking-wide text-muted-foreground leading-none">
          {badgeText}
        </span>
      )}

      {safeLink && (
        <ExternalLink
          aria-hidden="true"
          className="hidden sm:inline-block w-3.5 h-3.5 text-muted-foreground/80 shrink-0"
        />
      )}
    </>
  );

  const sharedWrapperClasses =
    "inline-flex items-center gap-1 sm:gap-2 min-w-0 max-w-full rounded-lg transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-primary";

  const isInternalRoute = safeLink?.startsWith("/") && !safeLink.startsWith("//");

  return (
    <h1 className={cn("min-w-0 flex items-center", className)} data-testid="bookshelf-header-brand">
      {safeLink ? (
        isInternalRoute ? (
          <button
            type="button"
            onClick={() => {
              handleTrackClick();
              if (!isPreview) navigate(safeLink);
            }}
            title={tagline ? `${ad.headline || "Sponsored"} — ${tagline}` : ad.headline || "Sponsored"}
            className={cn(sharedWrapperClasses, "cursor-pointer hover:opacity-85 text-left")}
          >
            {innerContent}
          </button>
        ) : (
          <a
            href={isPreview ? undefined : safeLink}
            target={isPreview ? undefined : "_blank"}
            rel={isPreview ? undefined : "noopener noreferrer"}
            onClick={(e) => {
              if (isPreview) e.preventDefault();
              handleTrackClick();
            }}
            title={tagline ? `${ad.headline || "Sponsored"} — ${tagline}` : ad.headline || "Sponsored"}
            className={cn(sharedWrapperClasses, "cursor-pointer hover:opacity-85")}
          >
            {innerContent}
          </a>
        )
      ) : (
        <span
          title={tagline ? `${ad.headline || "Bookshelf"} — ${tagline}` : ad.headline || "Bookshelf"}
          className={sharedWrapperClasses}
        >
          {innerContent}
        </span>
      )}
    </h1>
  );
}
