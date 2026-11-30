-- ============================================================================
-- SHA-VERSE BOOKSHELF: Real-Time Live Synchronization Migration
-- Safe, idempotent, reversible SQL migration.
-- Run in Supabase Dashboard → SQL Editor → New Query
-- ============================================================================

-- 1. Ensure updated_at columns & automatic maintenance triggers for conflict-safe checkpoint sync
ALTER TABLE public.books
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.channels
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

-- Backfill any nulls cleanly
UPDATE public.books SET updated_at = COALESCE(last_activity_at, created_at, now()) WHERE updated_at IS NULL;
UPDATE public.channels SET updated_at = COALESCE(created_at, now()) WHERE updated_at IS NULL;
UPDATE public.profiles SET updated_at = COALESCE(created_at, now()) WHERE updated_at IS NULL;

-- Protect books.updated_at from bypassing trigger when trusted metrics update
CREATE OR REPLACE FUNCTION public.touch_books_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_books_updated_at ON public.books;
CREATE TRIGGER trg_books_updated_at
  BEFORE UPDATE ON public.books
  FOR EACH ROW EXECUTE FUNCTION public.touch_books_updated_at();

DROP TRIGGER IF EXISTS trg_channels_updated_at ON public.channels;
CREATE TRIGGER trg_channels_updated_at
  BEFORE UPDATE ON public.channels
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Checkpoint reconciliation indexes
CREATE INDEX IF NOT EXISTS idx_books_updated_at ON public.books(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_channels_updated_at ON public.channels(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_profiles_updated_at ON public.profiles(updated_at DESC);

-- 2. Full Replica Identity so DELETE / UPDATE Realtime payloads always include identifying & previous values
ALTER TABLE public.books REPLICA IDENTITY FULL;
ALTER TABLE public.channels REPLICA IDENTITY FULL;
ALTER TABLE public.profiles REPLICA IDENTITY FULL;
ALTER TABLE public.likes REPLICA IDENTITY FULL;
ALTER TABLE public.subscriptions REPLICA IDENTITY FULL;
ALTER TABLE public.book_comments REPLICA IDENTITY FULL;
ALTER TABLE public.comment_likes REPLICA IDENTITY FULL;
ALTER TABLE public.book_ratings REPLICA IDENTITY FULL;
ALTER TABLE public.saved_books REPLICA IDENTITY FULL;
ALTER TABLE public.book_reading_progress REPLICA IDENTITY FULL;
ALTER TABLE public.reader_bookmarks REPLICA IDENTITY FULL;
ALTER TABLE public.shelves REPLICA IDENTITY FULL;
ALTER TABLE public.shelf_books REPLICA IDENTITY FULL;
ALTER TABLE public.reading_goals REPLICA IDENTITY FULL;
ALTER TABLE public.book_notes REPLICA IDENTITY FULL;
ALTER TABLE public.book_loans REPLICA IDENTITY FULL;
ALTER TABLE public.notifications REPLICA IDENTITY FULL;
ALTER TABLE public.user_sessions REPLICA IDENTITY FULL;
ALTER TABLE public.app_promotions REPLICA IDENTITY FULL;
ALTER TABLE public.book_reports REPLICA IDENTITY FULL;
ALTER TABLE public.user_roles REPLICA IDENTITY FULL;
ALTER TABLE public.audit_logs REPLICA IDENTITY FULL;

-- 3. Register all missing tables in supabase_realtime publication safely
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.books; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.channels; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.likes; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.subscriptions; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.book_comments; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.comment_likes; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.book_ratings; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.saved_books; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.book_reading_progress; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.reader_bookmarks; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.shelves; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.shelf_books; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.reading_goals; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.book_notes; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.book_loans; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.user_sessions; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.app_promotions; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.book_reports; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.user_roles; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.audit_logs; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END $$;

-- 4. Extend notifications categories backward-compatibly for live interaction alerts
DO $$
DECLARE
  _constraint_name text;
BEGIN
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
      'like', 'comment', 'reply', 'subscriber', 'publication'
    ));
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

-- 5. Server-side live notification triggers (idempotent, never notifies self, skips demo seed books)
CREATE OR REPLACE FUNCTION public.notify_on_book_like()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _book record;
  _actor_name text;
BEGIN
  IF NEW.book_id IS NULL THEN RETURN NEW; END IF;

  SELECT b.id, b.title, c.user_id AS owner_id
  INTO _book
  FROM public.books b
  JOIN public.channels c ON c.id = b.channel_id
  WHERE b.id = NEW.book_id;

  IF _book.owner_id IS NULL OR _book.owner_id = NEW.user_id THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(p.display_name, p.username, 'A reader') INTO _actor_name
  FROM public.profiles p WHERE p.id = NEW.user_id;

  INSERT INTO public.notifications (user_id, title, message, category, action_url)
  VALUES (
    _book.owner_id,
    'New Book Like',
    format('%s liked "%s"', COALESCE(_actor_name, 'A reader'), _book.title),
    'like',
    '/bookshelf/book/' || _book.id
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_book_like ON public.likes;
CREATE TRIGGER trg_notify_book_like
  AFTER INSERT ON public.likes
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_book_like();

CREATE OR REPLACE FUNCTION public.notify_on_book_comment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _book record;
  _parent_user_id uuid;
  _actor_name text;
BEGIN
  SELECT b.id, b.title, c.user_id AS owner_id
  INTO _book
  FROM public.books b
  JOIN public.channels c ON c.id = b.channel_id
  WHERE b.id = NEW.book_id;

  SELECT COALESCE(p.display_name, p.username, 'A reader') INTO _actor_name
  FROM public.profiles p WHERE p.id = NEW.user_id;

  IF NEW.parent_id IS NOT NULL THEN
    SELECT user_id INTO _parent_user_id FROM public.book_comments WHERE id = NEW.parent_id;
    IF _parent_user_id IS NOT NULL AND _parent_user_id <> NEW.user_id THEN
      INSERT INTO public.notifications (user_id, title, message, category, action_url)
      VALUES (
        _parent_user_id,
        'New Reply to Your Comment',
        format('%s replied on "%s"', COALESCE(_actor_name, 'A reader'), COALESCE(_book.title, 'a book')),
        'reply',
        '/bookshelf/book/' || NEW.book_id
      );
    END IF;
  END IF;

  IF _book.owner_id IS NOT NULL
     AND _book.owner_id <> NEW.user_id
     AND (_parent_user_id IS NULL OR _parent_user_id <> _book.owner_id) THEN
    INSERT INTO public.notifications (user_id, title, message, category, action_url)
    VALUES (
      _book.owner_id,
      'New Book Comment',
      format('%s commented on "%s"', COALESCE(_actor_name, 'A reader'), _book.title),
      'comment',
      '/bookshelf/book/' || _book.id
    );
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_book_comment ON public.book_comments;
CREATE TRIGGER trg_notify_book_comment
  AFTER INSERT ON public.book_comments
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_book_comment();

CREATE OR REPLACE FUNCTION public.notify_on_channel_subscription()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _channel record;
  _actor_name text;
BEGIN
  SELECT id, name, user_id INTO _channel
  FROM public.channels WHERE id = NEW.channel_id;

  IF _channel.user_id IS NULL OR _channel.user_id = NEW.user_id THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(p.display_name, p.username, 'A reader') INTO _actor_name
  FROM public.profiles p WHERE p.id = NEW.user_id;

  INSERT INTO public.notifications (user_id, title, message, category, action_url)
  VALUES (
    _channel.user_id,
    'New Subscriber',
    format('%s subscribed to %s', COALESCE(_actor_name, 'A reader'), _channel.name),
    'subscriber',
    '/bookshelf/channel/' || _channel.id
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_channel_subscription ON public.subscriptions;
CREATE TRIGGER trg_notify_channel_subscription
  AFTER INSERT ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_channel_subscription();

CREATE OR REPLACE FUNCTION public.notify_subscribers_on_book_publish()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _seed_url constant text := 'https://www.gutenberg.org/files/1342/1342-h/1342-h.htm';
  _channel record;
BEGIN
  IF COALESCE(NEW.visibility, 'public') <> 'public' THEN RETURN NEW; END IF;
  IF NEW.book_url = _seed_url THEN RETURN NEW; END IF;

  SELECT id, name, user_id INTO _channel
  FROM public.channels WHERE id = NEW.channel_id;

  IF _channel.id IS NULL THEN RETURN NEW; END IF;

  INSERT INTO public.notifications (user_id, title, message, category, action_url)
  SELECT
    s.user_id,
    'New Book Published',
    format('%s published "%s"', _channel.name, NEW.title),
    'publication',
    '/bookshelf/book/' || NEW.id
  FROM public.subscriptions s
  WHERE s.channel_id = NEW.channel_id
    AND s.user_id <> _channel.user_id
    AND COALESCE(s.notification_level, 'all') <> 'none';

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_subscribers_on_book_publish ON public.books;
CREATE TRIGGER trg_notify_subscribers_on_book_publish
  AFTER INSERT ON public.books
  FOR EACH ROW EXECUTE FUNCTION public.notify_subscribers_on_book_publish();
