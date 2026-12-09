-- ============================================================================
-- SHA-VERSE BOOKSHELF: Admin-Managed Bookshelf Header Name Ads ("Google Doodle" style)
-- Safe, idempotent migration — preserves all existing tables & data.
-- Run in Supabase Dashboard -> SQL Editor or via `npx supabase db push`.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.bookshelf_header_ads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  ad_mode text NOT NULL DEFAULT 'text' CHECK (ad_mode IN ('text', 'image', 'cobrand')),
  headline text NOT NULL DEFAULT '',
  tagline text,
  badge_label text DEFAULT 'Ad',
  image_url text,
  link_url text,
  accent_gradient text NOT NULL DEFAULT 'linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)',
  is_active boolean NOT NULL DEFAULT true,
  expires_at timestamptz,
  views_count integer NOT NULL DEFAULT 0,
  clicks_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_bookshelf_header_ads_active
  ON public.bookshelf_header_ads(is_active, expires_at, updated_at DESC);

ALTER TABLE public.bookshelf_header_ads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can view active bookshelf header ads" ON public.bookshelf_header_ads;
CREATE POLICY "Public can view active bookshelf header ads"
  ON public.bookshelf_header_ads FOR SELECT
  USING (
    (is_active = true AND (expires_at IS NULL OR expires_at > now()))
    OR public.is_admin(auth.uid())
    OR lower(coalesce(auth.jwt() ->> 'email', '')) = 'shashaaiteam@gmail.com'
  );

DROP POLICY IF EXISTS "Admins can insert bookshelf header ads" ON public.bookshelf_header_ads;
CREATE POLICY "Admins can insert bookshelf header ads"
  ON public.bookshelf_header_ads FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = owner_id
    AND (
      public.is_admin(auth.uid())
      OR lower(coalesce(auth.jwt() ->> 'email', '')) = 'shashaaiteam@gmail.com'
    )
  );

DROP POLICY IF EXISTS "Admins can update bookshelf header ads" ON public.bookshelf_header_ads;
CREATE POLICY "Admins can update bookshelf header ads"
  ON public.bookshelf_header_ads FOR UPDATE TO authenticated
  USING (
    public.is_admin(auth.uid())
    OR lower(coalesce(auth.jwt() ->> 'email', '')) = 'shashaaiteam@gmail.com'
  )
  WITH CHECK (
    public.is_admin(auth.uid())
    OR lower(coalesce(auth.jwt() ->> 'email', '')) = 'shashaaiteam@gmail.com'
  );

DROP POLICY IF EXISTS "Admins can delete bookshelf header ads" ON public.bookshelf_header_ads;
CREATE POLICY "Admins can delete bookshelf header ads"
  ON public.bookshelf_header_ads FOR DELETE TO authenticated
  USING (
    public.is_admin(auth.uid())
    OR lower(coalesce(auth.jwt() ->> 'email', '')) = 'shashaaiteam@gmail.com'
  );

DROP TRIGGER IF EXISTS trg_bookshelf_header_ads_updated_at ON public.bookshelf_header_ads;
CREATE TRIGGER trg_bookshelf_header_ads_updated_at
  BEFORE UPDATE ON public.bookshelf_header_ads
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE OR REPLACE FUNCTION public.record_bookshelf_header_ad_event(
  p_ad_id uuid,
  p_event_type text DEFAULT 'view'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_event_type = 'click' THEN
    UPDATE public.bookshelf_header_ads
    SET clicks_count = clicks_count + 1
    WHERE id = p_ad_id
      AND is_active = true
      AND (expires_at IS NULL OR expires_at > now());
  ELSE
    UPDATE public.bookshelf_header_ads
    SET views_count = views_count + 1
    WHERE id = p_ad_id
      AND is_active = true
      AND (expires_at IS NULL OR expires_at > now());
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_bookshelf_header_ad_event(uuid, text) TO anon, authenticated;

ALTER TABLE public.bookshelf_header_ads REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.bookshelf_header_ads;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;
