-- ============================================================================
-- SHA-VERSE: BOOKSHELF
-- Per-Viewer Seen Tracking for Profile & Channel Icon Statuses
-- Ensures EVERY user account has strictly isolated seen/unseen green rings:
-- viewing a status ONLY marks it seen for auth.uid(), never for other users.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.profile_status_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status_id uuid NOT NULL REFERENCES public.profile_statuses(id) ON DELETE CASCADE,
  viewer_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  viewed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (status_id, viewer_user_id)
);

CREATE INDEX IF NOT EXISTS idx_profile_status_views_viewer
  ON public.profile_status_views (viewer_user_id, viewed_at DESC);

CREATE INDEX IF NOT EXISTS idx_profile_status_views_status
  ON public.profile_status_views (status_id);

ALTER TABLE public.profile_status_views ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can read only their own profile status views" ON public.profile_status_views;
CREATE POLICY "Users can read only their own profile status views"
  ON public.profile_status_views FOR SELECT
  TO authenticated
  USING (auth.uid() = viewer_user_id);

DROP POLICY IF EXISTS "Users can insert only their own profile status views" ON public.profile_status_views;
CREATE POLICY "Users can insert only their own profile status views"
  ON public.profile_status_views FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = viewer_user_id);

-- Atomic RPC: mark a single active status as seen strictly for the caller (auth.uid())
CREATE OR REPLACE FUNCTION public.record_profile_status_view(p_status_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _exists boolean := false;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.profile_statuses ps
    WHERE ps.id = p_status_id
      AND ps.status = 'active'
      AND ps.expires_at > now()
  ) INTO _exists;

  IF NOT _exists THEN
    RETURN jsonb_build_object('success', false, 'status_id', p_status_id, 'reason', 'not_active');
  END IF;

  INSERT INTO public.profile_status_views (status_id, viewer_user_id, viewed_at)
  VALUES (p_status_id, _uid, now())
  ON CONFLICT (status_id, viewer_user_id) DO NOTHING;

  RETURN jsonb_build_object('success', true, 'status_id', p_status_id, 'viewer_user_id', _uid);
END;
$$;

-- RPC: fetch active status IDs seen strictly by the caller (auth.uid())
CREATE OR REPLACE FUNCTION public.get_my_viewed_profile_status_ids()
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(array_agg(v.status_id), ARRAY[]::uuid[])
  FROM public.profile_status_views v
  INNER JOIN public.profile_statuses ps ON ps.id = v.status_id
  WHERE v.viewer_user_id = auth.uid()
    AND ps.status = 'active'
    AND ps.expires_at > now();
$$;

REVOKE ALL ON FUNCTION public.record_profile_status_view(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_profile_status_view(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.get_my_viewed_profile_status_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_viewed_profile_status_ids() TO authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.profile_status_views;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;
