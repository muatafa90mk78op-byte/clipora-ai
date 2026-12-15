-- Server-side sessions: only the SHA-256 of the session token is stored.
CREATE TABLE sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT UNIQUE NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

-- Idempotency keys are scoped per project (a global key let one user read another user's job).
ALTER TABLE analysis_jobs DROP CONSTRAINT analysis_jobs_idempotency_key_key;
ALTER TABLE analysis_jobs ADD CONSTRAINT analysis_jobs_project_idempotency_key UNIQUE (project_id, idempotency_key);
ALTER TABLE analysis_jobs ADD COLUMN payload JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE analysis_jobs ADD CONSTRAINT analysis_jobs_status_check
    CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled'));
CREATE INDEX idx_analysis_jobs_project ON analysis_jobs(project_id, created_at DESC);

ALTER TABLE source_media ADD COLUMN source_url TEXT;
ALTER TABLE source_media ADD COLUMN original_filename TEXT;
ALTER TABLE source_media ADD COLUMN size_bytes BIGINT;
ALTER TABLE source_media ADD COLUMN width INTEGER;
ALTER TABLE source_media ADD COLUMN height INTEGER;
ALTER TABLE source_media ADD COLUMN audio_storage_key TEXT;

ALTER TABLE clip_candidates ADD COLUMN rank INTEGER;
CREATE INDEX idx_clip_candidates_project ON clip_candidates(project_id, rank);

ALTER TABLE rendered_assets ADD COLUMN aspect_ratio TEXT NOT NULL DEFAULT '9:16'
    CHECK (aspect_ratio IN ('9:16', '16:9', '1:1', '4:5'));
ALTER TABLE rendered_assets ADD CONSTRAINT rendered_assets_clip_aspect UNIQUE (clip_id, aspect_ratio);

CREATE TABLE IF NOT EXISTS schema_migrations (
    filename TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
