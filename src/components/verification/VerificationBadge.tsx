import { useId } from "react";
import { cn } from "@/lib/utils";
import type { VerificationTier } from "@/modules/verification/lib/verificationRules";

export interface VerificationBadgeProps {
  tier?: VerificationTier | string | null;
  isPermanentAdmin?: boolean;
  size?: "xs" | "sm" | "md" | "lg";
  className?: string;
  showLabel?: boolean;
}

const SIZE_SPECS: Record<
  NonNullable<VerificationBadgeProps["size"]>,
  { cls: string; px: number }
> = {
  xs: { cls: "w-3.5 h-3.5", px: 14 },
  sm: { cls: "w-4 h-4", px: 16 },
  md: { cls: "w-4 h-4 sm:w-[18px] sm:h-[18px]", px: 18 },
  lg: { cls: "w-5 h-5", px: 20 },
};

/**
 * Crisp Meta-style scalloped Blue & Golden Verified Tick SVG.
 * App Admin channels permanently render Golden Tick; paid subscribers render Blue or Gold for their active 30-day cycle.
 */
export function VerificationBadge({
  tier,
  isPermanentAdmin = false,
  size = "sm",
  className,
  showLabel = false,
}: VerificationBadgeProps) {
  const gradId = useId();
  const resolvedTier = isPermanentAdmin
    ? "gold"
    : tier === "blue" || tier === "gold"
      ? tier
      : "none";

  if (resolvedTier === "none") return null;

  const isGold = resolvedTier === "gold";
  const spec = SIZE_SPECS[size];
  const label = isPermanentAdmin
    ? "Verified Official App Admin"
    : isGold
      ? "Golden Verified Channel"
      : "Blue Verified Channel";

  return (
    <span
      className={cn("inline-flex items-center gap-1.5 shrink-0 align-middle select-none", className)}
      title={label}
      aria-label={label}
      data-testid={`verification-tick-${resolvedTier}`}
    >
      <svg
        width={spec.px}
        height={spec.px}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={cn(
          spec.cls,
          "shrink-0",
          isGold && "drop-shadow-[0_1px_4px_rgba(245,158,11,0.45)]",
        )}
        aria-hidden="true"
      >
        {isGold && (
          <defs>
            <linearGradient id={gradId} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FDE047" />
              <stop offset="48%" stopColor="#F59E0B" />
              <stop offset="100%" stopColor="#B45309" />
            </linearGradient>
          </defs>
        )}
        {/* Meta-style 8-scallop verified seal */}
        <path
          d="M12 1.75L14.48 3.63L17.56 3.24L18.69 6.13L21.58 7.26L21.19 10.34L23.07 12.82L21.19 15.3L21.58 18.38L18.69 19.51L17.56 22.4L14.48 22.01L12 23.89L9.52 22.01L6.44 22.4L5.31 19.51L2.42 18.38L2.81 15.3L0.93 12.82L2.81 10.34L2.42 7.26L5.31 6.13L6.44 3.24L9.52 3.63L12 1.75Z"
          fill={isGold ? `url(#${gradId})` : "#0095F6"}
        />
        <path
          d="M8.6 12.95L10.95 15.3L15.75 10.1"
          stroke={isGold ? "#1E1B18" : "#FFFFFF"}
          strokeWidth="2.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {showLabel && (
        <span
          className={cn(
            "text-[11px] font-semibold tracking-tight whitespace-nowrap",
            isGold ? "text-amber-600 dark:text-amber-400" : "text-sky-600 dark:text-sky-400",
          )}
        >
          {isPermanentAdmin ? "Admin Golden Tick" : isGold ? "Golden Verified" : "Blue Verified"}
        </span>
      )}
    </span>
  );
}
