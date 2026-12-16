-- Per-criterion scores (hook, completeness, clarity, standalone) that explain each clip's overall score.
ALTER TABLE clip_candidates ADD COLUMN IF NOT EXISTS score_breakdown JSONB;
