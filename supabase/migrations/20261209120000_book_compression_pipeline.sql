-- ============================================================================
-- SHA-VERSE BOOKSHELF: Automated Book Compression & Storage Optimization Pipeline
-- Idempotent additive migration for async compression, atomic swap tracking,
-- SHA-256 content-addressable deduplication, and 300px WebP cover thumbnails.
-- ============================================================================

-- 1. Extend public.books with non-breaking optimization tracking & thumbnail columns
ALTER TABLE public.books
  ADD COLUMN IF NOT EXISTS optimization_status text NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS original_size_bytes bigint,
  ADD COLUMN IF NOT EXISTS optimized_size_bytes bigint,
  ADD COLUMN IF NOT EXISTS storage_saved_bytes bigint DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cover_thumbnail_url text,
  ADD COLUMN IF NOT EXISTS storage_blob_sha256 text,
  ADD COLUMN IF NOT EXISTS optimized_at timestamptz,
  ADD COLUMN IF NOT EXISTS optimization_error text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'books_optimization_status_check'
      AND conrelid = 'public.books'::regclass
  ) THEN
    ALTER TABLE public.books
      ADD CONSTRAINT books_optimization_status_check
      CHECK (optimization_status IN ('PENDING', 'OPTIMIZING', 'COMPLETED', 'FAILED'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_books_optimization_status
  ON public.books(optimization_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_books_storage_blob_sha256
  ON public.books(storage_blob_sha256)
  WHERE storage_blob_sha256 IS NOT NULL;

-- 2. Content-Addressable Blob Deduplication Registry (keyed by SHA-256)
CREATE TABLE IF NOT EXISTS public.book_storage_blobs (
  sha256 text PRIMARY KEY,
  bucket text NOT NULL DEFAULT 'books',
  object_path text NOT NULL,
  public_url text NOT NULL,
  mime_type text NOT NULL,
  format text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  ref_count integer NOT NULL DEFAULT 1 CHECK (ref_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.book_storage_blobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins and owners read storage blobs" ON public.book_storage_blobs;
CREATE POLICY "Admins and owners read storage blobs"
  ON public.book_storage_blobs FOR SELECT
  TO authenticated
  USING (public.is_admin(auth.uid()) OR lower(coalesce(auth.jwt() ->> 'email', '')) = 'shashaaiteam@gmail.com');

DROP POLICY IF EXISTS "Admins manage storage blobs" ON public.book_storage_blobs;
CREATE POLICY "Admins manage storage blobs"
  ON public.book_storage_blobs FOR ALL
  TO authenticated
  USING (public.is_admin(auth.uid()) OR lower(coalesce(auth.jwt() ->> 'email', '')) = 'shashaaiteam@gmail.com')
  WITH CHECK (public.is_admin(auth.uid()) OR lower(coalesce(auth.jwt() ->> 'email', '')) = 'shashaaiteam@gmail.com');

-- Atomic claim/increment helper for deduplication
DROP FUNCTION IF EXISTS public.claim_or_register_book_blob(text, text, text, text, text, text, bigint);
CREATE OR REPLACE FUNCTION public.claim_or_register_book_blob(
  p_sha256 text,
  p_bucket text,
  p_object_path text,
  p_public_url text,
  p_mime_type text,
  p_format text,
  p_size_bytes bigint
)
RETURNS TABLE (
  sha256 text,
  bucket text,
  object_path text,
  public_url text,
  size_bytes bigint,
  ref_count integer,
  reused boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.book_storage_blobs%ROWTYPE;
BEGIN
  SELECT * INTO v_existing
  FROM public.book_storage_blobs b
  WHERE b.sha256 = p_sha256
  FOR UPDATE;

  IF FOUND THEN
    UPDATE public.book_storage_blobs b
    SET ref_count = b.ref_count + 1,
        updated_at = now()
    WHERE b.sha256 = p_sha256
    RETURNING * INTO v_existing;

    RETURN QUERY
    SELECT v_existing.sha256, v_existing.bucket, v_existing.object_path, v_existing.public_url,
           v_existing.size_bytes, v_existing.ref_count, true;
    RETURN;
  END IF;

  INSERT INTO public.book_storage_blobs (
    sha256, bucket, object_path, public_url, mime_type, format, size_bytes, ref_count
  )
  VALUES (
    p_sha256, p_bucket, p_object_path, p_public_url, p_mime_type, p_format, p_size_bytes, 1
  )
  RETURNING * INTO v_existing;

  RETURN QUERY
  SELECT v_existing.sha256, v_existing.bucket, v_existing.object_path, v_existing.public_url,
         v_existing.size_bytes, v_existing.ref_count, false;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_or_register_book_blob(text, text, text, text, text, text, bigint) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.claim_or_register_book_blob(text, text, text, text, text, text, bigint) TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.claim_or_register_book_blob(text, text, text, text, text, text, bigint) TO service_role;
  END IF;
END $$;

-- 3. Optimization Jobs Audit & Progress Table
CREATE TABLE IF NOT EXISTS public.book_optimization_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id uuid NOT NULL REFERENCES public.books(id) ON DELETE CASCADE,
  requested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  format text NOT NULL CHECK (format IN ('pdf', 'epub', 'cbz', 'cbr', 'cover')),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'OPTIMIZING', 'COMPLETED', 'FAILED')),
  stage text NOT NULL DEFAULT 'queued',
  source_sha256 text,
  optimized_sha256 text,
  temp_object_path text,
  target_object_path text,
  cover_object_path text,
  thumbnail_object_path text,
  thumbnail_url text,
  original_size_bytes bigint,
  optimized_size_bytes bigint,
  savings_bytes bigint DEFAULT 0,
  savings_percent numeric(6, 2) DEFAULT 0,
  kept_original boolean NOT NULL DEFAULT false,
  deduplicated boolean NOT NULL DEFAULT false,
  page_or_chapter_count integer,
  linearized boolean NOT NULL DEFAULT false,
  duration_ms integer,
  error_code text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_book_optimization_jobs_book_id
  ON public.book_optimization_jobs(book_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_book_optimization_jobs_status
  ON public.book_optimization_jobs(status, created_at DESC);

ALTER TABLE public.book_optimization_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Book owners and admins read optimization jobs" ON public.book_optimization_jobs;
CREATE POLICY "Book owners and admins read optimization jobs"
  ON public.book_optimization_jobs FOR SELECT
  TO authenticated
  USING (
    public.is_admin(auth.uid())
    OR lower(coalesce(auth.email(), '')) = 'shashaaiteam@gmail.com'
    OR EXISTS (
      SELECT 1 FROM public.books b
      JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = book_optimization_jobs.book_id AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Book owners and admins write optimization jobs" ON public.book_optimization_jobs;
CREATE POLICY "Book owners and admins write optimization jobs"
  ON public.book_optimization_jobs FOR ALL
  TO authenticated
  USING (
    public.is_admin(auth.uid())
    OR lower(coalesce(auth.email(), '')) = 'shashaaiteam@gmail.com'
    OR EXISTS (
      SELECT 1 FROM public.books b
      JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = book_optimization_jobs.book_id AND c.user_id = auth.uid()
    )
  )
  WITH CHECK (
    public.is_admin(auth.uid())
    OR lower(coalesce(auth.email(), '')) = 'shashaaiteam@gmail.com'
    OR EXISTS (
      SELECT 1 FROM public.books b
      JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = book_optimization_jobs.book_id AND c.user_id = auth.uid()
    )
  );

CREATE OR REPLACE FUNCTION public.touch_book_optimization_jobs_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_book_optimization_jobs_updated_at ON public.book_optimization_jobs;
CREATE TRIGGER trg_book_optimization_jobs_updated_at
  BEFORE UPDATE ON public.book_optimization_jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_book_optimization_jobs_updated_at();

-- 4. Allow authenticated users to stage files under temp_uploads/<user_id>/... as well as <user_id>/temp_uploads/...
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS "Auth manage own temp_uploads objects" ON storage.objects;
    CREATE POLICY "Auth manage own temp_uploads objects"
      ON storage.objects FOR ALL TO authenticated
      USING (
        bucket_id = 'books'
        AND (storage.foldername(name))[1] = 'temp_uploads'
        AND (storage.foldername(name))[2] = auth.uid()::text
      )
      WITH CHECK (
        bucket_id = 'books'
        AND (storage.foldername(name))[1] = 'temp_uploads'
        AND (storage.foldername(name))[2] = auth.uid()::text
      );
  END IF;
END $$;

-- 5. Realtime Replication for optimization jobs
ALTER TABLE public.book_optimization_jobs REPLICA IDENTITY FULL;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.book_optimization_jobs; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END $$;
