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
