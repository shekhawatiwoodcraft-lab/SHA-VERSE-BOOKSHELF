-- ============================================================================
-- SHA-VERSE BOOKSHELF: Complete App Admin User Authority (Ban, Unban, Delete, Roles)
-- Safe, idempotent migration — preserves all existing tables & data.
-- Run in Supabase Dashboard -> SQL Editor -> New Query
-- ============================================================================

-- 1. Add moderation ban columns to public.profiles (separate from voluntary deactivation)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_banned boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS banned_at timestamptz,
  ADD COLUMN IF NOT EXISTS ban_reason text,
  ADD COLUMN IF NOT EXISTS banned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_is_banned
  ON public.profiles(is_banned)
  WHERE is_banned = true;

-- 2. Upgrade admin_list_users_with_roles() to include email, root-owner flag, and ban status
DROP FUNCTION IF EXISTS public.admin_list_users_with_roles();

CREATE FUNCTION public.admin_list_users_with_roles()
RETURNS TABLE (
  user_id uuid,
  username text,
  display_name text,
  email text,
  avatar_url text,
  provider text,
  is_deactivated boolean,
  is_banned boolean,
  banned_at timestamptz,
  ban_reason text,
  created_at timestamptz,
  is_root_owner boolean,
  roles text[]
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
BEGIN
  IF _uid IS NULL OR NOT public.is_admin(_uid) THEN
    RAISE EXCEPTION 'forbidden: admin access required';
  END IF;

  RETURN QUERY
  SELECT
    u.id AS user_id,
    COALESCE(
      NULLIF(trim(p.username), ''),
      NULLIF(split_part(COALESCE(u.email, ''), '@', 1), ''),
      'reader'
    ) AS username,
    COALESCE(
      NULLIF(trim(p.display_name), ''),
      NULLIF(trim(u.raw_user_meta_data ->> 'full_name'), ''),
      NULLIF(trim(u.raw_user_meta_data ->> 'name'), ''),
      NULLIF(split_part(COALESCE(u.email, ''), '@', 1), ''),
      'Sha-Verse Reader'
    ) AS display_name,
    u.email::text AS email,
    p.avatar_url,
    COALESCE(p.provider, u.raw_app_meta_data ->> 'provider', 'email') AS provider,
    COALESCE(p.is_deactivated, false) AS is_deactivated,
    COALESCE(p.is_banned, false) AS is_banned,
    p.banned_at,
    p.ban_reason,
    COALESCE(p.created_at, u.created_at) AS created_at,
    (lower(COALESCE(u.email, '')) = 'shashaaiteam@gmail.com') AS is_root_owner,
    CASE
      WHEN lower(COALESCE(u.email, '')) = 'shashaaiteam@gmail.com' THEN ARRAY['admin']::text[]
      ELSE COALESCE(
        NULLIF(ARRAY(SELECT ur.role::text FROM public.user_roles ur WHERE ur.user_id = u.id), '{}'::text[]),
        ARRAY['user']::text[]
      )
    END AS roles
  FROM auth.users u
  LEFT JOIN public.profiles p ON p.id = u.id
  ORDER BY
    (lower(COALESCE(u.email, '')) = 'shashaaiteam@gmail.com') DESC,
    EXISTS (
      SELECT 1 FROM public.user_roles ur2
      WHERE ur2.user_id = u.id AND ur2.role = 'admin'::public.app_role
    ) DESC,
    COALESCE(p.is_banned, false) ASC,
    COALESCE(p.created_at, u.created_at) DESC
  LIMIT 500;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_list_users_with_roles() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_users_with_roles() TO authenticated;

-- 3. Admin Ban / Unban RPC with instant active-session revocation and audit logging
CREATE OR REPLACE FUNCTION public.admin_set_user_ban(
  p_target_user_id uuid,
  p_banned boolean,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _target_email text;
  _clean_reason text := NULLIF(trim(COALESCE(p_reason, '')), '');
BEGIN
  IF _uid IS NULL OR NOT public.is_admin(_uid) THEN
    RAISE EXCEPTION 'forbidden: admin access required';
  END IF;

  SELECT u.email::text
  INTO _target_email
  FROM auth.users u
  WHERE u.id = p_target_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User account not found';
  END IF;

  IF p_banned AND lower(COALESCE(_target_email, '')) = 'shashaaiteam@gmail.com' THEN
    RAISE EXCEPTION 'Root App Owner account is permanently protected and cannot be banned';
  END IF;

  IF p_banned AND p_target_user_id = _uid THEN
    RAISE EXCEPTION 'You cannot ban your own active administrator account';
  END IF;

  UPDATE public.profiles
  SET
    is_banned = p_banned,
    banned_at = CASE WHEN p_banned THEN now() ELSE NULL END,
    ban_reason = CASE WHEN p_banned THEN _clean_reason ELSE NULL END,
    banned_by = CASE WHEN p_banned THEN _uid ELSE NULL END,
    updated_at = now()
  WHERE id = p_target_user_id;

  IF p_banned AND to_regclass('public.user_sessions') IS NOT NULL THEN
    DELETE FROM public.user_sessions WHERE user_id = p_target_user_id;
  END IF;

  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
  VALUES (
    _uid,
    CASE WHEN p_banned THEN 'ban_user' ELSE 'unban_user' END,
    'user',
    p_target_user_id::text,
    jsonb_build_object(
      'banned', p_banned,
      'reason', COALESCE(_clean_reason, ''),
      'target_email', COALESCE(_target_email, '')
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'user_id', p_target_user_id,
    'email', COALESCE(_target_email, ''),
    'is_banned', p_banned,
    'ban_reason', _clean_reason
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_set_user_ban(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_user_ban(uuid, boolean, text) TO authenticated;

-- 4. Update delete_user_account() to allow App Admins while preserving full self-delete safety
CREATE OR REPLACE FUNCTION public.delete_user_account(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _channel_ids uuid[];
  _target_email text;
BEGIN
  IF _uid IS NOT NULL AND _uid <> p_user_id AND NOT public.is_admin(_uid) THEN
    RAISE EXCEPTION 'Not authorized to delete this account';
  END IF;

  SELECT u.email::text INTO _target_email FROM auth.users u WHERE u.id = p_user_id;
  IF _uid IS NOT NULL AND _uid <> p_user_id AND lower(COALESCE(_target_email, '')) = 'shashaaiteam@gmail.com' THEN
    RAISE EXCEPTION 'Root App Owner account cannot be deleted';
  END IF;

  -- Nullify moderation/approval references on remaining records.
  IF to_regclass('public.book_deletion_requests') IS NOT NULL THEN
    UPDATE public.book_deletion_requests SET reviewed_by = NULL WHERE reviewed_by = p_user_id;
  END IF;
  IF to_regclass('public.book_reports') IS NOT NULL THEN
    UPDATE public.book_reports SET reviewed_by = NULL WHERE reviewed_by = p_user_id;
  END IF;
  IF to_regclass('public.profiles') IS NOT NULL THEN
    UPDATE public.profiles SET banned_by = NULL WHERE banned_by = p_user_id;
  END IF;
  IF to_regclass('public.channels') IS NOT NULL THEN
    UPDATE public.channels SET approved_by = NULL WHERE approved_by = p_user_id;
    SELECT ARRAY(SELECT id FROM public.channels WHERE user_id = p_user_id) INTO _channel_ids;
  END IF;

  -- Delete analytics and books before channels/profiles to avoid trigger cascade collisions.
  IF _channel_ids IS NOT NULL AND array_length(_channel_ids, 1) > 0 THEN
    IF to_regclass('public.book_analytics_events') IS NOT NULL THEN
      DELETE FROM public.book_analytics_events WHERE channel_id = ANY(_channel_ids);
    END IF;
    IF to_regclass('public.book_reading_sessions') IS NOT NULL THEN
      DELETE FROM public.book_reading_sessions WHERE channel_id = ANY(_channel_ids);
    END IF;
    IF to_regclass('public.channel_subscription_events') IS NOT NULL THEN
      DELETE FROM public.channel_subscription_events WHERE channel_id = ANY(_channel_ids);
    END IF;
    IF to_regclass('public.channel_analytics') IS NOT NULL THEN
      DELETE FROM public.channel_analytics WHERE channel_id = ANY(_channel_ids);
    END IF;
    IF to_regclass('public.books') IS NOT NULL THEN
      DELETE FROM public.books WHERE channel_id = ANY(_channel_ids);
    END IF;
    DELETE FROM public.channels WHERE id = ANY(_channel_ids);
  END IF;

  IF to_regclass('public.saved_books') IS NOT NULL THEN
    DELETE FROM public.saved_books WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.likes') IS NOT NULL THEN
    DELETE FROM public.likes WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.comment_likes') IS NOT NULL THEN
    DELETE FROM public.comment_likes WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.book_comments') IS NOT NULL THEN
    DELETE FROM public.book_comments WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.subscriptions') IS NOT NULL THEN
    DELETE FROM public.subscriptions WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.book_reading_progress') IS NOT NULL THEN
    DELETE FROM public.book_reading_progress WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.reader_bookmarks') IS NOT NULL THEN
    DELETE FROM public.reader_bookmarks WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.book_notes') IS NOT NULL THEN
    DELETE FROM public.book_notes WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.book_loans') IS NOT NULL THEN
    DELETE FROM public.book_loans WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.reading_goals') IS NOT NULL THEN
    DELETE FROM public.reading_goals WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.shelves') IS NOT NULL THEN
    DELETE FROM public.shelves WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.notifications') IS NOT NULL THEN
    DELETE FROM public.notifications WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.bookshelf_header_ads') IS NOT NULL THEN
    DELETE FROM public.bookshelf_header_ads WHERE owner_id = p_user_id;
  END IF;
  IF to_regclass('public.book_translations') IS NOT NULL THEN
    DELETE FROM public.book_translations WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.audiobook_jobs') IS NOT NULL THEN
    DELETE FROM public.audiobook_jobs WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.audiobook_segments') IS NOT NULL THEN
    DELETE FROM public.audiobook_segments WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.listening_progress') IS NOT NULL THEN
    DELETE FROM public.listening_progress WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.user_voice_preferences') IS NOT NULL THEN
    DELETE FROM public.user_voice_preferences WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.user_ad_preferences') IS NOT NULL THEN
    DELETE FROM public.user_ad_preferences WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.app_promotion_views') IS NOT NULL THEN
    DELETE FROM public.app_promotion_views WHERE viewer_id = p_user_id;
  END IF;
  IF to_regclass('public.user_sessions') IS NOT NULL THEN
    DELETE FROM public.user_sessions WHERE user_id = p_user_id;
  END IF;
  IF to_regclass('public.user_roles') IS NOT NULL THEN
    DELETE FROM public.user_roles WHERE user_id = p_user_id;
  END IF;

  DELETE FROM public.profiles WHERE id = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_user_account(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.delete_user_account(uuid) TO authenticated, service_role;

-- 5. Complete Admin Account Deletion RPC (deletes user data, profile, sessions, audit logs snapshot, and auth.users)
CREATE OR REPLACE FUNCTION public.admin_delete_user_account(p_target_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _target_email text;
  _target_username text;
BEGIN
  IF _uid IS NULL OR NOT public.is_admin(_uid) THEN
    RAISE EXCEPTION 'forbidden: admin access required';
  END IF;

  IF p_target_user_id = _uid THEN
    RAISE EXCEPTION 'You cannot delete your own active session from Admin Panel';
  END IF;

  SELECT u.email::text, p.username
  INTO _target_email, _target_username
  FROM auth.users u
  LEFT JOIN public.profiles p ON p.id = u.id
  WHERE u.id = p_target_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User account not found';
  END IF;

  IF lower(COALESCE(_target_email, '')) = 'shashaaiteam@gmail.com' THEN
    RAISE EXCEPTION 'Root App Owner account cannot be deleted';
  END IF;

  -- Record audit entry before wiping target records
  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
  VALUES (
    _uid,
    'delete_user_account',
    'user',
    p_target_user_id::text,
    jsonb_build_object(
      'target_email', COALESCE(_target_email, ''),
      'target_username', COALESCE(_target_username, '')
    )
  );

  -- Wipe public schema records and revoke sessions immediately
  PERFORM public.delete_user_account(p_target_user_id);

  -- Remove from Supabase Auth so user cannot sign back in with old credentials
  BEGIN
    DELETE FROM auth.users WHERE id = p_target_user_id;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  RETURN jsonb_build_object(
    'success', true,
    'user_id', p_target_user_id,
    'email', COALESCE(_target_email, '')
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_delete_user_account(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_user_account(uuid) TO authenticated;

-- 6. Ensure realtime replication on profiles, user_sessions, user_roles, and audit_logs
ALTER TABLE public.profiles REPLICA IDENTITY FULL;
ALTER TABLE public.user_sessions REPLICA IDENTITY FULL;
ALTER TABLE public.user_roles REPLICA IDENTITY FULL;
ALTER TABLE public.audit_logs REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.user_sessions; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.user_roles; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.audit_logs; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END $$;
