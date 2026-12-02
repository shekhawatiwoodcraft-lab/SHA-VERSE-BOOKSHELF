-- ============================================================================
-- SHA-VERSE BOOKSHELF: PDF-to-Flowing-Text Engine Production Schema
-- Safe, idempotent additive migration — preserves all existing tables & data.
-- Aligned 1:1 with backend PdfEngineManager, useBookInteractions, useReaderSettings,
-- and src/integrations/supabase/types.ts.
-- ============================================================================

-- 1. Extend public.book_reading_progress with dual-mode anchor synchronization
ALTER TABLE public.book_reading_progress
  ADD COLUMN IF NOT EXISTS reading_mode text NOT NULL DEFAULT 'original'
    CHECK (reading_mode IN ('original', 'reflow', 'original_pdf', 'flowing_text')),
  ADD COLUMN IF NOT EXISTS chapter_id text,
  ADD COLUMN IF NOT EXISTS block_id text,
  ADD COLUMN IF NOT EXISTS char_offset integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS scroll_position numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS document_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS client_updated_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_book_reading_progress_user_book_mode
  ON public.book_reading_progress(user_id, book_id, reading_mode);

-- 2. Versioned extracted Flowing Text document manifests
CREATE TABLE IF NOT EXISTS public.pdf_document_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id uuid NOT NULL REFERENCES public.books(id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 1,
  schema_version integer NOT NULL DEFAULT 1,
  source_url text NOT NULL DEFAULT '',
  source_hash text NOT NULL,
  source_type text NOT NULL DEFAULT 'digital'
    CHECK (source_type IN ('digital', 'scanned', 'mixed')),
  language text NOT NULL DEFAULT 'en',
  dir text NOT NULL DEFAULT 'ltr' CHECK (dir IN ('ltr', 'rtl')),
  total_pages integer NOT NULL DEFAULT 0,
  total_blocks integer NOT NULL DEFAULT 0,
  chapter_count integer NOT NULL DEFAULT 0,
  ocr_used boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'processing'
    CHECK (status IN ('pending', 'processing', 'completed', 'partial', 'failed', 'superseded')),
  error_message text,
  manifest_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (book_id, version)
);

CREATE INDEX IF NOT EXISTS idx_pdf_document_versions_book_active
  ON public.pdf_document_versions(book_id, is_active, version DESC);
CREATE INDEX IF NOT EXISTS idx_pdf_document_versions_hash
  ON public.pdf_document_versions(book_id, source_hash);

ALTER TABLE public.pdf_document_versions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Readable pdf document versions" ON public.pdf_document_versions;
CREATE POLICY "Readable pdf document versions"
  ON public.pdf_document_versions FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.books b
      LEFT JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = pdf_document_versions.book_id
        AND (COALESCE(b.visibility, 'public') = 'public' OR c.user_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "Creators and owners insert pdf document versions" ON public.pdf_document_versions;
CREATE POLICY "Creators and owners insert pdf document versions"
  ON public.pdf_document_versions FOR INSERT TO authenticated
  WITH CHECK (
    (created_by IS NULL OR created_by = auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.books b
      LEFT JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = pdf_document_versions.book_id
        AND (COALESCE(b.visibility, 'public') = 'public' OR c.user_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "Creators and owners update pdf document versions" ON public.pdf_document_versions;
CREATE POLICY "Creators and owners update pdf document versions"
  ON public.pdf_document_versions FOR UPDATE TO authenticated
  USING (
    created_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.books b
      JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = pdf_document_versions.book_id AND c.user_id = auth.uid()
    )
  )
  WITH CHECK (
    created_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.books b
      JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = pdf_document_versions.book_id AND c.user_id = auth.uid()
    )
  );

DROP TRIGGER IF EXISTS trg_pdf_document_versions_updated_at ON public.pdf_document_versions;
CREATE TRIGGER trg_pdf_document_versions_updated_at
  BEFORE UPDATE ON public.pdf_document_versions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- 3. Partitioned chapter JSON blocks for lazy chapter loading & indexed search
CREATE TABLE IF NOT EXISTS public.pdf_document_chapters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_version_id uuid NOT NULL REFERENCES public.pdf_document_versions(id) ON DELETE CASCADE,
  book_id uuid NOT NULL REFERENCES public.books(id) ON DELETE CASCADE,
  chapter_id text NOT NULL,
  chapter_index integer NOT NULL DEFAULT 0,
  title text NOT NULL,
  level integer NOT NULL DEFAULT 1,
  start_page integer NOT NULL DEFAULT 1,
  end_page integer NOT NULL DEFAULT 1,
  block_count integer NOT NULL DEFAULT 0,
  char_count integer NOT NULL DEFAULT 0,
  blocks_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  search_text text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_version_id, chapter_id)
);

CREATE INDEX IF NOT EXISTS idx_pdf_document_chapters_version_order
  ON public.pdf_document_chapters(document_version_id, chapter_index);
CREATE INDEX IF NOT EXISTS idx_pdf_document_chapters_book
  ON public.pdf_document_chapters(book_id, chapter_index);

ALTER TABLE public.pdf_document_chapters ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Readable pdf document chapters" ON public.pdf_document_chapters;
CREATE POLICY "Readable pdf document chapters"
  ON public.pdf_document_chapters FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.books b
      LEFT JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = pdf_document_chapters.book_id
        AND (COALESCE(b.visibility, 'public') = 'public' OR c.user_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "Authenticated users insert pdf document chapters" ON public.pdf_document_chapters;
CREATE POLICY "Authenticated users insert pdf document chapters"
  ON public.pdf_document_chapters FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.pdf_document_versions v
      JOIN public.books b ON b.id = v.book_id
      LEFT JOIN public.channels c ON c.id = b.channel_id
      WHERE v.id = pdf_document_chapters.document_version_id
        AND (v.created_by = auth.uid() OR c.user_id = auth.uid() OR COALESCE(b.visibility, 'public') = 'public')
    )
  );

-- 4. Asynchronous PDF Processing Jobs
CREATE TABLE IF NOT EXISTS public.pdf_processing_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id uuid NOT NULL REFERENCES public.books(id) ON DELETE CASCADE,
  document_version_id uuid REFERENCES public.pdf_document_versions(id) ON DELETE SET NULL,
  requested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  source_url text NOT NULL,
  source_hash text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'completed', 'failed', 'cancelled')),
  stage text NOT NULL DEFAULT 'queued'
    CHECK (stage IN ('queued', 'analyzing', 'extracting', 'ocr', 'cleaning', 'structuring', 'validating', 'completed', 'failed')),
  progress numeric NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 1),
  processed_pages integer NOT NULL DEFAULT 0,
  total_pages integer NOT NULL DEFAULT 0,
  ocr_language text,
  force_reprocess boolean NOT NULL DEFAULT false,
  error_message text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pdf_processing_jobs_book_status
  ON public.pdf_processing_jobs(book_id, status, created_at DESC);

ALTER TABLE public.pdf_processing_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Readable pdf processing jobs" ON public.pdf_processing_jobs;
CREATE POLICY "Readable pdf processing jobs"
  ON public.pdf_processing_jobs FOR SELECT
  USING (
    requested_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.books b
      LEFT JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = pdf_processing_jobs.book_id
        AND (COALESCE(b.visibility, 'public') = 'public' OR c.user_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "Authenticated users create pdf processing jobs" ON public.pdf_processing_jobs;
CREATE POLICY "Authenticated users create pdf processing jobs"
  ON public.pdf_processing_jobs FOR INSERT TO authenticated
  WITH CHECK (
    (requested_by IS NULL OR requested_by = auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.books b
      LEFT JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = pdf_processing_jobs.book_id
        AND (COALESCE(b.visibility, 'public') = 'public' OR c.user_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "Requesters update own pdf processing jobs" ON public.pdf_processing_jobs;
CREATE POLICY "Requesters update own pdf processing jobs"
  ON public.pdf_processing_jobs FOR UPDATE TO authenticated
  USING (
    requested_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.books b
      JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = pdf_processing_jobs.book_id AND c.user_id = auth.uid()
    )
  )
  WITH CHECK (
    requested_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.books b
      JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = pdf_processing_jobs.book_id AND c.user_id = auth.uid()
    )
  );

DROP TRIGGER IF EXISTS trg_pdf_processing_jobs_updated_at ON public.pdf_processing_jobs;
CREATE TRIGGER trg_pdf_processing_jobs_updated_at
  BEFORE UPDATE ON public.pdf_processing_jobs
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- 5. Extraction Quality Reports
CREATE TABLE IF NOT EXISTS public.pdf_extraction_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_version_id uuid NOT NULL REFERENCES public.pdf_document_versions(id) ON DELETE CASCADE,
  book_id uuid NOT NULL REFERENCES public.books(id) ON DELETE CASCADE,
  total_pages integer NOT NULL DEFAULT 0,
  digital_pages integer NOT NULL DEFAULT 0,
  scanned_pages integer NOT NULL DEFAULT 0,
  mixed_pages integer NOT NULL DEFAULT 0,
  unreadable_pages integer NOT NULL DEFAULT 0,
  header_removed_count integer NOT NULL DEFAULT 0,
  footer_removed_count integer NOT NULL DEFAULT 0,
  dehyphenated_count integer NOT NULL DEFAULT 0,
  low_confidence_blocks integer NOT NULL DEFAULT 0,
  average_ocr_confidence numeric,
  duplicate_ratio numeric NOT NULL DEFAULT 0,
  processing_ms integer NOT NULL DEFAULT 0,
  warnings_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  page_classifications_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pdf_extraction_reports_version
  ON public.pdf_extraction_reports(document_version_id);

ALTER TABLE public.pdf_extraction_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Readable pdf extraction reports" ON public.pdf_extraction_reports;
CREATE POLICY "Readable pdf extraction reports"
  ON public.pdf_extraction_reports FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.books b
      LEFT JOIN public.channels c ON c.id = b.channel_id
      WHERE b.id = pdf_extraction_reports.book_id
        AND (COALESCE(b.visibility, 'public') = 'public' OR c.user_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS "Authenticated users insert pdf extraction reports" ON public.pdf_extraction_reports;
CREATE POLICY "Authenticated users insert pdf extraction reports"
  ON public.pdf_extraction_reports FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.pdf_document_versions v
      WHERE v.id = pdf_extraction_reports.document_version_id
        AND (v.created_by = auth.uid() OR v.created_by IS NULL)
    )
  );

-- 6. Synced User Reader Typography & Theme Preferences
CREATE TABLE IF NOT EXISTS public.user_reader_preferences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_reader_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own reader preferences" ON public.user_reader_preferences;
CREATE POLICY "Users manage own reader preferences"
  ON public.user_reader_preferences FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP TRIGGER IF EXISTS trg_user_reader_preferences_updated_at ON public.user_reader_preferences;
CREATE TRIGGER trg_user_reader_preferences_updated_at
  BEFORE UPDATE ON public.user_reader_preferences
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- 7. Realtime publication support for job status & preference sync
ALTER TABLE public.pdf_processing_jobs REPLICA IDENTITY FULL;
ALTER TABLE public.pdf_document_versions REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.pdf_processing_jobs; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.pdf_document_versions; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END $$;
