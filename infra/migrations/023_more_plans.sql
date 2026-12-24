-- Two more paid plans: a small one to start with, and a large one for agencies.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_plan_tier_check;
ALTER TABLE users ADD CONSTRAINT users_plan_tier_check CHECK (plan_tier IN ('starter', 'pro', 'business', 'agency'));
