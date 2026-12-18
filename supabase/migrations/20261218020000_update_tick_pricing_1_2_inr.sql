-- ============================================================================
-- SHA-VERSE BOOKSHELF: Update Paid Tick Pricing to ₹1 (Blue) & ₹2 (Golden)
-- Idempotent migration that safely relaxes old 750/950 constraints and
-- updates public.verification_plans + RPC fallbacks while preserving history.
-- ============================================================================

-- 1. Update authoritative verification_plans pricing
UPDATE public.verification_plans
SET
  price_inr = 1,
  updated_at = now()
WHERE slug = 'blue';

UPDATE public.verification_plans
SET
  price_inr = 2,
  updated_at = now()
WHERE slug = 'gold';

-- 2. Relax old CHECK constraints on verification_purchases & verification_requests
--    so any positive INR amount (₹1, ₹2, historical ₹750/₹950, or future pricing) is allowed.
DO $$
DECLARE
  _con record;
BEGIN
  IF to_regclass('public.verification_purchases') IS NOT NULL THEN
    FOR _con IN
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname = 'verification_purchases'
        AND c.contype = 'c'
        AND pg_get_constraintdef(c.oid) ~* 'amount_inr'
    LOOP
      EXECUTE format('ALTER TABLE public.verification_purchases DROP CONSTRAINT IF EXISTS %I', _con.conname);
    END LOOP;

    ALTER TABLE public.verification_purchases
      ADD CONSTRAINT verification_purchases_amount_positive_chk CHECK (amount_inr > 0);
  END IF;

  IF to_regclass('public.verification_requests') IS NOT NULL THEN
    FOR _con IN
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname = 'verification_requests'
        AND c.contype = 'c'
        AND pg_get_constraintdef(c.oid) ~* 'amount_inr'
    LOOP
      EXECUTE format('ALTER TABLE public.verification_requests DROP CONSTRAINT IF EXISTS %I', _con.conname);
    END LOOP;

    ALTER TABLE public.verification_requests
      ADD CONSTRAINT verification_requests_amount_positive_chk CHECK (amount_inr > 0);
  END IF;
END $$;

-- 3. Update submit_manual_bank_purchase_v2 error message copy (reads price_inr from verification_plans)
CREATE OR REPLACE FUNCTION public.submit_manual_bank_purchase_v2(
  p_plan_slug text,
  p_payer_account_name text,
  p_payer_account_number text,
  p_payer_ifsc_code text,
  p_payer_bank_name text,
  p_payer_branch_name text DEFAULT '',
  p_utr_reference text DEFAULT '',
  p_transfer_date date DEFAULT CURRENT_DATE,
  p_payer_email text DEFAULT NULL,
  p_proof_reference text DEFAULT NULL,
  p_guidelines_accepted boolean DEFAULT false,
  p_terms_accepted boolean DEFAULT false,
  p_is_renewal boolean DEFAULT false,
  p_terms_version text DEFAULT '2026-12-v2'
)
RETURNS public.verification_purchases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _tier text := lower(trim(COALESCE(p_plan_slug, '')));
  _plan public.verification_plans;
  _acct_name text := trim(COALESCE(p_payer_account_name, ''));
  _acct_num text := regexp_replace(COALESCE(p_payer_account_number, ''), '[^0-9]', '', 'g');
  _ifsc text := upper(regexp_replace(COALESCE(p_payer_ifsc_code, ''), '[^A-Za-z0-9]', '', 'g'));
  _bank_name text := trim(COALESCE(p_payer_bank_name, ''));
  _branch_name text := trim(COALESCE(p_payer_branch_name, ''));
  _utr text := upper(regexp_replace(COALESCE(p_utr_reference, ''), '[^A-Za-z0-9_-]', '', 'g'));
  _proof text := NULLIF(trim(COALESCE(p_proof_reference, '')), '');
  _email text;
  _channel record;
  _terms_id uuid;
  _legacy_id uuid;
  _purchase public.verification_purchases;
  _receipt text;
  _pay_ref text;
  _tier_label text;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF _tier NOT IN ('blue', 'gold') THEN RAISE EXCEPTION 'Select Blue Tick (₹1) or Golden Tick (₹2)'; END IF;
  IF NOT COALESCE(p_guidelines_accepted, false) OR NOT COALESCE(p_terms_accepted, false) THEN
    RAISE EXCEPTION 'Please accept both Verification Guidelines and Terms & Conditions';
  END IF;
  IF length(_acct_name) < 3 THEN RAISE EXCEPTION 'Account holder name must be at least 3 characters'; END IF;
  IF length(_acct_num) < 9 OR length(_acct_num) > 18 THEN RAISE EXCEPTION 'Bank account number must be 9 to 18 digits'; END IF;
  IF _ifsc !~ '^[A-Z]{4}0[A-Z0-9]{6}$' THEN RAISE EXCEPTION 'Enter a valid 11-character IFSC code'; END IF;
  IF length(_bank_name) < 2 THEN RAISE EXCEPTION 'Bank name is required'; END IF;
  IF length(_utr) < 6 THEN RAISE EXCEPTION 'Transaction UTR / Reference ID (6-40 chars) is required'; END IF;

  SELECT * INTO _plan FROM public.verification_plans WHERE slug = _tier AND is_active = true LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Verification plan unavailable'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.verification_purchases
    WHERE user_id = _uid
      AND approval_status = 'pending'
      AND payment_status IN ('paid', 'pending_verification')
  ) THEN
    RAISE EXCEPTION 'You already have a verification payment awaiting App Admin review';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.verification_purchases
    WHERE upper(utr_reference) = _utr
      AND payment_status NOT IN ('failed', 'cancelled')
      AND approval_status <> 'rejected'
  ) THEN
    RAISE EXCEPTION 'This UTR transaction reference has already been submitted';
  END IF;

  UPDATE public.verification_purchases
  SET payment_status = 'cancelled', approval_status = 'cancelled', updated_at = now()
  WHERE user_id = _uid
    AND payment_method = 'razorpay'
    AND payment_status = 'created'
    AND approval_status = 'pending';

  SELECT u.email::text INTO _email FROM auth.users u WHERE u.id = _uid;
  _email := COALESCE(NULLIF(lower(trim(COALESCE(p_payer_email, ''))), ''), _email);

  SELECT c.id, c.name INTO _channel
  FROM public.channels c
  WHERE c.user_id = _uid
  ORDER BY c.created_at ASC
  LIMIT 1;

  INSERT INTO public.verification_terms_acceptances (
    user_id, plan_slug, terms_version, guidelines_accepted, terms_accepted
  )
  VALUES (
    _uid, _tier, COALESCE(NULLIF(trim(p_terms_version), ''), '2026-12-v2'), true, true
  )
  RETURNING id INTO _terms_id;

  IF NOT EXISTS (SELECT 1 FROM public.verification_requests WHERE user_id = _uid AND status = 'pending') THEN
    INSERT INTO public.verification_requests (
      user_id, channel_id, requested_tier, amount_inr, logo_status_hours,
      payer_account_name, payer_account_number, payer_ifsc_code, payer_bank_name, payer_branch_name,
      utr_reference, payer_email, guidelines_accepted, terms_accepted, status
    )
    VALUES (
      _uid, _channel.id, _plan.slug, _plan.price_inr, _plan.promo_hours_limit,
      _acct_name, 'XXXX' || right(_acct_num, 4), _ifsc, _bank_name, _branch_name,
      _utr, _email, true, true, 'pending'
    )
    RETURNING id INTO _legacy_id;
  END IF;

  _receipt := 'SV-' || to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  _pay_ref := 'BT-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  INSERT INTO public.verification_purchases (
    user_id, channel_id, plan_slug, amount_inr, currency, promo_hours_limit,
    payment_method, payment_status, approval_status, payment_reference, utr_reference,
    transfer_date, payer_account_name, payer_account_last4, payer_ifsc_code,
    payer_bank_name, payer_branch_name, payer_email, proof_reference,
    receipt_number, terms_acceptance_id, terms_version, is_renewal, legacy_request_id
  )
  VALUES (
    _uid, _channel.id, _plan.slug, _plan.price_inr, 'INR', _plan.promo_hours_limit,
    'bank_transfer', 'pending_verification', 'pending', _pay_ref, _utr,
    COALESCE(p_transfer_date, CURRENT_DATE), _acct_name, right(_acct_num, 4), _ifsc,
    _bank_name, _branch_name, _email, _proof,
    _receipt, _terms_id, COALESCE(NULLIF(trim(p_terms_version), ''), '2026-12-v2'),
    COALESCE(p_is_renewal, false), _legacy_id
  )
  RETURNING * INTO _purchase;

  UPDATE public.verification_terms_acceptances
  SET purchase_id = _purchase.id
  WHERE id = _terms_id;

  INSERT INTO public.verification_payment_transactions (
    purchase_id, user_id, gateway, event_type, idempotency_key,
    amount_inr, currency, status, signature_verified, raw_payload
  )
  VALUES (
    _purchase.id, _uid, 'bank_transfer', 'bank_transfer_submitted',
    'bank:' || _purchase.id::text || ':' || _utr,
    _plan.price_inr, 'INR', 'pending_verification', false,
    jsonb_build_object('utr', _utr, 'ifsc', _ifsc, 'bank_name', _bank_name, 'transfer_date', COALESCE(p_transfer_date, CURRENT_DATE))
  );

  _tier_label := CASE WHEN _plan.slug = 'gold' THEN 'Golden Verified Tick' ELSE 'Blue Verified Tick' END;

  PERFORM public.notify_app_admins_only(
    format('New %s Bank Transfer (₹%s)', _tier_label, _plan.price_inr),
    format('%s (%s) submitted UTR %s via %s (Receipt %s). Verify within 10-15 minutes.', _acct_name, COALESCE(_channel.name, 'Creator Channel'), _utr, _bank_name, _receipt),
    'admin_verification',
    '/admin?tab=verification',
    jsonb_build_object('purchase_id', _purchase.id, 'receipt_number', _receipt)
  );

  INSERT INTO public.notifications (user_id, title, message, category, action_url, metadata)
  VALUES (
    _uid,
    format('%s Request Received (Receipt %s)', _tier_label, _receipt),
    format('Your bank transfer (UTR %s · ₹%s) is queued for App Admin verification (10–15 min target).', _utr, _plan.price_inr),
    'payment',
    '/settings',
    jsonb_build_object('purchase_id', _purchase.id, 'receipt_number', _receipt)
  );

  PERFORM public.enqueue_verification_status_email(
    _email,
    format('Sha-Verse: Bank Payment Submitted — Under Review (%s)', _receipt),
    format('<div style="font-family:sans-serif;max-width:580px;margin:0 auto;padding:24px;"><h2>Verification Payment Submitted</h2><p>Hello %s,</p><p>We have received your bank transfer details for <strong>%s</strong> (<strong>₹%s INR</strong>).</p><p><strong>Receipt Number:</strong> %s<br/><strong>UTR Reference:</strong> %s<br/><strong>Review Target:</strong> 10–15 minutes by App Admin</p></div>', _acct_name, _tier_label, _plan.price_inr, _receipt, _utr),
    format('Bank payment submitted for %s (Receipt %s, UTR %s). Under Admin review (10-15 min target).', _tier_label, _receipt, _utr),
    'payment_received_verification_pending',
    jsonb_build_object('purchase_id', _purchase.id)
  );

  INSERT INTO public.verification_audit_logs (
    actor_id, target_user_id, entity_type, entity_id, action, new_state
  ) VALUES (
    _uid, _uid, 'verification_purchase', _purchase.id::text, 'bank_transfer_submitted',
    jsonb_build_object('plan_slug', _plan.slug, 'amount_inr', _plan.price_inr, 'utr', _utr, 'receipt_number', _receipt)
  );

  RETURN _purchase;
END;
$$;

-- 4. Update legacy fallback RPC submit_verification_request so it also uses ₹1 / ₹2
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
  IF _tier NOT IN ('blue', 'gold') THEN RAISE EXCEPTION 'Select Blue Tick (₹1) or Golden Tick (₹2)'; END IF;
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

  SELECT vp.price_inr, vp.promo_hours_limit INTO _amount, _hours
  FROM public.verification_plans vp
  WHERE vp.slug = _tier AND vp.is_active = true
  LIMIT 1;

  _amount := COALESCE(_amount, CASE WHEN _tier = 'gold' THEN 2 ELSE 1 END);
  _hours := COALESCE(_hours, CASE WHEN _tier = 'gold' THEN 12 ELSE 6 END);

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

