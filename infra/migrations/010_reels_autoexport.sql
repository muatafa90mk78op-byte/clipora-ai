-- Reels: AI hook headline per clip, and a batch job that renders every clip from one source download.
ALTER TABLE clip_candidates ADD COLUMN IF NOT EXISTS hook_text TEXT;
ALTER TABLE analysis_jobs DROP CONSTRAINT IF EXISTS analysis_jobs_job_type_check;
ALTER TABLE analysis_jobs ADD CONSTRAINT analysis_jobs_job_type_check CHECK (job_type IN ('ingest', 'analyze', 'render', 'render_batch'));
