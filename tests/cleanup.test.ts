/** Automatic clean-up: old videos, old reel files, deleted projects, temp folders. Needs TEST_DATABASE_URL. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import pg from 'pg';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cleanTempDirs, runCleanup } from '../workers/media-worker/cleanup';

const DB_URL = process.env.TEST_DATABASE_URL;
const suite = DB_URL ? describe : describe.skip;

suite('automatic clean-up', () => {
  let pool: pg.Pool;
  let userId: string;
  const removed: string[] = [];
  const deps = () => ({ db: pool, remove: async (k: string) => void removed.push(k), sourceRetentionDays: 7, renderRetentionDays: 30 });

  async function project(opts: { status?: string; ageDays?: number; deletedDaysAgo?: number; key: string }) {
    const p = await pool.query(
      `INSERT INTO projects (owner_user_id, title, status, updated_at, deleted_at)
       VALUES ($1, 'c', $2, NOW() - make_interval(days => $3), $4::timestamptz) RETURNING id`,
      [userId, opts.status ?? 'completed', opts.ageDays ?? 0, opts.deletedDaysAgo == null ? null : new Date(Date.now() - opts.deletedDaysAgo * 86400_000)]
    );
    const id = p.rows[0].id;
    await pool.query(
      `INSERT INTO source_media (project_id, provider, storage_key, rights_confirmed, created_at)
       VALUES ($1, 'upload', $2, TRUE, NOW() - make_interval(days => $3))`,
      [id, opts.key, opts.ageDays ?? 0]
    );
    return id;
  }
  async function render(projectId: string, key: string, ageDays: number) {
    const c = await pool.query(
      `INSERT INTO clip_candidates (project_id, start_time, end_time, score, rank) VALUES ($1, 0, 10, 80, 1) RETURNING id`,
      [projectId]
    );
    await pool.query(
      `INSERT INTO rendered_assets (clip_id, storage_key, resolution, duration_seconds, checksum_sha256, aspect_ratio, created_at)
       VALUES ($1, $2, '1080x1920', 10, 'x', '9:16', NOW() - make_interval(days => $3))`,
      [c.rows[0].id, key, ageDays]
    );
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: DB_URL });
    userId = (await pool.query(`INSERT INTO users (display_name, email) VALUES ('c', $1) RETURNING id`, [`clean-${Date.now()}@example.com`])).rows[0].id;
  });
  afterAll(async () => pool?.end());

  it('gives its lock back, so the next hour can clean too', async () => {
    const many = { ...deps(), connect: () => pool.connect() };
    for (let i = 0; i < 3; i++) {
      await Promise.all(Array.from({ length: 5 }, () => pool.query('SELECT pg_sleep(0.01)')));
      expect(await runCleanup(many)).not.toBeNull();
    }
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND objid = 7310442`)).rows[0].n).toBe(0);
  });

  it('removes a day-old guest with the files, keeps today\'s and a busy one', async () => {
    const mine = userId;
    const guest = async (hours: number) => (await pool.query(`INSERT INTO users (display_name, email, is_guest, created_at) VALUES ('g', $1, TRUE, NOW() - make_interval(hours => $2)) RETURNING id`, [`g-${crypto.randomUUID()}@guest.clipora.local`, hours])).rows[0].id;
    const old = (userId = await guest(25));
    await render(await project({ key: 'src-guest' }), 'reel-guest', 0);
    const busy = (userId = await guest(25));
    await project({ key: 'src-guest-busy', status: 'analyzing' });
    const today = (userId = await guest(2));
    await project({ key: 'src-guest-today' });
    userId = mine;
    await runCleanup(deps());
    expect(removed).toEqual(expect.arrayContaining(['src-guest', 'reel-guest']));
    expect(removed).not.toContain('src-guest-busy');
    expect(removed).not.toContain('src-guest-today');
    const left = (await pool.query(`SELECT id FROM users WHERE id = ANY($1::uuid[])`, [[old, busy, today]])).rows.map((r) => r.id).sort();
    expect(left).toEqual([busy, today].sort());
    removed.length = 0;
  });

  it('deletes old videos and reel files, keeps fresh and busy ones, purges deleted projects', async () => {
    const old = await project({ ageDays: 10, key: 'src-old' });
    await render(old, 'reel-old', 40);
    const fresh = await project({ ageDays: 1, key: 'src-fresh' });
    await render(fresh, 'reel-fresh', 1);
    await project({ ageDays: 10, status: 'rendering', key: 'src-busy' });
    const gone = await project({ deletedDaysAgo: 2, key: 'src-gone' });
    await render(gone, 'reel-gone', 1);

    const report = await runCleanup(deps());
    expect(report).not.toBeNull();
    expect(removed).toEqual(expect.arrayContaining(['src-old', 'reel-old', 'src-gone', 'reel-gone']));
    for (const kept of ['src-fresh', 'reel-fresh', 'src-busy']) expect(removed).not.toContain(kept);

    // The old project keeps its reels (rows) but knows its video is gone.
    expect((await pool.query(`SELECT storage_key FROM source_media WHERE project_id = $1`, [old])).rows[0].storage_key).toBeNull();
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM clip_candidates WHERE project_id = $1`, [old])).rows[0].n).toBe(1);
    expect((await pool.query(`SELECT 1 FROM projects WHERE id = $1`, [gone])).rows).toHaveLength(0);

    // Running again finds nothing new to delete.
    removed.length = 0;
    await runCleanup(deps());
    expect(removed.filter((k) => ['src-old', 'reel-old'].includes(k))).toEqual([]);
  });

  it("keeps a free-trial account's reels 7 days and a subscriber's 30", async () => {
    const mk = async (email: string, until: string | null) =>
      (await pool.query(`INSERT INTO users (display_name, email, access_until) VALUES ('r', $1, $2) RETURNING id`, [email, until])).rows[0].id;
    const trial = await mk(`trial-${Date.now()}@example.com`, new Date(Date.now() + 3 * 86400_000).toISOString());
    const paid = await mk(`paid-${Date.now()}@example.com`, null);
    const owned = async (owner: string, key: string, ageDays: number) => {
      const p = await pool.query(`INSERT INTO projects (owner_user_id, title, status) VALUES ($1, 'r', 'completed') RETURNING id`, [owner]);
      await render(p.rows[0].id, key, ageDays);
    };
    await owned(trial, 'trial-10d', 10);
    await owned(trial, 'trial-3d', 3);
    await owned(paid, 'paid-10d', 10);
    await owned(paid, 'paid-40d', 40);
    removed.length = 0;
    await runCleanup({ ...deps(), renderRetentionDays: 7, paidRenderRetentionDays: 30 });
    expect(removed).toEqual(expect.arrayContaining(['trial-10d', 'paid-40d']));
    expect(removed).not.toContain('trial-3d');
    expect(removed).not.toContain('paid-10d');
  });

  it('only removes old temp folders that the app itself made', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cleanroot-'));
    for (const name of ['clipora-old', 'camp-old', 'clipora-new', 'other-old']) await fs.mkdir(path.join(root, name));
    const past = new Date(Date.now() - 13 * 3600_000);
    for (const name of ['clipora-old', 'camp-old', 'other-old']) await fs.utimes(path.join(root, name), past, past);
    expect(await cleanTempDirs(root)).toBe(2);
    expect((await fs.readdir(root)).sort()).toEqual(['clipora-new', 'other-old']);
    await fs.rm(root, { recursive: true, force: true });
  });
});
