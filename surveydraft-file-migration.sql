-- Add a safe display filename for private file records.
-- Applied to the existing Cloudflare D1 database on 2026-11-30.
ALTER TABLE project_files ADD COLUMN file_name TEXT NOT NULL DEFAULT 'download';
