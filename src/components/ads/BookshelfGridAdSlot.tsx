import { ADS_HIDDEN } from "@/lib/ads/adConfig";
import { isNative } from "@/lib/ads/nativeAdMob";
import { isNativeAdsSupported } from "@/lib/ads/native/bridge";
import SponsoredBookCard from "./SponsoredBookCard";
import NativeAdSlot from "./native/NativeAdSlot";

interface BookshelfGridAdSlotProps {
  slotKey: string;
  className?: string;
}

/**
 * Renders a Bookshelf grid ad slot directly as a CSS Grid child (no wrapper
 * `<div>`), so when ads are hidden, dismissed, unimplemented, or NO_FILL on
 * Android, CSS Grid never reserves an invisible blank column cell.
 */
const BookshelfGridAdSlot = ({ slotKey, className }: BookshelfGridAdSlotProps) => {
  if (ADS_HIDDEN) return null;

  if (isNative()) {
    if (!isNativeAdsSupported()) return null;
    return (
      <NativeAdSlot
        placement="BS_GRID_01"
        slotKey={slotKey}
        className={className}
      />
    );
  }

  return <SponsoredBookCard className={className} />;
};

export default BookshelfGridAdSlot;
