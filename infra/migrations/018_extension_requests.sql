-- People whose free week ended ask the owner for more days; the owner approves (+N days) or declines.
CREATE TABLE IF NOT EXISTS extension_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message TEXT CHECK (char_length(message) <= 1000),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
    days INTEGER CHECK (days BETWEEN 1 AND 365),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ
);
-- One open request per person: asking twice does not make two.
CREATE UNIQUE INDEX IF NOT EXISTS uq_extension_requests_pending ON extension_requests (user_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_extension_requests_status ON extension_requests (status, created_at DESC);
