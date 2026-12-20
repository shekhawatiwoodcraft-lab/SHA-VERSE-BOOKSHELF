-- ============================================================================
-- SHA-VERSE: BOOKSHELF
-- Production Master Upgrade:
-- 1. Blue Tick ₹750/month (6h = 21,600s/day IST) & Golden Tick ₹950/month (12h = 43,200s/day IST)
-- 2. Strict Official App Admin ONLY authority on public.app_promotions (App Logo Status)
-- 3. Cumulative IST (Asia/Kolkata) daily status usage tracking (public.verification_daily_usage)
-- 4. Own Profile Icon & Channel Profile Icon status system (public.profile_statuses)
-- 5. Content reporting & Admin moderation (public.profile_status_reports)
-- 6. Atomic server-authoritative RPCs (FOR UPDATE, never device clock) + Realtime sync
-- ============================================================================

-- 1. Authoritative Official App Admin helper (ONLY shashaaiteam@gmail.com)
CREATE OR REPLACE FUNCTION public.is_official_app_admin(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE u.id = _user_id
      AND lower(coalesce(u.email, '')) = 'shashaaiteam@gmail.com'
  );
$$;

REVOKE ALL ON FUNCTION public.is_official_app_admin(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_official_app_admin(uuid) TO authenticated, anon, service_role;

-- 2. Update verification_plans table schema & revert to production pricing (₹750 / ₹950)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'verification_plans'
  ) THEN
    ALTER TABLE public.verification_plans
      ADD COLUMN IF NOT EXISTS daily_status_hours integer NOT NULL DEFAULT 6,
      ADD COLUMN IF NOT EXISTS daily_status_seconds integer NOT NULL DEFAULT 21600,
      ADD COLUMN IF NOT EXISTS app_logo_access_allowed boolean NOT NULL DEFAULT false;

    ALTER TABLE public.verification_plans
      DROP CONSTRAINT IF EXISTS verification_plans_promo_quota_per_cycle_check;

    ALTER TABLE public.verification_plans
      ADD CONSTRAINT verification_plans_promo_quota_per_cycle_check
      CHECK (promo_quota_per_cycle >= 0);

    INSERT INTO public.verification_plans (
      slug, name, badge_type, price_inr, currency, billing_cycle_months,
      promo_hours_limit, promo_quota_per_cycle,
      daily_status_hours, daily_status_seconds, app_logo_access_allowed,
      features, is_active
    )
    VALUES
      (
        'blue',
        'Blue Verified Tick',
        'blue',
        750,
        'INR',
        1,
        6,
        0,
        6,
        21600,
        false,
        '["Official Blue Verified Tick beside eligible channel name","Own Profile Icon & Channel Profile Icon Status","Up to 6 hours cumulative status display per day (IST)","Publish, update, or replace your own status within daily quota","App Logo Status remains exclusively Official App Admin controlled"]'::jsonb,
        true
      ),
      (
        'gold',
        'Golden Verified Tick',
        'gold',
        950,
        'INR',
        1,
        12,
        0,
        12,
        43200,
        false,
        '["Official Golden Verified Tick beside eligible channel name","Own Profile Icon & Channel Profile Icon Status","Up to 12 hours cumulative status display per day (IST)","Publish, update, or replace your own status within daily quota","App Logo Status remains exclusively Official App Admin controlled"]'::jsonb,
        true
      )
    ON CONFLICT (slug) DO UPDATE SET
      name = EXCLUDED.name,
      badge_type = EXCLUDED.badge_type,
      price_inr = EXCLUDED.price_inr,
      currency = EXCLUDED.currency,
      billing_cycle_months = 1,
      promo_hours_limit = EXCLUDED.promo_hours_limit,
      promo_quota_per_cycle = 0,
      daily_status_hours = EXCLUDED.daily_status_hours,
      daily_status_seconds = EXCLUDED.daily_status_seconds,
      app_logo_access_allowed = false,
      features = EXCLUDED.features,
      is_active = true,
      updated_at = now();
  END IF;
END $$;

-- 3. CRITICAL SECURITY LOCKDOWN: ONLY Official App Admin may write to public.app_promotions
--    NO paid subscriber (Blue/Gold) and NO ordinary delegated admin can ever write App Logo Status!
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'app_promotions'
  ) THEN
    ALTER TABLE public.app_promotions ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "Anyone can view active app promotions" ON public.app_promotions;
    CREATE POLICY "Anyone can view active app promotions"
      ON public.app_promotions FOR SELECT
      USING (true);

    DROP POLICY IF EXISTS "App owner can insert app promotions" ON public.app_promotions;
    DROP POLICY IF EXISTS "Only official app admin can insert app promotions" ON public.app_promotions;
    CREATE POLICY "Only official app admin can insert app promotions"
      ON public.app_promotions FOR INSERT
      TO authenticated
      WITH CHECK (
        public.is_official_app_admin(auth.uid())
      );

    DROP POLICY IF EXISTS "App owner can update app promotions" ON public.app_promotions;
    DROP POLICY IF EXISTS "Only official app admin can update app promotions" ON public.app_promotions;
    CREATE POLICY "Only official app admin can update app promotions"
      ON public.app_promotions FOR UPDATE
      TO authenticated
      USING (public.is_official_app_admin(auth.uid()))
      WITH CHECK (public.is_official_app_admin(auth.uid()));

    DROP POLICY IF EXISTS "App owner can delete app promotions" ON public.app_promotions;
    DROP POLICY IF EXISTS "Only official app admin can delete app promotions" ON public.app_promotions;
    CREATE POLICY "Only official app admin can delete app promotions"
      ON public.app_promotions FOR DELETE
      TO authenticated
      USING (public.is_official_app_admin(auth.uid()));
  END IF;
END $$;

-- 4. Lock down legacy paid-user App Logo promotion RPCs so they can NEVER insert into app_promotions
--    Drop first because older migrations returned table row types instead of jsonb (PostgreSQL 42P13)
DROP FUNCTION IF EXISTS public.submit_verification_promotion_v2(text, text, text, text, text);
CREATE FUNCTION public.submit_verification_promotion_v2(
  p_title text,
  p_text_content text,
  p_background_color text DEFAULT 'linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)',
  p_media_url text DEFAULT '',
  p_link_url text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_official_app_admin(auth.uid()) THEN
    RAISE EXCEPTION 'App Logo Status is exclusively controlled by the official App Admin. Paid subscribers manage status only on their own Profile Icon and Channel Profile Icon.';
  END IF;
  RAISE EXCEPTION 'Use the Official App Admin App Logo Status creator to publish directly to the App Logo.';
END;
$$;

DROP FUNCTION IF EXISTS public.submit_logo_status_request(text, text, text, text, text);
CREATE FUNCTION public.submit_logo_status_request(
  p_title text,
  p_text_content text,
  p_background_color text DEFAULT 'linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)',
  p_media_url text DEFAULT '',
  p_link_url text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_official_app_admin(auth.uid()) THEN
    RAISE EXCEPTION 'App Logo Status is exclusively controlled by the official App Admin.';
  END IF;
  RAISE EXCEPTION 'Use the Official App Admin App Logo Status creator to publish directly to the App Logo.';
END;
$$;

DROP FUNCTION IF EXISTS public.admin_review_logo_status_request(uuid, text, text);
CREATE FUNCTION public.admin_review_logo_status_request(
  p_request_id uuid,
  p_decision text,
  p_rejection_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_official_app_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Only the official App Admin can modify App Logo Status requests.';
  END IF;
  RAISE EXCEPTION 'Subscriber App Logo promotion review is disabled. App Logo Status is exclusively controlled by the official App Admin.';
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_manage_verification_promotion(
  p_promotion_id uuid,
  p_action text,
  p_reason text DEFAULT NULL,
  p_new_position integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _promo record;
BEGIN
  IF _uid IS NULL OR NOT public.is_official_app_admin(_uid) THEN
    RAISE EXCEPTION 'Only the official App Admin can modify App Logo Status promotions.';
  END IF;

  SELECT * INTO _promo FROM public.verification_promotions WHERE id = p_promotion_id FOR UPDATE;
  IF _promo.id IS NULL THEN
    RAISE EXCEPTION 'Promotion record not found.';
  END IF;

  IF lower(coalesce(p_action, '')) = 'cancel' OR lower(coalesce(p_action, '')) = 'reject' THEN
    IF _promo.app_promotion_id IS NOT NULL THEN
      DELETE FROM public.app_promotions WHERE id = _promo.app_promotion_id;
    END IF;
    UPDATE public.verification_promotions
      SET status = CASE WHEN lower(p_action) = 'reject' THEN 'rejected' ELSE 'cancelled' END,
          rejection_reason = CASE WHEN lower(p_action) = 'reject' THEN p_reason ELSE rejection_reason END,
          cancellation_reason = CASE WHEN lower(p_action) = 'cancel' THEN p_reason ELSE cancellation_reason END,
          updated_at = now()
      WHERE id = p_promotion_id;
    RETURN jsonb_build_object('success', true, 'status', lower(p_action));
  END IF;

  RAISE EXCEPTION 'Subscriber App Logo promotion scheduling is disabled. App Logo Status is exclusively controlled by the official App Admin.';
END;
$$;

-- 5. Daily IST cumulative status allowance ledger
CREATE TABLE IF NOT EXISTS public.verification_daily_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  subscription_id uuid NULL,
  usage_date_ist date NOT NULL,
  plan_slug text NOT NULL CHECK (plan_slug IN ('blue', 'gold', 'admin')),
  allowance_seconds integer NOT NULL CHECK (allowance_seconds >= 0),
  used_seconds integer NOT NULL DEFAULT 0 CHECK (used_seconds >= 0),
  active_started_at timestamptz NULL,
  active_status_id uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Unique per (user, subscription, IST calendar date) — coalescing NULL subscription_id for official admin
CREATE UNIQUE INDEX IF NOT EXISTS idx_verif_daily_usage_unique_sub_day
  ON public.verification_daily_usage (user_id, coalesce(subscription_id, '00000000-0000-0000-0000-000000000000'::uuid), usage_date_ist);

CREATE INDEX IF NOT EXISTS idx_verif_daily_usage_user_date
  ON public.verification_daily_usage (user_id, usage_date_ist DESC);

ALTER TABLE public.verification_daily_usage ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own daily status usage" ON public.verification_daily_usage;
CREATE POLICY "Users can view own daily status usage"
  ON public.verification_daily_usage FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin(auth.uid()));

-- NO direct INSERT/UPDATE/DELETE policies for authenticated/anon — RPC/service_role only!

-- 6. User Profile Icon & Channel Profile Icon statuses (synchronized per owner/channel)
CREATE TABLE IF NOT EXISTS public.profile_statuses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel_id uuid NULL REFERENCES public.channels(id) ON DELETE CASCADE,
  subscription_id uuid NULL,
  usage_date_ist date NOT NULL,
  plan_slug text NOT NULL CHECK (plan_slug IN ('blue', 'gold', 'admin')),
  media_type text NOT NULL CHECK (media_type IN ('image', 'video', 'text')),
  media_url text NULL,
  text_content text NULL,
  background_color text NOT NULL DEFAULT 'linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)',
  caption text NULL,
  link_url text NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'removed', 'moderated')),
  started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  stopped_at timestamptz NULL,
  moderation_reason text NULL,
  moderated_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profile_statuses_active_lookup
  ON public.profile_statuses (user_id, channel_id, status, expires_at DESC);

CREATE INDEX IF NOT EXISTS idx_profile_statuses_status_expires
  ON public.profile_statuses (status, expires_at);

ALTER TABLE public.profile_statuses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can view active non-expired profile statuses" ON public.profile_statuses;
CREATE POLICY "Public can view active non-expired profile statuses"
  ON public.profile_statuses FOR SELECT
  USING (
    (status = 'active' AND expires_at > now())
    OR auth.uid() = user_id
    OR public.is_admin(auth.uid())
  );

-- NO direct INSERT/UPDATE/DELETE policies for authenticated/anon — RPC/service_role only!

-- 7. Content reporting table for moderation
CREATE TABLE IF NOT EXISTS public.profile_status_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status_id uuid NOT NULL REFERENCES public.profile_statuses(id) ON DELETE CASCADE,
  reporter_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reason text NOT NULL,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'reviewed', 'dismissed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (status_id, reporter_user_id)
);

ALTER TABLE public.profile_status_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins view status reports" ON public.profile_status_reports;
CREATE POLICY "Admins view status reports"
  ON public.profile_status_reports FOR SELECT
  TO authenticated
  USING (public.is_admin(auth.uid()) OR auth.uid() = reporter_user_id);

-- 8. Helper: Next midnight IST (Asia/Kolkata) as timestamptz
CREATE OR REPLACE FUNCTION public.next_ist_midnight_utc(_ref timestamptz DEFAULT now())
RETURNS timestamptz
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT (((_ref AT TIME ZONE 'Asia/Kolkata')::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata');
$$;

-- 9. Helper: Close & accrue an open daily usage interval safely
CREATE OR REPLACE FUNCTION public.reconcile_user_daily_status(p_user_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _now timestamptz := now();
  _today_ist date := (_now AT TIME ZONE 'Asia/Kolkata')::date;
  _rec record;
  _day_end_utc timestamptz;
  _sub_exp timestamptz;
  _effective_end timestamptz;
  _elapsed integer;
  _new_used integer;
  _closed_count integer := 0;
  _expired_subs integer := 0;
BEGIN
  -- A) Expire elapsed paid subscriptions & remove paid ticks (never touch official/admin permanent gold)
  FOR _rec IN
    SELECT s.id, s.user_id, s.channel_id
    FROM public.verification_subscriptions s
    WHERE s.status = 'active'
      AND s.expires_at <= _now
      AND (p_user_id IS NULL OR s.user_id = p_user_id)
    FOR UPDATE
  LOOP
    UPDATE public.verification_subscriptions
      SET status = 'expired', updated_at = _now
      WHERE id = _rec.id;

    UPDATE public.channels c
      SET verification_tier = CASE WHEN c.verification_is_admin OR public.is_official_app_admin(c.user_id) THEN 'gold' ELSE 'none' END,
          verification_started_at = CASE WHEN c.verification_is_admin OR public.is_official_app_admin(c.user_id) THEN c.verification_started_at ELSE NULL END,
          verification_expires_at = CASE WHEN c.verification_is_admin OR public.is_official_app_admin(c.user_id) THEN NULL ELSE NULL END
      WHERE c.user_id = _rec.user_id
        AND NOT coalesce(c.verification_is_admin, false)
        AND NOT public.is_official_app_admin(c.user_id);

    UPDATE public.profiles p
      SET verification_tier = CASE WHEN p.verification_is_admin OR public.is_official_app_admin(p.id) THEN 'gold' ELSE 'none' END,
          verification_started_at = CASE WHEN p.verification_is_admin OR public.is_official_app_admin(p.id) THEN p.verification_started_at ELSE NULL END,
          verification_expires_at = CASE WHEN p.verification_is_admin OR public.is_official_app_admin(p.id) THEN NULL ELSE NULL END
      WHERE p.id = _rec.user_id
        AND NOT coalesce(p.verification_is_admin, false)
        AND NOT public.is_official_app_admin(p.id);

    _expired_subs := _expired_subs + 1;
  END LOOP;

  -- B) Close active daily usage sessions whose status expired, crossed midnight IST, or sub expired
  FOR _rec IN
    SELECT u.*, s.expires_at AS sub_expires_at, s.status AS sub_status
    FROM public.verification_daily_usage u
    LEFT JOIN public.verification_subscriptions s ON s.id = u.subscription_id
    WHERE u.active_started_at IS NOT NULL
      AND (p_user_id IS NULL OR u.user_id = p_user_id)
    FOR UPDATE OF u
  LOOP
    _day_end_utc := ((_rec.usage_date_ist + 1)::timestamp AT TIME ZONE 'Asia/Kolkata');
    _sub_exp := CASE
      WHEN _rec.plan_slug = 'admin' THEN NULL
      ELSE _rec.sub_expires_at
    END;

    _effective_end := _now;
    IF _effective_end > _day_end_utc THEN
      _effective_end := _day_end_utc;
    END IF;
    IF _sub_exp IS NOT NULL AND _effective_end > _sub_exp THEN
      _effective_end := _sub_exp;
    END IF;

    _elapsed := GREATEST(0, floor(extract(epoch FROM (_effective_end - _rec.active_started_at)))::integer);
    _new_used := LEAST(_rec.allowance_seconds, _rec.used_seconds + _elapsed);

    IF _rec.usage_date_ist < _today_ist
       OR _new_used >= _rec.allowance_seconds
       OR (_rec.plan_slug <> 'admin' AND (_rec.sub_status IS DISTINCT FROM 'active' OR (_sub_exp IS NOT NULL AND _sub_exp <= _now)))
    THEN
      UPDATE public.verification_daily_usage
        SET used_seconds = _new_used,
            active_started_at = NULL,
            active_status_id = NULL,
            updated_at = _now
        WHERE id = _rec.id;

      IF _rec.active_status_id IS NOT NULL THEN
        UPDATE public.profile_statuses
          SET status = 'expired',
              stopped_at = coalesce(stopped_at, _effective_end),
              updated_at = _now
          WHERE id = _rec.active_status_id
            AND status = 'active';
      END IF;
      _closed_count := _closed_count + 1;
    END IF;
  END LOOP;

  -- C) Safety net: expire any stray active profile_statuses rows past expires_at
  UPDATE public.profile_statuses
    SET status = 'expired',
        stopped_at = coalesce(stopped_at, expires_at),
        updated_at = _now
    WHERE status = 'active'
      AND expires_at <= _now
      AND (p_user_id IS NULL OR user_id = p_user_id);

  RETURN jsonb_build_object(
    'closed_sessions', _closed_count,
    'expired_subscriptions', _expired_subs,
    'reconciled_at', _now
  );
END;
$$;

-- 10. Atomic RPC: Publish or replace own Profile Icon + Channel Profile Icon status
--     CRITICAL: Replacing an active status accumulates elapsed seconds and NEVER resets daily quota!
CREATE OR REPLACE FUNCTION public.publish_profile_status(
  p_media_type text,
  p_media_url text DEFAULT NULL,
  p_text_content text DEFAULT NULL,
  p_background_color text DEFAULT 'linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)',
  p_caption text DEFAULT NULL,
  p_link_url text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _now timestamptz := now();
  _today_ist date := (_now AT TIME ZONE 'Asia/Kolkata')::date;
  _next_midnight timestamptz := public.next_ist_midnight_utc(_now);
  _is_official boolean;
  _sub record;
  _channel_id uuid;
  _plan_slug text;
  _allowance integer;
  _usage record;
  _elapsed integer := 0;
  _used_now integer := 0;
  _remaining integer := 0;
  _expires_at timestamptz;
  _new_status public.profile_statuses;
  _media_type text := lower(trim(coalesce(p_media_type, 'text')));
  _link_url text := nullif(trim(coalesce(p_link_url, '')), '');
  _media_url text := nullif(trim(coalesce(p_media_url, '')), '');
  _text_content text := nullif(trim(coalesce(p_text_content, '')), '');
  _caption text := nullif(trim(coalesce(p_caption, '')), '');
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF _media_type NOT IN ('image', 'video', 'text') THEN
    RAISE EXCEPTION 'Status type must be image, video, or text.';
  END IF;

  IF _media_type = 'text' AND char_length(coalesce(_text_content, '')) < 2 THEN
    RAISE EXCEPTION 'Text status must be at least 2 characters.';
  END IF;

  IF _media_type IN ('image', 'video') AND (_media_url IS NULL OR _media_url !~* '^https?://') THEN
    RAISE EXCEPTION 'Valid http(s) media URL is required.';
  END IF;

  IF _link_url IS NOT NULL AND _link_url !~* '^https?://' THEN
    RAISE EXCEPTION 'Optional link URL must start with http:// or https://.';
  END IF;

  -- Reconcile existing usage & expiries first
  PERFORM public.reconcile_user_daily_status(_uid);

  _is_official := public.is_official_app_admin(_uid);

  SELECT c.id INTO _channel_id
  FROM public.channels c
  WHERE c.user_id = _uid
  ORDER BY c.created_at ASC
  LIMIT 1;

  IF _is_official THEN
    _plan_slug := 'admin';
    _allowance := 43200; -- 12h/day IST for Official App Admin profile/channel icon too
    _sub := NULL;
  ELSE
    SELECT * INTO _sub
    FROM public.verification_subscriptions s
    WHERE s.user_id = _uid
      AND s.status = 'active'
      AND s.expires_at > _now
    ORDER BY s.expires_at DESC
    LIMIT 1
    FOR UPDATE;

    IF _sub.id IS NULL THEN
      RAISE EXCEPTION 'An active Blue Tick (₹750/mo) or Golden Tick (₹950/mo) subscription is required to publish Profile & Channel Status.';
    END IF;

    _plan_slug := _sub.plan_slug;
    _allowance := CASE WHEN _sub.plan_slug = 'gold' THEN 43200 ELSE 21600 END;
    IF _sub.channel_id IS NOT NULL THEN
      _channel_id := _sub.channel_id;
    END IF;
  END IF;

  -- Ensure today's IST usage row exists and lock it FOR UPDATE
  INSERT INTO public.verification_daily_usage (
    user_id, subscription_id, usage_date_ist, plan_slug, allowance_seconds, used_seconds
  )
  VALUES (
    _uid,
    CASE WHEN _is_official THEN NULL ELSE _sub.id END,
    _today_ist,
    _plan_slug,
    _allowance,
    0
  )
  ON CONFLICT (user_id, coalesce(subscription_id, '00000000-0000-0000-0000-000000000000'::uuid), usage_date_ist)
  DO NOTHING;

  SELECT * INTO _usage
  FROM public.verification_daily_usage u
  WHERE u.user_id = _uid
    AND coalesce(u.subscription_id, '00000000-0000-0000-0000-000000000000'::uuid)
        = coalesce(CASE WHEN _is_official THEN NULL ELSE _sub.id END, '00000000-0000-0000-0000-000000000000'::uuid)
    AND u.usage_date_ist = _today_ist
  FOR UPDATE;

  -- If replacing an active status, close it and ACCUMULATE elapsed seconds (NEVER reset!)
  IF _usage.active_started_at IS NOT NULL THEN
    _elapsed := GREATEST(0, floor(extract(epoch FROM (_now - _usage.active_started_at)))::integer);
    _used_now := LEAST(_usage.allowance_seconds, _usage.used_seconds + _elapsed);

    IF _usage.active_status_id IS NOT NULL THEN
      UPDATE public.profile_statuses
        SET status = 'removed',
            stopped_at = _now,
            updated_at = _now
        WHERE id = _usage.active_status_id
          AND status = 'active';
    END IF;
  ELSE
    _used_now := LEAST(_usage.allowance_seconds, _usage.used_seconds);
  END IF;

  -- Close any other stray active statuses belonging to this user
  UPDATE public.profile_statuses
    SET status = 'removed',
        stopped_at = _now,
        updated_at = _now
    WHERE user_id = _uid
      AND status = 'active';

  _remaining := GREATEST(0, _usage.allowance_seconds - _used_now);
  IF _remaining <= 0 THEN
    UPDATE public.verification_daily_usage
      SET used_seconds = _used_now,
          active_started_at = NULL,
          active_status_id = NULL,
          updated_at = _now
      WHERE id = _usage.id;
    RAISE EXCEPTION 'Daily status allowance exhausted for today (IST). Your tick remains active and your status quota resets at midnight IST.';
  END IF;

  _expires_at := LEAST(_now + make_interval(secs => _remaining), _next_midnight);
  IF NOT _is_official AND _sub.expires_at < _expires_at THEN
    _expires_at := _sub.expires_at;
  END IF;

  INSERT INTO public.profile_statuses (
    user_id, channel_id, subscription_id, usage_date_ist, plan_slug,
    media_type, media_url, text_content, background_color, caption, link_url,
    status, started_at, expires_at
  )
  VALUES (
    _uid, _channel_id, CASE WHEN _is_official THEN NULL ELSE _sub.id END, _today_ist, _plan_slug,
    _media_type, _media_url, _text_content,
    coalesce(nullif(trim(p_background_color), ''), 'linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)'),
    _caption, _link_url,
    'active', _now, _expires_at
  )
  RETURNING * INTO _new_status;

  UPDATE public.verification_daily_usage
    SET used_seconds = _used_now,
        active_started_at = _now,
        active_status_id = _new_status.id,
        updated_at = _now
    WHERE id = _usage.id;

  RETURN jsonb_build_object(
    'status', to_jsonb(_new_status),
    'used_seconds', _used_now,
    'remaining_seconds', _remaining,
    'allowance_seconds', _usage.allowance_seconds,
    'usage_date_ist', _today_ist,
    'next_reset_at', _next_midnight,
    'server_time', _now
  );
END;
$$;

-- 11. Atomic RPC: Remove own active status (preserves consumed daily seconds!)
CREATE OR REPLACE FUNCTION public.remove_own_profile_status(p_status_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _now timestamptz := now();
  _st public.profile_statuses;
  _usage record;
  _elapsed integer := 0;
  _new_used integer := 0;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO _st FROM public.profile_statuses WHERE id = p_status_id FOR UPDATE;
  IF _st.id IS NULL THEN
    RAISE EXCEPTION 'Status not found.';
  END IF;
  IF _st.user_id <> _uid THEN
    RAISE EXCEPTION 'You can only remove your own status.';
  END IF;

  IF _st.status = 'active' THEN
    UPDATE public.profile_statuses
      SET status = 'removed',
          stopped_at = _now,
          updated_at = _now
      WHERE id = _st.id;

    SELECT * INTO _usage
    FROM public.verification_daily_usage u
    WHERE u.active_status_id = _st.id
    FOR UPDATE;

    IF _usage.id IS NOT NULL AND _usage.active_started_at IS NOT NULL THEN
      _elapsed := GREATEST(0, floor(extract(epoch FROM (LEAST(_now, _st.expires_at) - _usage.active_started_at)))::integer);
      _new_used := LEAST(_usage.allowance_seconds, _usage.used_seconds + _elapsed);
      UPDATE public.verification_daily_usage
        SET used_seconds = _new_used,
            active_started_at = NULL,
            active_status_id = NULL,
            updated_at = _now
        WHERE id = _usage.id;
    END IF;
  END IF;

  RETURN jsonb_build_object('success', true, 'removed_id', p_status_id, 'server_time', _now);
END;
$$;

-- 12. RPC: Get current user's authoritative IST daily usage summary + active status
CREATE OR REPLACE FUNCTION public.get_my_daily_status_summary()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _now timestamptz := now();
  _today_ist date := (_now AT TIME ZONE 'Asia/Kolkata')::date;
  _next_midnight timestamptz := public.next_ist_midnight_utc(_now);
  _is_official boolean;
  _sub record;
  _usage record;
  _active_status jsonb;
  _allowance integer := 0;
  _used integer := 0;
  _elapsed integer := 0;
  _eligible boolean := false;
  _plan_slug text := 'none';
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  PERFORM public.reconcile_user_daily_status(_uid);
  _is_official := public.is_official_app_admin(_uid);

  IF _is_official THEN
    _eligible := true;
    _plan_slug := 'admin';
    _allowance := 43200;
  ELSE
    SELECT * INTO _sub
    FROM public.verification_subscriptions s
    WHERE s.user_id = _uid
      AND s.status = 'active'
      AND s.expires_at > _now
    ORDER BY s.expires_at DESC
    LIMIT 1;
    IF _sub.id IS NOT NULL THEN
      _eligible := true;
      _plan_slug := _sub.plan_slug;
      _allowance := CASE WHEN _sub.plan_slug = 'gold' THEN 43200 ELSE 21600 END;
    END IF;
  END IF;

  SELECT * INTO _usage
  FROM public.verification_daily_usage u
  WHERE u.user_id = _uid
    AND u.usage_date_ist = _today_ist
    AND (
      (_is_official AND u.subscription_id IS NULL)
      OR (NOT _is_official AND _sub.id IS NOT NULL AND u.subscription_id = _sub.id)
    )
  LIMIT 1;

  IF _usage.id IS NOT NULL THEN
    _used := _usage.used_seconds;
    IF _usage.active_started_at IS NOT NULL THEN
      _elapsed := GREATEST(0, floor(extract(epoch FROM (_now - _usage.active_started_at)))::integer);
      _used := LEAST(_allowance, _used + _elapsed);
    END IF;
  END IF;

  SELECT to_jsonb(ps.*) INTO _active_status
  FROM public.profile_statuses ps
  WHERE ps.user_id = _uid
    AND ps.status = 'active'
    AND ps.expires_at > _now
  ORDER BY ps.started_at DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'eligible', _eligible,
    'is_official_app_admin', _is_official,
    'plan_slug', _plan_slug,
    'usage_date_ist', _today_ist,
    'allowance_seconds', _allowance,
    'used_seconds', _used,
    'remaining_seconds', GREATEST(0, _allowance - _used),
    'is_running', (_active_status IS NOT NULL),
    'next_reset_at', _next_midnight,
    'active_status', _active_status,
    'server_time', _now
  );
END;
$$;

-- 13. Public directory of active Profile & Channel statuses for ring rendering
CREATE OR REPLACE FUNCTION public.get_active_profile_statuses_directory()
RETURNS TABLE (
  id uuid,
  user_id uuid,
  channel_id uuid,
  plan_slug text,
  media_type text,
  media_url text,
  text_content text,
  background_color text,
  caption text,
  link_url text,
  started_at timestamptz,
  expires_at timestamptz,
  channel_name text,
  channel_avatar_url text,
  user_display_name text,
  user_avatar_url text,
  verification_tier text,
  is_permanent_admin boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    ps.id,
    ps.user_id,
    ps.channel_id,
    ps.plan_slug,
    ps.media_type,
    ps.media_url,
    ps.text_content,
    ps.background_color,
    ps.caption,
    ps.link_url,
    ps.started_at,
    ps.expires_at,
    c.name AS channel_name,
    c.avatar_url AS channel_avatar_url,
    p.display_name AS user_display_name,
    p.avatar_url AS user_avatar_url,
    CASE
      WHEN public.is_official_app_admin(ps.user_id) OR coalesce(c.verification_is_admin, false) THEN 'gold'
      WHEN ps.plan_slug IN ('blue', 'gold') THEN ps.plan_slug
      ELSE 'none'
    END AS verification_tier,
    (public.is_official_app_admin(ps.user_id) OR coalesce(c.verification_is_admin, false)) AS is_permanent_admin
  FROM public.profile_statuses ps
  LEFT JOIN public.channels c ON c.id = ps.channel_id
  LEFT JOIN public.profiles p ON p.id = ps.user_id
  WHERE ps.status = 'active'
    AND ps.expires_at > now()
  ORDER BY ps.started_at DESC;
$$;

REVOKE ALL ON FUNCTION public.get_active_profile_statuses_directory() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_active_profile_statuses_directory() TO anon, authenticated, service_role;

-- 14. Report abuse / copyright infringement on a user/channel status
CREATE OR REPLACE FUNCTION public.report_profile_status(p_status_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _reason text := trim(coalesce(p_reason, ''));
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF char_length(_reason) < 5 OR char_length(_reason) > 400 THEN
    RAISE EXCEPTION 'Please provide a report reason between 5 and 400 characters.';
  END IF;

  INSERT INTO public.profile_status_reports (status_id, reporter_user_id, reason)
  VALUES (p_status_id, _uid, _reason)
  ON CONFLICT (status_id, reporter_user_id) DO UPDATE SET reason = EXCLUDED.reason, state = 'open';

  RETURN jsonb_build_object('success', true);
END;
$$;

-- 15. Admin moderation RPC (remove violating user status + audit log + notification)
CREATE OR REPLACE FUNCTION public.admin_moderate_profile_status(p_status_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _now timestamptz := now();
  _reason text := trim(coalesce(p_reason, ''));
  _st public.profile_statuses;
  _usage record;
  _elapsed integer := 0;
  _new_used integer := 0;
BEGIN
  IF _uid IS NULL OR NOT public.is_admin(_uid) THEN
    RAISE EXCEPTION 'Admin authorization required.';
  END IF;
  IF char_length(_reason) < 5 THEN
    RAISE EXCEPTION 'A moderation reason (at least 5 characters) is required.';
  END IF;

  SELECT * INTO _st FROM public.profile_statuses WHERE id = p_status_id FOR UPDATE;
  IF _st.id IS NULL THEN
    RAISE EXCEPTION 'Status not found.';
  END IF;

  UPDATE public.profile_statuses
    SET status = 'moderated',
        stopped_at = coalesce(stopped_at, _now),
        moderation_reason = _reason,
        moderated_by = _uid,
        updated_at = _now
    WHERE id = p_status_id;

  SELECT * INTO _usage
  FROM public.verification_daily_usage u
  WHERE u.active_status_id = _st.id
  FOR UPDATE;

  IF _usage.id IS NOT NULL AND _usage.active_started_at IS NOT NULL THEN
    _elapsed := GREATEST(0, floor(extract(epoch FROM (_now - _usage.active_started_at)))::integer);
    _new_used := LEAST(_usage.allowance_seconds, _usage.used_seconds + _elapsed);
    UPDATE public.verification_daily_usage
      SET used_seconds = _new_used,
          active_started_at = NULL,
          active_status_id = NULL,
          updated_at = _now
      WHERE id = _usage.id;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'verification_audit_logs'
  ) THEN
    INSERT INTO public.verification_audit_logs (
      actor_id, target_user_id, entity_type, entity_id, action, reason, metadata
    )
    VALUES (
      _uid,
      _st.user_id,
      'profile_status',
      p_status_id::text,
      'STATUS_MODERATED',
      _reason,
      jsonb_build_object('reason', _reason, 'owner_user_id', _st.user_id)
    );
  END IF;

  RETURN jsonb_build_object('success', true, 'moderated_id', p_status_id);
END;
$$;

-- 16. Update lifecycle tick to reconcile daily IST quotas & statuses alongside subscriptions
CREATE OR REPLACE FUNCTION public.process_verification_lifecycle_ticks()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _reconcile jsonb;
BEGIN
  _reconcile := public.reconcile_user_daily_status(NULL);
  RETURN _reconcile;
END;
$$;

-- 17. Update admin KPIs RPC with user profile status & subscription counts
CREATE OR REPLACE FUNCTION public.get_verification_admin_kpis()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _now timestamptz := now();
  _pending_purchases integer := 0;
  _paid_awaiting integer := 0;
  _overdue_15m integer := 0;
  _active_blue integer := 0;
  _active_gold integer := 0;
  _expired_subs integer := 0;
  _verified_payments integer := 0;
  _revenue numeric := 0;
  _refunds_count integer := 0;
  _refunds_inr numeric := 0;
  _pending_refunds_count integer := 0;
  _pending_refunds_inr numeric := 0;
  _active_user_statuses integer := 0;
  _expired_user_statuses integer := 0;
BEGIN
  IF _uid IS NULL OR NOT public.is_admin(_uid) THEN
    RAISE EXCEPTION 'forbidden: admin access required';
  END IF;

  SELECT
    count(*) FILTER (WHERE approval_status = 'pending' AND payment_status IN ('pending_verification', 'paid')),
    count(*) FILTER (WHERE approval_status = 'pending' AND payment_status = 'paid'),
    count(*) FILTER (WHERE approval_status = 'pending' AND payment_status IN ('pending_verification', 'paid') AND created_at <= _now - interval '15 minutes'),
    count(*) FILTER (WHERE payment_status = 'paid'),
    coalesce(sum(amount_inr) FILTER (WHERE approval_status = 'approved' AND payment_status = 'paid'), 0)
  INTO _pending_purchases, _paid_awaiting, _overdue_15m, _verified_payments, _revenue
  FROM public.verification_purchases;

  SELECT
    count(*) FILTER (WHERE status = 'active' AND expires_at > _now AND plan_slug = 'blue'),
    count(*) FILTER (WHERE status = 'active' AND expires_at > _now AND plan_slug = 'gold'),
    count(*) FILTER (WHERE status = 'expired' OR (status = 'active' AND expires_at <= _now))
  INTO _active_blue, _active_gold, _expired_subs
  FROM public.verification_subscriptions;

  SELECT
    count(*) FILTER (WHERE status = 'processed' AND coalesce(nullif(trim(provider_refund_id), ''), nullif(trim(bank_refund_utr), '')) IS NOT NULL),
    coalesce(sum(amount_inr) FILTER (WHERE status = 'processed' AND coalesce(nullif(trim(provider_refund_id), ''), nullif(trim(bank_refund_utr), '')) IS NOT NULL), 0),
    count(*) FILTER (WHERE status = 'requested' OR (status = 'processed' AND payment_method = 'bank_transfer' AND coalesce(nullif(trim(provider_refund_id), ''), nullif(trim(bank_refund_utr), '')) IS NULL)),
    coalesce(sum(amount_inr) FILTER (WHERE status = 'requested' OR (status = 'processed' AND payment_method = 'bank_transfer' AND coalesce(nullif(trim(provider_refund_id), ''), nullif(trim(bank_refund_utr), '')) IS NULL)), 0)
  INTO _refunds_count, _refunds_inr, _pending_refunds_count, _pending_refunds_inr
  FROM public.verification_refunds;

  SELECT
    count(*) FILTER (WHERE status = 'active' AND expires_at > _now),
    count(*) FILTER (WHERE status IN ('expired', 'removed', 'moderated') OR (status = 'active' AND expires_at <= _now))
  INTO _active_user_statuses, _expired_user_statuses
  FROM public.profile_statuses;

  RETURN jsonb_build_object(
    'pending_verification', _pending_purchases,
    'pending_approvals', _pending_purchases,
    'paid_awaiting_approval', _paid_awaiting,
    'overdue_sla_15m', _overdue_15m,
    'verified_payments', _verified_payments,
    'active_blue_subscriptions', _active_blue,
    'active_gold_subscriptions', _active_gold,
    'expired_subscriptions', _expired_subs,
    'active_logo_promotions', 0,
    'queued_logo_promotions', 0,
    'pending_logo_promotions', 0,
    'active_user_statuses', _active_user_statuses,
    'expired_user_statuses', _expired_user_statuses,
    'total_revenue_inr', _revenue,
    'refunds_count', _refunds_count,
    'refunds_inr', _refunds_inr,
    'pending_refunds_count', _pending_refunds_count,
    'pending_refunds_inr', _pending_refunds_inr
  );
END;
$$;

-- 18. Grants & Realtime publication
REVOKE ALL ON FUNCTION public.submit_verification_promotion_v2(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_verification_promotion_v2(text, text, text, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.submit_logo_status_request(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_logo_status_request(text, text, text, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_review_logo_status_request(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_review_logo_status_request(uuid, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.reconcile_user_daily_status(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reconcile_user_daily_status(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.publish_profile_status(text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.publish_profile_status(text, text, text, text, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.remove_own_profile_status(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remove_own_profile_status(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.get_my_daily_status_summary() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_daily_status_summary() TO authenticated;

REVOKE ALL ON FUNCTION public.report_profile_status(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.report_profile_status(uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_moderate_profile_status(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_moderate_profile_status(uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.get_verification_admin_kpis() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_verification_admin_kpis() TO authenticated, service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.profile_statuses;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.verification_daily_usage;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;
