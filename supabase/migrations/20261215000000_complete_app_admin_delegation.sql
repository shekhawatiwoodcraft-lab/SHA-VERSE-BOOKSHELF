-- ============================================================================
-- SHA-VERSE BOOKSHELF: Complete App Admin Delegation & Email-Based Role RPCs
-- Safe, idempotent migration — preserves all existing tables & data.
-- Run in Supabase Dashboard -> SQL Editor -> New Query
-- ============================================================================

-- 1. Ensure public.is_admin() recognizes both delegated 'admin' roles and Root Owner email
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

-- Ensure Root Owner also has explicit 'admin' row in user_roles if already registered
INSERT INTO public.user_roles (user_id, role)
SELECT id, 'admin'::public.app_role
FROM auth.users
WHERE lower(COALESCE(email, '')) = 'shashaaiteam@gmail.com'
ON CONFLICT (user_id, role) DO NOTHING;

-- Keep user_roles RLS aligned for both self-read and App Admin management
DROP POLICY IF EXISTS "Users can view their own roles" ON public.user_roles;
CREATE POLICY "Users can view their own roles"
  ON public.user_roles FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_admin(auth.uid()));

DROP POLICY IF EXISTS "Admins can manage roles" ON public.user_roles;
CREATE POLICY "Admins can manage roles"
  ON public.user_roles FOR ALL TO authenticated
  USING (public.is_admin(auth.uid()))
  WITH CHECK (public.is_admin(auth.uid()));

-- 2. Upgrade admin_list_users_with_roles() to include email & root-owner flag (admin-only)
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
    COALESCE(p.created_at, u.created_at) DESC
  LIMIT 500;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_list_users_with_roles() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_users_with_roles() TO authenticated;

-- 3. Harden admin_set_user_role() with Root Owner & self-demotion protection
CREATE OR REPLACE FUNCTION public.admin_set_user_role(
  p_target_user_id uuid,
  p_role public.app_role
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _target_email text;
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

  IF lower(COALESCE(_target_email, '')) = 'shashaaiteam@gmail.com' AND p_role <> 'admin'::public.app_role THEN
    RAISE EXCEPTION 'Root App Owner role is permanently protected and cannot be revoked';
  END IF;

  IF p_target_user_id = _uid AND p_role <> 'admin'::public.app_role THEN
    RAISE EXCEPTION 'You cannot revoke your own App Admin role while signed in';
  END IF;

  DELETE FROM public.user_roles WHERE user_id = p_target_user_id;
  INSERT INTO public.user_roles (user_id, role)
  VALUES (p_target_user_id, p_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  INSERT INTO public.audit_logs (actor_id, action, target_type, target_id, metadata)
  VALUES (
    _uid,
    'set_user_role',
    'user',
    p_target_user_id::text,
    jsonb_build_object(
      'role', p_role::text,
      'target_email', COALESCE(_target_email, '')
    )
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_set_user_role(uuid, public.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_user_role(uuid, public.app_role) TO authenticated;

-- 4. Email-based role assignment RPC so any App Admin can promote anyone by Gmail/email
CREATE OR REPLACE FUNCTION public.admin_set_user_role_by_email(
  p_email text,
  p_role public.app_role DEFAULT 'admin'::public.app_role
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _uid uuid := auth.uid();
  _clean_email text := lower(trim(COALESCE(p_email, '')));
  _target_user_id uuid;
  _resolved_email text;
BEGIN
  IF _uid IS NULL OR NOT public.is_admin(_uid) THEN
    RAISE EXCEPTION 'forbidden: admin access required';
  END IF;

  IF _clean_email = '' OR position('@' IN _clean_email) < 2 THEN
    RAISE EXCEPTION 'Please enter a valid user email address';
  END IF;

  SELECT u.id, u.email::text
  INTO _target_user_id, _resolved_email
  FROM auth.users u
  WHERE lower(COALESCE(u.email, '')) = _clean_email
  LIMIT 1;

  IF _target_user_id IS NULL THEN
    RAISE EXCEPTION 'No registered user found with email "%". Ask them to sign in once first.', _clean_email;
  END IF;

  PERFORM public.admin_set_user_role(_target_user_id, p_role);

  RETURN jsonb_build_object(
    'success', true,
    'user_id', _target_user_id,
    'email', COALESCE(_resolved_email, _clean_email),
    'role', p_role::text
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_set_user_role_by_email(text, public.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_user_role_by_email(text, public.app_role) TO authenticated;

-- 5. Ensure realtime replication on user_roles for instant UI role updates
ALTER TABLE public.user_roles REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.user_roles;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;
