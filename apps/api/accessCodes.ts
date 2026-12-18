import crypto from 'node:crypto';
import type { Queryable } from './jobsService';
import { decryptSecret, encryptSecret } from '../../packages/server-common/secrets';

// No 0/O/1/I/L so codes can be read aloud and typed from a phone without mistakes.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function generateAccessCode(): string {
  const groups: string[] = [];
  for (let g = 0; g < 3; g++) {
    let s = '';
    for (let i = 0; i < 4; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
    groups.push(s);
  }
  return `CLP-${groups.join('-')}`;
}

/** Case, spaces and dashes do not matter when typing a code. */
export function normalizeAccessCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export const looksLikeAccessCode = (raw: string) => /^CLP[A-Z0-9]{12}$/.test(normalizeAccessCode(raw));

export const hashAccessCode = (raw: string) =>
  crypto.createHash('sha256').update(`clipora-access-code:${normalizeAccessCode(raw)}`).digest('hex');

export interface AccessCodeRow {
  id: string;
  label: string;
  code: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  status: 'active' | 'expired' | 'revoked';
  projectCount: number;
}

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

export async function createAccessCode(
  db: Queryable,
  masterSecret: string,
  params: { label: string; expiresAt: Date | null; createdBy: string; idempotencyKey?: string | null }
): Promise<{ id: string; code: string; deduplicated?: boolean }> {
  const key = params.idempotencyKey ?? null;
  const existing = async () => {
    if (!key) return null;
    const row = (
      await db.query(`SELECT id, code_ciphertext FROM access_codes WHERE created_by = $1 AND idempotency_key = $2`, [params.createdBy, key])
    ).rows[0];
    return row ? { id: row.id as string, code: decryptSecret(masterSecret, row.code_ciphertext), deduplicated: true } : null;
  };
  const before = await existing();
  if (before) return before;

  const code = generateAccessCode();
  try {
    // One statement = all or nothing: the account, the code and its sign-in identity are made together.
    const row = await db.query(
      `WITH u AS (
         INSERT INTO users (display_name, email, role) VALUES ($1, $2, 'user') RETURNING id
       ), c AS (
         INSERT INTO access_codes (user_id, code_hash, code_ciphertext, label, expires_at, created_by, idempotency_key)
         SELECT u.id, $3, $4, $5, $6, $7, $8 FROM u RETURNING id, user_id
       ), i AS (
         INSERT INTO auth_identities (user_id, provider, provider_subject, verified_email)
         SELECT c.user_id, 'access_code', c.id::text, TRUE FROM c
       )
       SELECT id FROM c`,
      [
        params.label.slice(0, 100),
        `code-${crypto.randomUUID()}@codes.clipora.local`,
        hashAccessCode(code),
        encryptSecret(masterSecret, code),
        params.label,
        params.expiresAt,
        params.createdBy,
        key,
      ]
    );
    return { id: row.rows[0].id, code };
  } catch (e) {
    // Two identical requests at the same moment: the second one returns the first one's code.
    if ((e as { code?: string }).code === '23505') {
      const raced = await existing();
      if (raced) return raced;
    }
    throw e;
  }
}

/** Returns the user id for a valid, active code, or null. */
export async function redeemAccessCode(db: Queryable, raw: string): Promise<string | null> {
  if (!looksLikeAccessCode(raw)) return null;
  const res = await db.query(
    `UPDATE access_codes SET last_used_at = NOW()
      WHERE code_hash = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())
      RETURNING user_id`,
    [hashAccessCode(raw)]
  );
  return res.rows[0]?.user_id ?? null;
}

export async function listAccessCodes(db: Queryable, masterSecret: string, page: { limit: number; offset: number } = { limit: 500, offset: 0 }): Promise<AccessCodeRow[]> {
  const res = await db.query(
    `SELECT c.id, c.label, c.code_ciphertext, c.expires_at, c.revoked_at, c.last_used_at, c.created_at,
            (SELECT COUNT(*)::int FROM projects p WHERE p.owner_user_id = c.user_id AND p.deleted_at IS NULL) AS project_count,
            (c.expires_at IS NOT NULL AND c.expires_at <= NOW()) AS expired
       FROM access_codes c ORDER BY c.created_at DESC, c.id LIMIT $1 OFFSET $2`,
    [page.limit, page.offset]
  );
  return res.rows.map((r) => {
    let code: string | null = null;
    try { code = decryptSecret(masterSecret, r.code_ciphertext); } catch { code = null; }
    return {
      id: r.id,
      label: r.label,
      code,
      expiresAt: iso(r.expires_at),
      revokedAt: iso(r.revoked_at),
      lastUsedAt: iso(r.last_used_at),
      createdAt: iso(r.created_at)!,
      status: r.revoked_at ? 'revoked' : r.expired ? 'expired' : 'active',
      projectCount: r.project_count,
    };
  });
}

/** Revoking also ends every open session of that code's account immediately. */
export async function setAccessCodeRevoked(db: Queryable, id: string, revoked: boolean): Promise<boolean> {
  const res = await db.query(
    `UPDATE access_codes SET revoked_at = CASE WHEN $2 THEN NOW() ELSE NULL END WHERE id = $1 RETURNING user_id`,
    [id, revoked]
  );
  if (!res.rows[0]) return false;
  if (revoked) await db.query(`UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`, [res.rows[0].user_id]);
  return true;
}

export async function setAccessCodeExpiry(db: Queryable, id: string, expiresAt: Date | null): Promise<boolean> {
  const res = await db.query(`UPDATE access_codes SET expires_at = $2 WHERE id = $1 RETURNING id`, [id, expiresAt]);
  return Boolean(res.rows[0]);
}
