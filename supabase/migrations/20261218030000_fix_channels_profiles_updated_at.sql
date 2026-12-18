-- ============================================================================
-- SHA-VERSE BOOKSHELF: Fix missing updated_at column on channels & profiles
-- Fixes error: column "updated_at" of relation "channels" does not exist
-- when App Admin approves/activates or expires verification ticks.
-- ============================================================================

ALTER TABLE public.channels
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

UPDATE public.channels
SET updated_at = COALESCE(created_at, now())
WHERE updated_at IS NULL;

UPDATE public.profiles
SET updated_at = COALESCE(created_at, now())
WHERE updated_at IS NULL;

-- Ensure triggers keep updated_at fresh without failing
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_channels_updated_at ON public.channels;
CREATE TRIGGER trg_channels_updated_at
  BEFORE UPDATE ON public.channels
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
