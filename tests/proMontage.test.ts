/** The subscribers' montage, and whose turn it is when several people wait. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { type CaptionCue } from '../workers/media-worker/captions';
import { planPro, proAss, PRO_COLOUR, PRO_VOICE, shotFilter, type BeatPick } from '../workers/media-worker/proMontage';
import { textWidth } from '../workers/media-worker/textWidth';
import { probeMediaFile, renderClipMp4 } from '../workers/media-worker/mediaPipeline';
import { hasProMontage } from '../packages/server-common/plans';
import { claimNextJob, postgresQueue, processOneJob } from '../workers/media-worker/pgWorker';

const cue = (start: number, end: number, text: string) => ({ start, end, text }) as CaptionCue;
const cues = [cue(0, 2, 'أكبر غلطة عملتها'), cue(3, 5, 'دفعت 500 دولار'), cue(6, 7, 'وبعدين فهمت'), cue(8, 10, 'قال رسول الله 40'), cue(10.5, 12, 'كملت شغلي'), cue(13, 15, 'مش الكاميرا بس الفكرة'), cue(18, 20, 'بدك إضاءة وصوت'), cue(20, 22, 'وكلام واضح'), cue(25, 27, 'شو السر؟'), cue(27, 29, 'ابدأ اليوم')];
const picks: BeatPick[] = [{ kind: 'number', line: 1, items: ['500', 'دولار'] }, { kind: 'versus', line: 5, items: ['الكاميرا', 'الفكرة'] }, { kind: 'list', line: 6, items: ['إضاءة', 'وصوت', 'وكلام واضح'] }];
const plan = () => planPro(cues, 30, picks);
const drawn = (ass: string) => ass.split('\n').filter((l) => l.startsWith('Dialogue')).map((l) => ({ from: l.split(',')[1], to: l.split(',')[2], text: l.split(',').slice(9).join(',').replace(/\{[^}]*\}|\u200f/g, '') }));

describe('professional montage', () => {
  it('comes with subscriptions and codes, not with the free ways in', () => {
    expect((['guest', 'free', 'trial', 'starter', 'pro', 'max', 'full', 'owner'] as const).filter(hasProMontage)).toEqual(['starter', 'pro', 'max', 'full', 'owner']);
  });
  it('makes scenes from what was said, with the speaker between them, and never on sacred text', () => {
    const p = plan();
    expect(p.scenes.map((s) => s.kind)).toEqual(expect.arrayContaining(['number', 'versus', 'list']));
    p.scenes.slice(1).forEach((s, i) => expect(s.from - p.scenes[i].to).toBeGreaterThan(0.29));
    for (const s of p.scenes) { expect(s.from < 10 && s.to > 8.2, s.kind).toBe(false); expect(s.to).toBeLessThanOrEqual(30); }
const over = proAss(p, 1080, 1920, { captions: true }).split('\n').filter((l) => /^Dialogue: \d+,0:00:0[89]/.test(l));
    expect(over.length).toBeGreaterThan(0); // the words themselves are written, and nothing is coloured or drawn over them
    for (const l of over) { expect(l).not.toContain('&H2A1FE7&'); expect(l).not.toContain('\\p1'); }
  });
  it('refuses words that were not said, a list out of order, and a number that is not one', () => {
    const kinds = (list: BeatPick[]) => planPro([cue(2, 4, 'بدك إضاءة وصوت'), cue(4, 6, 'وكلام واضح')], 20, list).scenes.map((s) => s.kind);
    expect(kinds([{ kind: 'list', line: 0, items: ['إضاءة', 'مليون'] }])).not.toContain('list');
    expect(kinds([{ kind: 'list', line: 0, items: ['وصوت', 'إضاءة'] }])).not.toContain('list');
    expect(kinds([{ kind: 'number', line: 0, items: ['إضاءة'] }])).not.toContain('number');
    expect(kinds([{ kind: 'list', line: 0, items: ['إضاءة', 'وصوت'] }])).toContain('list');
  });
  it('reads scenes from plain words when the AI does not answer', () => {
    const kinds = planPro(cues, 30).scenes.map((s) => s.kind);
    expect(kinds).toEqual(expect.arrayContaining(['number', 'versus']));
  });
  it('covers the whole reel with shots, none too long, and changes the size at each cut', () => {
    const { shots } = plan();
    expect(shots[0].from).toBe(0);
    expect(shots[shots.length - 1].to).toBeCloseTo(30, 1);
    shots.slice(1).forEach((s, i) => { expect(s.from).toBeCloseTo(shots[i].to, 3); expect(s.zoom !== shots[i].zoom || s.aside !== shots[i].aside).toBe(true); });
    for (const s of shots) if (!s.aside) expect(s.to - s.from).toBeLessThanOrEqual(5.01);
  });
  it('counts to the number and lands on it', () => {
    const texts = drawn(proAss(plan(), 1080, 1920, { captions: false })).map((e) => e.text), at = texts.indexOf('500');
    expect(at).toBeGreaterThan(3);
    const counting = texts.slice(0, at).filter((t) => /^\d+$/.test(t)).map(Number);
    expect(counting).toEqual([...counting].sort((a, b) => a - b));
  });
  it('shows every word once at a time: no caption under a line that is written large', () => {
    const p = planPro([cue(0, 2, 'أكبر غلطة عملتها'), cue(2, 4, 'إني استنيت كتير')], 8, [{ kind: 'punch', line: 0, items: ['أكبر غلطة'] }]);
    expect(p.scenes[0].kind).toBe('punch');
    expect(drawn(proAss(p, 1080, 1920, { captions: true })).filter((e) => e.text === 'غلطة').length).toBe(1);
  });
  it('knows how wide joined Arabic comes out', () => {
    expect(textWidth('لألف مشاهدة', 1732)).toBeCloseTo(7223, -2);
    expect(textWidth('500 دولار', 1732)).toBeCloseTo(4783, -2);
  });
  it('cannot be used to write drawing commands into the picture', () => {
    const p = planPro([cue(0, 2, '{\\p1}x\nDialogue: 0,0 كلمة')], 5);
    const lines = proAss(p, 1080, 1920, { captions: true }).split('\n').filter((l) => l.startsWith('Dialogue'));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) { expect(l).toMatch(/^Dialogue: \d+,\d:\d\d/); expect(l).not.toContain('{\\p1}x'); }
  });
  it('renders: same length, 30 pictures a second from a 60 one, and a quiet voice made louder', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pro-')), input = path.join(dir, 'in.mp4'), out = path.join(dir, 'out.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=60:d=8', '-f', 'lavfi', '-i', 'sine=f=300:d=8', '-af', 'volume=0.1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', input]);
    const p = planPro(cues.slice(0, 2), 8, picks);
    expect(p.scenes.some((s) => s.layout === 'split')).toBe(true);
    await renderClipMp4({ workDir: dir, inputPath: input, outputPath: out, startSeconds: 0, endSeconds: 8, aspectRatio: '9:16', maxSide: 640, preset: 'ultrafast', colour: PRO_COLOUR, sound: PRO_VOICE, pushes: (w, h) => shotFilter(p, w, h), captions: (w, h) => proAss(p, w, h, { captions: true }) });
    const made = await probeMediaFile(out);
    expect(Math.abs(made.durationSeconds - 8)).toBeLessThan(0.15);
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
