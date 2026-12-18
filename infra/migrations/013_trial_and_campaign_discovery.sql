-- Free trial for people who sign in with Google, and campaigns that work out their own rules.

-- access_until NULL = no limit. trial_started_at marks that the one free week was handed out,
-- so an owner who later removes the limit (NULL) is never put back on a trial.
ALTER TABLE users ADD COLUMN IF NOT EXISTS access_until TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS trial_started_at TIMESTAMPTZ;

-- What the assistant understood from the campaign's sources and terms, and the videos found in them.
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS discovered JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS source_videos JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS analysis_status TEXT NOT NULL DEFAULT 'idle';
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS analysis_error TEXT;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS analysis_started_at TIMESTAMPTZ;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS analyzed_at TIMESTAMPTZ;
DO $$ BEGIN
  ALTER TABLE campaigns ADD CONSTRAINT campaigns_analysis_status_check CHECK (analysis_status IN ('idle', 'running', 'done', 'failed'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
