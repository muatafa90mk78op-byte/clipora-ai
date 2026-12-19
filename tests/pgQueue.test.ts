/** Postgres-backed queue: claim, chaining, retry with backoff, final failure. Needs TEST_DATABASE_URL. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import pg from 'pg';
import { enqueueProjectJob } from '../apps/api/jobsService';
import { claimNextJob, postgresQueue, processOneJob } from '../workers/media-worker/pgWorker';
import type { WorkerDeps } from '../workers/media-worker/processors';

const DB_URL = process.env.TEST_DATABASE_URL;
const suite = DB_URL ? describe : describe.skip;

suite('postgres job queue', () => {
  let pool: pg.Pool;
  let userId: string;

  /** First stretch of transcript lines lasting 10-20 seconds, as the editor model would pick it. */
  function firstClip(lines: [number, number, string][]) {
    const end = lines.find((l) => l[1] - lines[0][0] >= 10);
    return end ? [{ start: lines[0][0], end: end[1], text: 'x' }] : [];
  }

  async function newProjectWithTranscript() {
    const p = await pool.query(
      `INSERT INTO projects (owner_user_id, title, settings_json) VALUES ($1, 'q', '{"minDuration":10,"maxDuration":20,"targetCount":2,"autoExport":false}') RETURNING id`,
      [userId]
    );
    const id = p.rows[0].id;
    await pool.query(
      `INSERT INTO source_media (project_id, provider, storage_key, rights_confirmed) VALUES ($1, 'upload', 'k', TRUE)`,
      [id]
    );
    const segments = Array.from({ length: 6 }, (_, i) => ({ start: i * 5, end: i * 5 + 5, text: `Line ${i}.` }));
    await pool.query(`INSERT INTO transcripts (project_id, language, segments) VALUES ($1, 'en', $2::jsonb)`, [id, JSON.stringify(segments)]);
    return id;
  }

  const deps = (scorer: WorkerDeps['scorer']): WorkerDeps => ({
    db: pool,
    queue: postgresQueue,
    storage: { downloadToFile: async () => {}, uploadFile: async () => {} },
    transcriber: { transcribe: async () => ({ language: 'en', segments: [] }) },
    scorer,
    downloadRemote: async () => '',
    maxSourceMinutes: 60,
  });

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: DB_URL });
    await pool.query('TRUNCATE users, projects CASCADE');
    userId = (await pool.query(`INSERT INTO users (display_name, email) VALUES ('q', 'q@example.com') RETURNING id`)).rows[0].id;
  });
  afterAll(async () => pool?.end());

  it('runs a queued analyze job to completion', async () => {
    const projectId = await newProjectWithTranscript();
    await enqueueProjectJob(pool, postgresQueue, { projectId, actorUserId: userId, actorRole: 'user', jobType: 'analyze', idempotencyKey: 'analyze-1' });

    const scorer = {
      scoreAndEnrich: async (prompt: string) =>
        firstClip(JSON.parse(prompt).lines).map((c: any) => ({
          startTime: c.start, endTime: c.end, score: 80, rationale: 'r', transcript: c.text, title: 't', description: 'd',
        })),
    };
    expect(await processOneJob(deps(scorer))).toBe(true);
    expect(await processOneJob(deps(scorer))).toBe(false); // queue now empty

    const job = await pool.query(`SELECT status, progress, attempts FROM analysis_jobs WHERE project_id = $1`, [projectId]);
    expect(job.rows[0]).toMatchObject({ status: 'completed', progress: 100, attempts: 1 });
    const project = await pool.query(`SELECT status FROM projects WHERE id = $1`, [projectId]);
    expect(project.rows[0].status).toBe('completed');
  });

  it('chains a batch export of every reel after analysis unless auto-export is off', async () => {
    const projectId = await newProjectWithTranscript();
    await pool.query(`UPDATE projects SET settings_json = settings_json - 'autoExport' || '{"aspectRatio":"1:1"}' WHERE id = $1`, [projectId]);
    await enqueueProjectJob(pool, postgresQueue, { projectId, actorUserId: userId, actorRole: 'user', jobType: 'analyze', idempotencyKey: 'analyze-chain' });
    const scorer = {
      scoreAndEnrich: async (prompt: string) =>
        firstClip(JSON.parse(prompt).lines).map((c: any) => ({
          startTime: c.start, endTime: c.end, score: 80, rationale: 'r', transcript: c.text, title: 't', description: 'd', hook: '  "A bold hook"  ',
        })),
    };
    expect(await processOneJob(deps(scorer))).toBe(true);
    const jobs = await pool.query(`SELECT job_type, status, payload FROM analysis_jobs WHERE project_id = $1 ORDER BY created_at`, [projectId]);
    expect(jobs.rows.map((j) => [j.job_type, j.status])).toEqual([['analyze', 'completed'], ['render_batch', 'queued']]);
    expect(jobs.rows[1].payload).toMatchObject({ aspectRatio: '1:1' });
    expect((await pool.query(`SELECT status FROM projects WHERE id = $1`, [projectId])).rows[0].status).toBe('rendering');
    expect((await pool.query(`SELECT hook_text FROM clip_candidates WHERE project_id = $1`, [projectId])).rows[0].hook_text).toBe('A bold hook');
    await pool.query(`DELETE FROM analysis_jobs WHERE project_id = $1 AND job_type = 'render_batch'`, [projectId]);
  });

  it('retries transient failures with backoff, then fails for good', async () => {
    const projectId = await newProjectWithTranscript();
    await enqueueProjectJob(pool, postgresQueue, { projectId, actorUserId: userId, actorRole: 'user', jobType: 'analyze', idempotencyKey: 'analyze-2' });
    const flaky = { scoreAndEnrich: async () => { throw new Error('LLM_RATE_LIMITED'); } };

    expect(await processOneJob(deps(flaky))).toBe(true);
    let job = (await pool.query(`SELECT id, status, attempts, error_code, run_after > NOW() AS delayed FROM analysis_jobs WHERE project_id = $1`, [projectId])).rows[0];
    expect(job).toMatchObject({ status: 'queued', attempts: 1, error_code: 'LLM_RATE_LIMITED', delayed: true });
    expect(await claimNextJob(pool)).toBeNull(); // not runnable until backoff passes

    // Fast-forward the backoff twice more.
    for (let i = 0; i < 2; i++) {
      await pool.query(`UPDATE analysis_jobs SET run_after = NOW() WHERE id = $1`, [job.id]);
      await processOneJob(deps(flaky));
    }
    job = (await pool.query(`SELECT status, attempts, error_code FROM analysis_jobs WHERE id = $1`, [job.id])).rows[0];
    expect(job).toMatchObject({ status: 'failed', attempts: 3, error_code: 'LLM_RATE_LIMITED' });
    const project = await pool.query(`SELECT status FROM projects WHERE id = $1`, [projectId]);
    expect(project.rows[0].status).toBe('failed');
  });

  it('retries a YouTube refusal after minutes, alerts the owner once, and never fails at once', async () => {
    const p = await pool.query(`INSERT INTO projects (owner_user_id, title) VALUES ($1, 'yt') RETURNING id`, [userId]);
    const projectId = p.rows[0].id;
    await pool.query(
      `INSERT INTO source_media (project_id, provider, source_url, rights_confirmed) VALUES ($1, 'youtube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', TRUE)`,
      [projectId]
    );
    await enqueueProjectJob(pool, postgresQueue, { projectId, actorUserId: userId, actorRole: 'user', jobType: 'ingest', idempotencyKey: 'ingest-yt' });
    const pings: string[] = [];
    const blocked: WorkerDeps = {
      ...deps({ scoreAndEnrich: async () => [] }),
      downloadRemote: async () => { throw new Error("ERROR: [youtube] x: Sign in to confirm you're not a bot. The provided YouTube account cookies are no longer valid."); },
      notifyOwner: async (t) => { pings.push(t); },
    };

    expect(await processOneJob(blocked)).toBe(true);
    let job = (await pool.query(`SELECT id, status, error_code, EXTRACT(EPOCH FROM run_after - NOW()) AS wait FROM analysis_jobs WHERE project_id = $1`, [projectId])).rows[0];
    expect(job).toMatchObject({ status: 'queued', error_code: 'SOURCE_BLOCKED_BY_PLATFORM' });
    expect(Number(job.wait)).toBeGreaterThan(100); // minutes, not seconds
    expect(pings).toHaveLength(1);
    expect(pings[0]).toMatch(/كوكيز/);

    for (let i = 0; i < 2; i++) {
      await pool.query(`UPDATE analysis_jobs SET run_after = NOW() WHERE id = $1`, [job.id]);
      await processOneJob(blocked);
    }
    job = (await pool.query(`SELECT status, attempts, error_code FROM analysis_jobs WHERE id = $1`, [job.id])).rows[0];
    expect(job).toMatchObject({ status: 'failed', attempts: 3, error_code: 'SOURCE_BLOCKED_BY_PLATFORM' });
    expect(pings).toHaveLength(1); // one alert, not one per try
  });

  it('gives up at once on a video that is gone', async () => {
    const p = await pool.query(`INSERT INTO projects (owner_user_id, title) VALUES ($1, 'gone') RETURNING id`, [userId]);
    const projectId = p.rows[0].id;
    await pool.query(
      `INSERT INTO source_media (project_id, provider, source_url, rights_confirmed) VALUES ($1, 'youtube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', TRUE)`,
      [projectId]
    );
    await enqueueProjectJob(pool, postgresQueue, { projectId, actorUserId: userId, actorRole: 'user', jobType: 'ingest', idempotencyKey: 'ingest-gone' });
    await processOneJob({ ...deps({ scoreAndEnrich: async () => [] }), downloadRemote: async () => { throw new Error('ERROR: [youtube] x: Video unavailable'); } });
    const job = (await pool.query(`SELECT status, attempts, error_code FROM analysis_jobs WHERE project_id = $1`, [projectId])).rows[0];
    expect(job).toMatchObject({ status: 'failed', attempts: 1, error_code: 'REMOTE_DOWNLOAD_FAILED' });
  });
});
