-- ============================================================================
-- SHA-VERSE: Unique Status View Tracking System Migration
-- Supports:
--   1) Authenticated views uniquely constrained by (promotion_id, viewer_id)
--   2) Logged-out / anonymous device views uniquely constrained by
--      (promotion_id, anonymous_device_id)
--   3) Strict XOR identity CHECK constraint
--   4) Atomic serialized view recording RPC `record_status_view(uuid, uuid)`
--   5) Safe login-transition reconciliation RPC `reconcile_anonymous_status_views(uuid)`
--   6) Read-only `get_my_status_views(uuid)` RPC for hydration without PII leak
-- ============================================================================

-- 1. Upgrade app_promotion_views schema safely while preserving existing rows
DO $$
BEGIN
  IF to_regclass('public.app_promotion_views') IS NOT NULL THEN
    ALTER TABLE public.app_promotion_views
      ALTER COLUMN viewer_id DROP NOT NULL;

    ALTER TABLE public.app_promotion_views
      ADD COLUMN IF NOT EXISTS anonymous_device_id uuid;

    ALTER TABLE public.app_promotion_views
      ADD COLUMN IF NOT EXISTS reconciled_from_device_id uuid;

    ALTER TABLE public.app_promotion_views
      ADD COLUMN IF NOT EXISTS reconciled_device_ids uuid[] NOT NULL DEFAULT '{}'::uuid[];

    -- Backfill array column if upgrading from an earlier schema containing reconciled_from_device_id
    UPDATE public.app_promotion_views
    SET reconciled_device_ids = ARRAY[reconciled_from_device_id]
    WHERE reconciled_from_device_id IS NOT NULL
      AND NOT (reconciled_from_device_id = ANY(reconciled_device_ids));

    -- Ensure no invalid rows violate the XOR identity constraint before adding it
    DELETE FROM public.app_promotion_views
    WHERE (viewer_id IS NULL AND anonymous_device_id IS NULL)
       OR (viewer_id IS NOT NULL AND anonymous_device_id IS NOT NULL);

    ALTER TABLE public.app_promotion_views
      DROP CONSTRAINT IF EXISTS chk_app_promotion_views_single_identity;

    ALTER TABLE public.app_promotion_views
      ADD CONSTRAINT chk_app_promotion_views_single_identity
      CHECK (
        (viewer_id IS NOT NULL AND anonymous_device_id IS NULL)
        OR
        (viewer_id IS NULL AND anonymous_device_id IS NOT NULL)
      );

    -- Ensure unique constraint on (promotion_id, anonymous_device_id)
    ALTER TABLE public.app_promotion_views
      DROP CONSTRAINT IF EXISTS uq_app_promotion_views_promo_device;

    ALTER TABLE public.app_promotion_views
      ADD CONSTRAINT uq_app_promotion_views_promo_device
      UNIQUE (promotion_id, anonymous_device_id);

    -- Ensure unique constraint on (promotion_id, viewer_id) exists
    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conrelid = 'public.app_promotion_views'::regclass
        AND contype = 'u'
        AND pg_get_constraintdef(oid) ILIKE '%promotion_id, viewer_id%'
    ) THEN
      DELETE FROM public.app_promotion_views a
      USING public.app_promotion_views b
      WHERE a.id < b.id
        AND a.promotion_id = b.promotion_id
        AND a.viewer_id IS NOT NULL
        AND a.viewer_id = b.viewer_id;

      ALTER TABLE public.app_promotion_views
        ADD CONSTRAINT uq_app_promotion_views_promo_viewer
        UNIQUE (promotion_id, viewer_id);
    END IF;

    -- Add foreign key to auth.users(id) when supported cleanly
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.app_promotion_views'::regclass
          AND conname = 'fk_app_promotion_views_viewer_id'
      ) THEN
        ALTER TABLE public.app_promotion_views
          ADD CONSTRAINT fk_app_promotion_views_viewer_id
          FOREIGN KEY (viewer_id) REFERENCES auth.users(id) ON DELETE CASCADE;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
END $$;

-- Aggregation and lookup indexes
CREATE INDEX IF NOT EXISTS idx_app_promo_views_promotion
  ON public.app_promotion_views(promotion_id);

CREATE INDEX IF NOT EXISTS idx_app_promo_views_viewer
  ON public.app_promotion_views(viewer_id)
  WHERE viewer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_app_promo_views_device
  ON public.app_promotion_views(anonymous_device_id)
  WHERE anonymous_device_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_app_promo_views_reconciled_device
  ON public.app_promotion_views(promotion_id, reconciled_from_device_id)
  WHERE reconciled_from_device_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_app_promo_views_reconciled_devices_gin
  ON public.app_promotion_views USING gin (reconciled_device_ids);

-- 2. Trigger keeping app_promotions.views_count synchronized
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

-- 3. Atomic view registration RPC for BOTH authenticated users & anonymous devices
CREATE OR REPLACE FUNCTION public.record_status_view(
  p_promotion_id uuid,
  p_anonymous_device_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _nil_uuid constant uuid := '00000000-0000-0000-0000-000000000000'::uuid;
  _promo record;
  _inserted_id uuid;
  _total integer := 0;
  _identity_type text;
  _reconciled_existing boolean := false;
BEGIN
  IF p_promotion_id IS NULL THEN
    RAISE EXCEPTION 'Invalid status ID';
  END IF;

  IF p_anonymous_device_id = _nil_uuid THEN
    RAISE EXCEPTION 'Invalid anonymous device identifier';
  END IF;

  -- Serialize concurrent view registration per status to keep views_count exact
  PERFORM pg_advisory_xact_lock(hashtext('promo_view:' || p_promotion_id::text));

  SELECT id, expires_at, views_count
  INTO _promo
  FROM public.app_promotions
  WHERE id = p_promotion_id;

  IF _promo.id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'counted', false,
      'status_id', p_promotion_id,
      'total_views', 0,
      'error', 'Status not found',
      'message', 'Status not found'
    );
  END IF;

  IF _promo.expires_at <= now() THEN
    RETURN jsonb_build_object(
      'success', false,
      'counted', false,
      'status_id', p_promotion_id,
      'total_views', COALESCE(_promo.views_count, 0),
      'error', 'Status expired',
      'message', 'Status has expired'
    );
  END IF;

  IF _uid IS NOT NULL THEN
    _identity_type := 'authenticated';

    -- If this user already has an anonymous view from the same device, reconcile atomically first
    IF p_anonymous_device_id IS NOT NULL THEN
      IF EXISTS (
        SELECT 1
        FROM public.app_promotion_views
        WHERE promotion_id = p_promotion_id
          AND viewer_id = _uid
      ) THEN
        UPDATE public.app_promotion_views
        SET reconciled_from_device_id = COALESCE(reconciled_from_device_id, p_anonymous_device_id),
            reconciled_device_ids = CASE
              WHEN p_anonymous_device_id = ANY(reconciled_device_ids) THEN reconciled_device_ids
              ELSE array_append(reconciled_device_ids, p_anonymous_device_id)
            END
        WHERE promotion_id = p_promotion_id
          AND viewer_id = _uid;

        DELETE FROM public.app_promotion_views
        WHERE promotion_id = p_promotion_id
          AND anonymous_device_id = p_anonymous_device_id;
      ELSE
        UPDATE public.app_promotion_views
        SET viewer_id = _uid,
            anonymous_device_id = NULL,
            reconciled_from_device_id = COALESCE(reconciled_from_device_id, p_anonymous_device_id),
            reconciled_device_ids = CASE
              WHEN p_anonymous_device_id = ANY(reconciled_device_ids) THEN reconciled_device_ids
              ELSE array_append(reconciled_device_ids, p_anonymous_device_id)
            END
        WHERE promotion_id = p_promotion_id
          AND anonymous_device_id = p_anonymous_device_id
        RETURNING id INTO _inserted_id;

        IF _inserted_id IS NOT NULL THEN
          -- Converted prior anonymous view without adding a duplicate count
          _reconciled_existing := true;
          _inserted_id := NULL;
        END IF;
      END IF;
    END IF;

    IF NOT _reconciled_existing THEN
      INSERT INTO public.app_promotion_views (promotion_id, viewer_id)
      VALUES (p_promotion_id, _uid)
      ON CONFLICT (promotion_id, viewer_id) DO NOTHING
      RETURNING id INTO _inserted_id;
    END IF;
  ELSE
    _identity_type := 'anonymous';

    IF p_anonymous_device_id IS NULL THEN
      RAISE EXCEPTION 'Anonymous device identifier is required';
    END IF;

    -- Prevent double counting if this device already reconciled its view into an account and later logged out
    IF EXISTS (
      SELECT 1
      FROM public.app_promotion_views
      WHERE promotion_id = p_promotion_id
        AND (
          reconciled_from_device_id = p_anonymous_device_id
          OR p_anonymous_device_id = ANY(reconciled_device_ids)
        )
    ) THEN
      _inserted_id := NULL;
    ELSE
      INSERT INTO public.app_promotion_views (promotion_id, anonymous_device_id)
      VALUES (p_promotion_id, p_anonymous_device_id)
      ON CONFLICT (promotion_id, anonymous_device_id) DO NOTHING
      RETURNING id INTO _inserted_id;
    END IF;
  END IF;

  SELECT count(*)::int
  INTO _total
  FROM public.app_promotion_views
  WHERE promotion_id = p_promotion_id;

  UPDATE public.app_promotions
  SET views_count = COALESCE(_total, 0)
  WHERE id = p_promotion_id
    AND views_count IS DISTINCT FROM COALESCE(_total, 0);

  RETURN jsonb_build_object(
    'success', true,
    'counted', (_inserted_id IS NOT NULL),
    'status_id', p_promotion_id,
    'total_views', COALESCE(_total, 0),
    'identity_type', _identity_type,
    'message', CASE
      WHEN _inserted_id IS NOT NULL THEN 'View registered successfully'
      ELSE 'Status already viewed by this identity'
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_status_view(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_status_view(uuid, uuid) TO anon, authenticated;

-- Backward-compatible integer wrapper
CREATE OR REPLACE FUNCTION public.record_app_promotion_view(p_promotion_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _res jsonb;
BEGIN
  _res := public.record_status_view(p_promotion_id, NULL);
  RETURN COALESCE((_res ->> 'total_views')::integer, 0);
END;
$$;

REVOKE ALL ON FUNCTION public.record_app_promotion_view(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_app_promotion_view(uuid) TO authenticated;

-- 4. Safe login transition reconciliation RPC
CREATE OR REPLACE FUNCTION public.reconcile_anonymous_status_views(p_anonymous_device_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _nil_uuid constant uuid := '00000000-0000-0000-0000-000000000000'::uuid;
  _promo_id uuid;
  _reconciled integer := 0;
  _total integer := 0;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_anonymous_device_id IS NULL OR p_anonymous_device_id = _nil_uuid THEN
    RETURN 0;
  END IF;

  FOR _promo_id IN
    SELECT promotion_id
    FROM public.app_promotion_views
    WHERE anonymous_device_id = p_anonymous_device_id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext('promo_view:' || _promo_id::text));

    IF EXISTS (
      SELECT 1
      FROM public.app_promotion_views
      WHERE promotion_id = _promo_id
        AND viewer_id = _uid
    ) THEN
      UPDATE public.app_promotion_views
      SET reconciled_from_device_id = COALESCE(reconciled_from_device_id, p_anonymous_device_id),
          reconciled_device_ids = CASE
            WHEN p_anonymous_device_id = ANY(reconciled_device_ids) THEN reconciled_device_ids
            ELSE array_append(reconciled_device_ids, p_anonymous_device_id)
          END
      WHERE promotion_id = _promo_id
        AND viewer_id = _uid;

      DELETE FROM public.app_promotion_views
      WHERE promotion_id = _promo_id
        AND anonymous_device_id = p_anonymous_device_id;
    ELSE
      UPDATE public.app_promotion_views
      SET viewer_id = _uid,
          anonymous_device_id = NULL,
          reconciled_from_device_id = COALESCE(reconciled_from_device_id, p_anonymous_device_id),
          reconciled_device_ids = CASE
            WHEN p_anonymous_device_id = ANY(reconciled_device_ids) THEN reconciled_device_ids
            ELSE array_append(reconciled_device_ids, p_anonymous_device_id)
          END
      WHERE promotion_id = _promo_id
        AND anonymous_device_id = p_anonymous_device_id;
    END IF;

    SELECT count(*)::int
    INTO _total
    FROM public.app_promotion_views
    WHERE promotion_id = _promo_id;

    UPDATE public.app_promotions
    SET views_count = COALESCE(_total, 0)
    WHERE id = _promo_id
      AND views_count IS DISTINCT FROM COALESCE(_total, 0);

    _reconciled := _reconciled + 1;
  END LOOP;

  RETURN _reconciled;
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_anonymous_status_views(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reconcile_anonymous_status_views(uuid) TO authenticated;

-- 5. Identity-scoped viewed status IDs fetcher (never exposes other users or device IDs)
CREATE OR REPLACE FUNCTION public.get_my_status_views(p_anonymous_device_id uuid DEFAULT NULL)
RETURNS uuid[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _nil_uuid constant uuid := '00000000-0000-0000-0000-000000000000'::uuid;
BEGIN
  IF _uid IS NOT NULL THEN
    RETURN COALESCE(
      ARRAY(
        SELECT promotion_id
        FROM public.app_promotion_views
        WHERE viewer_id = _uid
      ),
      ARRAY[]::uuid[]
    );
  END IF;

  IF p_anonymous_device_id IS NOT NULL AND p_anonymous_device_id <> _nil_uuid THEN
    RETURN COALESCE(
      ARRAY(
        SELECT DISTINCT promotion_id
        FROM public.app_promotion_views
        WHERE anonymous_device_id = p_anonymous_device_id
           OR reconciled_from_device_id = p_anonymous_device_id
           OR p_anonymous_device_id = ANY(reconciled_device_ids)
      ),
      ARRAY[]::uuid[]
    );
  END IF;

  RETURN ARRAY[]::uuid[];
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_status_views(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_status_views(uuid) TO anon, authenticated;

-- 6. Self-contained RLS policies & Realtime publication setup
DO $$
BEGIN
  IF to_regclass('public.app_promotions') IS NOT NULL THEN
    ALTER TABLE public.app_promotions ENABLE ROW LEVEL SECURITY;
    BEGIN
      ALTER TABLE public.app_promotions REPLICA IDENTITY FULL;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    BEGIN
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
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  IF to_regclass('public.app_promotion_views') IS NOT NULL THEN
    ALTER TABLE public.app_promotion_views ENABLE ROW LEVEL SECURITY;
    BEGIN
      ALTER TABLE public.app_promotion_views REPLICA IDENTITY FULL;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    BEGIN
      DROP POLICY IF EXISTS "Users manage own promo views" ON public.app_promotion_views;
      CREATE POLICY "Users manage own promo views"
        ON public.app_promotion_views FOR ALL
        TO authenticated
        USING (auth.uid() = viewer_id)
        WITH CHECK (auth.uid() = viewer_id);

      DROP POLICY IF EXISTS "App owner can view all promo views" ON public.app_promotion_views;
      CREATE POLICY "App owner can view all promo views"
        ON public.app_promotion_views FOR SELECT
        TO authenticated
        USING (
          public.is_admin(auth.uid())
          OR lower(coalesce(auth.jwt() ->> 'email', '')) = 'shashaaiteam@gmail.com'
          OR EXISTS (
            SELECT 1
            FROM public.app_promotions p
            WHERE p.id = promotion_id
              AND p.owner_id = auth.uid()
          )
        );
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.app_promotions; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.app_promotion_views; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
EXCEPTION WHEN OTHERS THEN
  NULL;
END $$;

-- 7. Re-sync existing totals cleanly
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
