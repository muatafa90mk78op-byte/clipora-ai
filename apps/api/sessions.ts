import crypto from 'node:crypto';
import type { Queryable } from './jobsService';
import { createSessionToken } from './authGoogle';

export const SESSION_COOKIE = 'clipora_session';
export const NONCE_COOKIE = 'clipora_g_nonce';

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  role: 'user' | 'support' | 'moderator' | 'admin';
  preferredLocale: string;
}

export async function createSession(db: Queryable, userId: string, ttlHours: number): Promise<string> {
  const { rawToken, tokenHash } = createSessionToken();
  await db.query(
    `INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, NOW() + make_interval(hours => $3))`,
    [userId, tokenHash, ttlHours]
  );
  return rawToken;
}

export async function resolveSession(db: Queryable, rawToken: string | undefined): Promise<SessionUser | null> {
  if (!rawToken || !/^[a-f0-9]{64}$/.test(rawToken)) return null;
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const res = await db.query(
    `SELECT u.id, u.email, u.display_name, u.role, u.preferred_locale
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > NOW() AND u.status = 'active'
        AND NOT EXISTS (
          SELECT 1 FROM access_codes c
           WHERE c.user_id = u.id AND (c.revoked_at IS NOT NULL OR (c.expires_at IS NOT NULL AND c.expires_at <= NOW()))
        )`,
    [tokenHash]
  );
  const row = res.rows[0];
  if (!row) return null;
  return { id: row.id, email: row.email, displayName: row.display_name, role: row.role, preferredLocale: row.preferred_locale };
}

export async function revokeSession(db: Queryable, rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  await db.query(`UPDATE sessions SET revoked_at = NOW() WHERE token_hash = $1`, [tokenHash]);
}

/** Finds or creates the user for a verified identity, linking by provider subject (never by email alone). */
export async function upsertUserForIdentity(
  db: Queryable,
  identity: { provider: string; subject: string; email: string; emailVerified: boolean; name: string }
): Promise<string> {
  const existing = await db.query(
    `SELECT user_id FROM auth_identities WHERE provider = $1 AND provider_subject = $2`,
    [identity.provider, identity.subject]
  );
  if (existing.rows[0]) return existing.rows[0].user_id;

  if (!identity.emailVerified) throw new Error('EMAIL_NOT_VERIFIED');
  const byEmail = await db.query(`SELECT id FROM users WHERE email = $1`, [identity.email]);
  let userId: string = byEmail.rows[0]?.id;
  if (!userId) {
    const created = await db.query(
      `INSERT INTO users (display_name, email) VALUES ($1, $2) RETURNING id`,
      [identity.name.slice(0, 100), identity.email]
    );
    userId = created.rows[0].id;
  }
  await db.query(
    `INSERT INTO auth_identities (user_id, provider, provider_subject, verified_email) VALUES ($1, $2, $3, $4)
     ON CONFLICT (provider, provider_subject) DO NOTHING`,
    [userId, identity.provider, identity.subject, identity.emailVerified]
  );
  return userId;
}
