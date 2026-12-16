-- Lets analysis_jobs act as the job queue itself (no Redis needed).
ALTER TABLE analysis_jobs ADD COLUMN run_after TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE INDEX idx_analysis_jobs_queue ON analysis_jobs(run_after, created_at) WHERE status = 'queued';
