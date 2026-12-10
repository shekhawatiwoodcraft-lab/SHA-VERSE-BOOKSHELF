-- Fix permanent account deletion FK cascades, analytics trigger safety, and dependency-safe delete_user_account RPC.

DO $$
BEGIN
  IF to_regclass('public.book_deletion_requests') IS NOT NULL THEN
    ALTER TABLE public.book_deletion_requests
      DROP CONSTRAINT IF EXISTS book_deletion_requests_reviewed_by_fkey;
    ALTER TABLE public.book_deletion_requests
      ADD CONSTRAINT book_deletion_requests_reviewed_by_fkey
      FOREIGN KEY (reviewed_by) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;

  IF to_regclass('public.book_reports') IS NOT NULL THEN
    ALTER TABLE public.book_reports
      DROP CONSTRAINT IF EXISTS book_reports_reviewed_by_fkey;
    ALTER TABLE public.book_reports
      ADD CONSTRAINT book_reports_reviewed_by_fkey
      FOREIGN KEY (reviewed_by) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.refresh_channel_analytics(p_channel_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _seed_url constant text := 'https://www.gutenberg.org/files/1342/1342-h/1342-h.htm';
  _subs integer := 0;
  _unique_readers integer := 0;
  _unique_views integer := 0;
BEGIN
  IF p_channel_id IS NULL THEN RETURN; END IF;
  SELECT COALESCE(c.subscribers_count, 0) INTO _subs FROM public.channels c WHERE c.id = p_channel_id;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT COUNT(DISTINCT COALESCE(rs.user_id::text, rs.session_key)) INTO _unique_readers
  FROM public.book_reading_sessions rs JOIN public.books b ON b.id = rs.book_id
  WHERE rs.channel_id = p_channel_id AND (b.book_url IS NULL OR b.book_url <> _seed_url);

  SELECT COUNT(DISTINCT COALESCE(ev.user_id::text, ev.session_id)) INTO _unique_views
  FROM public.book_analytics_events ev JOIN public.books b ON b.id = ev.book_id
  WHERE ev.channel_id = p_channel_id AND ev.event_type = 'view' AND (b.book_url IS NULL OR b.book_url <> _seed_url);

  INSERT INTO public.channel_analytics (
    channel_id, total_books, total_subscribers, total_views, unique_views,
    total_downloads, total_likes, total_comments, total_shares, total_bookmarks,
    total_reading_sessions, total_reading_seconds, total_pages_read, unique_readers, last_activity_at, updated_at
  )
  SELECT
    p_channel_id, COUNT(*)::integer, _subs,
    COALESCE(SUM(COALESCE(b.views_count, 0)), 0)::bigint,
    GREATEST(_unique_views, COALESCE(MAX(b.unique_views_count), 0))::bigint,
    COALESCE(SUM(COALESCE(b.downloads_count, 0)), 0)::bigint,
    COALESCE(SUM(COALESCE(b.likes_count, 0)), 0)::bigint,
    COALESCE(SUM(COALESCE(b.comments_count, 0)), 0)::bigint,
    COALESCE(SUM(COALESCE(b.shares_count, 0)), 0)::bigint,
    COALESCE(SUM(COALESCE(b.saves_count, 0)), 0)::bigint,
    COALESCE(SUM(COALESCE(b.reading_sessions_count, 0)), 0)::bigint,
    COALESCE(SUM(COALESCE(b.total_reading_seconds, 0)), 0)::bigint,
    COALESCE(SUM(COALESCE(b.pages_read_total, 0)), 0)::bigint,
    _unique_readers,
    MAX(COALESCE(b.last_activity_at, b.created_at)), now()
  FROM public.books b
  WHERE b.channel_id = p_channel_id AND (b.book_url IS NULL OR b.book_url <> _seed_url)
  ON CONFLICT (channel_id) DO UPDATE SET
    total_books = EXCLUDED.total_books, total_subscribers = EXCLUDED.total_subscribers,
    total_views = EXCLUDED.total_views, unique_views = EXCLUDED.unique_views,
    total_downloads = EXCLUDED.total_downloads, total_likes = EXCLUDED.total_likes,
    total_comments = EXCLUDED.total_comments, total_shares = EXCLUDED.total_shares,
    total_bookmarks = EXCLUDED.total_bookmarks, total_reading_sessions = EXCLUDED.total_reading_sessions,
    total_reading_seconds = EXCLUDED.total_reading_seconds, total_pages_read = EXCLUDED.total_pages_read,
    unique_readers = EXCLUDED.unique_readers, last_activity_at = EXCLUDED.last_activity_at, updated_at = now();
EXCEPTION
  WHEN foreign_key_violation THEN
    -- Ignore analytics refresh when the parent channel is actively being cascade-deleted.
    RETURN;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_user_account(p_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _channel_ids uuid[];
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'Not authorized to delete this account';
  END IF;

  -- Nullify moderation/approval references on remaining records.
  IF to_regclass('public.book_deletion_requests') IS NOT NULL THEN
    UPDATE public.book_deletion_requests SET reviewed_by = NULL WHERE reviewed_by = p_user_id;
  END IF;
  IF to_regclass('public.book_reports') IS NOT NULL THEN
    UPDATE public.book_reports SET reviewed_by = NULL WHERE reviewed_by = p_user_id;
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
