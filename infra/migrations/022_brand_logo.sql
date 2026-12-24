-- The user's own logo, drawn on their reels when they ask for it. A small PNG, so it lives next to the account.
CREATE TABLE IF NOT EXISTS brand_logos (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  png BYTEA NOT NULL CHECK (octet_length(png) <= 600000),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE brand_logos ENABLE ROW LEVEL SECURITY;
