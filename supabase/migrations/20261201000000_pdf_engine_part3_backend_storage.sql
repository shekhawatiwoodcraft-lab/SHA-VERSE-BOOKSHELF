-- ============================================================================
-- SHA-VERSE BOOKSHELF: PART 3 — Backend Processing, Storage & Security Migration
-- Safe, idempotent additive migration extending 20261130000000_pdf_flowing_text_engine.sql.
-- ============================================================================

-- 1. Extend pdf_document_versions with Storage artifact pointers & validation metadata
ALTER TABLE public.pdf_document_versions
  ADD COLUMN IF NOT EXISTS source_storage_path text,
  ADD COLUMN IF NOT EXISTS artifact_prefix text,
  ADD COLUMN IF NOT EXISTS manifest_storage_path text,
  ADD COLUMN IF NOT EXISTS page_limit_exceeded boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS validated_at timestamptz;

-- Guarantee at most ONE active document version per book at the DB level
CREATE UNIQUE INDEX IF NOT EXISTS idx_pdf_document_versions_single_active
  ON public.pdf_document_versions(book_id)
  WHERE is_active = true;

-- 2. Extend pdf_processing_jobs with retry, checkpoint, cancellation & storage metadata
ALTER TABLE public.pdf_processing_jobs
  ADD COLUMN IF NOT EXISTS retry_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_retries integer NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS last_checkpoint_page integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS storage_artifact_prefix text,
  ADD COLUMN IF NOT EXISTS error_code text,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS page_limit integer NOT NULL DEFAULT 1500;

-- Expand stage check constraint cleanly to cover upload, validation, and cancellation
DO $$
DECLARE
  c_name text;
BEGIN
  SELECT con.conname INTO c_name
  FROM pg_constraint con
  JOIN pg_class rel ON rel.oid = con.conrelid
  JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
  WHERE nsp.nspname = 'public'
    AND rel.relname = 'pdf_processing_jobs'
    AND con.contype = 'c'
    AND pg_get_constraintdef(con.oid) ILIKE '%stage%';

  IF c_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.pdf_processing_jobs DROP CONSTRAINT %I', c_name);
  END IF;

  ALTER TABLE public.pdf_processing_jobs
    ADD CONSTRAINT pdf_processing_jobs_stage_check
    CHECK (stage IN (
      'uploading',
      'validating_pdf',
      'queued',
      'analyzing',
      'extracting',
      'ocr',
      'cleaning',
      'structuring',
      'validating',
      'completed',
      'failed',
      'cancelled'
    ));
END $$;

-- Prevent duplicate concurrent active jobs for the same (book_id, source_hash)
CREATE UNIQUE INDEX IF NOT EXISTS idx_pdf_processing_jobs_unique_active
  ON public.pdf_processing_jobs(book_id, source_hash)
  WHERE status IN ('queued', 'processing');

-- 3. Harden RLS policies: restrict mutations to book/channel owners only
DROP POLICY IF EXISTS "Creators and owners insert pdf document versions" ON public.pdf_document_versions;
DROP POLICY IF EXISTS "Owners insert pdf document versions" ON public.pdf_document_versions;
CREATE POLICY "Owners insert pdf document versions"
  ON public.pdf_document_versions FOR INSERT TO authenticated
  WITH CHECK (
    (created_by IS NULL OR created_by = auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.books b
      JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = pdf_document_versions.book_id
        AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Creators and owners update pdf document versions" ON public.pdf_document_versions;
DROP POLICY IF EXISTS "Owners update pdf document versions" ON public.pdf_document_versions;
CREATE POLICY "Owners update pdf document versions"
  ON public.pdf_document_versions FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.books b
      JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = pdf_document_versions.book_id AND c.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.books b
      JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = pdf_document_versions.book_id AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Authenticated users insert pdf document chapters" ON public.pdf_document_chapters;
DROP POLICY IF EXISTS "Owners insert pdf document chapters" ON public.pdf_document_chapters;
CREATE POLICY "Owners insert pdf document chapters"
  ON public.pdf_document_chapters FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.pdf_document_versions v
      JOIN public.books b ON b.id = v.book_id
      JOIN public.channels c ON c.id = b.channel_id
      WHERE v.id = pdf_document_chapters.document_version_id
        AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Authenticated users create pdf processing jobs" ON public.pdf_processing_jobs;
DROP POLICY IF EXISTS "Owners create pdf processing jobs" ON public.pdf_processing_jobs;
CREATE POLICY "Owners create pdf processing jobs"
  ON public.pdf_processing_jobs FOR INSERT TO authenticated
  WITH CHECK (
    (requested_by IS NULL OR requested_by = auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.books b
      JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = pdf_processing_jobs.book_id
        AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Requesters update own pdf processing jobs" ON public.pdf_processing_jobs;
DROP POLICY IF EXISTS "Owners update pdf processing jobs" ON public.pdf_processing_jobs;
CREATE POLICY "Owners update pdf processing jobs"
  ON public.pdf_processing_jobs FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.books b
      JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = pdf_processing_jobs.book_id AND c.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.books b
      JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = pdf_processing_jobs.book_id AND c.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Authenticated users insert pdf extraction reports" ON public.pdf_extraction_reports;
DROP POLICY IF EXISTS "Owners insert pdf extraction reports" ON public.pdf_extraction_reports;
CREATE POLICY "Owners insert pdf extraction reports"
  ON public.pdf_extraction_reports FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.books b
      JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = pdf_extraction_reports.book_id
        AND c.user_id = auth.uid()
    )
  );

-- 4. Atomic Version Promotion RPC: never replaces a valid active version with an incomplete one
DROP FUNCTION IF EXISTS public.publish_pdf_document_version(uuid, uuid);
CREATE OR REPLACE FUNCTION public.publish_pdf_document_version(
  p_document_version_id uuid,
  p_book_id uuid
)
RETURNS TABLE (
  published_version_id uuid,
  published_version_number integer,
  published_is_active boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_owner uuid;
  v_chapter_rows integer;
  v_ver integer;
BEGIN
  SELECT c.user_id INTO v_owner
  FROM public.books b
  LEFT JOIN public.channels c ON c.id = b.channel_id
  WHERE b.id = p_book_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'book_not_found';
  END IF;

  IF v_caller IS NOT NULL AND v_owner IS DISTINCT FROM v_caller THEN
    RAISE EXCEPTION 'forbidden_not_book_owner';
  END IF;

  SELECT v.version INTO v_ver
  FROM public.pdf_document_versions v
  WHERE v.id = p_document_version_id AND v.book_id = p_book_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'document_version_not_found';
  END IF;

  SELECT count(*)::integer INTO v_chapter_rows
  FROM public.pdf_document_chapters ch
  WHERE ch.document_version_id = p_document_version_id;

  IF v_chapter_rows < 1 THEN
    RAISE EXCEPTION 'incomplete_document_version_no_chapters';
  END IF;

  UPDATE public.pdf_document_versions
  SET
    is_active = false,
    status = CASE WHEN status = 'completed' THEN 'superseded' ELSE status END,
    updated_at = now()
  WHERE book_id = p_book_id
    AND is_active = true
    AND id <> p_document_version_id;

  UPDATE public.pdf_document_versions
  SET
    is_active = true,
    status = 'completed',
    validated_at = now(),
    updated_at = now()
  WHERE id = p_document_version_id
    AND book_id = p_book_id;

  RETURN QUERY
  SELECT p_document_version_id, v_ver, true;
END;
$$;

REVOKE ALL ON FUNCTION public.publish_pdf_document_version(uuid, uuid) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.publish_pdf_document_version(uuid, uuid) TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.publish_pdf_document_version(uuid, uuid) TO service_role;
  END IF;
END $$;

-- 5. Private Storage Bucket for Processed Flowing-Text Artifacts (never duplicates original PDFs in "books")
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'buckets'
  ) THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'pdf-artifacts',
      'pdf-artifacts',
      false,
      52428800,
      ARRAY['application/json', 'image/png', 'image/webp', 'image/jpeg']
    )
    ON CONFLICT (id) DO UPDATE SET
      public = false,
      file_size_limit = 52428800,
      allowed_mime_types = ARRAY['application/json', 'image/png', 'image/webp', 'image/jpeg'];
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS "Readable pdf-artifacts for accessible books" ON storage.objects;
    CREATE POLICY "Readable pdf-artifacts for accessible books"
      ON storage.objects FOR SELECT
      USING (
        bucket_id = 'pdf-artifacts'
        AND EXISTS (
          SELECT 1 FROM public.books b
          LEFT JOIN public.channels c ON c.id = b.channel_id
          WHERE b.id::text = split_part(name, '/', 1)
            AND (COALESCE(b.visibility, 'public') = 'public' OR c.user_id = auth.uid())
        )
      );

    DROP POLICY IF EXISTS "Owners manage pdf-artifacts objects" ON storage.objects;
    CREATE POLICY "Owners manage pdf-artifacts objects"
      ON storage.objects FOR ALL TO authenticated
      USING (
        bucket_id = 'pdf-artifacts'
        AND EXISTS (
          SELECT 1 FROM public.books b
          JOIN public.channels c ON c.id = b.channel_id
          WHERE b.id::text = split_part(name, '/', 1)
            AND c.user_id = auth.uid()
        )
      )
      WITH CHECK (
        bucket_id = 'pdf-artifacts'
        AND EXISTS (
          SELECT 1 FROM public.books b
          JOIN public.channels c ON c.id = b.channel_id
          WHERE b.id::text = split_part(name, '/', 1)
            AND c.user_id = auth.uid()
        )
      );
  END IF;
END $$;
