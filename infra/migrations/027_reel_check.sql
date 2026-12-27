-- What the check before delivery found in a finished reel: black, frozen, silent, quiet. Empty when all is well.
ALTER TABLE rendered_assets ADD COLUMN IF NOT EXISTS notes TEXT[] NOT NULL DEFAULT '{}';
