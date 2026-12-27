/** What the walk through the whole site of 27 December 2026 found: each stays fixed. */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import pg from 'pg';
import { iconFor, planMontage, pushFilter, signEvents } from '../workers/media-worker/montage';
import { realPauses, spokenTimes } from '../workers/media-worker/speechCleanup';
import { probeMediaFile } from '../workers/media-worker/mediaPipeline';
import { GroqCaptionTranslator } from '../workers/media-worker/captionTranslator';
import { requeueStaleJobs } from '../workers/media-worker/pgWorker';
import { openStretch, putInParts, type PartStore } from '../packages/server-common/storage';
import { zipStream } from '../packages/server-common/zipStream';
import type { CaptionCue } from '../workers/media-worker/captions';

const cue = (start: number, end: number, text: string) => ({ start, end, text }) as CaptionCue;
const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'walk-'));

describe('montage signs', () => {
  it('draws nothing on sacred words, nor on the lines around them, whoever chose the word', () => {
    for (const text of ['لا إله إلا الله', 'لَا إِلَٰهَ إِلَّا اللَّهُ 100', 'صلى الله عليه وسلم فلوس', 'قال رسول الله فلوس', 'والله دفعت فلوس', 'say Allah money']) {
      expect(planMontage([cue(0, 3, text)], 6, [{ line: 0, words: text.split(' ')[0], icon: 'cross' }]).signs, text).toEqual([]);
    }
    const around = planMontage([cue(0, 2, 'ممنوع فلوس'), cue(3, 5, 'إلا الله'), cue(6, 8, 'وقت فلوس'), cue(9, 11, 'دفعت فلوس')], 12).signs;
    expect(around.map((s) => s.at >= 9)).toEqual([true]);
  });
  it('knows its words', () => {
    expect([iconFor('لا'), iconFor('para'), iconFor('ask'), iconFor('aşk')]).toEqual([null, null, null, 'love']);
    expect(planMontage([cue(0, 3, '今日は500円で買いました')], 6).signs).toEqual([]);
  });
  it('keeps long words inside the picture', () => {
    for (const [w, h] of [[1080, 1920], [1920, 1080], [1080, 1080]]) for (const at of [1, 4]) {
      const { events } = signEvents([{ at: 0, end: 1, icon: 'word', text: 'x' }, { at, end: at + 1, icon: 'money', text: 'مشروعك التجاري الإلكتروني' }].slice(at === 1 ? 1 : 0) as any, w, h);
      const [, x, , fs] = /SignWord.*\\pos\((\d+),(\d+)\)\\fs(\d+)/.exec(events.join('\n'))!.map(Number);
      const half = 26 * fs * 0.25;
      expect(x - half).toBeGreaterThan(0);
      expect(x + half).toBeLessThan(w);
    }
  });
  it('moves toward the middle of the picture, not toward a corner', async () => {
    const dir = await tmp(), out = path.join(dir, 'f.gray');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=black:s=360x640:r=10:d=2,drawbox=x=170:y=195:w=20:h=20:color=white:t=fill', '-vf',
      `null${pushFilter([{ from: 0.5, to: 2, soft: false }], 360, 640)}`, '-ss', '1', '-frames:v', '1', '-pix_fmt', 'gray', '-f', 'rawvideo', out]);
    const px = await fs.readFile(out);
    expect(px.length).toBe(360 * 640);
    let n = 0, sx = 0, sy = 0;
    px.forEach((v, i) => { if (v > 128) { n++; sx += i % 360; sy += Math.floor(i / 360); } });
    expect(n).toBeGreaterThan(420); // it did grow
    expect(Math.abs(sx / n - 180)).toBeLessThan(3);
    expect(Math.abs(sy / n - 205)).toBeLessThan(4);
  });
});

describe('quiet speech', () => {
  it('is not cut out as silence', () => {
    const spoken = spokenTimes([{ start: 10, end: 13, times: [10, 10.5, 10.6, 11] }, { start: 16, end: 17 }], 10, 20);
    expect(realPauses([{ from: 0.4, to: 1.2 }, { from: 2, to: 4 }, { from: 5.8, to: 7.2 }], spoken)).toEqual([{ from: 2, to: 4 }]);
  });
  it('proofreads long talks in several requests', async () => {
    const t = new GroqCaptionTranslator({ apiKey: 'k' }), sizes: number[] = [], real = globalThis.fetch;
    globalThis.fetch = (async (_u: unknown, init: any) => {
      const { lines } = JSON.parse(JSON.parse(init.body).messages.at(-1).content);
      sizes.push(lines.length);
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ lines }) } }], usage: { total_tokens: 100 } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as any;
    try { expect(await t.translate(Array.from({ length: 150 }, (_, i) => `line ${i}`), 'en')).toHaveLength(150); } finally { globalThis.fetch = real; }
    expect(sizes).toEqual([60, 60, 30]);
  });
});

describe('files that try to stop the server', () => {
  it('measures every picture inside a file, not only the first', async () => {
    const f = path.join(await tmp(), 'two.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=s=320x180:r=1:d=2', '-f', 'lavfi', '-i', 'color=s=6000x4000:r=1:d=1', '-map', '0:v', '-map', '1:v', '-c:v:0', 'libx264', '-c:v:1', 'mjpeg', f]);
    const p = await probeMediaFile(f);
    expect([p.width, p.height, p.dots]).toEqual([320, 180, 24_000_000]);
  });
  (process.env.TEST_DATABASE_URL ? it : it.skip)('gives up on a job that keeps crashing the server', async () => {
    const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    try {
      const u = (await pool.query(`INSERT INTO users (display_name, email) VALUES ('w', $1) RETURNING id`, [`walk-${Date.now()}@example.com`])).rows[0].id;
      const make = async (attempts: number) => {
        const p = (await pool.query(`INSERT INTO projects (owner_user_id, title, status) VALUES ($1, 'w', 'rendering') RETURNING id`, [u])).rows[0].id;
        await pool.query(`INSERT INTO analysis_jobs (project_id, job_type, status, attempts, idempotency_key, updated_at) VALUES ($1, 'ingest', 'running', $2, $3, NOW() - INTERVAL '50 minutes')`, [p, attempts, `walk-${p}`]);
        return p;
      };
      const [dead, alive] = [await make(3), await make(1)];
      await requeueStaleJobs(pool);
      const see = async (p: string) => (await pool.query(`SELECT j.status AS job, p.status AS project FROM analysis_jobs j JOIN projects p ON p.id = j.project_id WHERE p.id = $1`, [p])).rows[0];
      expect(await see(dead)).toEqual({ job: 'failed', project: 'failed' });
      expect((await see(alive)).job).toBe('queued');
      await pool.query(`DELETE FROM users WHERE id = $1`, [u]);
    } finally { await pool.end(); }
  });
  it('lets go of the stored files when a download is stopped', async () => {
    let closed = false;
    async function* big() { try { for (;;) yield Buffer.alloc(200_000); } finally { closed = true; } }
    const zip = zipStream((async function* () { yield { name: 'a.mp4', data: Readable.from(big()) }; })());
    await new Promise((r) => zip.once('readable', r));
    zip.on('error', () => {});
    zip.destroy();
    await new Promise((r) => setTimeout(r, 50));
    expect(closed).toBe(true);
  });
});

describe('a video stored in pieces', () => {
  const files = new Map<string, { b: Buffer; t: string }>();
  const store: PartStore = {
    put: async (k, b, t) => void files.set(k, { b, t }),
    get: async (k, range) => { const f = files.get(k)!, m = /bytes=(\d+)-(\d+)/.exec(range ?? ''); return { body: Readable.from([m ? f.b.subarray(Number(m[1]), Number(m[2]) + 1) : f.b]), contentType: f.t }; },
  };
  it('plays from any point', async () => {
    const all = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));
    await putInParts(store, 'v', all, 'video/mp4', 64);
    const read = async (range?: string) => { const r = (await openStretch('v', range, store))!; const c: Buffer[] = []; for await (const x of r.body) c.push(x); return { ...r, got: Buffer.concat(c) }; };
    for (const [range, a, b] of [[undefined, 0, 999], ['bytes=0-', 0, 999], ['bytes=60-70', 60, 70], ['bytes=128-191', 128, 191], ['bytes=-5', 995, 999], ['bytes=990-5000', 990, 999]] as const) {
      const r = await read(range);
      expect([r.start, r.end, r.size], String(range)).toEqual([a, b, 1000]);
      expect(r.got.equals(all.subarray(a, b + 1)), String(range)).toBe(true);
    }
    await expect(read('bytes=1000-')).rejects.toThrow(RangeError);
    await putInParts(store, 'small', Buffer.from('abc'), 'video/mp4', 64);
    expect(await openStretch('small', undefined, store)).toBeNull();
  });
});

describe('a job after the server restarts', () => {
  it('is picked up again after four quiet minutes, never while it still beats', async () => {
    const asked: string[] = [];
    await requeueStaleJobs({ query: async (sql: string) => { asked.push(sql); return { rows: [], rowCount: 0 }; } } as any);
    expect(asked.length).toBeGreaterThan(0);
    for (const sql of asked) expect(sql).toMatch(/updated_at < NOW\(\) - make_interval\(mins => 4\)/);
  });
});
