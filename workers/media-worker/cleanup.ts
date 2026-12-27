import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Queryable } from '../../apps/api/jobsService';

/**
 * Automatic clean-up, run every hour by the server (one instance at a time, via a database lock):
 *  - temporary work folders left behind by a crash (older than 12 hours)
 *  - original videos after SOURCE_RETENTION_DAYS (the reels and texts stay; new exports need the video again)
 *  - exported reel files after RENDER_RETENTION_DAYS for free-trial accounts, PAID_RENDER_RETENTION_DAYS for
 *    subscribers, unlimited accounts and the owner (the reel stays listed and can be exported again)
 *  - deleted projects (after one day), with all their files
 *  - visitors who tried the site without signing in: their video, reels and account, a day after they came
 *  - expired sign-in sessions and unfinished sign-in attempts
 * Nothing runs while the project is being processed, and files waiting to be posted are kept.
 */
export interface CleanupDeps {
  db: Queryable;
  /** One connection of its own for the lock. */
  connect?: () => Promise<Queryable & { release(): void }>;
  remove(key: string): Promise<void>;
  sourceRetentionDays: number;
  renderRetentionDays: number;
  /** Accounts without an end date (subscribers, unlimited codes) and the owner keep reels this long. Defaults to renderRetentionDays. */
  paidRenderRetentionDays?: number;
  ownerEmail?: string;
  tmpRoot?: string;
  log?: (msg: string) => void;
}

export interface CleanupReport {
  tempDirs: number;
  sources: number;
  renders: number;
  deletedProjects: number;
  sessions: number;
}

const TEMP_PREFIXES = ['clipora-', 'camp-', 'doc-'];
const TEMP_MAX_AGE_MS = 12 * 3600_000;
const BATCH = 200;
const LOCK_ID = 7_310_442; // any constant: makes sure two servers never clean at the same time
const IN_FLIGHT = `('queued','validating','importing','transcribing','analyzing','rendering','quality_checking')`;

async function removeAll(deps: CleanupDeps, keys: (string | null | undefined)[]): Promise<boolean> {
  let ok = true;
  for (const key of keys) {
    if (!key) continue;
    try {
      await deps.remove(key);
    } catch {
      ok = false; // try again next hour
    }
  }
  return ok;
}

export async function cleanTempDirs(root = os.tmpdir(), now = Date.now()): Promise<number> {
  let removed = 0;
  for (const name of await fs.readdir(root).catch(() => [] as string[])) {
    if (!TEMP_PREFIXES.some((p) => name.startsWith(p))) continue;
    const full = path.join(root, name);
    const stat = await fs.stat(full).catch(() => null);
    if (!stat?.isDirectory() || now - stat.mtimeMs < TEMP_MAX_AGE_MS) continue;
    await fs.rm(full, { recursive: true, force: true }).catch(() => {});
    removed++;
  }
  return removed;
}

export async function runCleanup(deps: CleanupDeps): Promise<CleanupReport | null> {
  // The lock belongs to one connection, so it is taken and given back on the same one (a pool hands out any of them).
  const own = deps.connect ? await deps.connect() : null;
  const keeper: Queryable = own ?? deps.db;
  try {
    const lock = await keeper.query(`SELECT pg_try_advisory_lock($1) AS got`, [LOCK_ID]);
    if (!lock.rows[0]?.got) return null;
    try {
      return await clean(deps);
    } finally {
      await keeper.query(`SELECT pg_advisory_unlock($1)`, [LOCK_ID]).catch(() => {});
    }
  } finally {
    own?.release();
  }
}

async function clean(deps: CleanupDeps): Promise<CleanupReport> {
  const { db } = deps;
  const report: CleanupReport = { tempDirs: 0, sources: 0, renders: 0, deletedProjects: 0, sessions: 0 };
  report.tempDirs = await cleanTempDirs(deps.tmpRoot);

  // Original videos past their time, counted from the upload: touching the project does not keep them (projects not being processed right now).
  const sources = await db.query(
    `SELECT s.project_id, s.storage_key, s.audio_storage_key
       FROM source_media s JOIN projects p ON p.id = s.project_id
      WHERE s.storage_key IS NOT NULL AND p.status NOT IN ${IN_FLIGHT}
        AND COALESCE(s.rights_confirmed_at, s.created_at) < NOW() - make_interval(days => $1)
      LIMIT ${BATCH}`,
    [deps.sourceRetentionDays]
  );
  for (const s of sources.rows) {
    if (!(await removeAll(deps, [s.storage_key, s.audio_storage_key]))) continue;
    await db.query(`UPDATE source_media SET storage_key = NULL, audio_storage_key = NULL WHERE project_id = $1`, [s.project_id]);
    report.sources++;
  }

  // Exported reel files past their time, unless a post still needs them.
  const renders = await db.query(
    `SELECT a.id, a.storage_key, a.cover_key
       FROM rendered_assets a
       LEFT JOIN clip_candidates c ON c.id = a.clip_id
       LEFT JOIN projects p ON p.id = c.project_id
       LEFT JOIN users u ON u.id = p.owner_user_id
      WHERE a.created_at < NOW() - make_interval(days =>
              CASE WHEN u.id IS NOT NULL AND (u.access_until IS NULL OR (u.plan_tier IS NOT NULL AND u.access_until > NOW()) OR lower(u.email) = lower($3::text)) THEN $2::int ELSE $1::int END)
        AND NOT EXISTS (SELECT 1 FROM social_posts sp WHERE sp.storage_key = a.storage_key AND sp.status IN ('scheduled','publishing'))
      LIMIT ${BATCH}`,
    [deps.renderRetentionDays, deps.paidRenderRetentionDays ?? deps.renderRetentionDays, deps.ownerEmail ?? '']
  );
  for (const r of renders.rows) {
    if (!(await removeAll(deps, [r.storage_key, r.cover_key]))) continue;
    await db.query(`DELETE FROM rendered_assets WHERE id = $1`, [r.id]);
    report.renders++;
  }

  // Guests past their day: the project goes the same way as a deleted one (below), then the account.
  await db.query(
    `UPDATE projects p SET deleted_at = NOW() - INTERVAL '2 days', status = 'cancelled'
       FROM users u WHERE u.id = p.owner_user_id AND u.is_guest AND u.created_at < NOW() - INTERVAL '24 hours'
        AND p.deleted_at IS NULL AND p.status NOT IN ${IN_FLIGHT}`
  );

  // Projects the user deleted more than a day ago: their files, then the rows.
  const gone = await db.query(
    `SELECT p.id, s.storage_key, s.audio_storage_key,
            COALESCE((SELECT array_agg(k) FROM rendered_assets a JOIN clip_candidates c ON c.id = a.clip_id, unnest(ARRAY[a.storage_key, a.cover_key]) k
                       WHERE c.project_id = p.id AND k IS NOT NULL), '{}') AS renders
       FROM projects p LEFT JOIN source_media s ON s.project_id = p.id
      WHERE p.deleted_at < NOW() - INTERVAL '1 day'
        AND NOT EXISTS (SELECT 1 FROM analysis_jobs j WHERE j.project_id = p.id AND j.status = 'running')
        AND NOT EXISTS (SELECT 1 FROM social_posts sp WHERE sp.project_id = p.id AND sp.status IN ('scheduled','publishing'))
      LIMIT ${BATCH}`
  );
  for (const p of gone.rows) {
    if (!(await removeAll(deps, [p.storage_key, p.audio_storage_key, ...(p.renders as string[])]))) continue;
    await db.query(`DELETE FROM projects WHERE id = $1 AND deleted_at IS NOT NULL`, [p.id]);
    report.deletedProjects++;
  }

  await db.query(
    `DELETE FROM users u WHERE u.is_guest AND u.created_at < NOW() - INTERVAL '24 hours'
        AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.owner_user_id = u.id)`
  );

  const sessions = await db.query(
    `WITH s AS (DELETE FROM sessions WHERE expires_at < NOW() - INTERVAL '1 day' RETURNING 1)
     SELECT COUNT(*)::int AS n FROM s`
  );
  await db.query(`DELETE FROM oauth_states WHERE created_at < NOW() - INTERVAL '1 day'`).catch(() => {});
  report.sessions = sessions.rows[0]?.n ?? 0;

  if (Object.values(report).some((n) => n > 0)) deps.log?.(`cleanup: ${JSON.stringify(report)}`);
  return report;
}
