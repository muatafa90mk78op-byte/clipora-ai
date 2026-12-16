-- Problems users send to the owner from the in-app AI assistant (optionally with a screenshot).
CREATE TABLE IF NOT EXISTS support_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    message TEXT NOT NULL,
    ai_summary TEXT,
    page TEXT,
    screenshot BYTEA,
    screenshot_type TEXT,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS support_reports_status_created_idx ON support_reports (status, created_at DESC);
ALTER TABLE support_reports ENABLE ROW LEVEL SECURITY;
