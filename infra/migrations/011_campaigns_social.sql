-- Campaign Mode: saved clipping campaigns per user, connected social accounts and scheduled posts.

CREATE TABLE IF NOT EXISTS campaigns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
    -- [{ "url": "...", "label": "..." }]: videos or channels the campaign accepts.
    allowed_sources JSONB NOT NULL DEFAULT '[]'::jsonb,
    rules_text TEXT NOT NULL DEFAULT '',
    forbidden_words JSONB NOT NULL DEFAULT '[]'::jsonb,
    block_shorts BOOLEAN NOT NULL DEFAULT TRUE,
    min_duration INTEGER CHECK (min_duration BETWEEN 5 AND 180),
    max_duration INTEGER CHECK (max_duration BETWEEN 10 AND 300),
    caption_first_line TEXT NOT NULL DEFAULT '',
    caption_template TEXT NOT NULL DEFAULT '',
    hashtags TEXT NOT NULL DEFAULT '',
    -- { "instagram": "@name", "tiktok": "@name", "youtube": "@name", "x": "@name", "facebook": "@name" }
    account_tags JSONB NOT NULL DEFAULT '{}'::jsonb,
    -- Built-in rule set applied on top of the user's own rules (e.g. 'ali-alhamed').
    preset TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS campaigns_owner_idx ON campaigns (owner_user_id, updated_at DESC);
ALTER TABLE campaigns ENABLE ROW LEVEL SECURITY;

-- What ingest learnt about a linked video (to check it against a campaign's allowed channels).
ALTER TABLE source_media ADD COLUMN IF NOT EXISTS channel_id TEXT;
ALTER TABLE source_media ADD COLUMN IF NOT EXISTS channel_handle TEXT;
ALTER TABLE source_media ADD COLUMN IF NOT EXISTS source_title TEXT;
-- Result of the campaign check: { status, matched, rejectedClips }.
ALTER TABLE source_media ADD COLUMN IF NOT EXISTS campaign_check JSONB;

CREATE TABLE IF NOT EXISTS social_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform TEXT NOT NULL CHECK (platform IN ('instagram', 'tiktok', 'youtube', 'x', 'facebook')),
    external_id TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    -- Encrypted with the app's master secret: { accessToken, refreshToken, ... }.
    tokens_enc TEXT NOT NULL,
    expires_at TIMESTAMPTZ,
    meta JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, platform, external_id)
);
ALTER TABLE social_accounts ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS oauth_states (
    state TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform TEXT NOT NULL,
    code_verifier TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE oauth_states ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS social_posts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
    clip_id UUID REFERENCES clip_candidates(id) ON DELETE SET NULL,
    social_account_id UUID REFERENCES social_accounts(id) ON DELETE SET NULL,
    platform TEXT NOT NULL CHECK (platform IN ('instagram', 'tiktok', 'youtube', 'x', 'facebook')),
    storage_key TEXT NOT NULL,
    clip_title TEXT NOT NULL DEFAULT '',
    caption TEXT NOT NULL DEFAULT '',
    title TEXT,
    scheduled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'publishing', 'published', 'failed', 'cancelled')),
    attempts INTEGER NOT NULL DEFAULT 0,
    external_id TEXT,
    external_url TEXT,
    error_code TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS social_posts_due_idx ON social_posts (status, scheduled_at);
CREATE INDEX IF NOT EXISTS social_posts_project_idx ON social_posts (project_id, created_at DESC);
ALTER TABLE social_posts ENABLE ROW LEVEL SECURITY;
