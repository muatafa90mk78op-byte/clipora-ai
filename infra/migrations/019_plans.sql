-- Paid plans the owner switches on per account, and a real "stopped" state: when the free week ends the account
-- now drops to the daily free allowance instead of closing, so stopping someone needs its own mark.
ALTER TABLE users ADD COLUMN IF NOT EXISTS plan_tier TEXT CHECK (plan_tier IN ('pro', 'business'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS access_stopped_at TIMESTAMPTZ;

-- Accounts whose last owner action was "stop" stay stopped.
UPDATE users u SET access_stopped_at = NOW()
 WHERE u.access_until IS NOT NULL AND u.access_until <= NOW()
   AND (SELECT a.redacted_metadata->>'action' FROM audit_events a
         WHERE a.resource_type = 'user' AND a.resource_id = u.id AND a.action IN ('USER_ACCESS_UPDATED', 'EXTENSION_REQUEST_RESOLVED')
           AND a.redacted_metadata->>'action' <> 'decline'
         ORDER BY a.created_at DESC LIMIT 1) = 'stop';
