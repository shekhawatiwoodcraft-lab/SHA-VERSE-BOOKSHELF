-- ============================================================================
-- SHA-VERSE BOOKSHELF: Complete Production Verification, Subscription,
-- Payment, App Logo Promotion Queue & Audit System
-- Preserves all existing tables & user data safely (fully idempotent).
-- ============================================================================

-- 1. Extend notifications table safely (metadata + categories)
DO $$
DECLARE
  _constraint_name text;
BEGIN
  IF to_regclass('public.notifications') IS NOT NULL THEN
    ALTER TABLE public.notifications
      ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'::jsonb;

    SELECT conname INTO _constraint_name
    FROM pg_constraint
    WHERE conrelid = 'public.notifications'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%category%';

    IF _constraint_name IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', _constraint_name);
    END IF;

    ALTER TABLE public.notifications
      ADD CONSTRAINT notifications_category_check
      CHECK (category IN (
        'goal', 'loan', 'reading', 'account', 'system',
        'like', 'comment', 'reply', 'subscriber', 'publication',
        'verification', 'admin_verification', 'logo_status',
        'payment', 'promotion', 'subscription', 'refund', 'admin_overdue'
      ));
  END IF;
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

-- 2. Extend app_promotions with attribution metadata for verified subscriber promos
DO $$
BEGIN
  IF to_regclass('public.app_promotions') IS NOT NULL THEN
    ALTER TABLE public.app_promotions
      ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'admin',
      ADD COLUMN IF NOT EXISTS source_channel_id uuid REFERENCES public.channels(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS source_channel_name text,
      ADD COLUMN IF NOT EXISTS source_verification_tier text;
  END IF;
END $$;

-- 2b. Self-contained prerequisite bootstrap (safe even if 20261216120000 was not run beforehand)
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_admin(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.has_role(_user_id, 'admin'::public.app_role)
    OR EXISTS (
      SELECT 1
      FROM auth.users u
      WHERE u.id = _user_id
        AND lower(COALESCE(u.email, '')) = 'shashaaiteam@gmail.com'
    )
$$;

REVOKE EXECUTE ON FUNCTION public.is_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin(uuid) TO authenticated;

-- Enforce maximum 20 characters on newly created or renamed channels
CREATE OR REPLACE FUNCTION public.enforce_channel_name_max_20()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  _trimmed text := trim(COALESCE(NEW.name, ''));
BEGIN
  IF char_length(_trimmed) = 0 THEN
    RAISE EXCEPTION 'Channel name cannot be empty';
  END IF;
  IF char_length(_trimmed) > 20 THEN
    RAISE EXCEPTION 'Channel name cannot exceed 20 characters';
  END IF;
  NEW.name := _trimmed;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_channel_name_max_20 ON public.channels;
CREATE TRIGGER trg_enforce_channel_name_max_20
  BEFORE INSERT OR UPDATE OF name ON public.channels
  FOR EACH ROW EXECUTE FUNCTION public.enforce_channel_name_max_20();

-- Verification columns & triggers on channels + profiles
ALTER TABLE public.channels
  ADD COLUMN IF NOT EXISTS verification_tier text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS verification_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS verification_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS verification_is_admin boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  ALTER TABLE public.channels DROP CONSTRAINT IF EXISTS channels_verification_tier_check;
  ALTER TABLE public.channels ADD CONSTRAINT channels_verification_tier_check
    CHECK (verification_tier IN ('none', 'blue', 'gold'));
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS verification_tier text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS verification_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS verification_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS verification_is_admin boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_verification_tier_check;
  ALTER TABLE public.profiles ADD CONSTRAINT profiles_verification_tier_check
    CHECK (verification_tier IN ('none', 'blue', 'gold'));
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_channels_verification_expiry
  ON public.channels(verification_tier, verification_expires_at);

CREATE INDEX IF NOT EXISTS idx_profiles_verification_expiry
  ON public.profiles(verification_tier, verification_expires_at);

CREATE OR REPLACE FUNCTION public.guard_channel_verification_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _trusted text := current_setting('sha_verse.trusted_verification_write', true);
  _owner_is_admin boolean := false;
BEGIN
  IF NEW.user_id IS NOT NULL THEN
    _owner_is_admin := public.is_admin(NEW.user_id);
  END IF;

  IF _owner_is_admin THEN
    NEW.verification_tier := 'gold';
    NEW.verification_is_admin := true;
    NEW.verification_started_at := COALESCE(NEW.verification_started_at, now());
    NEW.verification_expires_at := NULL;
    RETURN NEW;
  END IF;

  IF COALESCE(_trusted, '') <> '1' AND _uid IS NOT NULL AND NOT public.is_admin(_uid) THEN
    IF TG_OP = 'INSERT' THEN
      NEW.verification_tier := 'none';
      NEW.verification_is_admin := false;
      NEW.verification_started_at := NULL;
      NEW.verification_expires_at := NULL;
    ELSIF TG_OP = 'UPDATE' THEN
      NEW.verification_tier := OLD.verification_tier;
      NEW.verification_is_admin := OLD.verification_is_admin;
      NEW.verification_started_at := OLD.verification_started_at;
      NEW.verification_expires_at := OLD.verification_expires_at;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_channel_verification ON public.channels;
CREATE TRIGGER trg_guard_channel_verification
  BEFORE INSERT OR UPDATE ON public.channels
  FOR EACH ROW EXECUTE FUNCTION public.guard_channel_verification_columns();

CREATE OR REPLACE FUNCTION public.guard_profile_verification_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _trusted text := current_setting('sha_verse.trusted_verification_write', true);
  _owner_is_admin boolean := false;
BEGIN
  IF NEW.id IS NOT NULL THEN
    _owner_is_admin := public.is_admin(NEW.id);
  END IF;

  IF _owner_is_admin THEN
    NEW.verification_tier := 'gold';
    NEW.verification_is_admin := true;
    NEW.verification_started_at := COALESCE(NEW.verification_started_at, now());
    NEW.verification_expires_at := NULL;
    RETURN NEW;
  END IF;

  IF COALESCE(_trusted, '') <> '1' AND _uid IS NOT NULL AND NOT public.is_admin(_uid) THEN
    IF TG_OP = 'INSERT' THEN
      NEW.verification_tier := 'none';
      NEW.verification_is_admin := false;
      NEW.verification_started_at := NULL;
      NEW.verification_expires_at := NULL;
    ELSIF TG_OP = 'UPDATE' THEN
      NEW.verification_tier := OLD.verification_tier;
      NEW.verification_is_admin := OLD.verification_is_admin;
      NEW.verification_started_at := OLD.verification_started_at;
      NEW.verification_expires_at := OLD.verification_expires_at;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_verification ON public.profiles;
CREATE TRIGGER trg_guard_profile_verification
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_verification_columns();

CREATE OR REPLACE FUNCTION public.sync_admin_golden_verification_from_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _target_uid uuid := COALESCE(NEW.user_id, OLD.user_id);
  _is_adm boolean;
BEGIN
  IF _target_uid IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  _is_adm := public.is_admin(_target_uid);
  PERFORM set_config('sha_verse.trusted_verification_write', '1', true);

  IF _is_adm THEN
    UPDATE public.channels
    SET
      verification_tier = 'gold',
      verification_is_admin = true,
      verification_started_at = COALESCE(verification_started_at, now()),
      verification_expires_at = NULL,
      updated_at = now()
    WHERE user_id = _target_uid;

    UPDATE public.profiles
    SET
      verification_tier = 'gold',
      verification_is_admin = true,
      verification_started_at = COALESCE(verification_started_at, now()),
      verification_expires_at = NULL,
      updated_at = now()
    WHERE id = _target_uid;
  ELSE
    UPDATE public.channels
    SET
      verification_is_admin = false,
      verification_tier = CASE
        WHEN verification_expires_at IS NOT NULL AND verification_expires_at > now() THEN verification_tier
        ELSE 'none'
      END,
      updated_at = now()
    WHERE user_id = _target_uid;

    UPDATE public.profiles
    SET
      verification_is_admin = false,
      verification_tier = CASE
        WHEN verification_expires_at IS NOT NULL AND verification_expires_at > now() THEN verification_tier
        ELSE 'none'
      END,
      updated_at = now()
    WHERE id = _target_uid;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_admin_golden_tick ON public.user_roles;
CREATE TRIGGER trg_sync_admin_golden_tick
  AFTER INSERT OR UPDATE OR DELETE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.sync_admin_golden_verification_from_role();

-- Permanently ensure all existing App Admins & Root Owner carry Golden Tick
DO $$
BEGIN
  PERFORM set_config('sha_verse.trusted_verification_write', '1', true);

  UPDATE public.channels c
  SET
    verification_tier = 'gold',
    verification_is_admin = true,
    verification_started_at = COALESCE(c.verification_started_at, now()),
    verification_expires_at = NULL
  WHERE public.is_admin(c.user_id);

  UPDATE public.profiles p
  SET
    verification_tier = 'gold',
    verification_is_admin = true,
    verification_started_at = COALESCE(p.verification_started_at, now()),
    verification_expires_at = NULL
  WHERE public.is_admin(p.id);
END $$;

-- Prerequisite base tables (idempotent creation so this migration runs standalone without 42P01 errors)
CREATE TABLE IF NOT EXISTS public.platform_payment_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  account_holder_name text NOT NULL DEFAULT '',
  account_number text NOT NULL DEFAULT '',
  ifsc_code text NOT NULL DEFAULT '',
  bank_name text NOT NULL DEFAULT '',
  branch_name text NOT NULL DEFAULT '',
  upi_id text,
  instructions text NOT NULL DEFAULT 'Transfer the exact plan amount via IMPS / NEFT / RTGS / Bank Transfer and submit your UTR reference below for 10–15 min verification.',
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.platform_payment_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can read platform bank settings" ON public.platform_payment_settings;
CREATE POLICY "Authenticated users can read platform bank settings"
  ON public.platform_payment_settings FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Admins manage platform bank settings" ON public.platform_payment_settings;
CREATE POLICY "Admins manage platform bank settings"
  ON public.platform_payment_settings FOR ALL
  TO authenticated
  USING (public.is_admin(auth.uid()))
  WITH CHECK (public.is_admin(auth.uid()));

CREATE TABLE IF NOT EXISTS public.verification_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel_id uuid REFERENCES public.channels(id) ON DELETE SET NULL,
  requested_tier text NOT NULL CHECK (requested_tier IN ('blue', 'gold')),
  amount_inr integer NOT NULL CHECK (amount_inr IN (750, 950)),
  logo_status_hours integer NOT NULL CHECK (logo_status_hours IN (6, 12)),
  payer_account_name text NOT NULL,
  payer_account_number text NOT NULL,
  payer_ifsc_code text NOT NULL,
  payer_bank_name text NOT NULL,
  payer_branch_name text NOT NULL DEFAULT '',
  utr_reference text NOT NULL,
  payer_email text,
  guidelines_accepted boolean NOT NULL DEFAULT false,
  terms_accepted boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  rejection_reason text,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  approved_started_at timestamptz,
  approved_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.verification_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own verification requests and admins read all" ON public.verification_requests;
CREATE POLICY "Users read own verification requests and admins read all"
  ON public.verification_requests FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin(auth.uid()));

DROP POLICY IF EXISTS "Only admins update verification requests" ON public.verification_requests;
CREATE POLICY "Only admins update verification requests"
  ON public.verification_requests FOR UPDATE
  TO authenticated
  USING (public.is_admin(auth.uid()))
  WITH CHECK (public.is_admin(auth.uid()));

CREATE TABLE IF NOT EXISTS public.logo_status_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel_id uuid REFERENCES public.channels(id) ON DELETE SET NULL,
  verification_request_id uuid REFERENCES public.verification_requests(id) ON DELETE SET NULL,
  tier text NOT NULL CHECK (tier IN ('blue', 'gold')),
  duration_hours integer NOT NULL CHECK (duration_hours IN (6, 12)),
  cycle_started_at timestamptz NOT NULL,
  cycle_expires_at timestamptz NOT NULL,
  title text NOT NULL,
  text_content text,
  background_color text NOT NULL DEFAULT 'linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)',
  media_url text NOT NULL DEFAULT '',
  link_url text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'live', 'completed')),
  rejection_reason text,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  app_promotion_id uuid REFERENCES public.app_promotions(id) ON DELETE SET NULL,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.logo_status_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own logo status requests and admins read all" ON public.logo_status_requests;
CREATE POLICY "Users read own logo status requests and admins read all"
  ON public.logo_status_requests FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin(auth.uid()));

DROP POLICY IF EXISTS "Only admins update logo status requests" ON public.logo_status_requests;
CREATE POLICY "Only admins update logo status requests"
  ON public.logo_status_requests FOR UPDATE
  TO authenticated
  USING (public.is_admin(auth.uid()))
  WITH CHECK (public.is_admin(auth.uid()));

-- Ensure base helper RPCs exist even if 20261216120000 was not run first
CREATE OR REPLACE FUNCTION public.enqueue_verification_status_email(
  p_recipient_email text,
  p_subject text,
  p_html text,
  p_text text,
  p_template_name text,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _clean_email text := NULLIF(lower(trim(COALESCE(p_recipient_email, ''))), '');
  _msg_id text := gen_random_uuid()::text;
  _run_id text := gen_random_uuid()::text;
BEGIN
  IF _clean_email IS NULL OR _clean_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$' THEN
    RETURN false;
  END IF;

  IF to_regclass('public.email_send_log') IS NOT NULL THEN
    INSERT INTO public.email_send_log (message_id, template_name, recipient_email, status, metadata)
    VALUES (_msg_id, COALESCE(p_template_name, 'verification_update'), _clean_email, 'pending', p_metadata);
  END IF;

  IF to_regprocedure('public.enqueue_email(text,jsonb)') IS NOT NULL THEN
    PERFORM public.enqueue_email(
      'transactional_emails',
      jsonb_build_object(
        'run_id', _run_id,
        'message_id', _msg_id,
        'to', _clean_email,
        'from', 'Sha-Verse <noreply@sha-verse.com>',
        'sender_domain', 'notify.sha-verse.com',
        'subject', p_subject,
        'html', p_html,
        'text', p_text,
        'purpose', 'transactional',
        'label', COALESCE(p_template_name, 'verification_update'),
        'queued_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
    );
    RETURN true;
  END IF;

  RETURN false;
EXCEPTION WHEN OTHERS THEN
  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.expire_elapsed_verification_ticks()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _expired_channels integer := 0;
BEGIN
  PERFORM set_config('sha_verse.trusted_verification_write', '1', true);

  UPDATE public.channels
  SET
    verification_tier = 'none',
    verification_started_at = NULL,
    verification_expires_at = NULL,
    updated_at = now()
  WHERE verification_is_admin = false
    AND NOT public.is_admin(user_id)
    AND verification_tier <> 'none'
    AND verification_expires_at IS NOT NULL
    AND verification_expires_at <= now();

  GET DIAGNOSTICS _expired_channels = ROW_COUNT;

  UPDATE public.profiles
  SET
    verification_tier = 'none',
    verification_started_at = NULL,
    verification_expires_at = NULL,
    updated_at = now()
  WHERE verification_is_admin = false
    AND NOT public.is_admin(id)
    AND verification_tier <> 'none'
    AND verification_expires_at IS NOT NULL
    AND verification_expires_at <= now();

  IF to_regclass('public.verification_requests') IS NOT NULL THEN
    UPDATE public.verification_requests
    SET status = 'expired', updated_at = now()
    WHERE status = 'approved'
      AND approved_expires_at IS NOT NULL
      AND approved_expires_at <= now();
  END IF;

  IF to_regclass('public.logo_status_requests') IS NOT NULL THEN
    UPDATE public.logo_status_requests
    SET status = 'completed', updated_at = now()
    WHERE status IN ('approved', 'live')
      AND expires_at IS NOT NULL
      AND expires_at <= now();
  END IF;

  RETURN _expired_channels;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_app_admins_only(
  p_title text,
  p_message text,
  p_category text DEFAULT 'admin_verification',
  p_action_url text DEFAULT '/admin?tab=verification'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.notifications (user_id, title, message, category, action_url)
  SELECT DISTINCT admin_ids.id, p_title, p_message, p_category, p_action_url
  FROM (
    SELECT ur.user_id AS id
    FROM public.user_roles ur
    WHERE ur.role = 'admin'::public.app_role
    UNION
    SELECT u.id
    FROM auth.users u
    WHERE lower(COALESCE(u.email, '')) = 'shashaaiteam@gmail.com'
  ) AS admin_ids;
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_upsert_bank_settings(
  p_account_holder_name text,
  p_account_number text,
  p_ifsc_code text,
  p_bank_name text,
  p_branch_name text DEFAULT '',
  p_upi_id text DEFAULT NULL,
  p_instructions text DEFAULT NULL
)
RETURNS public.platform_payment_settings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _holder text := trim(COALESCE(p_account_holder_name, ''));
  _acct text := regexp_replace(COALESCE(p_account_number, ''), '[^0-9]', '', 'g');
  _ifsc text := upper(regexp_replace(COALESCE(p_ifsc_code, ''), '[^A-Za-z0-9]', '', 'g'));
  _bank text := trim(COALESCE(p_bank_name, ''));
  _branch text := trim(COALESCE(p_branch_name, ''));
  _upi text := NULLIF(trim(COALESCE(p_upi_id, '')), '');
  _inst text := NULLIF(trim(COALESCE(p_instructions, '')), '');
  _row public.platform_payment_settings;
BEGIN
  IF _uid IS NULL OR NOT public.is_admin(_uid) THEN
    RAISE EXCEPTION 'forbidden: admin access required';
  END IF;
  IF length(_holder) < 3 THEN RAISE EXCEPTION 'Account holder name is required'; END IF;
  IF length(_acct) < 9 OR length(_acct) > 18 THEN RAISE EXCEPTION 'Valid bank account number (9-18 digits) is required'; END IF;
  IF _ifsc !~ '^[A-Z]{4}0[A-Z0-9]{6}$' THEN RAISE EXCEPTION 'Valid 11-character IFSC code is required'; END IF;
  IF length(_bank) < 2 THEN RAISE EXCEPTION 'Bank name is required'; END IF;

  INSERT INTO public.platform_payment_settings (
    id, account_holder_name, account_number, ifsc_code, bank_name, branch_name, upi_id, instructions, updated_by, updated_at
  )
  VALUES (
    1, _holder, _acct, _ifsc, _bank, _branch, _upi,
    COALESCE(_inst, 'Transfer the exact plan amount via IMPS / NEFT / RTGS / Bank Transfer and submit your UTR reference below for 10–15 min verification.'),
    _uid, now()
  )
  ON CONFLICT (id) DO UPDATE SET
    account_holder_name = EXCLUDED.account_holder_name,
    account_number = EXCLUDED.account_number,
    ifsc_code = EXCLUDED.ifsc_code,
    bank_name = EXCLUDED.bank_name,
    branch_name = EXCLUDED.branch_name,
    upi_id = EXCLUDED.upi_id,
    instructions = EXCLUDED.instructions,
    updated_by = EXCLUDED.updated_by,
    updated_at = now()
  RETURNING * INTO _row;

  RETURN _row;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_upsert_bank_settings(text, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_upsert_bank_settings(text, text, text, text, text, text, text) TO authenticated;

-- 3. Verification Plans (authoritative server-side catalog)
CREATE TABLE IF NOT EXISTS public.verification_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug IN ('blue', 'gold')),
  name text NOT NULL,
  badge_type text NOT NULL CHECK (badge_type IN ('blue', 'gold')),
  price_inr integer NOT NULL CHECK (price_inr > 0),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  billing_cycle_months integer NOT NULL DEFAULT 1 CHECK (billing_cycle_months = 1),
  promo_hours_limit integer NOT NULL CHECK (promo_hours_limit IN (6, 12)),
  promo_quota_per_cycle integer NOT NULL DEFAULT 1 CHECK (promo_quota_per_cycle = 1),
  sla_minutes_min integer NOT NULL DEFAULT 10,
  sla_minutes_max integer NOT NULL DEFAULT 15,
  features jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.verification_plans (
  slug, name, badge_type, price_inr, currency, billing_cycle_months,
  promo_hours_limit, promo_quota_per_cycle, sla_minutes_min, sla_minutes_max, features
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
    1,
    10,
    15,
    '[
      "Blue Verified Tick displayed next to your channel for 1 full calendar month",
      "1 App Logo Status Promotion opportunity per billing cycle (up to 6 hours)",
      "Quota consumed only when promotion actually starts live",
      "Queued automatically if another promotion is currently live",
      "10-15 minute verification target with instant status & email alerts"
    ]'::jsonb
  ),
  (
    'gold',
    'Golden Verified Tick',
    'gold',
    950,
    'INR',
    1,
    12,
    1,
    10,
    15,
    '[
      "Golden Verified Tick displayed next to your channel for 1 full calendar month",
      "1 App Logo Status Promotion opportunity per billing cycle (up to 12 hours)",
      "Quota consumed only when promotion actually starts live",
      "Queued automatically if another promotion is currently live",
      "10-15 minute verification target with instant status & email alerts"
    ]'::jsonb
  )
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  badge_type = EXCLUDED.badge_type,
  price_inr = EXCLUDED.price_inr,
  promo_hours_limit = EXCLUDED.promo_hours_limit,
  promo_quota_per_cycle = EXCLUDED.promo_quota_per_cycle,
  features = EXCLUDED.features,
  updated_at = now();

ALTER TABLE public.verification_plans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can read verification plans" ON public.verification_plans;
CREATE POLICY "Anyone can read verification plans"
  ON public.verification_plans FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Admins manage verification plans" ON public.verification_plans;
CREATE POLICY "Admins manage verification plans"
  ON public.verification_plans FOR ALL
  TO authenticated
  USING (public.is_admin(auth.uid()))
  WITH CHECK (public.is_admin(auth.uid()));

-- 4. Terms & Guidelines Acceptances (auditable compliance proof)
CREATE TABLE IF NOT EXISTS public.verification_terms_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  plan_slug text NOT NULL CHECK (plan_slug IN ('blue', 'gold')),
  terms_version text NOT NULL DEFAULT '2026-12-v2',
  guidelines_accepted boolean NOT NULL CHECK (guidelines_accepted = true),
  terms_accepted boolean NOT NULL CHECK (terms_accepted = true),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  ip_address text,
  user_agent text,
  purchase_id uuid
);

CREATE INDEX IF NOT EXISTS idx_verif_terms_user_accepted
  ON public.verification_terms_acceptances(user_id, accepted_at DESC);

ALTER TABLE public.verification_terms_acceptances ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own terms acceptances and admins read all" ON public.verification_terms_acceptances;
CREATE POLICY "Users read own terms acceptances and admins read all"
  ON public.verification_terms_acceptances FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin(auth.uid()));

DROP POLICY IF EXISTS "Users insert own terms acceptances" ON public.verification_terms_acceptances;
CREATE POLICY "Users insert own terms acceptances"
  ON public.verification_terms_acceptances FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id AND guidelines_accepted = true AND terms_accepted = true);

-- 5. Verification Purchases (gateway + bank transfer purchase ledger)
CREATE TABLE IF NOT EXISTS public.verification_purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel_id uuid REFERENCES public.channels(id) ON DELETE SET NULL,
  plan_slug text NOT NULL CHECK (plan_slug IN ('blue', 'gold')),
  amount_inr integer NOT NULL CHECK (amount_inr IN (750, 950)),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  promo_hours_limit integer NOT NULL CHECK (promo_hours_limit IN (6, 12)),
  payment_method text NOT NULL CHECK (payment_method IN ('razorpay', 'bank_transfer')),
  payment_status text NOT NULL DEFAULT 'created' CHECK (
    payment_status IN ('created', 'pending_verification', 'paid', 'failed', 'refunded', 'cancelled')
  ),
  approval_status text NOT NULL DEFAULT 'pending' CHECK (
    approval_status IN ('pending', 'approved', 'rejected', 'cancelled')
  ),
  provider_order_id text,
  provider_payment_id text,
  payment_reference text NOT NULL,
  utr_reference text,
  transfer_date date,
  payer_account_name text,
  payer_account_last4 text,
  payer_ifsc_code text,
  payer_bank_name text,
  payer_branch_name text,
  payer_email text,
  proof_reference text,
  receipt_number text NOT NULL,
  terms_acceptance_id uuid REFERENCES public.verification_terms_acceptances(id) ON DELETE SET NULL,
  terms_version text NOT NULL DEFAULT '2026-12-v2',
  rejection_reason text,
  verified_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  verified_at timestamptz,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  overdue_notified_at timestamptz,
  is_renewal boolean NOT NULL DEFAULT false,
  legacy_request_id uuid REFERENCES public.verification_requests(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_verif_purchases_user_created
  ON public.verification_purchases(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_verif_purchases_status
  ON public.verification_purchases(payment_status, approval_status, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_verif_purchases_provider_order_unique
  ON public.verification_purchases(provider_order_id)
  WHERE provider_order_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_verif_purchases_provider_payment_unique
  ON public.verification_purchases(provider_payment_id)
  WHERE provider_payment_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_verif_purchases_active_utr_unique
  ON public.verification_purchases(upper(utr_reference))
  WHERE utr_reference IS NOT NULL
    AND payment_status NOT IN ('failed', 'cancelled')
    AND approval_status <> 'rejected';

CREATE UNIQUE INDEX IF NOT EXISTS idx_verif_purchases_receipt_unique
  ON public.verification_purchases(receipt_number);

DO $$
BEGIN
  ALTER TABLE public.verification_terms_acceptances
    DROP CONSTRAINT IF EXISTS fk_verif_terms_purchase;
  ALTER TABLE public.verification_terms_acceptances
    ADD CONSTRAINT fk_verif_terms_purchase
    FOREIGN KEY (purchase_id) REFERENCES public.verification_purchases(id) ON DELETE SET NULL;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

ALTER TABLE public.verification_purchases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own purchases and admins read all" ON public.verification_purchases;
CREATE POLICY "Users read own purchases and admins read all"
  ON public.verification_purchases FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin(auth.uid()));

DROP POLICY IF EXISTS "Admins update purchases" ON public.verification_purchases;
CREATE POLICY "Admins update purchases"
  ON public.verification_purchases FOR UPDATE
  TO authenticated
  USING (public.is_admin(auth.uid()))
  WITH CHECK (public.is_admin(auth.uid()));

-- 6. Payment Transactions Log (webhook & gateway idempotency)
CREATE TABLE IF NOT EXISTS public.verification_payment_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES public.verification_purchases(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  gateway text NOT NULL CHECK (gateway IN ('razorpay', 'bank_transfer')),
  event_type text NOT NULL,
  provider_order_id text,
  provider_payment_id text,
  provider_refund_id text,
  idempotency_key text NOT NULL UNIQUE,
  amount_inr integer NOT NULL CHECK (amount_inr > 0),
  currency text NOT NULL DEFAULT 'INR',
  status text NOT NULL,
  signature_verified boolean NOT NULL DEFAULT false,
  raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_verif_tx_purchase
  ON public.verification_payment_transactions(purchase_id, created_at DESC);

ALTER TABLE public.verification_payment_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own tx and admins read all" ON public.verification_payment_transactions;
CREATE POLICY "Users read own tx and admins read all"
  ON public.verification_payment_transactions FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin(auth.uid()));

-- 7. Verification Subscriptions (separate lifecycle from promotion duration)
CREATE TABLE IF NOT EXISTS public.verification_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel_id uuid REFERENCES public.channels(id) ON DELETE SET NULL,
  purchase_id uuid REFERENCES public.verification_purchases(id) ON DELETE SET NULL,
  plan_slug text NOT NULL CHECK (plan_slug IN ('blue', 'gold')),
  status text NOT NULL DEFAULT 'active' CHECK (
    status IN ('active', 'expired', 'cancelled', 'revoked', 'refunded')
  ),
  started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  auto_renew boolean NOT NULL DEFAULT false,
  cancelled_at timestamptz,
  cancellation_reason text,
  expiring_soon_notified_at timestamptz,
  expired_notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_verif_subs_user_status
  ON public.verification_subscriptions(user_id, status, expires_at DESC);

CREATE INDEX IF NOT EXISTS idx_verif_subs_active_expiry
  ON public.verification_subscriptions(status, expires_at)
  WHERE status = 'active';

ALTER TABLE public.verification_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own subscriptions and admins read all" ON public.verification_subscriptions;
CREATE POLICY "Users read own subscriptions and admins read all"
  ON public.verification_subscriptions FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin(auth.uid()));

DROP POLICY IF EXISTS "Admins manage subscriptions" ON public.verification_subscriptions;
CREATE POLICY "Admins manage subscriptions"
  ON public.verification_subscriptions FOR ALL
  TO authenticated
  USING (public.is_admin(auth.uid()))
  WITH CHECK (public.is_admin(auth.uid()));

-- 8. Billing Cycle Promotion Usage Quotas (1 per active billing cycle, consumed ONLY on live activation)
CREATE TABLE IF NOT EXISTS public.verification_usage_quotas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  subscription_id uuid NOT NULL UNIQUE REFERENCES public.verification_subscriptions(id) ON DELETE CASCADE,
  plan_slug text NOT NULL CHECK (plan_slug IN ('blue', 'gold')),
  quota_total integer NOT NULL DEFAULT 1 CHECK (quota_total = 1),
  quota_used integer NOT NULL DEFAULT 0 CHECK (quota_used >= 0 AND quota_used <= quota_total),
  last_consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.verification_usage_quotas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own usage quota and admins read all" ON public.verification_usage_quotas;
CREATE POLICY "Users read own usage quota and admins read all"
  ON public.verification_usage_quotas FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin(auth.uid()));

-- 9. App Logo Status Promotions & FIFO Queue (1 active global slot + concurrent queue)
CREATE TABLE IF NOT EXISTS public.verification_promotions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel_id uuid REFERENCES public.channels(id) ON DELETE SET NULL,
  subscription_id uuid NOT NULL REFERENCES public.verification_subscriptions(id) ON DELETE CASCADE,
  legacy_logo_request_id uuid REFERENCES public.logo_status_requests(id) ON DELETE SET NULL,
  plan_slug text NOT NULL CHECK (plan_slug IN ('blue', 'gold')),
  duration_hours integer NOT NULL CHECK (duration_hours IN (6, 12)),
  title text NOT NULL,
  text_content text,
  background_color text NOT NULL DEFAULT 'linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)',
  media_url text NOT NULL DEFAULT '',
  media_type text NOT NULL DEFAULT 'text' CHECK (media_type IN ('text', 'image', 'video')),
  link_url text,
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'scheduled', 'active', 'expired', 'rejected', 'cancelled', 'failed')
  ),
  queue_position integer,
  scheduled_start_at timestamptz,
  scheduled_end_at timestamptz,
  activated_at timestamptz,
  expires_at timestamptz,
  rejection_reason text,
  failure_reason text,
  app_promotion_id uuid REFERENCES public.app_promotions(id) ON DELETE SET NULL,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  overdue_notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Enforce strictly 1 active verified-subscriber App Logo promotion at any moment
CREATE UNIQUE INDEX IF NOT EXISTS idx_verif_promo_single_active
  ON public.verification_promotions ((1))
  WHERE status = 'active';

-- Enforce at most 1 open (pending/scheduled/active) promotion request per billing subscription
CREATE UNIQUE INDEX IF NOT EXISTS idx_verif_promo_one_open_per_sub
  ON public.verification_promotions (subscription_id)
  WHERE status IN ('pending', 'scheduled', 'active');

CREATE INDEX IF NOT EXISTS idx_verif_promo_status_queue
  ON public.verification_promotions (status, queue_position ASC NULLS LAST, created_at ASC);

ALTER TABLE public.verification_promotions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own promos and admins read all" ON public.verification_promotions;
CREATE POLICY "Users read own promos and admins read all"
  ON public.verification_promotions FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin(auth.uid()));

DROP POLICY IF EXISTS "Admins manage verification promotions" ON public.verification_promotions;
CREATE POLICY "Admins manage verification promotions"
  ON public.verification_promotions FOR UPDATE
  TO authenticated
  USING (public.is_admin(auth.uid()))
  WITH CHECK (public.is_admin(auth.uid()));

-- Queue table storing exact FIFO slot ordering & estimated windows
CREATE TABLE IF NOT EXISTS public.verification_promotion_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  promotion_id uuid NOT NULL UNIQUE REFERENCES public.verification_promotions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  subscription_id uuid NOT NULL REFERENCES public.verification_subscriptions(id) ON DELETE CASCADE,
  queue_order integer NOT NULL CHECK (queue_order >= 1),
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'active', 'completed', 'cancelled')),
  estimated_start_at timestamptz,
  estimated_end_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.verification_promotion_queue ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own queue entries and admins read all" ON public.verification_promotion_queue;
CREATE POLICY "Users read own queue entries and admins read all"
  ON public.verification_promotion_queue FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin(auth.uid()));

-- 10. Refunds Ledger
CREATE TABLE IF NOT EXISTS public.verification_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES public.verification_purchases(id) ON DELETE CASCADE,
  subscription_id uuid REFERENCES public.verification_subscriptions(id) ON DELETE SET NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount_inr integer NOT NULL CHECK (amount_inr > 0),
  currency text NOT NULL DEFAULT 'INR',
  payment_method text NOT NULL CHECK (payment_method IN ('razorpay', 'bank_transfer')),
  provider_refund_id text,
  status text NOT NULL DEFAULT 'processed' CHECK (status IN ('requested', 'processed', 'failed')),
  reason text NOT NULL,
  processed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.verification_refunds ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own refunds and admins read all" ON public.verification_refunds;
CREATE POLICY "Users read own refunds and admins read all"
  ON public.verification_refunds FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin(auth.uid()));

-- 11. Dedicated Verification & Payment Audit Logs
CREATE TABLE IF NOT EXISTS public.verification_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  target_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  action text NOT NULL,
  previous_state jsonb,
  new_state jsonb,
  reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_verif_audit_created
  ON public.verification_audit_logs(created_at DESC);

ALTER TABLE public.verification_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Only admins read verification audit logs" ON public.verification_audit_logs;
CREATE POLICY "Only admins read verification audit logs"
  ON public.verification_audit_logs FOR SELECT
  TO authenticated
  USING (public.is_admin(auth.uid()));

-- 12. Notification Dedupe Ledger
CREATE TABLE IF NOT EXISTS public.verification_notification_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key text NOT NULL UNIQUE,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.verification_notification_events ENABLE ROW LEVEL SECURITY;

-- Updated_at triggers on new tables
DROP TRIGGER IF EXISTS trg_verif_plans_updated_at ON public.verification_plans;
CREATE TRIGGER trg_verif_plans_updated_at BEFORE UPDATE ON public.verification_plans
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS trg_verif_purchases_updated_at ON public.verification_purchases;
CREATE TRIGGER trg_verif_purchases_updated_at BEFORE UPDATE ON public.verification_purchases
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS trg_verif_subs_updated_at ON public.verification_subscriptions;
CREATE TRIGGER trg_verif_subs_updated_at BEFORE UPDATE ON public.verification_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS trg_verif_quotas_updated_at ON public.verification_usage_quotas;
CREATE TRIGGER trg_verif_quotas_updated_at BEFORE UPDATE ON public.verification_usage_quotas
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS trg_verif_promos_updated_at ON public.verification_promotions;
CREATE TRIGGER trg_verif_promos_updated_at BEFORE UPDATE ON public.verification_promotions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
DROP TRIGGER IF EXISTS trg_verif_queue_updated_at ON public.verification_promotion_queue;
CREATE TRIGGER trg_verif_queue_updated_at BEFORE UPDATE ON public.verification_promotion_queue
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ============================================================================
-- HELPER FUNCTIONS & ATOMIC WORKFLOWS
-- ============================================================================

-- Recompute estimated queue windows for waiting promotions
CREATE OR REPLACE FUNCTION public.recalculate_promotion_queue_windows()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _cursor timestamptz;
  _pos integer := 0;
  _row record;
  _end timestamptz;
BEGIN
  SELECT COALESCE(MAX(expires_at), now())
  INTO _cursor
  FROM public.verification_promotions
  WHERE status = 'active' AND expires_at IS NOT NULL;

  IF _cursor < now() THEN
    _cursor := now();
  END IF;

  FOR _row IN
    SELECT id, duration_hours
    FROM public.verification_promotions
    WHERE status = 'scheduled'
    ORDER BY COALESCE(queue_position, 999999) ASC, created_at ASC
    FOR UPDATE
  LOOP
    _pos := _pos + 1;
    _end := _cursor + make_interval(hours => _row.duration_hours);

    UPDATE public.verification_promotions
    SET
      queue_position = _pos,
      scheduled_start_at = _cursor,
      scheduled_end_at = _end,
      updated_at = now()
    WHERE id = _row.id;

    UPDATE public.verification_promotion_queue
    SET
      queue_order = _pos,
      estimated_start_at = _cursor,
      estimated_end_at = _end,
      updated_at = now()
    WHERE promotion_id = _row.id;

    _cursor := _end;
  END LOOP;
END;
$$;

-- Helper: activate a specific promotion now (atomic quota consumption ONLY here)
CREATE OR REPLACE FUNCTION public.internal_activate_promotion_now(
  p_promotion_id uuid,
  p_actor_id uuid DEFAULT NULL
)
RETURNS public.verification_promotions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _promo public.verification_promotions;
  _sub public.verification_subscriptions;
  _quota public.verification_usage_quotas;
  _channel record;
  _app_promo_id uuid;
  _starts_at timestamptz := now();
  _ends_at timestamptz;
  _recipient_email text;
  _tier_label text;
BEGIN
  SELECT * INTO _promo
  FROM public.verification_promotions
  WHERE id = p_promotion_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Promotion not found';
  END IF;

  -- Do not consume quota if already active/expired/rejected/cancelled
  IF _promo.status NOT IN ('pending', 'scheduled') THEN
    RETURN _promo;
  END IF;

  -- Validate parent subscription is still active
  SELECT * INTO _sub
  FROM public.verification_subscriptions
  WHERE id = _promo.subscription_id
  FOR UPDATE;

  IF NOT FOUND OR _sub.status <> 'active' OR _sub.expires_at <= now() THEN
    UPDATE public.verification_promotions
    SET status = 'failed', failure_reason = 'Subscription expired before activation', updated_at = now()
    WHERE id = _promo.id
    RETURNING * INTO _promo;

    UPDATE public.verification_promotion_queue
    SET status = 'cancelled', updated_at = now()
    WHERE promotion_id = _promo.id;

    RETURN _promo;
  END IF;

  -- Atomic quota consumption ONLY upon actual live activation
  SELECT * INTO _quota
  FROM public.verification_usage_quotas
  WHERE subscription_id = _sub.id
  FOR UPDATE;

  IF _quota.id IS NULL THEN
    INSERT INTO public.verification_usage_quotas (
      user_id, subscription_id, plan_slug, quota_total, quota_used
    ) VALUES (
      _sub.user_id, _sub.id, _sub.plan_slug, 1, 0
    )
    RETURNING * INTO _quota;
  END IF;

  IF _quota.quota_used >= _quota.quota_total THEN
    UPDATE public.verification_promotions
    SET status = 'failed', failure_reason = 'Monthly promotion quota already consumed', updated_at = now()
    WHERE id = _promo.id
    RETURNING * INTO _promo;
    RETURN _promo;
  END IF;

  SELECT id, name, user_id
  INTO _channel
  FROM public.channels
  WHERE id = COALESCE(_promo.channel_id, _sub.channel_id)
  LIMIT 1;

  _ends_at := _starts_at + make_interval(hours => _promo.duration_hours);

  INSERT INTO public.app_promotions (
    owner_id,
    media_url,
    media_type,
    text_content,
    background_color,
    caption,
    link_url,
    expires_at,
    source_type,
    source_channel_id,
    source_channel_name,
    source_verification_tier
  )
  VALUES (
    COALESCE(p_actor_id, _promo.reviewed_by, _promo.user_id),
    COALESCE(_promo.media_url, ''),
    _promo.media_type,
    COALESCE(_promo.text_content, _promo.title),
    _promo.background_color,
    _promo.title,
    _promo.link_url,
    _ends_at,
    'verified_subscriber',
    _channel.id,
    COALESCE(_channel.name, 'Verified Channel'),
    _promo.plan_slug
  )
  RETURNING id INTO _app_promo_id;

  -- Consume quota NOW that app_promotions row succeeded
  UPDATE public.verification_usage_quotas
  SET
    quota_used = quota_used + 1,
    last_consumed_at = _starts_at,
    updated_at = now()
  WHERE id = _quota.id;

  UPDATE public.verification_promotions
  SET
    status = 'active',
    queue_position = NULL,
    activated_at = _starts_at,
    expires_at = _ends_at,
    app_promotion_id = _app_promo_id,
    reviewed_by = COALESCE(p_actor_id, reviewed_by),
    reviewed_at = COALESCE(reviewed_at, _starts_at),
    failure_reason = NULL,
    updated_at = now()
  WHERE id = _promo.id
  RETURNING * INTO _promo;

  UPDATE public.verification_promotion_queue
  SET
    status = 'active',
    estimated_start_at = _starts_at,
    estimated_end_at = _ends_at,
    updated_at = now()
  WHERE promotion_id = _promo.id;

  IF _promo.legacy_logo_request_id IS NOT NULL THEN
    UPDATE public.logo_status_requests
    SET
      status = 'live',
      app_promotion_id = _app_promo_id,
      expires_at = _ends_at,
      reviewed_by = COALESCE(p_actor_id, reviewed_by),
      reviewed_at = COALESCE(reviewed_at, _starts_at),
      updated_at = now()
    WHERE id = _promo.legacy_logo_request_id;
  END IF;

  INSERT INTO public.notifications (user_id, title, message, category, action_url, metadata)
  VALUES (
    _promo.user_id,
    format('App Logo Status Activated (%sh)', _promo.duration_hours),
    format('Your promotion "%s" is now LIVE on the Sha-Verse App Logo until %s.', _promo.title, to_char(_ends_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM "IST"')),
    'promotion',
    '/bookshelf',
    jsonb_build_object('promotion_id', _promo.id, 'expires_at', _ends_at)
  );

  SELECT u.email::text INTO _recipient_email FROM auth.users u WHERE u.id = _promo.user_id;
  _tier_label := CASE WHEN _promo.plan_slug = 'gold' THEN 'Golden Tick' ELSE 'Blue Tick' END;

  PERFORM public.enqueue_verification_status_email(
    _recipient_email,
    format('Sha-Verse: Your %s-Hour App Logo Promotion Is Now Live', _promo.duration_hours),
    format('<div style="font-family:sans-serif;max-width:580px;margin:0 auto;padding:24px;"><h2>App Logo Promotion Activated</h2><p>Your <strong>%s</strong> promotion <strong>&ldquo;%s&rdquo;</strong> is now live on the Sha-Verse App Logo.</p><p><strong>Duration:</strong> %s Hours<br/><strong>Ends At:</strong> %s</p><p>When the promotion ends, the App Logo Status automatically restores to normal while your %s badge remains active until your monthly subscription expires.</p></div>', _tier_label, _promo.title, _promo.duration_hours, to_char(_ends_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM "IST"'), _tier_label),
    format('Your %s-hour App Logo promotion "%s" is live until %s.', _promo.duration_hours, _promo.title, to_char(_ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI "UTC"')),
    'promotion_activated',
    jsonb_build_object('promotion_id', _promo.id, 'app_promotion_id', _app_promo_id)
  );

  INSERT INTO public.verification_audit_logs (
    actor_id, target_user_id, entity_type, entity_id, action, new_state, metadata
  ) VALUES (
    p_actor_id,
    _promo.user_id,
    'verification_promotion',
    _promo.id::text,
    'promotion_activated',
    jsonb_build_object('status', 'active', 'activated_at', _starts_at, 'expires_at', _ends_at),
    jsonb_build_object('duration_hours', _promo.duration_hours, 'app_promotion_id', _app_promo_id)
  );

  PERFORM public.recalculate_promotion_queue_windows();
  RETURN _promo;
END;
$$;

-- 13. Central Background Scheduler Function: Expiry, Queue Promotion, Overdue & Expiring-Soon Alerts
CREATE OR REPLACE FUNCTION public.process_verification_lifecycle_ticks()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _expired_promos integer := 0;
  _activated_from_queue integer := 0;
  _expired_subs integer := 0;
  _overdue_alerts integer := 0;
  _expiring_alerts integer := 0;
  _promo_row record;
  _next_queued_id uuid;
  _sub_row record;
  _pur_row record;
  _recipient_email text;
  _tier_label text;
BEGIN
  PERFORM set_config('sha_verse.trusted_verification_write', '1', true);

  -- A) Expire elapsed active verification promotions & remove from app_promotions
  FOR _promo_row IN
    SELECT *
    FROM public.verification_promotions
    WHERE status = 'active'
      AND expires_at IS NOT NULL
      AND expires_at <= now()
    FOR UPDATE
  LOOP
    UPDATE public.verification_promotions
    SET status = 'expired', updated_at = now()
    WHERE id = _promo_row.id;

    UPDATE public.verification_promotion_queue
    SET status = 'completed', updated_at = now()
    WHERE promotion_id = _promo_row.id;

    IF _promo_row.legacy_logo_request_id IS NOT NULL THEN
      UPDATE public.logo_status_requests
      SET status = 'completed', updated_at = now()
      WHERE id = _promo_row.legacy_logo_request_id;
    END IF;

    IF _promo_row.app_promotion_id IS NOT NULL THEN
      DELETE FROM public.app_promotions WHERE id = _promo_row.app_promotion_id;
    END IF;

    INSERT INTO public.notifications (user_id, title, message, category, action_url, metadata)
    VALUES (
      _promo_row.user_id,
      'App Logo Promotion Completed',
      format('Your %s-hour promotion "%s" has finished and the App Logo returned to default. Your Verified Tick remains active for your billing cycle.', _promo_row.duration_hours, _promo_row.title),
      'promotion',
      '/settings',
      jsonb_build_object('promotion_id', _promo_row.id)
    );

    SELECT u.email::text INTO _recipient_email FROM auth.users u WHERE u.id = _promo_row.user_id;
    PERFORM public.enqueue_verification_status_email(
      _recipient_email,
      'Sha-Verse: Your App Logo Status Promotion Has Completed',
      format('<div style="font-family:sans-serif;max-width:580px;margin:0 auto;padding:24px;"><h2>App Logo Promotion Completed</h2><p>Your %s-hour App Logo promotion <strong>&ldquo;%s&rdquo;</strong> has completed cleanly.</p><p>Your Verified Tick badge remains active on your channel until the end of your monthly subscription period.</p></div>', _promo_row.duration_hours, _promo_row.title),
      format('Your %s-hour App Logo promotion "%s" has completed.', _promo_row.duration_hours, _promo_row.title),
      'promotion_completed_expired',
      jsonb_build_object('promotion_id', _promo_row.id)
    );

    _expired_promos := _expired_promos + 1;
  END LOOP;

  -- Legacy logo_status_requests cleanup
  UPDATE public.logo_status_requests
  SET status = 'completed', updated_at = now()
  WHERE status IN ('approved', 'live')
    AND expires_at IS NOT NULL
    AND expires_at <= now();

  -- B) Advance FIFO queue if active slot is free
  IF NOT EXISTS (SELECT 1 FROM public.verification_promotions WHERE status = 'active') THEN
    LOOP
      SELECT id INTO _next_queued_id
      FROM public.verification_promotions
      WHERE status = 'scheduled'
      ORDER BY COALESCE(queue_position, 999999) ASC, created_at ASC
      LIMIT 1;

      EXIT WHEN _next_queued_id IS NULL;

      PERFORM public.internal_activate_promotion_now(_next_queued_id, NULL);
      IF EXISTS (SELECT 1 FROM public.verification_promotions WHERE id = _next_queued_id AND status = 'active') THEN
        _activated_from_queue := _activated_from_queue + 1;
        EXIT;
      END IF;
    END LOOP;
  END IF;

  -- C) Expire elapsed non-admin subscriptions & strip expired badges cleanly
  FOR _sub_row IN
    SELECT *
    FROM public.verification_subscriptions
    WHERE status = 'active'
      AND expires_at <= now()
    FOR UPDATE
  LOOP
    UPDATE public.verification_subscriptions
    SET status = 'expired', expired_notified_at = COALESCE(expired_notified_at, now()), updated_at = now()
    WHERE id = _sub_row.id;

    -- Cancel any queued unstarted promo belonging to the expired subscription (never consumes quota)
    UPDATE public.verification_promotions
    SET status = 'cancelled', failure_reason = 'Subscription expired before scheduled slot started', updated_at = now()
    WHERE subscription_id = _sub_row.id
      AND status IN ('pending', 'scheduled');

    UPDATE public.verification_promotion_queue
    SET status = 'cancelled', updated_at = now()
    WHERE subscription_id = _sub_row.id
      AND status = 'waiting';

    _tier_label := CASE WHEN _sub_row.plan_slug = 'gold' THEN 'Golden Tick' ELSE 'Blue Tick' END;

    INSERT INTO public.notifications (user_id, title, message, category, action_url, metadata)
    VALUES (
      _sub_row.user_id,
      format('%s Subscription Expired', _tier_label),
      format('Your 1-month %s subscription has ended and your verification badge was removed. Renew anytime in Settings & Themes.', _tier_label),
      'subscription',
      '/settings',
      jsonb_build_object('subscription_id', _sub_row.id)
    );

    SELECT u.email::text INTO _recipient_email FROM auth.users u WHERE u.id = _sub_row.user_id;
    PERFORM public.enqueue_verification_status_email(
      _recipient_email,
      format('Sha-Verse: Your %s Subscription Has Expired', _tier_label),
      format('<div style="font-family:sans-serif;max-width:580px;margin:0 auto;padding:24px;"><h2>Subscription Expired</h2><p>Your 1-month <strong>%s</strong> subscription ended on %s.</p><p>Your channel verification tick has been removed. You can renew anytime inside Settings &amp; Themes.</p></div>', _tier_label, to_char(_sub_row.expires_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM "IST"')),
      format('Your %s subscription expired on %s.', _tier_label, to_char(_sub_row.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI "UTC"')),
      'subscription_expired',
      jsonb_build_object('subscription_id', _sub_row.id)
    );

    _expired_subs := _expired_subs + 1;
  END LOOP;

  -- Keep channel/profile ticks synced on expiry (permanent App Admins excluded)
  PERFORM public.expire_elapsed_verification_ticks();

  -- D) Subscription Expiring Soon alerts (within 72 hours, deduped once per subscription)
  FOR _sub_row IN
    SELECT *
    FROM public.verification_subscriptions
    WHERE status = 'active'
      AND expiring_soon_notified_at IS NULL
      AND expires_at > now()
      AND expires_at <= now() + interval '72 hours'
    FOR UPDATE
  LOOP
    UPDATE public.verification_subscriptions
    SET expiring_soon_notified_at = now(), updated_at = now()
    WHERE id = _sub_row.id;

    _tier_label := CASE WHEN _sub_row.plan_slug = 'gold' THEN 'Golden Tick' ELSE 'Blue Tick' END;

    INSERT INTO public.notifications (user_id, title, message, category, action_url, metadata)
    VALUES (
      _sub_row.user_id,
      format('%s Expiring Soon', _tier_label),
      format('Your %s subscription expires on %s. Renew in Settings & Themes to keep your badge active.', _tier_label, to_char(_sub_row.expires_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM "IST"')),
      'subscription',
      '/settings',
      jsonb_build_object('subscription_id', _sub_row.id)
    );

    SELECT u.email::text INTO _recipient_email FROM auth.users u WHERE u.id = _sub_row.user_id;
    PERFORM public.enqueue_verification_status_email(
      _recipient_email,
      format('Sha-Verse: Your %s Subscription Expires Soon', _tier_label),
      format('<div style="font-family:sans-serif;max-width:580px;margin:0 auto;padding:24px;"><h2>Renewal Reminder</h2><p>Your <strong>%s</strong> subscription will expire on <strong>%s</strong>.</p><p>Renew in Settings &amp; Themes to continue displaying your badge without interruption.</p></div>', _tier_label, to_char(_sub_row.expires_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM "IST"')),
      format('Your %s subscription expires on %s. Renew inside Settings & Themes.', _tier_label, to_char(_sub_row.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI "UTC"')),
      'subscription_expiring_soon',
      jsonb_build_object('subscription_id', _sub_row.id)
    );

    _expiring_alerts := _expiring_alerts + 1;
  END LOOP;

  -- E) 15-Minute Overdue Admin Alert (NEVER auto-approves!)
  FOR _pur_row IN
    SELECT *
    FROM public.verification_purchases
    WHERE approval_status = 'pending'
      AND payment_status IN ('paid', 'pending_verification')
      AND overdue_notified_at IS NULL
      AND created_at <= now() - interval '15 minutes'
    FOR UPDATE
  LOOP
    UPDATE public.verification_purchases
    SET overdue_notified_at = now(), updated_at = now()
    WHERE id = _pur_row.id;

    PERFORM public.notify_app_admins_only(
      'Overdue Verification Approval (>15 mins)',
      format('Purchase %s (%s · ₹%s) exceeded the 15-minute review target and requires Admin decision.', _pur_row.receipt_number, _pur_row.plan_slug, _pur_row.amount_inr),
      'admin_overdue',
      '/admin?tab=verification'
    );

    INSERT INTO public.verification_audit_logs (
      actor_id, target_user_id, entity_type, entity_id, action, metadata
    ) VALUES (
      NULL,
      _pur_row.user_id,
      'verification_purchase',
      _pur_row.id::text,
      'admin_overdue_alert_triggered',
      jsonb_build_object('receipt_number', _pur_row.receipt_number, 'plan', _pur_row.plan_slug)
    );

    _overdue_alerts := _overdue_alerts + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'expired_promos', _expired_promos,
    'activated_from_queue', _activated_from_queue,
    'expired_subscriptions', _expired_subs,
    'expiring_soon_alerts', _expiring_alerts,
    'overdue_admin_alerts', _overdue_alerts
  );
END;
$$;

REVOKE ALL ON FUNCTION public.process_verification_lifecycle_ticks() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_verification_lifecycle_ticks() TO authenticated, service_role;

-- Schedule 1-minute cron tick when pg_cron is active
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN PERFORM cron.unschedule('expire-verification-ticks'); EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN PERFORM cron.unschedule('verification-lifecycle-ticks'); EXCEPTION WHEN OTHERS THEN NULL; END;
    BEGIN
      PERFORM cron.schedule(
        'verification-lifecycle-ticks',
        '* * * * *',
        'SELECT public.process_verification_lifecycle_ticks();'
      );
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;
END $$;

-- 14. Admin Action RPC on verification_purchases (verify_payment / approve / reject)
CREATE OR REPLACE FUNCTION public.admin_process_verification_purchase(
  p_purchase_id uuid,
  p_action text,
  p_reason text DEFAULT NULL,
  p_refund_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _action text := lower(trim(COALESCE(p_action, '')));
  _reason text := NULLIF(trim(COALESCE(p_reason, '')), '');
  _purchase public.verification_purchases;
  _sub public.verification_subscriptions;
  _prev_sub_id uuid;
  _started_at timestamptz := now();
  _expires_at timestamptz;
  _tier_label text;
  _promo_hours integer;
BEGIN
  IF _uid IS NULL OR NOT public.is_admin(_uid) THEN
    RAISE EXCEPTION 'forbidden: admin access required';
  END IF;
  IF _action NOT IN ('verify_payment', 'approve', 'reject', 'refund') THEN
    RAISE EXCEPTION 'Unsupported action: %', _action;
  END IF;

  SELECT * INTO _purchase
  FROM public.verification_purchases
  WHERE id = p_purchase_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase record not found';
  END IF;

  _tier_label := CASE WHEN _purchase.plan_slug = 'gold' THEN 'Golden Verified Tick' ELSE 'Blue Verified Tick' END;
  _promo_hours := _purchase.promo_hours_limit;

  IF _action = 'verify_payment' THEN
    IF _purchase.payment_status = 'paid' THEN
      RETURN jsonb_build_object('purchase', to_jsonb(_purchase), 'already_verified', true);
    END IF;
    IF _purchase.payment_status IN ('failed', 'refunded', 'cancelled') THEN
      RAISE EXCEPTION 'Cannot verify a % payment', _purchase.payment_status;
    END IF;

    UPDATE public.verification_purchases
    SET
      payment_status = 'paid',
      verified_by = _uid,
      verified_at = now(),
      updated_at = now()
    WHERE id = p_purchase_id
    RETURNING * INTO _purchase;

    INSERT INTO public.verification_audit_logs (
      actor_id, target_user_id, entity_type, entity_id, action, new_state
    ) VALUES (
      _uid, _purchase.user_id, 'verification_purchase', _purchase.id::text, 'payment_verified',
      jsonb_build_object('payment_status', 'paid', 'receipt_number', _purchase.receipt_number)
    );

    RETURN jsonb_build_object('purchase', to_jsonb(_purchase));
  END IF;

  IF _action = 'approve' THEN
    IF _purchase.approval_status = 'approved' THEN
      RETURN jsonb_build_object('purchase', to_jsonb(_purchase), 'already_approved', true);
    END IF;
    IF _purchase.approval_status IN ('rejected', 'cancelled') OR _purchase.payment_status IN ('failed', 'refunded', 'cancelled') THEN
      RAISE EXCEPTION 'Cannot approve a rejected, failed, cancelled, or refunded purchase';
    END IF;

    -- Calendar month extension if upgrading/renewing an active subscription, else 1 calendar month from now
    SELECT id, expires_at INTO _prev_sub_id, _expires_at
    FROM public.verification_subscriptions
    WHERE user_id = _purchase.user_id
      AND status = 'active'
      AND expires_at > now()
    ORDER BY expires_at DESC
    LIMIT 1
    FOR UPDATE;

    IF _prev_sub_id IS NOT NULL THEN
      -- Mark previous subscription superseded cleanly; new cycle runs 1 calendar month from now (or extend if same tier renewal)
      IF _purchase.is_renewal THEN
        _started_at := _expires_at;
        _expires_at := _expires_at + interval '1 month';
      ELSE
        _started_at := now();
        _expires_at := now() + interval '1 month';
        UPDATE public.verification_subscriptions
        SET status = 'expired', updated_at = now()
        WHERE id = _prev_sub_id;
      END IF;
    ELSE
      _started_at := now();
      _expires_at := now() + interval '1 month';
    END IF;

    UPDATE public.verification_purchases
    SET
      payment_status = 'paid',
      approval_status = 'approved',
      rejection_reason = NULL,
      verified_by = COALESCE(verified_by, _uid),
      verified_at = COALESCE(verified_at, now()),
      reviewed_by = _uid,
      reviewed_at = now(),
      updated_at = now()
    WHERE id = p_purchase_id
    RETURNING * INTO _purchase;

    IF _purchase.legacy_request_id IS NOT NULL THEN
      UPDATE public.verification_requests
      SET
        status = 'approved',
        rejection_reason = NULL,
        reviewed_by = _uid,
        reviewed_at = now(),
        approved_started_at = _started_at,
        approved_expires_at = _expires_at,
        updated_at = now()
      WHERE id = _purchase.legacy_request_id;
    END IF;

    INSERT INTO public.verification_subscriptions (
      user_id, channel_id, purchase_id, plan_slug, status, started_at, expires_at
    )
    VALUES (
      _purchase.user_id, _purchase.channel_id, _purchase.id, _purchase.plan_slug,
      'active', _started_at, _expires_at
    )
    RETURNING * INTO _sub;

    INSERT INTO public.verification_usage_quotas (
      user_id, subscription_id, plan_slug, quota_total, quota_used
    )
    VALUES (
      _purchase.user_id, _sub.id, _purchase.plan_slug, 1, 0
    )
    ON CONFLICT (subscription_id) DO NOTHING;

    PERFORM set_config('sha_verse.trusted_verification_write', '1', true);

    UPDATE public.channels
    SET
      verification_tier = CASE WHEN verification_is_admin OR public.is_admin(user_id) THEN 'gold' ELSE _purchase.plan_slug END,
      verification_started_at = LEAST(_started_at, now()),
      verification_expires_at = CASE WHEN verification_is_admin OR public.is_admin(user_id) THEN NULL ELSE _expires_at END,
      updated_at = now()
    WHERE user_id = _purchase.user_id;

    UPDATE public.profiles
    SET
      verification_tier = CASE WHEN verification_is_admin OR public.is_admin(id) THEN 'gold' ELSE _purchase.plan_slug END,
      verification_started_at = LEAST(_started_at, now()),
      verification_expires_at = CASE WHEN verification_is_admin OR public.is_admin(id) THEN NULL ELSE _expires_at END,
      updated_at = now()
    WHERE id = _purchase.user_id;

    INSERT INTO public.notifications (user_id, title, message, category, action_url, metadata)
    VALUES (
      _purchase.user_id,
      format('%s Activated', _tier_label),
      format('Your %s is active until %s. Includes 1x %sh App Logo promotion this cycle (Receipt %s).', _tier_label, to_char(_expires_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY'), _promo_hours, _purchase.receipt_number),
      'verification',
      '/settings',
      jsonb_build_object('purchase_id', _purchase.id, 'subscription_id', _sub.id, 'expires_at', _expires_at)
    );

    PERFORM public.enqueue_verification_status_email(
      _purchase.payer_email,
      format('Sha-Verse: %s Activated (Receipt %s)', _tier_label, _purchase.receipt_number),
      format('<div style="font-family:sans-serif;max-width:580px;margin:0 auto;padding:24px;"><h2>%s Activated</h2><p>Your payment of <strong>₹%s INR</strong> (Receipt: <strong>%s</strong>) has been approved.</p><p><strong>Active Until:</strong> %s<br/><strong>Included Promotion Quota:</strong> 1x %s-hour App Logo Status promotion</p></div>', _tier_label, _purchase.amount_inr, _purchase.receipt_number, to_char(_expires_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM "IST"'), _promo_hours),
      format('%s Activated. Receipt %s. Active until %s.', _tier_label, _purchase.receipt_number, to_char(_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI "UTC"')),
      'verification_approved',
      jsonb_build_object('purchase_id', _purchase.id, 'subscription_id', _sub.id)
    );

    INSERT INTO public.verification_audit_logs (
      actor_id, target_user_id, entity_type, entity_id, action, new_state
    ) VALUES (
      _uid, _purchase.user_id, 'verification_purchase', _purchase.id::text, 'verification_approved',
      jsonb_build_object('subscription_id', _sub.id, 'plan', _purchase.plan_slug, 'expires_at', _expires_at)
    );

    RETURN jsonb_build_object('purchase', to_jsonb(_purchase), 'subscription', to_jsonb(_sub));
  END IF;

  IF _action = 'reject' THEN
    IF length(COALESCE(_reason, '')) < 5 THEN
      RAISE EXCEPTION 'A valid rejection reason (at least 5 characters) is required';
    END IF;
    IF _purchase.approval_status = 'approved' THEN
      RAISE EXCEPTION 'Cannot reject an already approved purchase; use Refund/Revoke instead';
    END IF;

    UPDATE public.verification_purchases
    SET
      approval_status = 'rejected',
      rejection_reason = _reason,
      reviewed_by = _uid,
      reviewed_at = now(),
      updated_at = now()
    WHERE id = p_purchase_id
    RETURNING * INTO _purchase;

    IF _purchase.legacy_request_id IS NOT NULL THEN
      UPDATE public.verification_requests
      SET
        status = 'rejected',
        rejection_reason = _reason,
        reviewed_by = _uid,
        reviewed_at = now(),
        updated_at = now()
      WHERE id = _purchase.legacy_request_id;
    END IF;

    INSERT INTO public.notifications (user_id, title, message, category, action_url, metadata)
    VALUES (
      _purchase.user_id,
      format('%s Request Declined', _tier_label),
      format('Reason: %s (Receipt %s). Check your email for details.', _reason, _purchase.receipt_number),
      'verification',
      '/settings',
      jsonb_build_object('purchase_id', _purchase.id, 'reason', _reason)
    );

    PERFORM public.enqueue_verification_status_email(
      _purchase.payer_email,
      format('Sha-Verse: Verification Request Declined (%s)', _purchase.receipt_number),
      format('<div style="font-family:sans-serif;max-width:580px;margin:0 auto;padding:24px;"><h2>Verification Request Declined</h2><p>Your verification request for <strong>%s</strong> (Receipt: <strong>%s</strong>) was declined for the following reason:</p><blockquote style="border-left:4px solid #dc2626;padding:12px 16px;background:#fef2f2;color:#991b1b;">%s</blockquote></div>', _tier_label, _purchase.receipt_number, _reason),
      format('Verification Request Declined. Reason: %s (Receipt: %s).', _reason, _purchase.receipt_number),
      'verification_rejected',
      jsonb_build_object('purchase_id', _purchase.id, 'reason', _reason)
    );

    INSERT INTO public.verification_audit_logs (
      actor_id, target_user_id, entity_type, entity_id, action, reason
    ) VALUES (
      _uid, _purchase.user_id, 'verification_purchase', _purchase.id::text, 'verification_rejected', _reason
    );

    RETURN jsonb_build_object('purchase', to_jsonb(_purchase));
  END IF;

  -- Refund action
  IF length(COALESCE(_reason, '')) < 5 THEN
    RAISE EXCEPTION 'A refund reason (at least 5 characters) is required';
  END IF;
  IF _purchase.payment_status = 'refunded' THEN
    RAISE EXCEPTION 'This purchase is already refunded';
  END IF;

  UPDATE public.verification_purchases
  SET
    payment_status = 'refunded',
    approval_status = 'cancelled',
    updated_at = now()
  WHERE id = p_purchase_id
  RETURNING * INTO _purchase;

  UPDATE public.verification_subscriptions
  SET status = 'refunded', cancellation_reason = _reason, cancelled_at = now(), updated_at = now()
  WHERE purchase_id = _purchase.id AND status = 'active'
  RETURNING * INTO _sub;

  IF _sub.id IS NOT NULL THEN
    PERFORM set_config('sha_verse.trusted_verification_write', '1', true);
    UPDATE public.channels
    SET
      verification_tier = CASE WHEN verification_is_admin OR public.is_admin(user_id) THEN 'gold' ELSE 'none' END,
      verification_started_at = CASE WHEN verification_is_admin OR public.is_admin(user_id) THEN verification_started_at ELSE NULL END,
      verification_expires_at = NULL,
      updated_at = now()
    WHERE user_id = _purchase.user_id;

    UPDATE public.profiles
    SET
      verification_tier = CASE WHEN verification_is_admin OR public.is_admin(id) THEN 'gold' ELSE 'none' END,
      verification_started_at = CASE WHEN verification_is_admin OR public.is_admin(id) THEN verification_started_at ELSE NULL END,
      verification_expires_at = NULL,
      updated_at = now()
    WHERE id = _purchase.user_id;
  END IF;

  INSERT INTO public.verification_refunds (
    purchase_id, subscription_id, user_id, amount_inr, payment_method, provider_refund_id, reason, processed_by
  )
  VALUES (
    _purchase.id, _sub.id, _purchase.user_id, _purchase.amount_inr, _purchase.payment_method, p_refund_id, _reason, _uid
  );

  INSERT INTO public.notifications (user_id, title, message, category, action_url, metadata)
  VALUES (
    _purchase.user_id,
    format('Refund Recorded (₹%s)', _purchase.amount_inr),
    format('Refund for %s (%s) processed. Reason: %s', _tier_label, _purchase.receipt_number, _reason),
    'refund',
    '/settings',
    jsonb_build_object('purchase_id', _purchase.id, 'amount_inr', _purchase.amount_inr)
  );

  INSERT INTO public.verification_audit_logs (
    actor_id, target_user_id, entity_type, entity_id, action, reason
  ) VALUES (
    _uid, _purchase.user_id, 'verification_purchase', _purchase.id::text, 'purchase_refunded', _reason
  );

  RETURN jsonb_build_object('purchase', to_jsonb(_purchase));
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_process_verification_purchase(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_process_verification_purchase(uuid, text, text, text) TO authenticated;

-- 15. User Promotion Submission v2 (atomic checks, DOES NOT consume quota until live activation)
CREATE OR REPLACE FUNCTION public.submit_verification_promotion_v2(
  p_title text,
  p_text_content text DEFAULT NULL,
  p_background_color text DEFAULT 'linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)',
  p_media_url text DEFAULT '',
  p_link_url text DEFAULT NULL
)
RETURNS public.verification_promotions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _title text := trim(COALESCE(p_title, ''));
  _text text := NULLIF(trim(COALESCE(p_text_content, '')), '');
  _media text := trim(COALESCE(p_media_url, ''));
  _link text := NULLIF(trim(COALESCE(p_link_url, '')), '');
  _bg text := COALESCE(NULLIF(trim(COALESCE(p_background_color, '')), ''), 'linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)');
  _sub public.verification_subscriptions;
  _quota public.verification_usage_quotas;
  _channel record;
  _created public.verification_promotions;
  _duration integer;
  _email text;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  PERFORM public.process_verification_lifecycle_ticks();

  IF length(_title) < 2 OR length(_title) > 100 THEN
    RAISE EXCEPTION 'Promotion headline must be 2 to 100 characters';
  END IF;
  IF _text IS NULL AND _media = '' THEN
    RAISE EXCEPTION 'Provide either status text or a media URL';
  END IF;
  IF _link IS NOT NULL AND _link !~ '^https?://' THEN
    RAISE EXCEPTION 'Optional link must begin with http:// or https://';
  END IF;

  SELECT * INTO _sub
  FROM public.verification_subscriptions
  WHERE user_id = _uid AND status = 'active' AND expires_at > now()
  ORDER BY expires_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'An active Blue Tick or Golden Tick subscription is required to request an App Logo promotion';
  END IF;

  SELECT * INTO _quota
  FROM public.verification_usage_quotas
  WHERE subscription_id = _sub.id
  FOR UPDATE;

  IF _quota.id IS NOT NULL AND _quota.quota_used >= _quota.quota_total THEN
    RAISE EXCEPTION 'Billing cycle promotion quota already used (1 of 1 used for this subscription cycle)';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.verification_promotions
    WHERE subscription_id = _sub.id
      AND status IN ('pending', 'scheduled', 'active')
  ) THEN
    RAISE EXCEPTION 'You already have an active, queued, or pending App Logo promotion request for this billing cycle';
  END IF;

  SELECT id, name INTO _channel
  FROM public.channels
  WHERE user_id = _uid
  ORDER BY created_at ASC
  LIMIT 1;

  _duration := CASE WHEN _sub.plan_slug = 'gold' THEN 12 ELSE 6 END;

  INSERT INTO public.verification_promotions (
    user_id, channel_id, subscription_id, plan_slug, duration_hours,
    title, text_content, background_color, media_url,
    media_type, link_url, status
  )
  VALUES (
    _uid, COALESCE(_channel.id, _sub.channel_id), _sub.id, _sub.plan_slug, _duration,
    _title, COALESCE(_text, _title), _bg, _media,
    CASE WHEN _media <> '' THEN 'image' ELSE 'text' END, _link, 'pending'
  )
  RETURNING * INTO _created;

  INSERT INTO public.notifications (user_id, title, message, category, action_url, metadata)
  VALUES (
    _uid,
    'Promotion Request Submitted',
    format('Your %s-hour App Logo promotion "%s" has been submitted for App Admin review. Your monthly quota is preserved until activation.', _duration, _title),
    'promotion',
    '/settings',
    jsonb_build_object('promotion_id', _created.id)
  );

  PERFORM public.notify_app_admins_only(
    format('New %sh App Logo Promotion Request', _duration),
    format('%s (%s Tick) submitted "%s". Review in Admin Panel.', COALESCE(_channel.name, 'Verified Channel'), CASE WHEN _sub.plan_slug = 'gold' THEN 'Golden' ELSE 'Blue' END, _title),
    'admin_verification',
    '/admin?tab=verification'
  );

  SELECT u.email::text INTO _email FROM auth.users u WHERE u.id = _uid;
  PERFORM public.enqueue_verification_status_email(
    _email,
    'Sha-Verse: App Logo Promotion Request Received',
    format('<div style="font-family:sans-serif;max-width:580px;margin:0 auto;padding:24px;"><h2>Promotion Request Submitted</h2><p>Your <strong>%s-hour</strong> App Logo Status promotion <strong>&ldquo;%s&rdquo;</strong> is queued for App Admin review.</p><p>Note: Your 1-per-cycle promotion quota is only consumed once the promotion activates.</p></div>', _duration, _title),
    format('Your %s-hour App Logo promotion "%s" was submitted for review.', _duration, _title),
    'promotion_request_submitted',
    jsonb_build_object('promotion_id', _created.id)
  );

  RETURN _created;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.submit_verification_promotion_v2(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_verification_promotion_v2(text, text, text, text, text) TO authenticated;

-- 16. Admin Promotion Action RPC (approve -> active or FIFO queue, reject, cancel)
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
  _action text := lower(trim(COALESCE(p_action, '')));
  _reason text := NULLIF(trim(COALESCE(p_reason, '')), '');
  _promo public.verification_promotions;
  _next_order integer;
  _email text;
BEGIN
  IF _uid IS NULL OR NOT public.is_admin(_uid) THEN
    RAISE EXCEPTION 'forbidden: admin access required';
  END IF;
  IF _action NOT IN ('approve', 'reject', 'cancel', 'reorder') THEN
    RAISE EXCEPTION 'Unsupported promotion action';
  END IF;

  PERFORM public.process_verification_lifecycle_ticks();

  SELECT * INTO _promo
  FROM public.verification_promotions
  WHERE id = p_promotion_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Promotion request not found';
  END IF;

  SELECT u.email::text INTO _email FROM auth.users u WHERE u.id = _promo.user_id;

  IF _action = 'approve' THEN
    IF _promo.status <> 'pending' THEN
      RAISE EXCEPTION 'Only pending promotions can be approved (current: %)', _promo.status;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.verification_promotions WHERE status = 'active') THEN
      _promo := public.internal_activate_promotion_now(_promo.id, _uid);
      RETURN jsonb_build_object('promotion', to_jsonb(_promo), 'queued', false);
    END IF;

    SELECT COALESCE(MAX(queue_position), 0) + 1
    INTO _next_order
    FROM public.verification_promotions
    WHERE status = 'scheduled';

    UPDATE public.verification_promotions
    SET
      status = 'scheduled',
      queue_position = _next_order,
      reviewed_by = _uid,
      reviewed_at = now(),
      rejection_reason = NULL,
      updated_at = now()
    WHERE id = _promo.id
    RETURNING * INTO _promo;

    INSERT INTO public.verification_promotion_queue (
      promotion_id, user_id, subscription_id, queue_order, status
    )
    VALUES (
      _promo.id, _promo.user_id, _promo.subscription_id, _next_order, 'waiting'
    )
    ON CONFLICT (promotion_id) DO UPDATE SET
      queue_order = EXCLUDED.queue_order,
      status = 'waiting',
      updated_at = now();

    PERFORM public.recalculate_promotion_queue_windows();
    SELECT * INTO _promo FROM public.verification_promotions WHERE id = p_promotion_id;

    INSERT INTO public.notifications (user_id, title, message, category, action_url, metadata)
    VALUES (
      _promo.user_id,
      format('Promotion Approved & Queued (#%s)', _promo.queue_position),
      format('Your %sh promotion "%s" is approved and scheduled to start around %s for a full %s hours.', _promo.duration_hours, _promo.title, to_char(_promo.scheduled_start_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon, HH12:MI AM "IST"'), _promo.duration_hours),
      'promotion',
      '/settings',
      jsonb_build_object('promotion_id', _promo.id, 'queue_position', _promo.queue_position)
    );

    PERFORM public.enqueue_verification_status_email(
      _email,
      format('Sha-Verse: Promotion Approved & Scheduled (Queue #%s)', _promo.queue_position),
      format('<div style="font-family:sans-serif;max-width:580px;margin:0 auto;padding:24px;"><h2>Promotion Approved &amp; Queued</h2><p>Your <strong>%s-hour</strong> promotion <strong>&ldquo;%s&rdquo;</strong> has been approved!</p><p>Another promotion is currently live, so yours is scheduled at <strong>Queue #%s</strong>:<br/><strong>Estimated Start:</strong> %s<br/><strong>Estimated End:</strong> %s</p></div>', _promo.duration_hours, _promo.title, _promo.queue_position, to_char(_promo.scheduled_start_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM "IST"'), to_char(_promo.scheduled_end_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM "IST"')),
      format('Your %sh promotion "%s" is approved and queued (#%s).', _promo.duration_hours, _promo.title, _promo.queue_position),
      'promotion_approved_scheduled',
      jsonb_build_object('promotion_id', _promo.id, 'queue_position', _promo.queue_position)
    );

    INSERT INTO public.verification_audit_logs (
      actor_id, target_user_id, entity_type, entity_id, action, new_state
    ) VALUES (
      _uid, _promo.user_id, 'verification_promotion', _promo.id::text, 'promotion_scheduled',
      jsonb_build_object('queue_position', _promo.queue_position, 'scheduled_start_at', _promo.scheduled_start_at)
    );

    RETURN jsonb_build_object('promotion', to_jsonb(_promo), 'queued', true);
  END IF;

  IF _action = 'reject' THEN
    IF length(COALESCE(_reason, '')) < 5 THEN
      RAISE EXCEPTION 'A valid rejection reason (at least 5 characters) is required';
    END IF;
    IF _promo.status NOT IN ('pending', 'scheduled') THEN
      RAISE EXCEPTION 'Only pending or queued promotions can be rejected';
    END IF;

    UPDATE public.verification_promotions
    SET
      status = 'rejected',
      queue_position = NULL,
      scheduled_start_at = NULL,
      scheduled_end_at = NULL,
      rejection_reason = _reason,
      reviewed_by = _uid,
      reviewed_at = now(),
      updated_at = now()
    WHERE id = _promo.id
    RETURNING * INTO _promo;

    UPDATE public.verification_promotion_queue
    SET status = 'cancelled', updated_at = now()
    WHERE promotion_id = _promo.id;

    PERFORM public.recalculate_promotion_queue_windows();

    INSERT INTO public.notifications (user_id, title, message, category, action_url, metadata)
    VALUES (
      _promo.user_id,
      'App Logo Promotion Declined',
      format('Reason: %s. Your monthly promotion quota was NOT consumed so you may revise & resubmit.', _reason),
      'promotion',
      '/settings',
      jsonb_build_object('promotion_id', _promo.id, 'reason', _reason)
    );

    PERFORM public.enqueue_verification_status_email(
      _email,
      'Sha-Verse: App Logo Promotion Request Declined',
      format('<div style="font-family:sans-serif;max-width:580px;margin:0 auto;padding:24px;"><h2>Promotion Request Declined</h2><p>Your App Logo promotion request <strong>&ldquo;%s&rdquo;</strong> was declined for the following reason:</p><blockquote style="border-left:4px solid #dc2626;padding:12px 16px;background:#fef2f2;color:#991b1b;">%s</blockquote><p>Your monthly promotion quota was <strong>not consumed</strong>, so you can edit your promotion and submit again.</p></div>', _promo.title, _reason),
      format('Promotion "%s" declined. Reason: %s. Your quota was not consumed.', _promo.title, _reason),
      'promotion_rejected',
      jsonb_build_object('promotion_id', _promo.id, 'reason', _reason)
    );

    INSERT INTO public.verification_audit_logs (
      actor_id, target_user_id, entity_type, entity_id, action, reason
    ) VALUES (
      _uid, _promo.user_id, 'verification_promotion', _promo.id::text, 'promotion_rejected', _reason
    );

    RETURN jsonb_build_object('promotion', to_jsonb(_promo));
  END IF;

  IF _action = 'cancel' THEN
    UPDATE public.verification_promotions
    SET
      status = 'cancelled',
      queue_position = NULL,
      failure_reason = COALESCE(_reason, 'Cancelled by Admin'),
      updated_at = now()
    WHERE id = _promo.id
    RETURNING * INTO _promo;

    UPDATE public.verification_promotion_queue
    SET status = 'cancelled', updated_at = now()
    WHERE promotion_id = _promo.id;

    IF _promo.app_promotion_id IS NOT NULL THEN
      DELETE FROM public.app_promotions WHERE id = _promo.app_promotion_id;
    END IF;

    PERFORM public.recalculate_promotion_queue_windows();
    PERFORM public.process_verification_lifecycle_ticks();

    INSERT INTO public.verification_audit_logs (
      actor_id, target_user_id, entity_type, entity_id, action, reason
    ) VALUES (
      _uid, _promo.user_id, 'verification_promotion', _promo.id::text, 'promotion_cancelled', COALESCE(_reason, 'Cancelled by Admin')
    );

    RETURN jsonb_build_object('promotion', to_jsonb(_promo));
  END IF;

  -- reorder queued item
  IF _promo.status <> 'scheduled' OR p_new_position IS NULL OR p_new_position < 1 THEN
    RAISE EXCEPTION 'Reorder requires a scheduled promotion and position >= 1';
  END IF;

  UPDATE public.verification_promotions
  SET queue_position = p_new_position, updated_at = now()
  WHERE id = _promo.id;

  PERFORM public.recalculate_promotion_queue_windows();
  SELECT * INTO _promo FROM public.verification_promotions WHERE id = p_promotion_id;

  RETURN jsonb_build_object('promotion', to_jsonb(_promo));
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_manage_verification_promotion(uuid, text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_manage_verification_promotion(uuid, text, text, integer) TO authenticated;

-- Backfill existing legacy approved verification_requests into normalized subscriptions/quotas safely
DO $$
DECLARE
  _req record;
  _pur_id uuid;
  _sub_id uuid;
BEGIN
  FOR _req IN
    SELECT * FROM public.verification_requests
    WHERE NOT EXISTS (
      SELECT 1 FROM public.verification_purchases vp WHERE vp.legacy_request_id = verification_requests.id
    )
  LOOP
    INSERT INTO public.verification_purchases (
      user_id, channel_id, plan_slug, amount_inr, currency, promo_hours_limit,
      payment_method, payment_status, approval_status, payment_reference, utr_reference,
      payer_account_name, payer_account_last4, payer_ifsc_code, payer_bank_name,
      payer_branch_name, payer_email, receipt_number, rejection_reason,
      reviewed_by, reviewed_at, legacy_request_id, created_at, updated_at
    )
    VALUES (
      _req.user_id,
      _req.channel_id,
      _req.requested_tier,
      _req.amount_inr,
      'INR',
      _req.logo_status_hours,
      'bank_transfer',
      CASE WHEN _req.status = 'approved' OR _req.status = 'expired' THEN 'paid'
           WHEN _req.status = 'rejected' THEN 'failed'
           ELSE 'pending_verification' END,
      CASE WHEN _req.status = 'approved' OR _req.status = 'expired' THEN 'approved'
           WHEN _req.status = 'rejected' THEN 'rejected'
           ELSE 'pending' END,
      'BT-' || upper(substr(replace(_req.id::text, '-', ''), 1, 10)),
      _req.utr_reference,
      _req.payer_account_name,
      right(_req.payer_account_number, 4),
      _req.payer_ifsc_code,
      _req.payer_bank_name,
      _req.payer_branch_name,
      _req.payer_email,
      'SV-' || upper(substr(replace(_req.id::text, '-', ''), 1, 12)),
      _req.rejection_reason,
      _req.reviewed_by,
      _req.reviewed_at,
      _req.id,
      _req.created_at,
      _req.updated_at
    )
    ON CONFLICT DO NOTHING
    RETURNING id INTO _pur_id;

    IF _pur_id IS NOT NULL AND _req.status IN ('approved', 'expired') AND _req.approved_expires_at IS NOT NULL THEN
      INSERT INTO public.verification_subscriptions (
        user_id, channel_id, purchase_id, plan_slug, status, started_at, expires_at
      )
      VALUES (
        _req.user_id,
        _req.channel_id,
        _pur_id,
        _req.requested_tier,
        CASE WHEN _req.approved_expires_at > now() THEN 'active' ELSE 'expired' END,
        COALESCE(_req.approved_started_at, _req.created_at),
        _req.approved_expires_at
      )
      RETURNING id INTO _sub_id;

      IF _sub_id IS NOT NULL THEN
        INSERT INTO public.verification_usage_quotas (
          user_id, subscription_id, plan_slug, quota_total, quota_used
        )
        VALUES (
          _req.user_id,
          _sub_id,
          _req.requested_tier,
          1,
          CASE WHEN EXISTS (
            SELECT 1 FROM public.logo_status_requests lr
            WHERE lr.verification_request_id = _req.id AND lr.status IN ('live', 'completed')
          ) THEN 1 ELSE 0 END
        )
        ON CONFLICT (subscription_id) DO NOTHING;
      END IF;
    END IF;
  END LOOP;
END $$;

-- 16b. Public Directory RPC (resolves permanent App Admin Golden Ticks + paid Blue/Golden Channels)
CREATE OR REPLACE FUNCTION public.get_verified_channels_directory()
RETURNS TABLE (
  channel_id uuid,
  user_id uuid,
  verification_tier text,
  is_permanent_admin boolean,
  verification_started_at timestamptz,
  verification_expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.expire_elapsed_verification_ticks();

  RETURN QUERY
  WITH active_subs AS (
    SELECT DISTINCT ON (s.user_id)
      s.user_id,
      s.channel_id,
      s.plan_slug,
      s.started_at,
      s.expires_at
    FROM public.verification_subscriptions s
    WHERE s.status = 'active'
      AND s.expires_at > now()
    ORDER BY s.user_id, s.expires_at DESC
  )
  SELECT
    c.id AS channel_id,
    c.user_id,
    CASE
      WHEN c.verification_is_admin OR public.is_admin(c.user_id) THEN 'gold'
      WHEN c.verification_tier IN ('blue', 'gold')
        AND c.verification_expires_at IS NOT NULL
        AND c.verification_expires_at > now() THEN c.verification_tier
      WHEN sub.plan_slug IN ('blue', 'gold') THEN sub.plan_slug
      ELSE 'none'
    END AS verification_tier,
    (c.verification_is_admin OR public.is_admin(c.user_id)) AS is_permanent_admin,
    COALESCE(c.verification_started_at, sub.started_at) AS verification_started_at,
    CASE
      WHEN c.verification_is_admin OR public.is_admin(c.user_id) THEN NULL::timestamptz
      ELSE COALESCE(c.verification_expires_at, sub.expires_at)
    END AS verification_expires_at
  FROM public.channels c
  LEFT JOIN active_subs sub
    ON sub.channel_id = c.id OR sub.user_id = c.user_id
  WHERE c.verification_is_admin = true
     OR public.is_admin(c.user_id)
     OR (
       c.verification_tier IN ('blue', 'gold')
       AND c.verification_expires_at IS NOT NULL
       AND c.verification_expires_at > now()
     )
     OR sub.user_id IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.get_verified_channels_directory() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_verified_channels_directory() TO anon, authenticated;

-- 17. Enable Realtime replication for verification tables
ALTER TABLE public.platform_payment_settings REPLICA IDENTITY FULL;
ALTER TABLE public.verification_requests REPLICA IDENTITY FULL;
ALTER TABLE public.logo_status_requests REPLICA IDENTITY FULL;
ALTER TABLE public.verification_purchases REPLICA IDENTITY FULL;
ALTER TABLE public.verification_subscriptions REPLICA IDENTITY FULL;
ALTER TABLE public.verification_promotions REPLICA IDENTITY FULL;
ALTER TABLE public.verification_promotion_queue REPLICA IDENTITY FULL;
ALTER TABLE public.verification_usage_quotas REPLICA IDENTITY FULL;
ALTER TABLE public.verification_refunds REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.platform_payment_settings; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.verification_requests; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.logo_status_requests; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.verification_purchases; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.verification_subscriptions; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.verification_promotions; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.verification_promotion_queue; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.verification_usage_quotas; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.verification_refunds; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END $$;
