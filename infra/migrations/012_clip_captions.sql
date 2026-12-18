-- Campaign Mode captions: a rewritten hook / explanation ("regenerate"), which call-to-action line to use,
-- and the user's own edits per platform.
ALTER TABLE clip_candidates
  ADD COLUMN IF NOT EXISTS caption_hook TEXT,
  ADD COLUMN IF NOT EXISTS caption_body TEXT,
  ADD COLUMN IF NOT EXISTS caption_variant INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS caption_overrides JSONB NOT NULL DEFAULT '{}'::jsonb;
