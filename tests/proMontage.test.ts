/** The subscribers' montage, and whose turn it is when several people wait. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { buildAssSubtitles, type CaptionCue } from '../workers/media-worker/captions';
import { planMontage } from '../workers/media-worker/montage';
import { keyWords, planPro, proAudio, proSounds, withPro, PRO_COLOUR } from '../workers/media-worker/proMontage';
import { probeMediaFile, renderClipMp4 } from '../workers/media-worker/mediaPipeline';
import { hasProMontage } from '../packages/server-common/plans';
import { claimNextJob, postgresQueue, processOneJob } from '../workers/media-worker/pgWorker';

const cue = (start: number, end: number, text: string) => ({ start, end, text }) as CaptionCue;
const cues = [cue(0, 2, 'أكبر غلطة عملتها'), cue(3, 5, 'دفعت 500 دولار'), cue(7, 9, 'قال رسول الله 40'), cue(12, 14, 'ممنوع تستنى'), cue(16, 18, 'وصلت 1000 مشاهدة')];
const plan = () => planPro(planMontage(cues, 20), 20);

describe('professional montage', () => {
  it('comes with subscriptions and codes, not with the free ways in', () => {
    expect((['guest', 'free', 'trial', 'starter', 'pro', 'max', 'full', 'owner'] as const).filter(hasProMontage)).toEqual(['starter', 'pro', 'max', 'full', 'owner']);
  });
  it('gives the picture to a few strong words, apart from each other, and never to sacred text', () => {
    const p = plan();
    expect(p.moments.length).toBeGreaterThan(0);
    p.moments.slice(1).forEach((m, i) => expect(m.at - p.moments[i].at).toBeGreaterThanOrEqual(9));
    for (const s of [...p.moments, ...p.signs]) expect(s.at >= 5 && s.at < 12, s.text).toBe(false);
    for (const m of p.moments) for (const s of p.signs) expect(s.at < m.end && s.end > m.at).toBe(false);
  });
  it('keeps key words lit and a little larger, only where they are said', () => {
    const p = plan(), key = keyWords(p);
    expect(key(cues[4], 1)).toBe(true);
    expect(key(cues[4], 0)).toBe(false);
    expect(buildAssSubtitles([cues[4]], 1080, 1920, { style: 'highlight', key })).toMatch(/\\fs\d+\}1000/);
    expect(buildAssSubtitles([cues[4]], 1080, 1920, { style: 'highlight' })).not.toContain('\\fs');
  });
  it('cannot be used to write drawing commands into the picture', () => {
    const ass = withPro(buildAssSubtitles([], 1080, 1920), { signs: [], pushes: [], moments: [{ at: 1, end: 2, icon: 'word', text: '{\\p1}x\nDialogue: 0' }] }, 5, 1080, 1920);
    expect(ass).not.toContain('{\\p1}x');
    expect(ass.split('\n').filter((l) => l.startsWith('Dialogue')).length).toBe(4);
    expect(() => proAudio("/tmp/a';x.wav")).toThrow();
  });
  it('makes its sounds only where something moves, and quietly', () => {
    const p = plan(), wav = proSounds(p, 20), at = (t: number) => { let top = 0; for (let i = Math.round(t * 24000); i < (t + 0.05) * 24000; i++) top = Math.max(top, Math.abs(wav.readInt16LE(44 + i * 2))); return top; };
    expect(wav.length).toBe(44 + 20 * 24000 * 2);
    expect(at(p.moments[0].at)).toBeGreaterThan(500);
    expect(at(p.moments[0].at)).toBeLessThan(12000);
    expect(at(10)).toBe(0);
  });
  it('renders: same length, 30 pictures a second from a 60 one, and a quiet voice made louder', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pro-')), input = path.join(dir, 'in.mp4'), out = path.join(dir, 'out.mp4'), sounds = path.join(dir, 's.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=60:d=6', '-f', 'lavfi', '-i', 'sine=f=300:d=6', '-af', 'volume=0.1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', input]);
    const p = planPro(planMontage(cues.slice(0, 2), 6), 6);
    await fs.writeFile(sounds, proSounds(p, 6));
    await renderClipMp4({ workDir: dir, inputPath: input, outputPath: out, startSeconds: 0, endSeconds: 6, aspectRatio: '9:16', maxSide: 640, preset: 'ultrafast', colour: PRO_COLOUR, sound: proAudio(sounds), captions: (w, h) => withPro(buildAssSubtitles(cues.slice(0, 2), w, h, { style: 'highlight' }), p, 6, w, h) });
    const made = await probeMediaFile(out);
    expect(Math.abs(made.durationSeconds - 6)).toBeLessThan(0.15);
    expect(Math.round(made.fps)).toBe(30);
    const loud = (f: string) => Number(/mean_volume: (-[\d.]+)/.exec(execFileSync('sh', ['-c', `ffmpeg -hide_banner -i ${f} -af volumedetect -vn -f null - 2>&1`]).toString())![1]);
    expect(loud(out)).toBeGreaterThan(loud(input) + 6);
    await fs.rm(dir, { recursive: true });
  }, 60_000);
});

(process.env.TEST_DATABASE_URL ? describe : describe.skip)('the queue with several people', () => {
  let pool: pg.Pool;
  const user = async (name: string, access = `NOW() + INTERVAL '2 days'`, tier: string | null = null) =>
    (await pool.query(`INSERT INTO users (display_name, email, access_until, plan_tier) VALUES ($1, $2, ${access}, $3) RETURNING id`, [name, `${name}@turn.example`, tier])).rows[0].id as string;
  const job = async (owner: string, minutesAgo: number, type = 'ingest', settings = '{}') => {
    const id = (await pool.query(`INSERT INTO projects (owner_user_id, title, settings_json) VALUES ($1, 't', $2) RETURNING id`, [owner, settings])).rows[0].id as string;
    await pool.query(`INSERT INTO source_media (project_id, provider, storage_key, rights_confirmed) VALUES ($1, 'upload', 'k', TRUE)`, [id]);
    await pool.query(`INSERT INTO analysis_jobs (project_id, idempotency_key, job_type, status, created_at, run_after) VALUES ($1, gen_random_uuid()::text, $2, 'queued', NOW() - make_interval(mins => $3), NOW() - make_interval(mins => $3))`, [id, type, minutesAgo]);
    return id;
  };
  beforeAll(async () => { pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL }); await pool.query('TRUNCATE users, projects CASCADE'); });
  afterAll(async () => pool?.end());

  it('goes round the people, a subscriber first, and nobody waits for ever', async () => {
    const many = await user('many'), one = await user('one'), paid = await user('paid', undefined, 'starter');
    const a1 = await job(many, 9), a2 = await job(many, 8), a3 = await job(many, 7), b = await job(one, 3), p = await job(paid, 1), old = await job(await user('patient'), 45);
    const order = [];
    for (let j; (j = await claimNextJob(pool)); ) { order.push(j.projectId); await pool.query(`UPDATE analysis_jobs SET status = 'completed' WHERE id = $1`, [j.jobId]); }
    expect(order.slice(0, 2)).toEqual([old, p]); // forty-five minutes of waiting beat the subscriber's half hour
    expect(order.indexOf(a1)).toBeLessThan(order.indexOf(b));
    expect(new Set(order)).toEqual(new Set([a1, a2, a3, b, p, old]));
    const c1 = await job(many, 9), c2 = await job(many, 8), d = await job(one, 3);
    const next = async () => { const j = (await claimNextJob(pool))!; await pool.query(`UPDATE analysis_jobs SET status = 'running' WHERE id = $1`, [j.jobId]); return j.projectId; };
    expect([await next(), await next(), await next()]).toEqual([c1, d, c2]);
  });

  it('never gives one job to two workers', async () => {
    await pool.query(`DELETE FROM analysis_jobs`);
    const who = await user('twice');
    for (let i = 0; i < 6; i++) await job(who, i);
    const got = await Promise.all(Array.from({ length: 12 }, () => claimNextJob(pool)));
    const ids = got.filter(Boolean).map((j) => j!.jobId);
    expect(new Set(ids).size).toBe(ids.length);
    let rest = 0; while (await claimNextJob(pool)) rest++;
    expect(ids.length + rest).toBe(6);
  });

  it('a light line takes only the steps that wait for the AI, and a turn given away goes to somebody else', async () => {
    await pool.query(`DELETE FROM analysis_jobs`);
    const x = await user('x'), y = await user('y');
    await job(x, 9, 'render_batch'); const pick = await job(x, 5, 'analyze'), other = await job(y, 1, 'ingest');
    expect((await claimNextJob(pool, { types: ['analyze', 'write'] }))!.projectId).toBe(pick);
    expect((await claimNextJob(pool, { notOwner: x }))!.projectId).toBe(other);
    expect(await claimNextJob(pool, { notOwner: x })).toBeNull();
  });

  it('lets one job of another person through between two reels, and still finishes the batch', async () => {
    await pool.query(`DELETE FROM analysis_jobs`);
    const x = await user('long'), y = await user('short'), id = await job(x, 9, 'render_batch', '{"captions":false}');
    for (let i = 0; i < 3; i++) await pool.query(`INSERT INTO clip_candidates (project_id, start_time, end_time, title, transcript, rank) VALUES ($1, $2, $3, 'c', 'c', $4)`, [id, i * 6, i * 6 + 5.5, i + 1]);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'turn-')), film = path.join(dir, 'v.mp4'), log: string[] = [];
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=10:d=20', '-f', 'lavfi', '-i', 'sine=f=300:d=20', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', film]);
    const deps: any = { db: pool, queue: postgresQueue, maxSourceMinutes: 60, ffmpegPreset: 'ultrafast', renderMaxSide: 480,
      storage: { downloadToFile: async (_k: string, to: string) => { log.push('download'); await fs.copyFile(film, to); }, uploadFile: async (k: string) => { if (k.endsWith('.mp4')) { log.push('reel'); if (log.filter((l) => l === 'reel').length === 1) await job(y, 0, 'write'); } } },
      transcriber: { transcribe: async () => ({ language: 'en', segments: [] }) }, scorer: { scoreAndEnrich: async () => [] }, downloadRemote: async () => '' };
    expect(await processOneJob(deps)).toBe(true);
    expect(log).toEqual(['download', 'reel', 'reel', 'reel']); // the video came down once
    const rows = (await pool.query(`SELECT job_type, status, attempts, updated_at FROM analysis_jobs ORDER BY updated_at`)).rows;
    expect(rows.map((r) => r.job_type)).toEqual(['write', 'render_batch']); // the visitor's step was over before the batch
    expect(rows[0].attempts).toBe(1);
    expect(rows[1].status).toBe('completed');
    await fs.rm(dir, { recursive: true });
  }, 60_000);
});
