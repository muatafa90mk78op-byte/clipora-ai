-- Creating an access code is idempotent: the same request (same Idempotency-Key from the same owner)
-- returns the code made the first time instead of making a second one.
ALTER TABLE access_codes ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS access_codes_idempotency_uq
    ON access_codes (created_by, idempotency_key) WHERE idempotency_key IS NOT NULL;
