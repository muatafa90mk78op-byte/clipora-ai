-- Finished transcription chunks, so a retried ingest resumes instead of starting over.
CREATE TABLE IF NOT EXISTS transcript_chunks (
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    source_key TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    result JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (project_id, source_key, chunk_index)
);
ALTER TABLE transcript_chunks ENABLE ROW LEVEL SECURITY;
