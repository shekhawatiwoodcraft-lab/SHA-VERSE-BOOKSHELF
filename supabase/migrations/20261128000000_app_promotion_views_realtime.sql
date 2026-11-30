-- ============================================================================
-- SHA-VERSE: App Promotion Views Persistence & Real-Time Sync Migration
-- Fixes 0 views displayed to app admin by:
-- 1) Adding atomic SECURITY DEFINER RPC `record_app_promotion_view(uuid)`
-- 2) Syncing `app_promotions.views_count` via AFTER INSERT OR DELETE trigger
-- 3) Allowing app owner to SELECT all `app_promotion_views` & UPDATE `app_promotions`
-- 4) Enabling REPLICA IDENTITY FULL + `supabase_realtime` for `app_promotion_views`
-- 5) Backfilling `views_count` for all existing promotions
-- ============================================================================

-- 1. Ensure RLS policies cover owner reads/updates safely
DO $$
BEGIN
  IF to_regclass('public.app_promotions') IS NOT NULL THEN
    ALTER TABLE public.app_promotions ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "App owner can update app promotions" ON public.app_promotions;
    CREATE POLICY "App owner can update app promotions"
      ON public.app_promotions FOR UPDATE
      TO authenticated
      USING (
        public.is_admin(auth.uid())
        OR lower(coalesce(auth.jwt() ->> 'email', '')) = 'shashaaiteam@gmail.com'
      )
      WITH CHECK (
        public.is_admin(auth.uid())
        OR lower(coalesce(auth.jwt() ->> 'email', '')) = 'shashaaiteam@gmail.com'
      );
  END IF;

  IF to_regclass('public.app_promotion_views') IS NOT NULL THEN
    ALTER TABLE public.app_promotion_views ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "App owner can view all promo views" ON public.app_promotion_views;
    CREATE POLICY "App owner can view all promo views"
      ON public.app_promotion_views FOR SELECT
      TO authenticated
      USING (
        public.is_admin(auth.uid())
        OR lower(coalesce(auth.jwt() ->> 'email', '')) = 'shashaaiteam@gmail.com'
      );
  END IF;
END $$;

-- 2. Trigger to keep app_promotions.views_count synchronized whenever views change
CREATE OR REPLACE FUNCTION public.sync_app_promotion_views_count()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _promo_id uuid;
  _count integer;
BEGIN
  _promo_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.promotion_id ELSE NEW.promotion_id END;
  IF _promo_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT count(*)::int
  INTO _count
  FROM public.app_promotion_views
  WHERE promotion_id = _promo_id;

  UPDATE public.app_promotions
  SET views_count = COALESCE(_count, 0)
  WHERE id = _promo_id
    AND views_count IS DISTINCT FROM COALESCE(_count, 0);

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_app_promotion_views_count ON public.app_promotion_views;
CREATE TRIGGER trg_sync_app_promotion_views_count
  AFTER INSERT OR DELETE ON public.app_promotion_views
  FOR EACH ROW EXECUTE FUNCTION public.sync_app_promotion_views_count();

-- 3. Idempotent RPC for recording a unique promotion view and returning updated count
CREATE OR REPLACE FUNCTION public.record_app_promotion_view(p_promotion_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _count integer := 0;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.app_promotions WHERE id = p_promotion_id) THEN
    RETURN 0;
  END IF;

  INSERT INTO public.app_promotion_views (promotion_id, viewer_id)
  VALUES (p_promotion_id, _uid)
  ON CONFLICT (promotion_id, viewer_id) DO NOTHING;

  SELECT count(*)::int
  INTO _count
  FROM public.app_promotion_views
  WHERE promotion_id = p_promotion_id;

  UPDATE public.app_promotions
  SET views_count = COALESCE(_count, 0)
  WHERE id = p_promotion_id
    AND views_count IS DISTINCT FROM COALESCE(_count, 0);

  RETURN COALESCE(_count, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.record_app_promotion_view(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_app_promotion_view(uuid) TO authenticated;

-- 4. Enable Realtime payloads for app_promotions and app_promotion_views
ALTER TABLE public.app_promotions REPLICA IDENTITY FULL;
ALTER TABLE public.app_promotion_views REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.app_promotions; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.app_promotion_views; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END $$;

-- 5. Backfill existing views_count from app_promotion_views
UPDATE public.app_promotions p
SET views_count = COALESCE((
  SELECT count(*)::int
  FROM public.app_promotion_views v
  WHERE v.promotion_id = p.id
), 0)
WHERE p.views_count IS DISTINCT FROM COALESCE((
  SELECT count(*)::int
  FROM public.app_promotion_views v
  WHERE v.promotion_id = p.id
), 0);
