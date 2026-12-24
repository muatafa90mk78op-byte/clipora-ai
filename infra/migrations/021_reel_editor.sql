-- The reel editor: the words shown on a reel (timed in the original video's seconds) and when the user last changed it.
ALTER TABLE clip_candidates ADD COLUMN IF NOT EXISTS caption_cues JSONB;
ALTER TABLE clip_candidates ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;
-- The captions exactly as they are timed in the exported file, for the SRT / VTT download.
ALTER TABLE rendered_assets ADD COLUMN IF NOT EXISTS captions JSONB;
