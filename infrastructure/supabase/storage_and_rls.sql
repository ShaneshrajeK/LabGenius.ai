-- LABGENIUS Supabase Storage Buckets & Owner-Only RLS Policies (Modules 03, 06, 09, 12)
-- Run in Supabase SQL Editor after deploying Alembic migrations (`alembic upgrade head`).
-- Storage layout expected by backend services:
--   labgenius-papers:   {auth.uid()}/{project_id}/{sha256_prefix}_{filename}.pdf
--   labgenius-datasets: {auth.uid()}/{project_id}/{sha256_prefix}_{filename}.csv

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'labgenius-papers',
    'labgenius-papers',
    false,
    52428800,
    ARRAY['application/pdf']::text[]
  ),
  (
    'labgenius-datasets',
    'labgenius-datasets',
    false,
    10485760,
    ARRAY['text/csv', 'application/csv', 'text/plain']::text[]
  )
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Ensure RLS is active on storage.objects
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

-- Drop & recreate deterministic owner-scoped policies (first path segment must equal auth.uid())
DROP POLICY IF EXISTS "labgenius_papers_owner_select" ON storage.objects;
DROP POLICY IF EXISTS "labgenius_papers_owner_insert" ON storage.objects;
DROP POLICY IF EXISTS "labgenius_papers_owner_delete" ON storage.objects;
DROP POLICY IF EXISTS "labgenius_datasets_owner_select" ON storage.objects;
DROP POLICY IF EXISTS "labgenius_datasets_owner_insert" ON storage.objects;
DROP POLICY IF EXISTS "labgenius_datasets_owner_delete" ON storage.objects;

CREATE POLICY "labgenius_papers_owner_select"
ON storage.objects FOR SELECT
TO authenticated
USING (
  bucket_id = 'labgenius-papers'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

CREATE POLICY "labgenius_papers_owner_insert"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'labgenius-papers'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

CREATE POLICY "labgenius_papers_owner_delete"
ON storage.objects FOR DELETE
TO authenticated
USING (
  bucket_id = 'labgenius-papers'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

CREATE POLICY "labgenius_datasets_owner_select"
ON storage.objects FOR SELECT
TO authenticated
USING (
  bucket_id = 'labgenius-datasets'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

CREATE POLICY "labgenius_datasets_owner_insert"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'labgenius-datasets'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

CREATE POLICY "labgenius_datasets_owner_delete"
ON storage.objects FOR DELETE
TO authenticated
USING (
  bucket_id = 'labgenius-datasets'
  AND (storage.foldername(name))[1] = auth.uid()::text
);
