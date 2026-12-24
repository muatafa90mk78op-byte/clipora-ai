import crypto from 'node:crypto';
import type { Queryable } from './jobsService';

/**
 * The try-out without signing in. A visitor gets a throw-away account with one project whose settings the server
 * chooses; workers/media-worker/cleanup.ts deletes both, with every file, a day later. Signing in moves the
 * project to the real account instead. Everything a guest may call is listed here: anything else is refused.
 */
export const GUEST_HOURS = 24;

/** New throw-away accounts per day, whatever the address they come from (each is only a row, but rows add up). */
const GUEST_ACCOUNTS_PER_DAY = 200;

const GUEST_ROUTES = new Set([
  'GET /api/health', 'GET /api/i18n', 'GET /api/me',
  'GET /api/try', 'POST /api/try',
  'GET /api/projects/:id',
  'POST /api/projects/:id/source/url', 'POST /api/projects/:id/source/upload', 'POST /api/projects/:id/process',
  'GET /api/projects/:id/clips/:clipId/download', 'GET /api/projects/:id/clips/:clipId/cover',
]);
export const guestMay = (method: string, route: string | undefined): boolean =>
  !!route && (GUEST_ROUTES.has(`${method} ${route}`) || route.startsWith('/api/auth/'));

const TRY_SETTINGS = {
  minDuration: 20, maxDuration: 60, targetCount: 2, aspectRatio: '9:16', captions: true, captionLanguage: 'original',
  captionFont: 'sans', captionColor: 'white', captionStyle: 'highlight', framing: 'fill', quality: '720',
  hookTitle: false, campaign: 'none', autoExport: true, tighten: true, logo: 'off', purpose: 'reels',
};

/** Returns the new guest's id, or null when too many were made today. */
export async function createGuest(db: Queryable, locale: string): Promise<string | null> {
  // access_until is already past: if the guest mark were ever missed, the account falls to the smallest plan, not the open one.
  const res = await db.query(
    `INSERT INTO users (display_name, email, preferred_locale, is_guest, access_until)
     SELECT 'زائر', $1, $2, TRUE, NOW()
      WHERE (SELECT COUNT(*) FROM users WHERE is_guest AND created_at > NOW() - INTERVAL '24 hours') < $3
     RETURNING id`,
    [`guest-${crypto.randomUUID()}@guest.clipora.local`, locale, GUEST_ACCOUNTS_PER_DAY]
  );
  const id = res.rows[0]?.id ?? null;
  if (id) await db.query(
    `INSERT INTO projects (owner_user_id, title, settings_json) VALUES ($1, 'تجربة', $2::jsonb)`,
    [id, JSON.stringify({ ...TRY_SETTINGS, outputLanguage: locale })]
  );
  return id;
}

export async function guestProject(db: Queryable, userId: string): Promise<string | null> {
  const res = await db.query(`SELECT id FROM projects WHERE owner_user_id = $1 AND deleted_at IS NULL ORDER BY created_at LIMIT 1`, [userId]);
  return res.rows[0]?.id ?? null;
}

export async function placesLeft(db: Queryable, perDay: number): Promise<number> {
  const res = await db.query(`SELECT COUNT(*)::int AS n FROM users WHERE is_guest AND guest_started_at > NOW() - INTERVAL '24 hours'`);
  return Math.max(0, perDay - res.rows[0].n);
}

/** Gives the guest one of the day's places, once. False when none is left. Call one at a time (see `inTurn`). */
export async function takePlace(db: Queryable, userId: string, perDay: number): Promise<boolean> {
  const mine = await db.query(`SELECT guest_started_at FROM users WHERE id = $1 AND is_guest`, [userId]);
  if (mine.rows[0]?.guest_started_at) return true;
  if (!mine.rows[0] || (await placesLeft(db, perDay)) <= 0) return false;
  await db.query(`UPDATE users SET guest_started_at = NOW() WHERE id = $1`, [userId]);
  return true;
}

/** The visitor signed in: their try-out becomes the first project of the real account, and the guest session ends. */
export async function adoptGuest(db: Queryable, guestId: string, userId: string): Promise<void> {
  if (guestId === userId) return;
  await db.query(
    `UPDATE projects SET owner_user_id = $2, updated_at = NOW()
      WHERE owner_user_id = $1 AND deleted_at IS NULL AND status <> 'draft'
        AND EXISTS (SELECT 1 FROM users WHERE id = $1 AND is_guest)`,
    [guestId, userId]
  );
  await db.query(`UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND EXISTS (SELECT 1 FROM users WHERE id = $1 AND is_guest)`, [guestId]);
}
