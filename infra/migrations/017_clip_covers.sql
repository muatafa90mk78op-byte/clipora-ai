-- A cover image for each exported reel: one frame picked from the reel itself, same shape and framing.
ALTER TABLE rendered_assets ADD COLUMN IF NOT EXISTS cover_key TEXT;
