-- ============================================================================
-- SHA-VERSE BOOKSHELF: Real Instant Refunds, Bank Payout Accounts & Refund Ledger
-- 1. Ensures channels & profiles have updated_at columns + triggers.
-- 2. Stores payer bank details securely in Admin-only table verification_payout_accounts
--    so Admin IMPS payouts / RazorpayX payouts always have destination account + IFSC.
-- 3. Prevents marking manual bank_transfer refunds as 'processed' before real
--    transfer or UTR confirmation (uses 'requested' when provider_refund_id is null).
-- 4. Adds admin_settle_manual_refund() RPC so pending/unsettled refunds can be
--    settled via RazorpayX IMPS payout ID or manual Bank Refund UTR.
-- ============================================================================

-- 1. Ensure updated_at exists on channels & profiles (safe & idempotent)
ALTER TABLE public.channels
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DROP TRIGGER IF EXISTS trg_channels_updated_at ON public.channels;
CREATE TRIGGER trg_channels_updated_at
  BEFORE UPDATE ON public.channels
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- 2. Admin-only payout destination bank accounts table
CREATE TABLE IF NOT EXISTS public.verification_payout_accounts (
  purchase_id uuid PRIMARY KEY REFERENCES public.verification_purchases(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_holder_name text NOT NULL,
  account_number text NOT NULL,
  ifsc_code text NOT NULL,
  bank_name text NOT NULL,
  branch_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_verif_payout_accounts_user
  ON public.verification_payout_accounts(user_id, created_at DESC);

ALTER TABLE public.verification_payout_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Only admins can view payout bank accounts" ON public.verification_payout_accounts;
CREATE POLICY "Only admins can view payout bank accounts"
  ON public.verification_payout_accounts FOR SELECT
  TO authenticated
  USING (public.is_admin(auth.uid()));

DROP TRIGGER IF EXISTS trg_verif_payout_accounts_updated_at ON public.verification_payout_accounts;
CREATE TRIGGER trg_verif_payout_accounts_updated_at
  BEFORE UPDATE ON public.verification_payout_accounts
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

GRANT SELECT ON public.verification_payout_accounts TO authenticated;

-- Backfill unmasked legacy account numbers into verification_payout_accounts when available
INSERT INTO public.verification_payout_accounts (
  purchase_id, user_id, account_holder_name, account_number, ifsc_code, bank_name, branch_name
)
SELECT
  vp.id,
  vp.user_id,
  COALESCE(NULLIF(trim(vr.payer_account_name), ''), COALESCE(vp.payer_account_name, 'Subscriber')),
  regexp_replace(vr.payer_account_number, '[^0-9]', '', 'g'),
  upper(COALESCE(NULLIF(trim(vr.payer_ifsc_code), ''), COALESCE(vp.payer_ifsc_code, ''))),
  COALESCE(NULLIF(trim(vr.payer_bank_name), ''), COALESCE(vp.payer_bank_name, '')),
  COALESCE(vr.payer_branch_name, COALESCE(vp.payer_branch_name, ''))
FROM public.verification_purchases vp
JOIN public.verification_requests vr
  ON vr.id = vp.legacy_request_id
  OR (vr.user_id = vp.user_id AND upper(COALESCE(vr.utr_reference, '')) = upper(COALESCE(vp.utr_reference, '')))
WHERE vr.payer_account_number IS NOT NULL
  AND vr.payer_account_number !~* '^X+'
  AND length(regexp_replace(vr.payer_account_number, '[^0-9]', '', 'g')) BETWEEN 9 AND 18
ON CONFLICT (purchase_id) DO NOTHING;

-- 3. Upgrade verification_refunds columns & fix previously-clicked unsettled bank refunds
ALTER TABLE public.verification_refunds
  ADD COLUMN IF NOT EXISTS payout_mode text,
  ADD COLUMN IF NOT EXISTS bank_refund_utr text;

ALTER TABLE public.verification_refunds
  ALTER COLUMN processed_at DROP NOT NULL;

UPDATE public.verification_refunds
SET
  status = 'requested',
  payout_mode = COALESCE(payout_mode, 'manual_pending'),
  processed_at = NULL
WHERE payment_method = 'bank_transfer'
  AND status = 'processed'
  AND NULLIF(trim(COALESCE(provider_refund_id, '')), '') IS NULL
  AND NULLIF(trim(COALESCE(bank_refund_utr, '')), '') IS NULL;

-- 4. Update submit_manual_bank_purchase_v2 to preserve full account number in Admin-only payout table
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

  -- Securely persist full refund destination account in Admin-only table
  INSERT INTO public.verification_payout_accounts (
    purchase_id, user_id, account_holder_name, account_number, ifsc_code, bank_name, branch_name
  )
  VALUES (
    _purchase.id, _uid, _acct_name, _acct_num, _ifsc, _bank_name, _branch_name
  )
  ON CONFLICT (purchase_id) DO UPDATE SET
    account_holder_name = EXCLUDED.account_holder_name,
    account_number = EXCLUDED.account_number,
    ifsc_code = EXCLUDED.ifsc_code,
    bank_name = EXCLUDED.bank_name,
    branch_name = EXCLUDED.branch_name,
    updated_at = now();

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

-- 5. Update admin_process_verification_purchase so bank_transfer without real payout/UTR
--    is honestly stored as status='requested' (never falsely marked 'processed').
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
  _clean_refund_id text := NULLIF(trim(COALESCE(p_refund_id, '')), '');
  _purchase public.verification_purchases;
  _sub public.verification_subscriptions;
  _refund public.verification_refunds;
  _prev_sub_id uuid;
  _started_at timestamptz;
  _expires_at timestamptz;
  _tier_label text;
  _promo_hours integer;
  _has_real_transfer boolean;
  _payout_mode text;
  _refund_status text;
BEGIN
  IF _uid IS NULL OR NOT public.is_admin(_uid) THEN
    RAISE EXCEPTION 'forbidden: admin access required';
  END IF;
  IF _action NOT IN ('verify_payment', 'approve', 'reject', 'refund') THEN
    RAISE EXCEPTION 'Unsupported purchase action';
  END IF;

  SELECT * INTO _purchase
  FROM public.verification_purchases
  WHERE id = p_purchase_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Verification purchase not found';
  END IF;

  _tier_label := CASE WHEN _purchase.plan_slug = 'gold' THEN 'Golden Verified Tick' ELSE 'Blue Verified Tick' END;
  _promo_hours := _purchase.promo_hours_limit;

  IF _action = 'verify_payment' THEN
    IF _purchase.payment_status = 'refunded' THEN
      RAISE EXCEPTION 'Cannot verify a refunded purchase';
    END IF;
    UPDATE public.verification_purchases
    SET
      payment_status = 'paid',
      verified_by = _uid,
      verified_at = now(),
      paid_at = COALESCE(paid_at, now()),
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

    SELECT id, expires_at INTO _prev_sub_id, _expires_at
    FROM public.verification_subscriptions
    WHERE user_id = _purchase.user_id
      AND status = 'active'
      AND expires_at > now()
    ORDER BY expires_at DESC
    LIMIT 1
    FOR UPDATE;

    IF _prev_sub_id IS NOT NULL THEN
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

  _has_real_transfer := (_clean_refund_id IS NOT NULL);
  _refund_status := CASE WHEN _has_real_transfer THEN 'processed' ELSE 'requested' END;
  _payout_mode := CASE
    WHEN _purchase.payment_method = 'razorpay' AND _has_real_transfer THEN 'razorpay_instant'
    WHEN _clean_refund_id ~* '^pout_' THEN 'razorpayx_imps'
    WHEN _has_real_transfer THEN 'manual_bank'
    ELSE 'manual_pending'
  END;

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
    purchase_id, subscription_id, user_id, amount_inr, payment_method,
    provider_refund_id, payout_mode, bank_refund_utr, status, reason, processed_by, processed_at
  )
  VALUES (
    _purchase.id,
    _sub.id,
    _purchase.user_id,
    _purchase.amount_inr,
    _purchase.payment_method,
    _clean_refund_id,
    _payout_mode,
    CASE WHEN _payout_mode = 'manual_bank' THEN _clean_refund_id ELSE NULL END,
    _refund_status,
    _reason,
    _uid,
    CASE WHEN _has_real_transfer THEN now() ELSE NULL END
  )
  RETURNING * INTO _refund;

  IF _has_real_transfer THEN
    INSERT INTO public.notifications (user_id, title, message, category, action_url, metadata)
    VALUES (
      _purchase.user_id,
      format('Refund Sent to Your Account (₹%s)', _purchase.amount_inr),
      format('Refund of ₹%s for %s (Receipt %s) has been sent. Ref/UTR: %s. Reason: %s', _purchase.amount_inr, _tier_label, _purchase.receipt_number, _clean_refund_id, _reason),
      'refund',
      '/settings',
      jsonb_build_object('purchase_id', _purchase.id, 'refund_id', _refund.id, 'amount_inr', _purchase.amount_inr, 'provider_refund_id', _clean_refund_id)
    );

    PERFORM public.enqueue_verification_status_email(
      _purchase.payer_email,
      format('Sha-Verse: Refund Sent (₹%s · %s)', _purchase.amount_inr, _purchase.receipt_number),
      format('<div style="font-family:sans-serif;max-width:580px;margin:0 auto;padding:24px;"><h2>Refund Processed</h2><p>A refund of <strong>₹%s INR</strong> for <strong>%s</strong> (Receipt: <strong>%s</strong>) has been sent back to your original payment method/bank account.</p><p><strong>Refund Reference / UTR:</strong> %s<br/><strong>Reason:</strong> %s</p></div>', _purchase.amount_inr, _tier_label, _purchase.receipt_number, _clean_refund_id, _reason),
      format('Refund of ₹%s sent for Receipt %s. Ref/UTR: %s. Reason: %s', _purchase.amount_inr, _purchase.receipt_number, _clean_refund_id, _reason),
      'refund_processed',
      jsonb_build_object('purchase_id', _purchase.id, 'refund_id', _refund.id, 'provider_refund_id', _clean_refund_id)
    );
  ELSE
    INSERT INTO public.notifications (user_id, title, message, category, action_url, metadata)
    VALUES (
      _purchase.user_id,
      format('Refund Initiated — Bank Transfer Pending (₹%s)', _purchase.amount_inr),
      format('Refund of ₹%s for %s (Receipt %s) is queued for bank payout to your source bank account (A/C ending %s). Reason: %s', _purchase.amount_inr, _tier_label, _purchase.receipt_number, COALESCE(_purchase.payer_account_last4, 'XXXX'), _reason),
      'refund',
      '/settings',
      jsonb_build_object('purchase_id', _purchase.id, 'refund_id', _refund.id, 'amount_inr', _purchase.amount_inr, 'status', 'requested')
    );

    PERFORM public.enqueue_verification_status_email(
      _purchase.payer_email,
      format('Sha-Verse: Refund Initiated — Awaiting Bank Transfer (%s)', _purchase.receipt_number),
      format('<div style="font-family:sans-serif;max-width:580px;margin:0 auto;padding:24px;"><h2>Refund Queued for Bank Transfer</h2><p>Your refund of <strong>₹%s INR</strong> for <strong>%s</strong> (Receipt: <strong>%s</strong>) has been approved by App Admin and queued for bank transfer to your original account ending in <strong>%s</strong>.</p><p><strong>Reason:</strong> %s</p></div>', _purchase.amount_inr, _tier_label, _purchase.receipt_number, COALESCE(_purchase.payer_account_last4, 'XXXX'), _reason),
      format('Refund of ₹%s for Receipt %s is queued for transfer to your bank account ending %s. Reason: %s', _purchase.amount_inr, _purchase.receipt_number, COALESCE(_purchase.payer_account_last4, 'XXXX'), _reason),
      'refund_requested',
      jsonb_build_object('purchase_id', _purchase.id, 'refund_id', _refund.id, 'status', 'requested')
    );
  END IF;

  INSERT INTO public.verification_audit_logs (
    actor_id, target_user_id, entity_type, entity_id, action, reason, new_state
  ) VALUES (
    _uid, _purchase.user_id, 'verification_purchase', _purchase.id::text, 'purchase_refunded', _reason,
    jsonb_build_object('refund_id', _refund.id, 'refund_status', _refund_status, 'payout_mode', _payout_mode, 'provider_refund_id', _clean_refund_id)
  );

  RETURN jsonb_build_object('purchase', to_jsonb(_purchase), 'refund', to_jsonb(_refund));
END;
$$;

-- 6. Admin RPC to settle a pending ('requested') bank transfer refund with RazorpayX Payout ID or manual Bank UTR
CREATE OR REPLACE FUNCTION public.admin_settle_manual_refund(
  p_refund_id uuid,
  p_refund_utr text,
  p_payout_mode text DEFAULT 'manual_bank'
)
RETURNS public.verification_refunds
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _utr text := trim(COALESCE(p_refund_utr, ''));
  _mode text := lower(trim(COALESCE(p_payout_mode, 'manual_bank')));
  _refund public.verification_refunds;
  _purchase public.verification_purchases;
  _tier_label text;
BEGIN
  IF _uid IS NULL OR NOT public.is_admin(_uid) THEN
    RAISE EXCEPTION 'forbidden: admin access required';
  END IF;
  IF length(_utr) < 6 OR length(_utr) > 64 THEN
    RAISE EXCEPTION 'Enter a valid Bank Refund UTR or Payout Reference ID (6-64 characters)';
  END IF;
  IF _mode NOT IN ('manual_bank', 'razorpayx_imps', 'razorpay_instant') THEN
    _mode := 'manual_bank';
  END IF;

  SELECT * INTO _refund
  FROM public.verification_refunds
  WHERE id = p_refund_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Refund record not found';
  END IF;

  IF _refund.status = 'processed' AND NULLIF(trim(COALESCE(_refund.provider_refund_id, '')), '') IS NOT NULL THEN
    RAISE EXCEPTION 'This refund has already been settled (Ref: %)', _refund.provider_refund_id;
  END IF;

  UPDATE public.verification_refunds
  SET
    status = 'processed',
    provider_refund_id = _utr,
    bank_refund_utr = CASE WHEN _mode = 'manual_bank' THEN upper(_utr) ELSE NULL END,
    payout_mode = _mode,
    processed_by = _uid,
    processed_at = now()
  WHERE id = p_refund_id
  RETURNING * INTO _refund;

  SELECT * INTO _purchase
  FROM public.verification_purchases
  WHERE id = _refund.purchase_id;

  _tier_label := CASE WHEN _purchase.plan_slug = 'gold' THEN 'Golden Verified Tick' ELSE 'Blue Verified Tick' END;

  INSERT INTO public.notifications (user_id, title, message, category, action_url, metadata)
  VALUES (
    _refund.user_id,
    format('Bank Refund Sent (₹%s)', _refund.amount_inr),
    format('Your ₹%s refund for %s (Receipt %s) has been transferred to your bank account. Refund Ref / UTR: %s.', _refund.amount_inr, _tier_label, COALESCE(_purchase.receipt_number, '—'), _utr),
    'refund',
    '/settings',
    jsonb_build_object('refund_id', _refund.id, 'purchase_id', _refund.purchase_id, 'provider_refund_id', _utr)
  );

  PERFORM public.enqueue_verification_status_email(
    _purchase.payer_email,
    format('Sha-Verse: ₹%s Refund Transferred to Your Bank (%s)', _refund.amount_inr, COALESCE(_purchase.receipt_number, '')),
    format('<div style="font-family:sans-serif;max-width:580px;margin:0 auto;padding:24px;"><h2>Bank Refund Sent</h2><p>We have transferred <strong>₹%s INR</strong> back to your bank account for Receipt <strong>%s</strong>.</p><p><strong>Refund UTR / Payout Reference:</strong> %s<br/><strong>Method:</strong> %s</p></div>', _refund.amount_inr, COALESCE(_purchase.receipt_number, '—'), _utr, CASE WHEN _mode = 'razorpayx_imps' THEN 'Instant IMPS Bank Payout' ELSE 'Direct Bank Transfer (IMPS/NEFT)' END),
    format('₹%s refund sent to your bank account for Receipt %s. UTR/Ref: %s', _refund.amount_inr, COALESCE(_purchase.receipt_number, '—'), _utr),
    'refund_processed',
    jsonb_build_object('refund_id', _refund.id, 'purchase_id', _refund.purchase_id, 'provider_refund_id', _utr)
  );

  INSERT INTO public.verification_audit_logs (
    actor_id, target_user_id, entity_type, entity_id, action, reason, new_state
  ) VALUES (
    _uid, _refund.user_id, 'verification_refund', _refund.id::text, 'refund_payout_settled', _refund.reason,
    jsonb_build_object('provider_refund_id', _utr, 'payout_mode', _mode, 'amount_inr', _refund.amount_inr)
  );

  RETURN _refund;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_settle_manual_refund(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_settle_manual_refund(uuid, text, text) TO authenticated;

-- 7. Update get_verification_admin_kpis to align exact frontend + legacy KPI keys
CREATE OR REPLACE FUNCTION public.get_verification_admin_kpis()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _pending_purchases integer;
  _paid_awaiting_approval integer;
  _overdue_requests integer;
  _active_blue integer;
  _active_gold integer;
  _pending_promos integer;
  _queued_promos integer;
  _active_promos integer;
  _revenue_inr bigint;
  _refunded_count integer;
  _refunded_inr bigint;
  _pending_refunds_count integer;
  _pending_refunds_inr bigint;
BEGIN
  IF _uid IS NULL OR NOT public.is_admin(_uid) THEN
    RAISE EXCEPTION 'forbidden: admin access required';
  END IF;

  PERFORM public.process_verification_lifecycle_ticks();

  SELECT COUNT(*) INTO _pending_purchases
  FROM public.verification_purchases
  WHERE approval_status = 'pending' AND payment_status IN ('pending_verification', 'paid');

  SELECT COUNT(*) INTO _paid_awaiting_approval
  FROM public.verification_purchases
  WHERE approval_status = 'pending' AND payment_status = 'paid';

  SELECT COUNT(*) INTO _overdue_requests
  FROM public.verification_purchases
  WHERE approval_status = 'pending'
    AND payment_status IN ('pending_verification', 'paid')
    AND created_at <= now() - interval '15 minutes';

  SELECT
    COUNT(*) FILTER (WHERE plan_slug = 'blue'),
    COUNT(*) FILTER (WHERE plan_slug = 'gold')
  INTO _active_blue, _active_gold
  FROM public.verification_subscriptions
  WHERE status = 'active' AND expires_at > now();

  SELECT
    COUNT(*) FILTER (WHERE status = 'pending'),
    COUNT(*) FILTER (WHERE status = 'scheduled'),
    COUNT(*) FILTER (WHERE status = 'active')
  INTO _pending_promos, _queued_promos, _active_promos
  FROM public.verification_promotions;

  SELECT COALESCE(SUM(amount_inr), 0) INTO _revenue_inr
  FROM public.verification_purchases
  WHERE payment_status = 'paid' AND approval_status = 'approved';

  SELECT COUNT(*), COALESCE(SUM(amount_inr), 0)
  INTO _refunded_count, _refunded_inr
  FROM public.verification_refunds
  WHERE status = 'processed';

  SELECT COUNT(*), COALESCE(SUM(amount_inr), 0)
  INTO _pending_refunds_count, _pending_refunds_inr
  FROM public.verification_refunds
  WHERE status = 'requested';

  RETURN jsonb_build_object(
    'pending_verification', COALESCE(_pending_purchases, 0),
    'pending_purchases', COALESCE(_pending_purchases, 0),
    'paid_awaiting_approval', COALESCE(_paid_awaiting_approval, 0),
    'overdue_sla_15m', COALESCE(_overdue_requests, 0),
    'overdue_requests', COALESCE(_overdue_requests, 0),
    'active_blue_subscriptions', COALESCE(_active_blue, 0),
    'active_gold_subscriptions', COALESCE(_active_gold, 0),
    'active_blue_subs', COALESCE(_active_blue, 0),
    'active_gold_subs', COALESCE(_active_gold, 0),
    'active_subs_total', COALESCE(_active_blue, 0) + COALESCE(_active_gold, 0),
    'pending_logo_promotions', COALESCE(_pending_promos, 0),
    'queued_logo_promotions', COALESCE(_queued_promos, 0),
    'active_logo_promotions', COALESCE(_active_promos, 0),
    'pending_promotions', COALESCE(_pending_promos, 0),
    'queued_promotions', COALESCE(_queued_promos, 0),
    'active_promotions', COALESCE(_active_promos, 0),
    'total_revenue_inr', COALESCE(_revenue_inr, 0),
    'verified_revenue_inr', COALESCE(_revenue_inr, 0),
    'refunds_count', COALESCE(_refunded_count, 0),
    'refunds_inr', COALESCE(_refunded_inr, 0),
    'total_refunded_inr', COALESCE(_refunded_inr, 0),
    'pending_refunds_count', COALESCE(_pending_refunds_count, 0),
    'pending_refunds_inr', COALESCE(_pending_refunds_inr, 0)
  );
END;
$$;
