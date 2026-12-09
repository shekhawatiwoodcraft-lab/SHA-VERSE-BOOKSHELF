# Book Compression & Storage Optimization Pipeline

Zero-data-loss asynchronous optimization pipeline for **SHA-VERSE Bookshelf**.

## Architecture

1. **Non-blocking staged uploads**: Uploaded books land under `<user_id>/temp_uploads/` in the `books` bucket so readers can open the book right away while `POST /api/compression/books/:bookId/optimize` queues a background job (`PENDING -> OPTIMIZING -> COMPLETED / FAILED`).
2. **SHA-256 Deduplication (`book_storage_blobs`)**: Before compression, streaming SHA-256 hashes check whether an identical file blob already exists in storage, saving 100% of duplicate bytes atomically via `claim_or_register_book_blob`.
3. **Format-Specific Engines**:
   - **PDF (`src/lib/compression/pdfOptimizer.ts`)**: Ghostscript (`-dPDFSETTINGS=/ebook`, 150 DPI bicubic color/grayscale, 300 DPI monochrome, JPEG quality 78, font subsetting, preserved selectable text/outlines/links) + `qpdf --linearize` Fast Web View.
   - **EPUB (`src/lib/compression/epubOptimizer.ts`)**: Zip-Slip safe `JSZip` extraction, image compression (`maxWidth: 1600`, `quality: 80`), safe HTML/CSS/SVG minification (`<pre>`/`<code>`/`<script>`/`<style>` preserved), OPF/markup link updates, strict EPUB OCF repackaging with `mimetype` uncompressed (`STORE`) as entry `#0` verified by inspecting the raw ZIP header.
   - **CBZ/CBR (`src/lib/compression/comicOptimizer.ts`)**: Resizes & WebP-compresses comic images (`maxWidth: 1600`, `quality: 80`), safely extracting CBR when `7z`/`unrar` is present.
   - **Cover Images & Thumbnails (`src/lib/compression/coverOptimizer.ts`)**: Converts covers to WebP (Quality 80) and generates a lightweight `300px` WebP thumbnail (`cover_thumbnail_url`) for `BookCard.tsx`.
4. **Atomic Replacement Gate**:
   - Never modifies input in place; writes `optimized_<filename>`.
   - Requires `pageOrChapterCount > 0` and strictly `savings > 5%` (`evaluateAtomicReplacement`). Otherwise, preserves the intact original file.
   - Deletes `temp_uploads/` source ONLY after the optimized artifact upload and database row commit succeed.

## Setup & Deployment

1. **Apply SQL Migration** in Supabase SQL Editor or CLI:
   ```bash
   npx supabase db push
   ```
   *(Applies `supabase/migrations/20261209120000_book_compression_pipeline.sql`.)*

2. **Optional Distributed Redis Queue**:
   Set `REDIS_URL` and install `bullmq` + `ioredis` to dispatch jobs across multi-instance worker pods; when unset, a bounded concurrent worker pool (`BOOK_OPT_CONCURRENCY`) runs inside the server process.

3. **Zero-Downtime Batch Migration** for existing books & covers:
   ```bash
   npx tsx scripts/batch-compress-books.ts --dry-run
   npx tsx scripts/batch-compress-books.ts --limit 50 --concurrency 2
   npx tsx scripts/batch-compress-books.ts --covers-only --limit 100
   ```
