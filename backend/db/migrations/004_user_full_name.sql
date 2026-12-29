-- 004_user_full_name.sql — let users have a display name.
-- Run in the Supabase SQL Editor BEFORE deploying the code that reads the
-- column. It only adds a nullable column and replaces one function, so the
-- previous code keeps working after it runs.
--
-- The sign-up form sends the name as auth metadata (raw_user_meta_data
-- ->> 'full_name'). The trigger copies it into public.user_profiles.
--
-- Re-runnable.

ALTER TABLE public.user_profiles ADD COLUMN IF NOT EXISTS full_name VARCHAR;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.user_profiles (id, email, tier, full_name)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    'free',
    NULLIF(btrim(left(btrim(regexp_replace(COALESCE(NEW.raw_user_meta_data ->> 'full_name', ''), '\s+', ' ', 'g')), 80)), '')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

-- Backfill: accounts created before this migration keep their metadata name,
-- if they have one. Rows with no name stay NULL and show the email prefix.
UPDATE public.user_profiles p
SET full_name = NULLIF(btrim(left(btrim(regexp_replace(COALESCE(u.raw_user_meta_data ->> 'full_name', ''), '\s+', ' ', 'g')), 80)), '')
FROM auth.users u
WHERE u.id = p.id
  AND p.full_name IS NULL;
