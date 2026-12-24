-- The transcript tool: everything said in a video as text, with a summary, chapters, quotes and translations.
ALTER TABLE analysis_jobs DROP CONSTRAINT IF EXISTS analysis_jobs_job_type_check;
ALTER TABLE analysis_jobs ADD CONSTRAINT analysis_jobs_job_type_check CHECK (job_type IN ('ingest', 'analyze', 'render', 'render_batch', 'write'));

-- What was written from a transcript: 'notes' (summary and the rest) or 'translation' (one line per spoken line).
CREATE TABLE IF NOT EXISTS transcript_outputs (
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('notes', 'translation')),
    language TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'working', 'ready', 'failed')),
    content JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (project_id, kind, language)
);
ALTER TABLE transcript_outputs ENABLE ROW LEVEL SECURITY;

-- Reels the user cut out of the text by hand (plans with a number of reels per video count them).
ALTER TABLE clip_candidates ADD COLUMN IF NOT EXISTS hand_picked BOOLEAN NOT NULL DEFAULT FALSE;
