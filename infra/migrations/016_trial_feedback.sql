-- What people say when their free week ends: one answer each (they can update it).
CREATE TABLE IF NOT EXISTS trial_feedback (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    liked BOOLEAN NOT NULL,
    wants_continue BOOLEAN NOT NULL,
    comment TEXT CHECK (char_length(comment) <= 2000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_trial_feedback_created ON trial_feedback (created_at DESC);
