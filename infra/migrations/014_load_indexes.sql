-- Indexes for the lookups and filters that grow with users (pre-launch load readiness).
-- All IF NOT EXISTS: safe to re-run. Tables are small today, so plain CREATE INDEX is quick.

-- Project lists: per owner, by status (filters/counts), and by campaign (campaign pages).
CREATE INDEX IF NOT EXISTS idx_projects_owner_status ON projects (owner_user_id, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_projects_owner_campaign ON projects (owner_user_id, (settings_json->>'campaign')) WHERE deleted_at IS NULL;
-- Cleanup of old projects' files.
CREATE INDEX IF NOT EXISTS idx_projects_updated ON projects (updated_at) WHERE deleted_at IS NULL;

-- Queue: running/queued counts, the stale-job sweep, failures in the last day, and per-user daily limits.
CREATE INDEX IF NOT EXISTS idx_analysis_jobs_active ON analysis_jobs (status, updated_at) WHERE status IN ('queued', 'running');
CREATE INDEX IF NOT EXISTS idx_analysis_jobs_failed ON analysis_jobs (updated_at) WHERE status = 'failed';
CREATE INDEX IF NOT EXISTS idx_analysis_jobs_created ON analysis_jobs (created_at);

-- Foreign keys that are looked up or cascaded on delete (Postgres does not index these by itself).
CREATE INDEX IF NOT EXISTS idx_auth_identities_user ON auth_identities (user_id);
CREATE INDEX IF NOT EXISTS idx_audit_events_actor ON audit_events (actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_ledger_project ON usage_ledger (project_id);
CREATE INDEX IF NOT EXISTS idx_access_codes_created_by ON access_codes (created_by);
CREATE INDEX IF NOT EXISTS idx_support_reports_user ON support_reports (user_id);
CREATE INDEX IF NOT EXISTS idx_oauth_states_user ON oauth_states (user_id);
CREATE INDEX IF NOT EXISTS idx_social_posts_user ON social_posts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_social_posts_clip ON social_posts (clip_id);
CREATE INDEX IF NOT EXISTS idx_social_posts_account ON social_posts (social_account_id);

-- Housekeeping sweeps: expired sessions, old reels.
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);
CREATE INDEX IF NOT EXISTS idx_rendered_assets_created ON rendered_assets (created_at);

-- Owner list of trial users.
CREATE INDEX IF NOT EXISTS idx_users_created ON users (created_at DESC);
