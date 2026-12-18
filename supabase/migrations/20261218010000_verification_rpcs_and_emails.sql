-- ============================================================================
-- SHA-VERSE BOOKSHELF: Atomic RPCs for Gateway Checkout, Bank Transfer v2,
-- Webhook Idempotency, Subscription Cancellation, Admin KPIs & Notifications
-- ============================================================================

-- 1. Extend notify_app_admins_only safely with optional metadata
CREATE OR REPLACE FUNCTION public.notify_app_admins_only(
  p_title text,
  p_message text,
  p_category text DEFAULT 'admin_verification',
  p_action_url text DEFAULT '/admin?tab=verification',
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.notifications (user_id, title, message, category, action_url, metadata)
  SELECT DISTINCT admin_ids.id, p_title, p_message, p_category, p_action_url, COALESCE(p_metadata, '{}'::jsonb)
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

-- 2. Create Gateway Purchase Order (Razorpay checkout prep + auditable T&C acceptance)
CREATE OR REPLACE FUNCTION public.create_verification_gateway_purchase(
  p_plan_slug text,
  p_provider_order_id text,
  p_payer_email text DEFAULT NULL,
  p_is_renewal boolean DEFAULT false,
  p_terms_version text DEFAULT '2026-12-v2',
  p_ip_address text DEFAULT NULL,
  p_user_agent text DEFAULT NULL
)
RETURNS public.verification_purchases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _slug text := lower(trim(COALESCE(p_plan_slug, '')));
  _order_id text := trim(COALESCE(p_provider_order_id, ''));
  _plan public.verification_plans;
  _channel_id uuid;
  _email text;
  _terms_id uuid;
  _purchase public.verification_purchases;
  _receipt text;
  _ref text;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF _slug NOT IN ('blue', 'gold') THEN
    RAISE EXCEPTION 'Invalid plan slug: must be blue or gold';
  END IF;
  IF _order_id = '' THEN
    RAISE EXCEPTION 'Gateway order ID is required';
  END IF;

  SELECT * INTO _plan
  FROM public.verification_plans
  WHERE slug = _slug AND is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected verification plan is not currently available';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.verification_purchases
    WHERE user_id = _uid
      AND approval_status = 'pending'
      AND payment_status IN ('paid', 'pending_verification')
  ) THEN
    RAISE EXCEPTION 'You already have a paid verification request awaiting App Admin review';
  END IF;

  -- Clean up any abandoned unpaid gateway drafts so checkout never deadlocks
  UPDATE public.verification_purchases
  SET payment_status = 'cancelled', approval_status = 'cancelled', updated_at = now()
  WHERE user_id = _uid
    AND payment_method = 'razorpay'
    AND payment_status = 'created'
    AND approval_status = 'pending';

  SELECT c.id INTO _channel_id
  FROM public.channels c
  WHERE c.user_id = _uid
  ORDER BY c.created_at ASC
  LIMIT 1;

  SELECT u.email::text INTO _email FROM auth.users u WHERE u.id = _uid;
  _email := COALESCE(NULLIF(lower(trim(COALESCE(p_payer_email, ''))), ''), _email);

  INSERT INTO public.verification_terms_acceptances (
    user_id, plan_slug, terms_version, guidelines_accepted, terms_accepted, ip_address, user_agent
  )
  VALUES (
    _uid, _slug, COALESCE(NULLIF(trim(p_terms_version), ''), '2026-12-v2'),
    true, true, left(COALESCE(p_ip_address, ''), 64), left(COALESCE(p_user_agent, ''), 256)
  )
  RETURNING id INTO _terms_id;

  _receipt := 'SV-' || to_char(now() AT TIME ZONE 'UTC', 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  _ref := 'RZP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  INSERT INTO public.verification_purchases (
    user_id, channel_id, plan_slug, amount_inr, currency, promo_hours_limit,
    payment_method, payment_status, approval_status, provider_order_id,
    payment_reference, payer_email, receipt_number, terms_acceptance_id,
    terms_version, is_renewal
  )
  VALUES (
    _uid, _channel_id, _plan.slug, _plan.price_inr, 'INR', _plan.promo_hours_limit,
    'razorpay', 'created', 'pending', _order_id,
    _ref, _email, _receipt, _terms_id,
    COALESCE(NULLIF(trim(p_terms_version), ''), '2026-12-v2'), COALESCE(p_is_renewal, false)
  )
  RETURNING * INTO _purchase;

  UPDATE public.verification_terms_acceptances
  SET purchase_id = _purchase.id
  WHERE id = _terms_id;

  INSERT INTO public.verification_audit_logs (
    actor_id, target_user_id, entity_type, entity_id, action, new_state
  ) VALUES (
    _uid, _uid, 'verification_purchase', _purchase.id::text, 'gateway_order_created',
    jsonb_build_object('plan_slug', _plan.slug, 'amount_inr', _plan.price_inr, 'provider_order_id', _order_id, 'receipt_number', _receipt)
  );

  RETURN _purchase;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_verification_gateway_purchase(text, text, text, boolean, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_verification_gateway_purchase(text, text, text, boolean, text, text, text) TO authenticated;

-- 3. Service-Role-Only Razorpay Payment / Webhook / Refund Idempotent Recorder
CREATE OR REPLACE FUNCTION public.record_razorpay_payment_event(
  p_provider_order_id text,
  p_provider_payment_id text,
  p_idempotency_key text,
  p_event_type text,
  p_status text,
  p_signature_verified boolean,
  p_raw_payload jsonb DEFAULT '{}'::jsonb,
  p_provider_refund_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _purchase public.verification_purchases;
  _tx_exists boolean;
  _channel_name text;
  _tier_label text;
BEGIN
  IF NOT COALESCE(p_signature_verified, false) THEN
    RAISE EXCEPTION 'Refusing unverified payment signature';
  END IF;

  SELECT * INTO _purchase
  FROM public.verification_purchases
  WHERE (p_provider_order_id IS NOT NULL AND provider_order_id = p_provider_order_id)
     OR (p_provider_payment_id IS NOT NULL AND provider_payment_id = p_provider_payment_id)
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Matching verification purchase not found for order %', COALESCE(p_provider_order_id, p_provider_payment_id);
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.verification_payment_transactions WHERE idempotency_key = p_idempotency_key
  ) INTO _tx_exists;

  IF _tx_exists THEN
    RETURN jsonb_build_object('purchase', to_jsonb(_purchase), 'duplicate', true);
  END IF;

  INSERT INTO public.verification_payment_transactions (
    purchase_id, user_id, gateway, event_type, provider_order_id,
    provider_payment_id, provider_refund_id, idempotency_key,
    amount_inr, currency, status, signature_verified, raw_payload
  )
  VALUES (
    _purchase.id, _purchase.user_id, 'razorpay', p_event_type,
    COALESCE(p_provider_order_id, _purchase.provider_order_id),
    COALESCE(p_provider_payment_id, _purchase.provider_payment_id),
    p_provider_refund_id, p_idempotency_key,
    _purchase.amount_inr, 'INR', p_status, true, COALESCE(p_raw_payload, '{}'::jsonb)
  );

  _tier_label := CASE WHEN _purchase.plan_slug = 'gold' THEN 'Golden Verified Tick' ELSE 'Blue Verified Tick' END;
  SELECT name INTO _channel_name FROM public.channels WHERE id = _purchase.channel_id;

  IF p_status = 'paid' THEN
    UPDATE public.verification_purchases
    SET
      payment_status = 'paid',
      provider_payment_id = COALESCE(p_provider_payment_id, provider_payment_id),
      verified_at = COALESCE(verified_at, now()),
      updated_at = now()
    WHERE id = _purchase.id
      AND payment_status <> 'refunded'
    RETURNING * INTO _purchase;

    -- Notify Admins privately ONLY once payment is captured (never when merely created)
    INSERT INTO public.verification_notification_events (event_key, user_id, event_type)
    VALUES ('admin_paid:' || _purchase.id::text, _purchase.user_id, 'admin_new_verification_request_alert')
    ON CONFLICT (event_key) DO NOTHING;

    IF FOUND THEN
      PERFORM public.notify_app_admins_only(
        format('Paid %s Verification Ready for Review (₹%s)', _tier_label, _purchase.amount_inr),
        format('%s completed Razorpay payment (%s · Receipt %s). Review within 10-15 minutes.', COALESCE(_channel_name, 'Creator Channel'), COALESCE(_purchase.provider_payment_id, 'Razorpay'), _purchase.receipt_number),
        'admin_verification',
        '/admin?tab=verification',
        jsonb_build_object('purchase_id', _purchase.id, 'receipt_number', _purchase.receipt_number)
      );

      INSERT INTO public.notifications (user_id, title, message, category, action_url, metadata)
      VALUES (
        _purchase.user_id,
        format('Payment Received — %s Pending Review', _tier_label),
        format('Your payment of ₹%s (Receipt %s) was confirmed via Razorpay and is queued for App Admin review (10–15 min target).', _purchase.amount_inr, _purchase.receipt_number),
        'payment',
        '/settings',
        jsonb_build_object('purchase_id', _purchase.id, 'receipt_number', _purchase.receipt_number)
      );

      PERFORM public.enqueue_verification_status_email(
        _purchase.payer_email,
        format('Sha-Verse: Payment Received — %s Under Review (%s)', _tier_label, _purchase.receipt_number),
        format('<div style="font-family:sans-serif;max-width:580px;margin:0 auto;padding:24px;"><h2>Payment Received &amp; Under Review</h2><p>Thank you! We received your Razorpay payment of <strong>₹%s INR</strong> for <strong>%s</strong>.</p><p><strong>Receipt Number:</strong> %s<br/><strong>Transaction ID:</strong> %s<br/><strong>Review Target:</strong> 10–15 minutes by App Admin</p><p>You will receive an email immediately when your Verified Tick activates or if clarification is needed.</p></div>', _purchase.amount_inr, _tier_label, _purchase.receipt_number, COALESCE(_purchase.provider_payment_id, _purchase.payment_reference)),
        format('Payment Received: ₹%s INR for %s (Receipt %s). Under Admin review (10-15 minute target).', _purchase.amount_inr, _tier_label, _purchase.receipt_number),
        'payment_received_verification_pending',
        jsonb_build_object('purchase_id', _purchase.id)
      );
    END IF;
  ELSIF p_status = 'failed' THEN
    UPDATE public.verification_purchases
    SET
      payment_status = CASE WHEN payment_status = 'created' THEN 'failed' ELSE payment_status END,
      provider_payment_id = COALESCE(p_provider_payment_id, provider_payment_id),
      updated_at = now()
    WHERE id = _purchase.id
    RETURNING * INTO _purchase;
  ELSIF p_status = 'refunded' THEN
    PERFORM public.admin_process_verification_purchase(_purchase.id, 'refund', 'Refund processed via Razorpay webhook', p_provider_refund_id);
  END IF;

  INSERT INTO public.verification_audit_logs (
    actor_id, target_user_id, entity_type, entity_id, action, new_state
  ) VALUES (
    NULL, _purchase.user_id, 'verification_payment', _purchase.id::text, 'razorpay_' || p_event_type,
    jsonb_build_object('payment_status', _purchase.payment_status, 'provider_payment_id', _purchase.provider_payment_id)
  );

  RETURN jsonb_build_object('purchase', to_jsonb(_purchase), 'duplicate', false);
END;
$$;

REVOKE ALL ON FUNCTION public.record_razorpay_payment_event(text, text, text, text, text, boolean, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_razorpay_payment_event(text, text, text, text, text, boolean, jsonb, text) TO service_role;

-- 4. Manual Bank Transfer v2 Submission (normalized tables + legacy compatibility)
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
  IF _tier NOT IN ('blue', 'gold') THEN RAISE EXCEPTION 'Select Blue Tick (₹750) or Golden Tick (₹950)'; END IF;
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

  -- Cancel abandoned unpaid Razorpay drafts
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

  -- Keep legacy verification_requests in sync cleanly (only if user has no pending legacy row)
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

REVOKE EXECUTE ON FUNCTION public.submit_manual_bank_purchase_v2(text, text, text, text, text, text, text, date, text, text, boolean, boolean, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_manual_bank_purchase_v2(text, text, text, text, text, text, text, date, text, text, boolean, boolean, boolean, text) TO authenticated;

-- 5. Cancel Subscription Auto-Renew / Future Cycle cleanly (preserves paid cycle until expires_at)
CREATE OR REPLACE FUNCTION public.cancel_verification_subscription(
  p_subscription_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS public.verification_subscriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _sub public.verification_subscriptions;
  _reason text := COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Cancelled renewal by subscriber');
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  SELECT * INTO _sub
  FROM public.verification_subscriptions
  WHERE id = p_subscription_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription not found'; END IF;
  IF _sub.user_id <> _uid AND NOT public.is_admin(_uid) THEN
    RAISE EXCEPTION 'forbidden: you do not own this subscription';
  END IF;
  IF _sub.status NOT IN ('active', 'cancelled') THEN
    RAISE EXCEPTION 'Only active subscriptions can be cancelled';
  END IF;

  UPDATE public.verification_subscriptions
  SET
    auto_renew = false,
    cancelled_at = COALESCE(cancelled_at, now()),
    cancellation_reason = _reason,
    updated_at = now()
  WHERE id = p_subscription_id
  RETURNING * INTO _sub;

  INSERT INTO public.notifications (user_id, title, message, category, action_url, metadata)
  VALUES (
    _sub.user_id,
    'Subscription Renewal Cancelled',
    format('Your %s will not auto-renew. Your remaining paid access continues active until %s.', CASE WHEN _sub.plan_slug = 'gold' THEN 'Golden Tick' ELSE 'Blue Tick' END, to_char(_sub.expires_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY')),
    'subscription',
    '/settings',
    jsonb_build_object('subscription_id', _sub.id)
  );

  INSERT INTO public.verification_audit_logs (
    actor_id, target_user_id, entity_type, entity_id, action, reason
  ) VALUES (
    _uid, _sub.user_id, 'verification_subscription', _sub.id::text, 'subscription_renewal_cancelled', _reason
  );

  RETURN _sub;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.cancel_verification_subscription(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_verification_subscription(uuid, text) TO authenticated;

-- 6. Authoritative Live KPIs for Admin Console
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
  _refunded_inr bigint;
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

  SELECT COALESCE(SUM(amount_inr), 0) INTO _refunded_inr
  FROM public.verification_refunds
  WHERE status = 'processed';

  RETURN jsonb_build_object(
    'pending_purchases', COALESCE(_pending_purchases, 0),
    'paid_awaiting_approval', COALESCE(_paid_awaiting_approval, 0),
    'overdue_requests', COALESCE(_overdue_requests, 0),
    'active_blue_subs', COALESCE(_active_blue, 0),
    'active_gold_subs', COALESCE(_active_gold, 0),
    'active_subs_total', COALESCE(_active_blue, 0) + COALESCE(_active_gold, 0),
    'pending_promotions', COALESCE(_pending_promos, 0),
    'queued_promotions', COALESCE(_queued_promos, 0),
    'active_promotions', COALESCE(_active_promos, 0),
    'verified_revenue_inr', COALESCE(_revenue_inr, 0),
    'total_refunded_inr', COALESCE(_refunded_inr, 0)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_verification_admin_kpis() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_verification_admin_kpis() TO authenticated;
