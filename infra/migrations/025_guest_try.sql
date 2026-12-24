-- Trying the site without signing in: a visitor gets a throw-away account that holds one video for a day.
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_guest BOOLEAN NOT NULL DEFAULT FALSE;
-- When this visitor took one of the day's places (set as they add their video, before any bytes are stored).
ALTER TABLE users ADD COLUMN IF NOT EXISTS guest_started_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_users_guest ON users (created_at) WHERE is_guest;
