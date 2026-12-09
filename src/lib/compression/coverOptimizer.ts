import type { CoverOptimizationOptions, CoverOptimizationResult } from "./types";
import { optimizeImageBuffer } from "./imageProcessor";

/**
 * Converts a raw cover image into:
 * 1) Full reader/detail cover in WebP (Quality: 80%, max width 1200px) — falls back safely if original is smaller.
 * 2) Lightweight 300px wide WebP thumbnail for bookshelf dashboard grid cards.
 */
export async function optimizeBookCover(
  inputBuffer: Buffer,
  sourceExtension = "jpg",
  options: CoverOptimizationOptions = {},
): Promise<CoverOptimizationResult> {
  const { maxWidth = 1200, thumbnailWidth = 300, quality = 80 } = options;
  const originalSizeBytes = inputBuffer.byteLength;
  const notes: string[] = [];

  if (!inputBuffer || originalSizeBytes === 0) {
    return {
      success: false,
      coverBuffer: inputBuffer,
      coverMimeType: "image/jpeg",
      coverExtension: "jpeg",
      thumbnailBuffer: null,
      thumbnailMimeType: "image/webp",
      originalSizeBytes: 0,
      optimizedSizeBytes: 0,
      thumbnailSizeBytes: 0,
      keptOriginal: true,
      notes: ["Empty cover buffer."],
    };
  }

  const webpResult = await optimizeImageBuffer(inputBuffer, {
    sourceExtension,
    targetFormat: "webp",
    maxWidth,
    quality,
  });

  const thumbResult = await optimizeImageBuffer(inputBuffer, {
    sourceExtension,
    targetFormat: "webp",
    maxWidth: thumbnailWidth,
    quality: Math.max(70, quality - 4),
  });

  const useOptimizedCover =
    webpResult.reencoded &&
    webpResult.buffer.byteLength > 0 &&
    webpResult.buffer.byteLength < originalSizeBytes;

  const finalCoverBuffer = useOptimizedCover ? webpResult.buffer : inputBuffer;
  const finalCoverMime = useOptimizedCover ? webpResult.mimeType : `image/${sourceExtension.replace(/^\./, "") || "jpeg"}`;
  const finalCoverExt = useOptimizedCover ? "webp" : sourceExtension.replace(/^\./, "") || "jpg";

  if (!webpResult.reencoded) {
    notes.push("Sharp/Pillow unavailable; kept original cover without loss.");
  } else if (!useOptimizedCover) {
    notes.push("Original cover was already smaller than WebP output; kept original cover.");
  } else {
    notes.push(`Converted cover to WebP (${originalSizeBytes} -> ${webpResult.buffer.byteLength} bytes).`);
  }

  const finalThumbBuffer =
    thumbResult.reencoded && thumbResult.buffer.byteLength > 0 ? thumbResult.buffer : null;
  if (finalThumbBuffer) {
    notes.push(`Generated ${thumbnailWidth}px WebP dashboard thumbnail (${finalThumbBuffer.byteLength} bytes).`);
  }

  return {
    success: true,
    coverBuffer: finalCoverBuffer,
    coverMimeType: finalCoverMime,
    coverExtension: finalCoverExt,
    thumbnailBuffer: finalThumbBuffer,
    thumbnailMimeType: "image/webp",
    originalSizeBytes,
    optimizedSizeBytes: finalCoverBuffer.byteLength,
    thumbnailSizeBytes: finalThumbBuffer?.byteLength ?? 0,
    keptOriginal: !useOptimizedCover,
    notes,
  };
}
