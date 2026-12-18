-- ============================================================================
-- SHA-VERSE BOOKSHELF: Meta-Style Channel Verification Tick System & Bank Checkout
-- Includes:
--   * Blue Tick (₹750 / 30 days, 1x 6h App Logo status request per active cycle)
--   * Golden Tick (₹950 / 30 days, 1x 12h App Logo status request per active cycle)
--   * App Admin Channel permanently displays Golden Tick
--   * Automatic removal on cycle expiry
--   * Admin-only private notifications for payment & logo status requests
--   * Mandatory rejection reason + transactional email queue dispatch
-- ============================================================================

-- 1. Extend notifications category constraint safely
DO $$
DECLARE
  _constraint_name text;
BEGIN
  IF to_regclass('public.notifications') IS NOT NULL THEN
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
        'verification', 'admin_verification', 'logo_status'
      ));
  END IF;
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

-- 2. Verification status columns on channels & profiles
ALTER TABLE public.channels
  ADD COLUMN IF NOT EXISTS verification_tier text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS verification_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS verification_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS verification_is_admin boolean NOT NULL DEFAULT false;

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
  ADD COLUMN IF NOT EXISTS verification_is_admin boolean NOT NULL DEFAULT false;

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

-- 3. Anti-tamper triggers so users cannot forge their own tick + App Admins always stay Golden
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

-- Sync permanent Golden Tick whenever admin role is added/removed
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

-- Backfill existing Root Owner & existing App Admins permanently to Golden Tick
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

-- 4. Platform Bank Account Settings (Admin-configured, authenticated read, admin write)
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

-- 5. Verification Subscription Requests Table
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

CREATE INDEX IF NOT EXISTS idx_verification_requests_user_created
  ON public.verification_requests(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_verification_requests_status_created
  ON public.verification_requests(status, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_verification_requests_one_pending_per_user
  ON public.verification_requests(user_id)
  WHERE status = 'pending';

ALTER TABLE public.verification_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own verification requests and admins read all" ON public.verification_requests;
CREATE POLICY "Users read own verification requests and admins read all"
  ON public.verification_requests FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin(auth.uid()));

DROP POLICY IF EXISTS "Users submit own verification requests" ON public.verification_requests;
CREATE POLICY "Users submit own verification requests"
  ON public.verification_requests FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND status = 'pending'
    AND guidelines_accepted = true
    AND terms_accepted = true
    AND (
      (requested_tier = 'blue' AND amount_inr = 750 AND logo_status_hours = 6)
      OR (requested_tier = 'gold' AND amount_inr = 950 AND logo_status_hours = 12)
    )
  );

DROP POLICY IF EXISTS "Only admins update verification requests" ON public.verification_requests;
CREATE POLICY "Only admins update verification requests"
  ON public.verification_requests FOR UPDATE
  TO authenticated
  USING (public.is_admin(auth.uid()))
  WITH CHECK (public.is_admin(auth.uid()));

-- 6. App Logo Status Requests Table (Strictly once per active 30-day cycle)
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

CREATE INDEX IF NOT EXISTS idx_logo_status_requests_user_created
  ON public.logo_status_requests(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_logo_status_requests_status_created
  ON public.logo_status_requests(status, created_at DESC);

-- Strictly once per monthly billing cycle (unless previously rejected)
CREATE UNIQUE INDEX IF NOT EXISTS idx_logo_status_once_per_cycle
  ON public.logo_status_requests(user_id, cycle_started_at)
  WHERE status IN ('pending', 'approved', 'live', 'completed');

ALTER TABLE public.logo_status_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own logo status requests and admins read all" ON public.logo_status_requests;
CREATE POLICY "Users read own logo status requests and admins read all"
  ON public.logo_status_requests FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id OR public.is_admin(auth.uid()));

DROP POLICY IF EXISTS "Users submit own logo status requests" ON public.logo_status_requests;
CREATE POLICY "Users submit own logo status requests"
  ON public.logo_status_requests FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND status = 'pending'
    AND (
      (tier = 'blue' AND duration_hours = 6)
      OR (tier = 'gold' AND duration_hours = 12)
    )
  );

DROP POLICY IF EXISTS "Only admins update logo status requests" ON public.logo_status_requests;
CREATE POLICY "Only admins update logo status requests"
  ON public.logo_status_requests FOR UPDATE
  TO authenticated
  USING (public.is_admin(auth.uid()))
  WITH CHECK (public.is_admin(auth.uid()));

-- Updated-at triggers
DROP TRIGGER IF EXISTS trg_verification_requests_updated_at ON public.verification_requests;
CREATE TRIGGER trg_verification_requests_updated_at
  BEFORE UPDATE ON public.verification_requests
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_logo_status_requests_updated_at ON public.logo_status_requests;
CREATE TRIGGER trg_logo_status_requests_updated_at
  BEFORE UPDATE ON public.logo_status_requests
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- 7. Helper: Automatic tick expiration when duration finishes (excludes permanent App Admins)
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
    AND verification_tier <> 'none'
    AND verification_expires_at IS NOT NULL
    AND verification_expires_at <= now();

  UPDATE public.verification_requests
  SET
    status = 'expired',
    updated_at = now()
  WHERE status = 'approved'
    AND approved_expires_at IS NOT NULL
    AND approved_expires_at <= now();

  UPDATE public.logo_status_requests
  SET
    status = 'completed',
    updated_at = now()
  WHERE status IN ('approved', 'live')
    AND expires_at IS NOT NULL
    AND expires_at <= now();

  RETURN _expired_channels;
END;
$$;

-- Optional background sweep every 5 minutes if pg_cron is enabled
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      PERFORM cron.unschedule('expire-verification-ticks');
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
    BEGIN
      PERFORM cron.schedule(
        'expire-verification-ticks',
        '*/5 * * * *',
        'SELECT public.expire_elapsed_verification_ticks();'
      );
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;
END $$;

-- 8. Helper: Admin-only notifications (NEVER visible to ordinary users)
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

-- 9. Helper: Transactional email queue dispatch (for rejection reasons & approvals)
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

-- 10. Public directory RPC for channel Verification Badges across Bookshelf & Channel pages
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
  SELECT
    c.id AS channel_id,
    c.user_id,
    CASE
      WHEN c.verification_is_admin OR public.is_admin(c.user_id) THEN 'gold'
      WHEN c.verification_tier IN ('blue', 'gold')
        AND c.verification_expires_at IS NOT NULL
        AND c.verification_expires_at > now() THEN c.verification_tier
      ELSE 'none'
    END AS verification_tier,
    (c.verification_is_admin OR public.is_admin(c.user_id)) AS is_permanent_admin,
    c.verification_started_at,
    CASE
      WHEN c.verification_is_admin OR public.is_admin(c.user_id) THEN NULL::timestamptz
      ELSE c.verification_expires_at
    END AS verification_expires_at
  FROM public.channels c
  WHERE c.verification_is_admin = true
     OR public.is_admin(c.user_id)
     OR (
       c.verification_tier IN ('blue', 'gold')
       AND c.verification_expires_at IS NOT NULL
       AND c.verification_expires_at > now()
     );
END;
$$;

REVOKE ALL ON FUNCTION public.get_verified_channels_directory() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_verified_channels_directory() TO anon, authenticated;

-- 11. Admin RPC: Save/Update Official Platform Bank Account Details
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
    1,
    _holder,
    _acct,
    _ifsc,
    _bank,
    _branch,
    _upi,
    COALESCE(_inst, 'Transfer the exact plan amount via IMPS / NEFT / RTGS / Bank Transfer and submit your UTR reference below for 10–15 min verification.'),
    _uid,
    now()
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

-- 12. User RPC: Submit Blue (₹750) or Golden (₹950) Tick Bank Payment Request
CREATE OR REPLACE FUNCTION public.submit_verification_request(
  p_requested_tier text,
  p_payer_account_name text,
  p_payer_account_number text,
  p_payer_ifsc_code text,
  p_payer_bank_name text,
  p_payer_branch_name text,
  p_utr_reference text,
  p_payer_email text,
  p_guidelines_accepted boolean,
  p_terms_accepted boolean
)
RETURNS public.verification_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _tier text := lower(trim(COALESCE(p_requested_tier, '')));
  _amount integer;
  _hours integer;
  _acct_name text := trim(COALESCE(p_payer_account_name, ''));
  _acct_num text := regexp_replace(COALESCE(p_payer_account_number, ''), '[^0-9]', '', 'g');
  _ifsc text := upper(regexp_replace(COALESCE(p_payer_ifsc_code, ''), '[^A-Za-z0-9]', '', 'g'));
  _bank_name text := trim(COALESCE(p_payer_bank_name, ''));
  _branch_name text := trim(COALESCE(p_payer_branch_name, ''));
  _utr text := upper(regexp_replace(COALESCE(p_utr_reference, ''), '[^A-Za-z0-9_-]', '', 'g'));
  _email text;
  _channel_id uuid;
  _channel_name text;
  _created public.verification_requests;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF _tier NOT IN ('blue', 'gold') THEN RAISE EXCEPTION 'Select Blue Tick (₹750) or Golden Tick (₹950)'; END IF;
  IF NOT COALESCE(p_guidelines_accepted, false) OR NOT COALESCE(p_terms_accepted, false) THEN
    RAISE EXCEPTION 'Please accept both Verification Guidelines and Terms & Conditions';
  END IF;
  IF length(_acct_name) < 3 THEN RAISE EXCEPTION 'Account holder name is required'; END IF;
  IF length(_acct_num) < 9 OR length(_acct_num) > 18 THEN RAISE EXCEPTION 'Account number must be 9-18 digits'; END IF;
  IF _ifsc !~ '^[A-Z]{4}0[A-Z0-9]{6}$' THEN RAISE EXCEPTION 'Enter a valid 11-character IFSC code'; END IF;
  IF length(_bank_name) < 2 THEN RAISE EXCEPTION 'Bank name is required'; END IF;
  IF length(_utr) < 6 THEN RAISE EXCEPTION 'Transaction UTR reference is required'; END IF;

  IF EXISTS (SELECT 1 FROM public.verification_requests WHERE user_id = _uid AND status = 'pending') THEN
    RAISE EXCEPTION 'You already have a verification payment request awaiting App Admin review';
  END IF;

  _amount := CASE WHEN _tier = 'gold' THEN 950 ELSE 750 END;
  _hours := CASE WHEN _tier = 'gold' THEN 12 ELSE 6 END;

  SELECT u.email::text INTO _email FROM auth.users u WHERE u.id = _uid;
  _email := COALESCE(NULLIF(lower(trim(COALESCE(p_payer_email, ''))), ''), _email);

  SELECT c.id, c.name INTO _channel_id, _channel_name
  FROM public.channels c
  WHERE c.user_id = _uid
  ORDER BY c.created_at ASC
  LIMIT 1;

  INSERT INTO public.verification_requests (
    user_id, channel_id, requested_tier, amount_inr, logo_status_hours,
    payer_account_name, payer_account_number, payer_ifsc_code, payer_bank_name, payer_branch_name,
    utr_reference, payer_email, guidelines_accepted, terms_accepted, status
  )
  VALUES (
    _uid, _channel_id, _tier, _amount, _hours,
    _acct_name, _acct_num, _ifsc, _bank_name, _branch_name,
    _utr, _email, true, true, 'pending'
  )
  RETURNING * INTO _created;

  -- Notify App Admins ONLY (ordinary users never receive this alert)
  PERFORM public.notify_app_admins_only(
    format('New %s Verification Payment (₹%s)', CASE WHEN _tier = 'gold' THEN 'Golden Tick' ELSE 'Blue Tick' END, _amount),
    format('%s (%s) paid ₹%s via %s · UTR %s. Review in Admin Panel.', _acct_name, COALESCE(_channel_name, 'Creator Channel'), _amount, _bank_name, _utr),
    'admin_verification',
    '/admin?tab=verification'
  );

  RETURN _created;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.submit_verification_request(text, text, text, text, text, text, text, text, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_verification_request(text, text, text, text, text, text, text, text, boolean, boolean) TO authenticated;

-- 13. Admin RPC: Accept or Reject Verification Request (triggers live update + rejection email)
CREATE OR REPLACE FUNCTION public.admin_review_verification_request(
  p_request_id uuid,
  p_decision text,
  p_rejection_reason text DEFAULT NULL
)
RETURNS public.verification_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _decision text := lower(trim(COALESCE(p_decision, '')));
  _reason text := NULLIF(trim(COALESCE(p_rejection_reason, '')), '');
  _req public.verification_requests;
  _recipient_email text;
  _started_at timestamptz := now();
  _expires_at timestamptz := now() + interval '30 days';
  _tier_label text;
BEGIN
  IF _uid IS NULL OR NOT public.is_admin(_uid) THEN
    RAISE EXCEPTION 'forbidden: admin access required';
  END IF;
  IF _decision NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Decision must be approve or reject';
  END IF;

  SELECT * INTO _req FROM public.verification_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Verification request not found';
  END IF;
  IF _req.status <> 'pending' THEN
    RAISE EXCEPTION 'This request has already been reviewed (%).', _req.status;
  END IF;

  IF _decision = 'reject' AND length(COALESCE(_reason, '')) < 5 THEN
    RAISE EXCEPTION 'A valid rejection reason (at least 5 characters) is required and will be emailed to the user';
  END IF;

  SELECT COALESCE(NULLIF(_req.payer_email, ''), u.email::text)
  INTO _recipient_email
  FROM auth.users u
  WHERE u.id = _req.user_id;

  _tier_label := CASE WHEN _req.requested_tier = 'gold' THEN 'Golden Verified Tick' ELSE 'Blue Verified Tick' END;

  IF _decision = 'approve' THEN
    UPDATE public.verification_requests
    SET
      status = 'approved',
      rejection_reason = NULL,
      reviewed_by = _uid,
      reviewed_at = now(),
      approved_started_at = _started_at,
      approved_expires_at = _expires_at,
      updated_at = now()
    WHERE id = p_request_id
    RETURNING * INTO _req;

    PERFORM set_config('sha_verse.trusted_verification_write', '1', true);

    UPDATE public.channels
    SET
      verification_tier = CASE WHEN verification_is_admin OR public.is_admin(user_id) THEN 'gold' ELSE _req.requested_tier END,
      verification_started_at = _started_at,
      verification_expires_at = CASE WHEN verification_is_admin OR public.is_admin(user_id) THEN NULL ELSE _expires_at END,
      updated_at = now()
    WHERE user_id = _req.user_id;

    UPDATE public.profiles
    SET
      verification_tier = CASE WHEN verification_is_admin OR public.is_admin(id) THEN 'gold' ELSE _req.requested_tier END,
      verification_started_at = _started_at,
      verification_expires_at = CASE WHEN verification_is_admin OR public.is_admin(id) THEN NULL ELSE _expires_at END,
      updated_at = now()
    WHERE id = _req.user_id;

    INSERT INTO public.notifications (user_id, title, message, category, action_url)
    VALUES (
      _req.user_id,
      format('%s Activated', _tier_label),
      format('Your %s is now live on your Author Channel for 30 days (includes 1x %sh App Logo Status slot this month).', _tier_label, _req.logo_status_hours),
      'verification',
      '/settings'
    );

    PERFORM public.enqueue_verification_status_email(
      _recipient_email,
      format('Sha-Verse: %s Activated on Your Channel', _tier_label),
      format('<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;"><h2>%s Activated</h2><p>Hello %s,</p><p>Your bank transfer (UTR: <strong>%s</strong>) has been verified by App Admin. Your <strong>%s</strong> is now active on your channel until <strong>%s</strong>.</p><p>You can now submit your once-per-month <strong>%s-hour App Logo Status</strong> update from Settings &amp; Themes.</p></div>', _tier_label, _req.payer_account_name, _req.utr_reference, _tier_label, to_char(_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI "UTC"'), _req.logo_status_hours),
      format('%s Activated. Your bank transfer (UTR: %s) has been approved. Active until %s.', _tier_label, _req.utr_reference, to_char(_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI "UTC"')),
      'verification_approved',
      jsonb_build_object('request_id', _req.id, 'tier', _req.requested_tier)
    );
  ELSE
    UPDATE public.verification_requests
    SET
      status = 'rejected',
      rejection_reason = _reason,
      reviewed_by = _uid,
      reviewed_at = now(),
      updated_at = now()
    WHERE id = p_request_id
    RETURNING * INTO _req;

    INSERT INTO public.notifications (user_id, title, message, category, action_url)
    VALUES (
      _req.user_id,
      format('%s Request Declined', _tier_label),
      format('Reason: %s (Check your email for full details).', _reason),
      'verification',
      '/settings'
    );

    PERFORM public.enqueue_verification_status_email(
      _recipient_email,
      format('Sha-Verse: Update on Your %s Verification Request', _tier_label),
      format('<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;"><h2>Verification Request Rejected</h2><p>Hello %s,</p><p>Your request for the <strong>%s</strong> (UTR: <strong>%s</strong>) could not be approved by App Admin for the following reason:</p><blockquote style="border-left:4px solid #dc2626;padding:12px 16px;background:#fef2f2;color:#991b1b;">%s</blockquote><p>Please verify your payment reference details and submit a fresh request inside Settings &amp; Themes if needed.</p></div>', _req.payer_account_name, _tier_label, _req.utr_reference, _reason),
      format('Verification Request Rejected. Reason from App Admin: %s (UTR: %s).', _reason, _req.utr_reference),
      'verification_rejected',
      jsonb_build_object('request_id', _req.id, 'reason', _reason)
    );
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
  VALUES (
    _uid,
    CASE WHEN _decision = 'approve' THEN 'approve_verification_request' ELSE 'reject_verification_request' END,
    'verification_request',
    _req.id::text,
    jsonb_build_object('user_id', _req.user_id, 'tier', _req.requested_tier, 'reason', COALESCE(_reason, ''))
  );

  RETURN _req;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_review_verification_request(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_review_verification_request(uuid, text, text) TO authenticated;

-- 14. User RPC: Submit Once-Per-Month App Logo Status Request (6h Blue / 12h Gold)
CREATE OR REPLACE FUNCTION public.submit_logo_status_request(
  p_title text,
  p_text_content text DEFAULT NULL,
  p_background_color text DEFAULT 'linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)',
  p_media_url text DEFAULT '',
  p_link_url text DEFAULT NULL
)
RETURNS public.logo_status_requests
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
  _channel record;
  _active_tier text;
  _duration integer;
  _cycle_start timestamptz;
  _cycle_end timestamptz;
  _verif_req_id uuid;
  _created public.logo_status_requests;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  PERFORM public.expire_elapsed_verification_ticks();

  IF length(_title) < 2 THEN RAISE EXCEPTION 'Status headline / title is required'; END IF;
  IF _text IS NULL AND _media = '' THEN
    RAISE EXCEPTION 'Provide either a status message or a valid media URL';
  END IF;
  IF _link IS NOT NULL AND _link !~ '^https?://' THEN
    RAISE EXCEPTION 'Optional link URL must start with http:// or https://';
  END IF;

  SELECT id, name, verification_tier, verification_started_at, verification_expires_at, verification_is_admin
  INTO _channel
  FROM public.channels
  WHERE user_id = _uid
  ORDER BY created_at ASC
  LIMIT 1;

  IF _channel.verification_is_admin OR public.is_admin(_uid) THEN
    _active_tier := 'gold';
    _duration := 12;
    _cycle_start := date_trunc('month', now());
    _cycle_end := _cycle_start + interval '30 days';
  ELSE
    IF _channel.id IS NULL OR _channel.verification_tier NOT IN ('blue', 'gold')
       OR _channel.verification_expires_at IS NULL OR _channel.verification_expires_at <= now() THEN
      RAISE EXCEPTION 'An active Blue Tick (₹750) or Golden Tick (₹950) is required to request an App Logo Status update';
    END IF;
    _active_tier := _channel.verification_tier;
    _duration := CASE WHEN _active_tier = 'gold' THEN 12 ELSE 6 END;
    _cycle_start := COALESCE(_channel.verification_started_at, date_trunc('month', now()));
    _cycle_end := _channel.verification_expires_at;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.logo_status_requests
    WHERE user_id = _uid
      AND cycle_started_at = _cycle_start
      AND status IN ('pending', 'approved', 'live', 'completed')
  ) THEN
    RAISE EXCEPTION 'Monthly quota reached: You can only update your App Logo Status ONCE per active month';
  END IF;

  SELECT id INTO _verif_req_id
  FROM public.verification_requests
  WHERE user_id = _uid AND status = 'approved'
  ORDER BY approved_started_at DESC NULLS LAST
  LIMIT 1;

  INSERT INTO public.logo_status_requests (
    user_id, channel_id, verification_request_id, tier, duration_hours,
    cycle_started_at, cycle_expires_at, title, text_content, background_color,
    media_url, link_url, status
  )
  VALUES (
    _uid, _channel.id, _verif_req_id, _active_tier, _duration,
    _cycle_start, _cycle_end, _title, COALESCE(_text, _title), _bg,
    _media, _link, 'pending'
  )
  RETURNING * INTO _created;

  PERFORM public.notify_app_admins_only(
    format('App Logo Status Request (%sh · %s Tick)', _duration, CASE WHEN _active_tier = 'gold' THEN 'Golden' ELSE 'Blue' END),
    format('%s requested a %s-hour App Logo Status post: "%s". Review in Admin Panel.', COALESCE(_channel.name, 'Verified Creator'), _duration, _title),
    'admin_verification',
    '/admin?tab=verification'
  );

  RETURN _created;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.submit_logo_status_request(text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_logo_status_request(text, text, text, text, text) TO authenticated;

-- 15. Admin RPC: Approve or Reject Monthly App Logo Status Request (posts to app_promotions for 6h/12h)
CREATE OR REPLACE FUNCTION public.admin_review_logo_status_request(
  p_request_id uuid,
  p_decision text,
  p_rejection_reason text DEFAULT NULL
)
RETURNS public.logo_status_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _decision text := lower(trim(COALESCE(p_decision, '')));
  _reason text := NULLIF(trim(COALESCE(p_rejection_reason, '')), '');
  _req public.logo_status_requests;
  _promo_id uuid;
  _expires_at timestamptz;
  _recipient_email text;
BEGIN
  IF _uid IS NULL OR NOT public.is_admin(_uid) THEN
    RAISE EXCEPTION 'forbidden: admin access required';
  END IF;
  IF _decision NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'Decision must be approve or reject';
  END IF;

  SELECT * INTO _req FROM public.logo_status_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Logo status request not found'; END IF;
  IF _req.status <> 'pending' THEN
    RAISE EXCEPTION 'This logo status request has already been reviewed (%).', _req.status;
  END IF;

  IF _decision = 'reject' AND length(COALESCE(_reason, '')) < 5 THEN
    RAISE EXCEPTION 'A valid rejection reason (at least 5 characters) is required and will be emailed to the user';
  END IF;

  SELECT u.email::text INTO _recipient_email FROM auth.users u WHERE u.id = _req.user_id;

  IF _decision = 'approve' THEN
    _expires_at := now() + make_interval(hours => _req.duration_hours);

    INSERT INTO public.app_promotions (
      owner_id,
      media_url,
      media_type,
      text_content,
      background_color,
      caption,
      link_url,
      expires_at
    )
    VALUES (
      _uid,
      COALESCE(_req.media_url, ''),
      CASE WHEN COALESCE(_req.media_url, '') <> '' THEN 'image' ELSE 'text' END,
      COALESCE(_req.text_content, _req.title),
      _req.background_color,
      _req.title,
      _req.link_url,
      _expires_at
    )
    RETURNING id INTO _promo_id;

    UPDATE public.logo_status_requests
    SET
      status = 'live',
      app_promotion_id = _promo_id,
      expires_at = _expires_at,
      reviewed_by = _uid,
      reviewed_at = now(),
      rejection_reason = NULL,
      updated_at = now()
    WHERE id = p_request_id
    RETURNING * INTO _req;

    INSERT INTO public.notifications (user_id, title, message, category, action_url)
    VALUES (
      _req.user_id,
      format('App Logo Status Live (%sh)', _req.duration_hours),
      format('Your status "%s" is now live on the Sha-Verse App Logo for %s hours.', _req.title, _req.duration_hours),
      'logo_status',
      '/bookshelf'
    );

    PERFORM public.enqueue_verification_status_email(
      _recipient_email,
      format('Sha-Verse: Your %s-Hour App Logo Status Is Live', _req.duration_hours),
      format('<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;"><h2>App Logo Status Approved &amp; Live</h2><p>Your App Logo Status update (<strong>%s</strong>) has been approved by App Admin and is now live on the App Logo for <strong>%s hours</strong>.</p></div>', _req.title, _req.duration_hours),
      format('Your App Logo Status update "%s" is now live for %s hours.', _req.title, _req.duration_hours),
      'logo_status_approved',
      jsonb_build_object('request_id', _req.id, 'promotion_id', _promo_id)
    );
  ELSE
    UPDATE public.logo_status_requests
    SET
      status = 'rejected',
      rejection_reason = _reason,
      reviewed_by = _uid,
      reviewed_at = now(),
      updated_at = now()
    WHERE id = p_request_id
    RETURNING * INTO _req;

    INSERT INTO public.notifications (user_id, title, message, category, action_url)
    VALUES (
      _req.user_id,
      'App Logo Status Request Declined',
      format('Reason: %s (Check your email for full details).', _reason),
      'logo_status',
      '/settings'
    );

    PERFORM public.enqueue_verification_status_email(
      _recipient_email,
      'Sha-Verse: App Logo Status Request Declined',
      format('<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;"><h2>App Logo Status Request Declined</h2><p>Your App Logo Status request (<strong>%s</strong>) was declined by App Admin for the following reason:</p><blockquote style="border-left:4px solid #dc2626;padding:12px 16px;background:#fef2f2;color:#991b1b;">%s</blockquote><p>You may adjust your status update and resubmit within your active monthly cycle from Settings &amp; Themes.</p></div>', _req.title, _reason),
      format('Your App Logo Status request "%s" was declined. Reason: %s', _req.title, _reason),
      'logo_status_rejected',
      jsonb_build_object('request_id', _req.id, 'reason', _reason)
    );
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
  VALUES (
    _uid,
    CASE WHEN _decision = 'approve' THEN 'approve_logo_status_request' ELSE 'reject_logo_status_request' END,
    'logo_status_request',
    _req.id::text,
    jsonb_build_object('user_id', _req.user_id, 'duration_hours', _req.duration_hours, 'reason', COALESCE(_reason, ''))
  );

  RETURN _req;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_review_logo_status_request(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_review_logo_status_request(uuid, text, text) TO authenticated;

-- 16. Realtime publication & full replica identity
ALTER TABLE public.platform_payment_settings REPLICA IDENTITY FULL;
ALTER TABLE public.verification_requests REPLICA IDENTITY FULL;
ALTER TABLE public.logo_status_requests REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.platform_payment_settings; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.verification_requests; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.logo_status_requests; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END $$;
