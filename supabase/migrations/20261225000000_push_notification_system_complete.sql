-- ============================================================================
-- SHA-VERSE: BOOKSHELF — Complete Production Push & In-App Notification System
-- Fully idempotent & non-destructive: reuses existing public.notifications,
-- public.push_tokens, and public.push_delivery_log tables cleanly.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Safely extend public.notifications with rich fields, grouping & idempotency
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  _constraint_name text;
BEGIN
  IF to_regclass('public.notifications') IS NULL THEN
    CREATE TABLE public.notifications (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
      title text NOT NULL,
      message text NOT NULL,
      category text NOT NULL DEFAULT 'system',
      is_read boolean NOT NULL DEFAULT false,
      action_url text,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  END IF;

  ALTER TABLE public.notifications
    ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'normal',
    ADD COLUMN IF NOT EXISTS sender_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS sender_name text,
    ADD COLUMN IF NOT EXISTS sender_avatar_url text,
    ADD COLUMN IF NOT EXISTS channel_id uuid REFERENCES public.channels(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS channel_name text,
    ADD COLUMN IF NOT EXISTS image_url text,
    ADD COLUMN IF NOT EXISTS group_key text,
    ADD COLUMN IF NOT EXISTS group_count integer NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS event_key text,
    ADD COLUMN IF NOT EXISTS expires_at timestamptz,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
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
      'new_user', 'new_channel', 'new_subscriber', 'new_book',
      'blue_tick', 'gold_tick', 'admin_status', 'subscribed_status',
      'comment', 'reply', 'like', 'milestone',
      'goal', 'reading_reminder', 'reading', 'loan',
      'security', 'announcement', 'policy',
      'payment', 'subscription', 'verification', 'admin_verification',
      'logo_status', 'promotion', 'refund', 'admin_overdue',
      'subscriber', 'publication', 'account', 'system'
    ));

  SELECT conname INTO _constraint_name
  FROM pg_constraint
  WHERE conrelid = 'public.notifications'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%priority%';

  IF _constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', _constraint_name);
  END IF;

  ALTER TABLE public.notifications
    ADD CONSTRAINT notifications_priority_check
    CHECK (priority IN ('low', 'normal', 'high', 'critical'));
END $$;

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON public.notifications(user_id, is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_group_key
  ON public.notifications(user_id, group_key, created_at DESC)
  WHERE group_key IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_event_key_unique
  ON public.notifications(user_id, event_key)
  WHERE event_key IS NOT NULL;

-- Harden RLS: users can ONLY read, mark-read, and delete their own notifications.
-- Trusted notifications must be created by backend service_role or SECURITY DEFINER triggers/RPCs.
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "System can insert notifications" ON public.notifications;
DROP POLICY IF EXISTS "Users manage own notifications" ON public.notifications;
DROP POLICY IF EXISTS "Users can insert own notifications" ON public.notifications;
DROP POLICY IF EXISTS "Users read own notifications" ON public.notifications;
DROP POLICY IF EXISTS "Users update own notifications" ON public.notifications;
DROP POLICY IF EXISTS "Users delete own notifications" ON public.notifications;

CREATE POLICY "Users read own notifications"
  ON public.notifications FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "Users update own notifications"
  ON public.notifications FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users delete own notifications"
  ON public.notifications FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 2. Notification Preferences Table (per-user push + in-app, privacy, quiet hours)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  preferences jsonb NOT NULL DEFAULT '{}'::jsonb,
  hide_preview_on_lock_screen boolean NOT NULL DEFAULT false,
  quiet_hours_enabled boolean NOT NULL DEFAULT false,
  quiet_hours_start text NOT NULL DEFAULT '22:30',
  quiet_hours_end text NOT NULL DEFAULT '07:00',
  quiet_hours_timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own notification_preferences" ON public.notification_preferences;
CREATE POLICY "Users manage own notification_preferences"
  ON public.notification_preferences FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 3. Safely reuse & extend public.push_tokens (multi-device FCM / APNs / Web Push)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.push_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token text NOT NULL,
  platform text NOT NULL,
  device_id text,
  device_label text,
  app_version text,
  enabled boolean NOT NULL DEFAULT true,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.push_tokens
  ADD COLUMN IF NOT EXISTS endpoint text,
  ADD COLUMN IF NOT EXISTS p256dh text,
  ADD COLUMN IF NOT EXISTS auth_secret text,
  ADD COLUMN IF NOT EXISTS permission_state text NOT NULL DEFAULT 'granted',
  ADD COLUMN IF NOT EXISTS failure_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS invalidated_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS idx_push_tokens_user_token
  ON public.push_tokens(user_id, token);

CREATE INDEX IF NOT EXISTS idx_push_tokens_active_user
  ON public.push_tokens(user_id, enabled)
  WHERE enabled = true AND invalidated_at IS NULL;

ALTER TABLE public.push_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own push_tokens" ON public.push_tokens;
CREATE POLICY "Users manage own push_tokens"
  ON public.push_tokens FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 4. Safely reuse & extend public.push_delivery_log
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.push_delivery_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id uuid NOT NULL REFERENCES public.notifications(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  device_id text,
  token text NOT NULL,
  status text NOT NULL,
  error_code text,
  error_detail text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.push_delivery_log
  ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'fcm',
  ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS http_status integer,
  ADD COLUMN IF NOT EXISTS provider_message_id text,
  ADD COLUMN IF NOT EXISTS next_retry_at timestamptz,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_push_delivery_log_notif
  ON public.push_delivery_log(notification_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_push_delivery_log_status
  ON public.push_delivery_log(status, next_retry_at)
  WHERE status IN ('queued', 'retrying');

ALTER TABLE public.push_delivery_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins read push_delivery_log" ON public.push_delivery_log;
CREATE POLICY "Admins read push_delivery_log"
  ON public.push_delivery_log FOR SELECT TO authenticated
  USING (public.is_admin(auth.uid()));

-- ----------------------------------------------------------------------------
-- 5. Async Push Dispatch Queue (idempotent + retryable + never fakes delivery)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notification_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id uuid NOT NULL REFERENCES public.notifications(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'sent', 'retrying', 'failed', 'skipped')),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notification_queue_pending
  ON public.notification_queue(status, next_attempt_at)
  WHERE status IN ('queued', 'retrying');

ALTER TABLE public.notification_queue ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins read notification_queue" ON public.notification_queue;
CREATE POLICY "Admins read notification_queue"
  ON public.notification_queue FOR SELECT TO authenticated
  USING (public.is_admin(auth.uid()));

-- ----------------------------------------------------------------------------
-- 6. Helper: check user preference for in-app / push delivery
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_notification_pref_enabled(
  p_user_id uuid,
  p_category text,
  p_channel text -- 'push' | 'inApp'
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prefs jsonb;
  v_group text;
  v_default boolean;
  v_val jsonb;
BEGIN
  v_group := CASE lower(coalesce(p_category, 'system'))
    WHEN 'new_user' THEN 'new_user'
    WHEN 'new_channel' THEN 'channel_updates'
    WHEN 'subscribed_status' THEN 'channel_updates'
    WHEN 'new_book' THEN 'new_books'
    WHEN 'publication' THEN 'new_books'
    WHEN 'new_subscriber' THEN 'new_subscribers'
    WHEN 'subscriber' THEN 'new_subscribers'
    WHEN 'milestone' THEN 'new_subscribers'
    WHEN 'blue_tick' THEN 'verification_ticks'
    WHEN 'gold_tick' THEN 'verification_ticks'
    WHEN 'verification' THEN 'verification_ticks'
    WHEN 'admin_verification' THEN 'verification_ticks'
    WHEN 'subscription' THEN 'verification_ticks'
    WHEN 'admin_status' THEN 'admin_statuses'
    WHEN 'logo_status' THEN 'admin_statuses'
    WHEN 'comment' THEN 'comments_replies'
    WHEN 'reply' THEN 'comments_replies'
    WHEN 'like' THEN 'likes'
    WHEN 'goal' THEN 'reading_reminders'
    WHEN 'reading_reminder' THEN 'reading_reminders'
    WHEN 'reading' THEN 'reading_reminders'
    WHEN 'loan' THEN 'reading_reminders'
    WHEN 'security' THEN 'security_alerts'
    WHEN 'account' THEN 'security_alerts'
    WHEN 'payment' THEN 'security_alerts'
    WHEN 'refund' THEN 'security_alerts'
    WHEN 'promotion' THEN 'marketing'
    ELSE 'admin_announcements'
  END;

  v_default := CASE
    WHEN v_group IN ('marketing') THEN false
    WHEN v_group IN ('likes', 'new_user', 'reading_reminders') AND p_channel = 'push' THEN false
    ELSE true
  END;

  SELECT preferences INTO v_prefs
  FROM public.notification_preferences
  WHERE user_id = p_user_id;

  IF v_prefs IS NULL OR jsonb_typeof(v_prefs -> v_group) <> 'object' THEN
    RETURN v_default;
  END IF;

  v_val := v_prefs -> v_group -> p_channel;
  IF jsonb_typeof(v_val) = 'boolean' THEN
    RETURN v_val::boolean;
  END IF;

  RETURN v_default;
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. Smart Idempotent & Grouped Notification Creator (SECURITY DEFINER)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enqueue_grouped_notification(
  p_user_id uuid,
  p_title text,
  p_message text,
  p_category text,
  p_action_url text DEFAULT '/bookshelf',
  p_priority text DEFAULT 'normal',
  p_sender_id uuid DEFAULT NULL,
  p_sender_name text DEFAULT NULL,
  p_sender_avatar_url text DEFAULT NULL,
  p_channel_id uuid DEFAULT NULL,
  p_channel_name text DEFAULT NULL,
  p_image_url text DEFAULT NULL,
  p_group_key text DEFAULT NULL,
  p_event_key text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb,
  p_group_window_minutes integer DEFAULT 60,
  p_allow_self boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_safe_url text;
  v_existing_id uuid;
  v_new_count integer;
  v_title text;
  v_message text;
  v_notif_id uuid;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN NULL;
  END IF;

  IF NOT p_allow_self AND p_sender_id IS NOT NULL AND p_sender_id = p_user_id THEN
    RETURN NULL;
  END IF;

  IF NOT public.get_notification_pref_enabled(p_user_id, p_category, 'inApp') THEN
    RETURN NULL;
  END IF;

  -- Strictly confine action_url to safe relative paths
  v_safe_url := CASE
    WHEN p_action_url IS NOT NULL AND left(p_action_url, 1) = '/' AND left(p_action_url, 2) <> '//'
      AND position(E'\\' IN p_action_url) = 0
    THEN left(p_action_url, 512)
    ELSE '/bookshelf'
  END;

  -- Smart grouping for unread notifications inside window
  IF p_group_key IS NOT NULL AND p_group_window_minutes > 0 THEN
    SELECT id, group_count INTO v_existing_id, v_new_count
    FROM public.notifications
    WHERE user_id = p_user_id
      AND group_key = p_group_key
      AND is_read = false
      AND created_at >= now() - make_interval(mins => p_group_window_minutes)
    ORDER BY created_at DESC
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
      v_new_count := coalesce(v_new_count, 1) + 1;
      v_title := CASE p_category
        WHEN 'new_subscriber' THEN v_new_count || ' new subscribers'
        WHEN 'new_book' THEN v_new_count || ' new books in ' || coalesce(p_channel_name, 'channel')
        WHEN 'like' THEN v_new_count || ' new likes'
        WHEN 'comment' THEN v_new_count || ' new comments'
        WHEN 'reply' THEN v_new_count || ' new replies'
        WHEN 'subscribed_status' THEN v_new_count || ' new channel statuses'
        ELSE p_title || ' (' || v_new_count || ')'
      END;
      v_message := CASE p_category
        WHEN 'new_subscriber' THEN v_new_count || ' new subscribers subscribed to ' || coalesce(p_channel_name, 'your channel') || '.'
        WHEN 'new_book' THEN coalesce(p_channel_name, 'A channel') || ' uploaded ' || v_new_count || ' new books. Tap to explore.'
        WHEN 'like' THEN v_new_count || ' readers liked your book.'
        WHEN 'comment' THEN v_new_count || ' new comments on your book.'
        WHEN 'reply' THEN v_new_count || ' new replies to your comment.'
        WHEN 'subscribed_status' THEN coalesce(p_channel_name, 'A channel') || ' posted ' || v_new_count || ' status updates.'
        ELSE p_message
      END;

      UPDATE public.notifications
      SET title = v_title,
          message = v_message,
          group_count = v_new_count,
          sender_id = coalesce(p_sender_id, sender_id),
          sender_name = coalesce(p_sender_name, sender_name),
          sender_avatar_url = coalesce(p_sender_avatar_url, sender_avatar_url),
          image_url = coalesce(p_image_url, image_url),
          metadata = coalesce(metadata, '{}'::jsonb) || coalesce(p_metadata, '{}'::jsonb),
          updated_at = now(),
          created_at = now()
      WHERE id = v_existing_id;

      -- Re-enqueue push cleanly with updated group count key
      IF public.get_notification_pref_enabled(p_user_id, p_category, 'push') THEN
        INSERT INTO public.notification_queue (notification_id, user_id, idempotency_key)
        VALUES (v_existing_id, p_user_id, v_existing_id::text || ':g:' || v_new_count::text)
        ON CONFLICT (idempotency_key) DO NOTHING;
      END IF;

      RETURN v_existing_id;
    END IF;
  END IF;

  INSERT INTO public.notifications (
    user_id, title, message, category, priority, action_url,
    sender_id, sender_name, sender_avatar_url,
    channel_id, channel_name, image_url,
    group_key, group_count, event_key, metadata
  ) VALUES (
    p_user_id, left(p_title, 180), left(p_message, 600), p_category,
    CASE WHEN p_priority IN ('low', 'normal', 'high', 'critical') THEN p_priority ELSE 'normal' END,
    v_safe_url, p_sender_id, p_sender_name, p_sender_avatar_url,
    p_channel_id, p_channel_name, p_image_url,
    p_group_key, 1, p_event_key, coalesce(p_metadata, '{}'::jsonb)
  )
  ON CONFLICT (user_id, event_key) WHERE event_key IS NOT NULL DO NOTHING
  RETURNING id INTO v_notif_id;

  IF v_notif_id IS NOT NULL AND public.get_notification_pref_enabled(p_user_id, p_category, 'push') THEN
    INSERT INTO public.notification_queue (notification_id, user_id, idempotency_key)
    VALUES (v_notif_id, p_user_id, v_notif_id::text || ':initial')
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN v_notif_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.enqueue_grouped_notification(
  uuid, text, text, text, text, text, uuid, text, text, uuid, text, text, text, text, jsonb, integer, boolean
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.enqueue_grouped_notification(
  uuid, text, text, text, text, text, uuid, text, text, uuid, text, text, text, text, jsonb, integer, boolean
) TO service_role;

-- ----------------------------------------------------------------------------
-- 8. Queue Trigger: enqueue any trusted direct INSERT into public.notifications
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_enqueue_push_on_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.get_notification_pref_enabled(NEW.user_id, NEW.category, 'push') THEN
    INSERT INTO public.notification_queue (notification_id, user_id, idempotency_key)
    VALUES (NEW.id, NEW.user_id, NEW.id::text || ':initial')
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notifications_enqueue_push ON public.notifications;
CREATE TRIGGER trg_notifications_enqueue_push
  AFTER INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.trg_enqueue_push_on_notification();

-- ----------------------------------------------------------------------------
-- 9. Event Triggers (Safe, Non-Blocking, Idempotent, Grouped)
-- ----------------------------------------------------------------------------

-- 9a. New User Registration -> notify App Admins
CREATE OR REPLACE FUNCTION public.trg_notify_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin record;
  v_name text;
BEGIN
  v_name := coalesce(nullif(trim(NEW.display_name), ''), nullif(trim(NEW.username), ''), 'A new reader');
  FOR v_admin IN SELECT user_id FROM public.user_roles WHERE role = 'admin'
  LOOP
    PERFORM public.enqueue_grouped_notification(
      v_admin.user_id,
      'New user joined Sha-Verse',
      v_name || ' joined Sha-Verse: Bookshelf.',
      'new_user',
      '/admin?tab=users',
      'low',
      NEW.user_id,
      v_name,
      NEW.avatar_url,
      NULL, NULL, NEW.avatar_url,
      'new_user_global',
      'new_user:' || NEW.user_id::text || ':' || v_admin.user_id::text,
      jsonb_build_object('joined_user_id', NEW.user_id),
      60,
      false
    );
  END LOOP;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_notify_new_user ON public.profiles;
CREATE TRIGGER trg_profiles_notify_new_user
  AFTER INSERT ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_new_user();

-- 9b. New Channel Created -> notify App Admins
CREATE OR REPLACE FUNCTION public.trg_notify_new_channel()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin record;
  v_creator_name text;
  v_creator_avatar text;
BEGIN
  SELECT coalesce(nullif(trim(display_name), ''), nullif(trim(username), ''), 'Creator'), avatar_url
    INTO v_creator_name, v_creator_avatar
  FROM public.profiles
  WHERE user_id = NEW.user_id
  LIMIT 1;

  FOR v_admin IN SELECT user_id FROM public.user_roles WHERE role = 'admin'
  LOOP
    PERFORM public.enqueue_grouped_notification(
      v_admin.user_id,
      'New channel: ' || NEW.name,
      coalesce(v_creator_name, 'Creator') || ' created the channel "' || NEW.name || '".',
      'new_channel',
      '/bookshelf/channel/' || NEW.id::text,
      'normal',
      NEW.user_id,
      v_creator_name,
      coalesce(v_creator_avatar, NEW.avatar_url),
      NEW.id, NEW.name, NEW.avatar_url,
      NULL,
      'new_channel:' || NEW.id::text || ':' || v_admin.user_id::text,
      jsonb_build_object('channel_id', NEW.id),
      0,
      false
    );
  END LOOP;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_channels_notify_new ON public.channels;
CREATE TRIGGER trg_channels_notify_new
  AFTER INSERT ON public.channels
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_new_channel();

-- 9c. New Subscriber -> notify channel owner (grouped) + milestones
CREATE OR REPLACE FUNCTION public.trg_notify_new_subscriber()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_owner_id uuid;
  v_channel_name text;
  v_sub_name text;
  v_sub_avatar text;
  v_total integer;
BEGIN
  SELECT user_id, name INTO v_owner_id, v_channel_name
  FROM public.channels
  WHERE id = NEW.channel_id
  LIMIT 1;

  IF v_owner_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT coalesce(nullif(trim(display_name), ''), nullif(trim(username), ''), 'A reader'), avatar_url
    INTO v_sub_name, v_sub_avatar
  FROM public.profiles
  WHERE user_id = NEW.subscriber_id
  LIMIT 1;

  PERFORM public.enqueue_grouped_notification(
    v_owner_id,
    'New subscriber',
    coalesce(v_sub_name, 'A reader') || ' subscribed to ' || coalesce(v_channel_name, 'your channel') || '.',
    'new_subscriber',
    '/bookshelf/channel/' || NEW.channel_id::text,
    'normal',
    NEW.subscriber_id,
    v_sub_name,
    v_sub_avatar,
    NEW.channel_id,
    v_channel_name,
    v_sub_avatar,
    'sub:' || NEW.channel_id::text,
    'sub:' || NEW.id::text || ':' || v_owner_id::text,
    jsonb_build_object('subscriber_id', NEW.subscriber_id, 'channel_id', NEW.channel_id),
    60,
    false
  );

  SELECT count(*) INTO v_total FROM public.subscriptions WHERE channel_id = NEW.channel_id;
  IF v_total IN (10, 50, 100, 500, 1000, 5000, 10000) THEN
    PERFORM public.enqueue_grouped_notification(
      v_owner_id,
      'Milestone: ' || v_total || ' subscribers!',
      coalesce(v_channel_name, 'Your channel') || ' just reached ' || v_total || ' subscribers.',
      'milestone',
      '/bookshelf/channel/' || NEW.channel_id::text || '/analytics',
      'high',
      NULL, NULL, NULL,
      NEW.channel_id, v_channel_name, NULL,
      NULL,
      'milestone:' || NEW.channel_id::text || ':' || v_total::text,
      jsonb_build_object('milestone', v_total),
      0,
      true
    );
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_subscriptions_notify_new ON public.subscriptions;
CREATE TRIGGER trg_subscriptions_notify_new
  AFTER INSERT ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_new_subscriber();

-- 9d. New Book Uploaded -> notify channel subscribers (grouped)
CREATE OR REPLACE FUNCTION public.trg_notify_new_book()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_channel record;
  v_uploader_name text;
  v_uploader_avatar text;
  v_sub record;
BEGIN
  IF coalesce(NEW.visibility, 'public') = 'private' THEN
    RETURN NEW;
  END IF;

  SELECT id, user_id, name, avatar_url INTO v_channel
  FROM public.channels
  WHERE id = NEW.channel_id
  LIMIT 1;

  IF v_channel.id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT coalesce(nullif(trim(display_name), ''), nullif(trim(username), ''), v_channel.name), avatar_url
    INTO v_uploader_name, v_uploader_avatar
  FROM public.profiles
  WHERE user_id = v_channel.user_id
  LIMIT 1;

  FOR v_sub IN
    SELECT DISTINCT subscriber_id
    FROM public.subscriptions
    WHERE channel_id = NEW.channel_id
      AND subscriber_id <> v_channel.user_id
  LOOP
    PERFORM public.enqueue_grouped_notification(
      v_sub.subscriber_id,
      coalesce(NEW.title, 'New Book'),
      coalesce(NEW.author, v_uploader_name, 'Author') || ' · Published on ' || coalesce(v_channel.name, 'Sha-Verse'),
      'new_book',
      '/bookshelf/book/' || NEW.id::text,
      'normal',
      v_channel.user_id,
      coalesce(v_uploader_name, v_channel.name),
      coalesce(v_uploader_avatar, v_channel.avatar_url),
      v_channel.id,
      v_channel.name,
      NEW.cover_url,
      'books:' || NEW.channel_id::text,
      'new_book:' || NEW.id::text || ':' || v_sub.subscriber_id::text,
      jsonb_build_object('book_id', NEW.id, 'author', NEW.author, 'category', NEW.category),
      45,
      false
    );
  END LOOP;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_books_notify_new ON public.books;
CREATE TRIGGER trg_books_notify_new
  AFTER INSERT ON public.books
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_new_book();

-- 9e. Comments & Replies on Books
CREATE OR REPLACE FUNCTION public.trg_notify_book_comment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_book record;
  v_commenter_name text;
  v_commenter_avatar text;
  v_parent_user uuid;
BEGIN
  SELECT b.id, b.title, b.cover_url, b.channel_id, c.user_id AS owner_id, c.name AS channel_name
    INTO v_book
  FROM public.books b
  LEFT JOIN public.channels c ON c.id = b.channel_id
  WHERE b.id = NEW.book_id
  LIMIT 1;

  SELECT coalesce(nullif(trim(display_name), ''), nullif(trim(username), ''), 'A reader'), avatar_url
    INTO v_commenter_name, v_commenter_avatar
  FROM public.profiles
  WHERE user_id = NEW.user_id
  LIMIT 1;

  IF NEW.parent_id IS NOT NULL THEN
    SELECT user_id INTO v_parent_user
    FROM public.book_comments
    WHERE id = NEW.parent_id
    LIMIT 1;

    IF v_parent_user IS NOT NULL AND v_parent_user <> NEW.user_id THEN
      PERFORM public.enqueue_grouped_notification(
        v_parent_user,
        coalesce(v_commenter_name, 'Someone') || ' replied to your comment',
        left(coalesce(NEW.content, ''), 160),
        'reply',
        '/bookshelf/book/' || NEW.book_id::text || '#comment-' || NEW.id::text,
        'normal',
        NEW.user_id,
        v_commenter_name,
        v_commenter_avatar,
        v_book.channel_id,
        v_book.channel_name,
        v_book.cover_url,
        'reply:' || NEW.book_id::text,
        'reply:' || NEW.id::text || ':' || v_parent_user::text,
        jsonb_build_object('book_id', NEW.book_id, 'comment_id', NEW.id, 'parent_id', NEW.parent_id),
        15,
        false
      );
    END IF;
  ELSIF v_book.owner_id IS NOT NULL AND v_book.owner_id <> NEW.user_id THEN
    PERFORM public.enqueue_grouped_notification(
      v_book.owner_id,
      coalesce(v_commenter_name, 'A reader') || ' commented on ' || coalesce(v_book.title, 'your book'),
      left(coalesce(NEW.content, ''), 160),
      'comment',
      '/bookshelf/book/' || NEW.book_id::text || '#comment-' || NEW.id::text,
      'normal',
      NEW.user_id,
      v_commenter_name,
      v_commenter_avatar,
      v_book.channel_id,
      v_book.channel_name,
      v_book.cover_url,
      'comment:' || NEW.book_id::text,
      'comment:' || NEW.id::text || ':' || v_book.owner_id::text,
      jsonb_build_object('book_id', NEW.book_id, 'comment_id', NEW.id),
      30,
      false
    );
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_book_comments_notify ON public.book_comments;
CREATE TRIGGER trg_book_comments_notify
  AFTER INSERT ON public.book_comments
  FOR EACH ROW EXECUTE FUNCTION public.trg_notify_book_comment();

-- 9f. App Admin Status (App Logo Promotion / Status)
CREATE OR REPLACE FUNCTION public.trg_notify_admin_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user record;
  v_title text;
  v_body text;
BEGIN
  IF coalesce(NEW.status, '') NOT IN ('active', 'live') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND coalesce(OLD.status, '') IN ('active', 'live') THEN
    RETURN NEW;
  END IF;

  v_title := 'Sha-Verse Admin Status: ' || coalesce(nullif(trim(NEW.title), ''), 'New update');
  v_body := left(coalesce(nullif(trim(NEW.description), ''), 'Tap to view the latest official Sha-Verse status update.'), 180);

  FOR v_user IN
    SELECT DISTINCT user_id FROM public.profiles WHERE user_id IS NOT NULL LIMIT 2000
  LOOP
    PERFORM public.enqueue_grouped_notification(
      v_user.user_id,
      v_title,
      v_body,
      'admin_status',
      '/bookshelf?openStatus=' || NEW.id::text,
      'high',
      NULL,
      'Sha-Verse Official',
      '/icons/icon-192x192.png',
      NULL,
      'Sha-Verse: The Bookshelf',
      CASE WHEN coalesce(NEW.media_type, 'image') = 'image' THEN NEW.media_url ELSE NULL END,
      NULL,
      'admin_status:' || NEW.id::text || ':' || v_user.user_id::text,
      jsonb_build_object('promotion_id', NEW.id, 'media_type', NEW.media_type),
      0,
      true
    );
  END LOOP;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.app_promotions') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_app_promotions_notify_status ON public.app_promotions;
    CREATE TRIGGER trg_app_promotions_notify_status
      AFTER INSERT OR UPDATE ON public.app_promotions
      FOR EACH ROW EXECUTE FUNCTION public.trg_notify_admin_status();
  END IF;
END $$;

-- 9g. Subscribed Channel Status (verified profile_statuses)
CREATE OR REPLACE FUNCTION public.trg_notify_channel_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub record;
  v_channel record;
BEGIN
  IF coalesce(NEW.state, 'active') <> 'active' OR NEW.channel_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT id, user_id, name, avatar_url INTO v_channel
  FROM public.channels
  WHERE id = NEW.channel_id
  LIMIT 1;

  IF v_channel.id IS NULL THEN
    RETURN NEW;
  END IF;

  FOR v_sub IN
    SELECT DISTINCT subscriber_id FROM public.subscriptions
    WHERE channel_id = NEW.channel_id AND subscriber_id <> NEW.user_id
  LOOP
    PERFORM public.enqueue_grouped_notification(
      v_sub.subscriber_id,
      coalesce(v_channel.name, 'Channel') || ' posted a status',
      left(coalesce(nullif(trim(NEW.caption), ''), nullif(trim(NEW.text_content), ''), 'Tap to view the latest status update.'), 160),
      'subscribed_status',
      '/bookshelf/channel/' || v_channel.id::text || '?openStatus=1',
      'normal',
      NEW.user_id,
      v_channel.name,
      v_channel.avatar_url,
      v_channel.id,
      v_channel.name,
      CASE WHEN NEW.media_type = 'image' THEN NEW.media_url ELSE NULL END,
      'status:' || v_channel.id::text,
      'channel_status:' || NEW.id::text || ':' || v_sub.subscriber_id::text,
      jsonb_build_object('status_id', NEW.id, 'media_type', NEW.media_type),
      30,
      false
    );
  END LOOP;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.profile_statuses') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_profile_statuses_notify_subs ON public.profile_statuses;
    CREATE TRIGGER trg_profile_statuses_notify_subs
      AFTER INSERT ON public.profile_statuses
      FOR EACH ROW EXECUTE FUNCTION public.trg_notify_channel_status();
  END IF;
END $$;

-- 9h. Blue Tick & Golden Tick Purchased / Activated
CREATE OR REPLACE FUNCTION public.trg_notify_verification_tick_purchase()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin record;
  v_user_name text;
  v_user_avatar text;
  v_channel record;
  v_tier_label text;
  v_category text;
BEGIN
  IF coalesce(NEW.status, '') <> 'active' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND coalesce(OLD.status, '') = 'active' THEN
    RETURN NEW;
  END IF;

  v_tier_label := CASE lower(coalesce(NEW.tier, 'blue'))
    WHEN 'gold' THEN 'Golden Tick'
    ELSE 'Blue Tick'
  END;
  v_category := CASE lower(coalesce(NEW.tier, 'blue'))
    WHEN 'gold' THEN 'gold_tick'
    ELSE 'blue_tick'
  END;

  SELECT coalesce(nullif(trim(display_name), ''), nullif(trim(username), ''), 'Verified Creator'), avatar_url
    INTO v_user_name, v_user_avatar
  FROM public.profiles
  WHERE user_id = NEW.user_id
  LIMIT 1;

  SELECT id, name, avatar_url INTO v_channel
  FROM public.channels
  WHERE user_id = NEW.user_id
  ORDER BY created_at DESC
  LIMIT 1;

  PERFORM public.enqueue_grouped_notification(
    NEW.user_id,
    v_tier_label || ' Activated!',
    'Your ' || v_tier_label || ' is now live on ' || coalesce(v_channel.name, 'your profile') || '.',
    v_category,
    '/settings?section=verification',
    'high',
    NEW.user_id,
    v_user_name,
    coalesce(v_user_avatar, v_channel.avatar_url),
    v_channel.id,
    v_channel.name,
    NULL,
    NULL,
    'tick_active:' || NEW.id::text || ':' || NEW.user_id::text,
    jsonb_build_object('tier', NEW.tier, 'subscription_id', NEW.id),
    0,
    true
  );

  FOR v_admin IN SELECT user_id FROM public.user_roles WHERE role = 'admin' AND user_id <> NEW.user_id
  LOOP
    PERFORM public.enqueue_grouped_notification(
      v_admin.user_id,
      v_tier_label || ' purchased',
      coalesce(v_user_name, 'A user') || ' activated ' || v_tier_label || ' on ' || coalesce(v_channel.name, 'their profile') || '.',
      v_category,
      CASE WHEN v_channel.id IS NOT NULL THEN '/bookshelf/channel/' || v_channel.id::text ELSE '/admin?tab=verification' END,
      'high',
      NEW.user_id,
      v_user_name,
      coalesce(v_user_avatar, v_channel.avatar_url),
      v_channel.id,
      v_channel.name,
      NULL,
      NULL,
      'tick_admin:' || NEW.id::text || ':' || v_admin.user_id::text,
      jsonb_build_object('tier', NEW.tier, 'subscription_id', NEW.id),
      0,
      false
    );
  END LOOP;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.verification_subscriptions') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_verification_subscriptions_notify ON public.verification_subscriptions;
    CREATE TRIGGER trg_verification_subscriptions_notify
      AFTER INSERT OR UPDATE ON public.verification_subscriptions
      FOR EACH ROW EXECUTE FUNCTION public.trg_notify_verification_tick_purchase();
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 10. Realtime Publication Safety
-- ----------------------------------------------------------------------------
ALTER TABLE public.notifications REPLICA IDENTITY FULL;
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
