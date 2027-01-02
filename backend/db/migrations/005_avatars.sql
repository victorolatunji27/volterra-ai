-- 005_avatars.sql — profile pictures.
-- Run in the Supabase SQL Editor BEFORE deploying the code that reads
-- avatar_path. Re-runnable.

ALTER TABLE public.user_profiles ADD COLUMN IF NOT EXISTS avatar_path VARCHAR;

-- A public bucket: anyone with a picture's address can view it, which lets a
-- plain <img> tag work. Supabase itself enforces the size and type limits.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('avatars', 'avatars', true, 1048576, ARRAY['image/jpeg'])
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Files live at <user id>/<name>.jpg. Each user can only touch their own
-- folder. Deleting through the API needs SELECT as well as DELETE.
DROP POLICY IF EXISTS "users can add own avatar" ON storage.objects;
CREATE POLICY "users can add own avatar"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "users can read own avatar" ON storage.objects;
CREATE POLICY "users can read own avatar"
ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "users can delete own avatar" ON storage.objects;
CREATE POLICY "users can delete own avatar"
ON storage.objects FOR DELETE TO authenticated
USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);