-- Per-user Favorite Authors table + instant update notifications on new book uploads.
-- Fully idempotent & non-destructive.

CREATE TABLE IF NOT EXISTS public.favorite_authors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel_id uuid NOT NULL REFERENCES public.channels(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, channel_id)
);

CREATE INDEX IF NOT EXISTS idx_favorite_authors_user_id
  ON public.favorite_authors (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_favorite_authors_channel_id
  ON public.favorite_authors (channel_id);

ALTER TABLE public.favorite_authors ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own favorite authors" ON public.favorite_authors;
CREATE POLICY "Users can view own favorite authors"
  ON public.favorite_authors FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can add own favorite authors" ON public.favorite_authors;
CREATE POLICY "Users can add own favorite authors"
  ON public.favorite_authors FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can remove own favorite authors" ON public.favorite_authors;
CREATE POLICY "Users can remove own favorite authors"
  ON public.favorite_authors FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- Notify BOTH subscribers AND users who favorited an author when a new public book is published.
-- Deduplicates recipients via UNION and per-user event_key.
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
  v_recipient record;
  v_sub_col text;
  v_query text;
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

  -- Support either `user_id` or legacy `subscriber_id` column on public.subscriptions
  SELECT column_name INTO v_sub_col
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'subscriptions'
    AND column_name IN ('user_id', 'subscriber_id')
  ORDER BY CASE WHEN column_name = 'user_id' THEN 0 ELSE 1 END
  LIMIT 1;

  IF v_sub_col IS NOT NULL THEN
    v_query := format(
      $q$
        SELECT DISTINCT uid AS recipient_id FROM (
          SELECT %I AS uid FROM public.subscriptions WHERE channel_id = $1
          UNION
          SELECT user_id AS uid FROM public.favorite_authors WHERE channel_id = $1
        ) recipients
        WHERE uid IS NOT NULL AND uid <> $2
      $q$,
      v_sub_col
    );

    FOR v_recipient IN EXECUTE v_query USING NEW.channel_id, v_channel.user_id LOOP
      PERFORM public.enqueue_grouped_notification(
        v_recipient.recipient_id,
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
        'new_book:' || NEW.id::text || ':' || v_recipient.recipient_id::text,
        jsonb_build_object('book_id', NEW.id, 'author', NEW.author, 'category', NEW.category),
        45,
        false
      );
    END LOOP;
  ELSE
    FOR v_recipient IN
      SELECT DISTINCT user_id AS recipient_id
      FROM public.favorite_authors
      WHERE channel_id = NEW.channel_id
        AND user_id <> v_channel.user_id
    LOOP
      PERFORM public.enqueue_grouped_notification(
        v_recipient.recipient_id,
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
        'new_book:' || NEW.id::text || ':' || v_recipient.recipient_id::text,
        jsonb_build_object('book_id', NEW.id, 'author', NEW.author, 'category', NEW.category),
        45,
        false
      );
    END LOOP;
  END IF;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;
