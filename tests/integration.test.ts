/**
 * End-to-end test against a real PostgreSQL database and real ffmpeg.
 * Runs only when TEST_DATABASE_URL points at a migrated, disposable database.
 * Speech-to-text and the LLM are replaced with deterministic fakes; storage is a local directory.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import pg from 'pg';
import { createReadStream } from 'node:fs';
import type { FastifyInstance } from 'fastify';

const DB_URL = process.env.TEST_DATABASE_URL;
const suite = DB_URL ? describe : describe.skip;

suite('integration: API + media pipeline', () => {
  let pool: pg.Pool;
  let app: FastifyInstance;
  let storageDir: string;
  const queued: { name: string; data: any }[] = [];
  const queue = { add: async (name: string, data: any) => { queued.push({ name, data }); } };
  const storage = {
    async uploadStream(key: string, body: Readable | Buffer) {
      const file = path.join(storageDir, key);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, body instanceof Buffer ? body : Readable.from(body));
    },
    async presignDownload(key: string) { return `https://storage.example/${key}?sig=test`; },
  };

  const ORIGIN = 'http://localhost:8080';

  async function login(email: string) {
    const res = await app.inject({ method: 'POST', url: '/api/auth/dev', payload: { email, name: email.split('@')[0] } });
    expect(res.statusCode).toBe(200);
    const cookie = res.cookies.find((c) => c.name === 'clipora_session')!;
    expect(cookie.httpOnly).toBe(true);
    return { cookie: `clipora_session=${cookie.value}` };
  }

  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: 'test', DATABASE_URL: DB_URL, DEV_AUTH: 'true', APP_ORIGIN: ORIGIN, ACCESS_PASSWORD: 'correct horse battery',
    });
    pool = new pg.Pool({ connectionString: DB_URL });
    await pool.query('TRUNCATE users, projects, sessions, audit_events, usage_ledger CASCADE');
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipora-store-'));

    const { getConfig } = await import('../packages/server-common/config');
    const { buildApp } = await import('../apps/api/app');
    app = await buildApp({
      config: getConfig(),
      db: pool,
      queue,
      storage,
      verifyGoogleIdToken: async () => { throw new Error('not used'); },
      validateMediaUrl: async (url) => {
        const { validateAndResolveMediaUrl } = await import('../packages/shared-types/urlValidator');
        return validateAndResolveMediaUrl(url, async () => [{ address: '142.250.74.46' }]);
      },
    });
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    if (storageDir) await fs.rm(storageDir, { recursive: true, force: true });
  });

  it('requires authentication', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/projects' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/me' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: 'clipora_session=' + 'a'.repeat(64) } })).statusCode).toBe(401);
  });

  it('signs the owner in with the access password, and rejects a wrong one', async () => {
    const wrong = await app.inject({ method: 'POST', url: '/api/auth/password', payload: { password: 'nope' } });
    expect(wrong.statusCode).toBe(401);
    const ok = await app.inject({ method: 'POST', url: '/api/auth/password', payload: { password: 'correct horse battery' } });
    expect(ok.statusCode).toBe(200);
    const cookie = ok.cookies.find((c) => c.name === 'clipora_session')!;
    const me = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: `clipora_session=${cookie.value}` } });
    expect(me.json().user.email).toBe('owner@clipora.local');
    const cfg = await app.inject({ method: 'GET', url: '/api/auth/config' });
    expect(cfg.json().passwordAuth).toBe(true);
  });

  it('lets only the owner manage YouTube cookies, stores them encrypted and never returns them', async () => {
    const owner = await login('owner@clipora.local');
    const other = await login('someone@example.com');
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: owner })).json().user.isOwner).toBe(true);
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: other })).json().user.isOwner).toBe(false);

    const cookies = '.youtube.com\tTRUE\t/\tTRUE\t1800000000\tLOGIN_INFO\tsecret-value-123\n';
    expect((await app.inject({ method: 'PUT', url: '/api/admin/youtube-cookies', headers: other, payload: { cookies } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/admin/youtube-cookies', headers: other })).statusCode).toBe(403);
    const bad = await app.inject({ method: 'PUT', url: '/api/admin/youtube-cookies', headers: owner, payload: { cookies: 'not a cookies file at all' } });
    expect(bad.json().error).toBe('COOKIES_INVALID');

    const saved = await app.inject({ method: 'PUT', url: '/api/admin/youtube-cookies', headers: owner, payload: { cookies } });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().configured).toBe(true);
    expect(saved.body).not.toContain('secret-value-123');
    const row = (await pool.query(`SELECT ciphertext FROM app_secrets WHERE name = 'youtube_cookies'`)).rows[0];
    expect(row.ciphertext).not.toContain('secret-value-123');

    const { loadSecret } = await import('../packages/server-common/secrets');
    const { getConfig } = await import('../packages/server-common/config');
    expect(await loadSecret(pool, getConfig().COOKIE_SECRET, 'youtube_cookies')).toContain('secret-value-123');

    const status = await app.inject({ method: 'GET', url: '/api/admin/youtube-cookies', headers: owner });
    expect(status.json().configured).toBe(true);
    expect(status.body).not.toContain('secret-value-123');
    await app.inject({ method: 'DELETE', url: '/api/admin/youtube-cookies', headers: owner });
    expect((await app.inject({ method: 'GET', url: '/api/admin/youtube-cookies', headers: owner })).json().configured).toBe(false);
  });

  it('blocks cross-origin state-changing requests (CSRF)', async () => {
    const alice = await login('alice@example.com');
    const res = await app.inject({
      method: 'POST', url: '/api/projects', headers: { ...alice, origin: 'https://evil.example' }, payload: { title: 'x' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('isolates projects between users (IDOR)', async () => {
    const alice = await login('alice@example.com');
    const mallory = await login('mallory@example.com');
    const created = await app.inject({ method: 'POST', url: '/api/projects', headers: { ...alice, origin: ORIGIN }, payload: { title: 'Alice podcast' } });
    expect(created.statusCode).toBe(201);
    const id = created.json().project.id;

    for (const [method, url, payload] of [
      ['GET', `/api/projects/${id}`, undefined],
      ['PATCH', `/api/projects/${id}`, { title: 'pwned' }],
      ['DELETE', `/api/projects/${id}`, undefined],
      ['POST', `/api/projects/${id}/process`, undefined],
      ['POST', `/api/projects/${id}/source/url`, { url: 'https://youtu.be/dQw4w9WgXcQ', rightsConfirmed: true }],
    ] as const) {
      const res = await app.inject({ method, url, headers: mallory, payload });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
    const list = await app.inject({ method: 'GET', url: '/api/projects', headers: mallory });
    expect(list.json().projects).toEqual([]);
  });

  it('requires a rights confirmation and a valid URL before accepting a source', async () => {
    const alice = await login('alice@example.com');
    const id = (await app.inject({ method: 'POST', url: '/api/projects', headers: alice, payload: { title: 'p' } })).json().project.id;
    const noRights = await app.inject({ method: 'POST', url: `/api/projects/${id}/source/url`, headers: alice, payload: { url: 'https://youtu.be/dQw4w9WgXcQ', rightsConfirmed: false } });
    expect(noRights.statusCode).toBe(400);
    const ssrf = await app.inject({ method: 'POST', url: `/api/projects/${id}/source/url`, headers: alice, payload: { url: 'https://169.254.169.254/latest/meta-data', rightsConfirmed: true } });
    expect(ssrf.json().error).toBe('UNSUPPORTED_PROVIDER');
    const noSource = await app.inject({ method: 'POST', url: `/api/projects/${id}/process`, headers: alice });
    expect(noSource.json().error).toBe('SOURCE_MISSING');
    const ok = await app.inject({ method: 'POST', url: `/api/projects/${id}/source/url`, headers: alice, payload: { url: 'https://youtu.be/dQw4w9WgXcQ', rightsConfirmed: true } });
    expect(ok.json().source.url).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });

  it('uploads, ingests, analyzes and renders a real video', async () => {
    const alice = await login('alice@example.com');
    const id = (await app.inject({
      method: 'POST', url: '/api/projects', headers: alice,
      payload: { title: 'Demo', settings: { minDuration: 5, maxDuration: 15, targetCount: 2, aspectRatio: '9:16', outputLanguage: 'ar', captionLanguage: 'en' } },
    })).json().project.id;

    // 30 s synthetic test video with an audio track.
    const videoPath = path.join(storageDir, 'input.mp4');
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=30', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=30',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', videoPath], { stdio: 'ignore' });

    const boundary = '----clipora';
    const fileBytes = await fs.readFile(videoPath);
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="rightsConfirmed"\r\n\r\ntrue\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="demo.mp4"\r\nContent-Type: video/mp4\r\n\r\n`),
      fileBytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const up = await app.inject({
      method: 'POST', url: `/api/projects/${id}/source/upload`, payload: body,
      headers: { ...alice, 'content-type': `multipart/form-data; boundary=${boundary}` },
    });
    expect(up.statusCode, up.body).toBe(200);
    expect(up.json().source.sizeBytes).toBe(fileBytes.length);

    const processRes = await app.inject({ method: 'POST', url: `/api/projects/${id}/process`, headers: { ...alice, 'idempotency-key': 'process-key-1' } });
    expect(processRes.statusCode).toBe(202);
    const again = await app.inject({ method: 'POST', url: `/api/projects/${id}/process`, headers: { ...alice, 'idempotency-key': 'process-key-1' } });
    expect(again.statusCode).toBe(409); // project is busy now

    // ---- run the worker pipeline in-process with fakes for STT + LLM
    const { runJob } = await import('../workers/media-worker/processors');
    const deps = {
      db: pool,
      queue,
      storage: {
        downloadToFile: (key: string, file: string) => fs.copyFile(path.join(storageDir, key), file),
        uploadFile: (key: string, file: string) => storage.uploadStream(key, createReadStream(file)),
      },
      transcriber: {
        transcribe: async () => ({
          language: 'ar',
          segments: Array.from({ length: 6 }, (_, i) => ({ start: i * 5, end: i * 5 + 5, text: `جملة رقم ${i}.` })),
        }),
      },
      scorer: {
        scoreAndEnrich: async (prompt: string) => {
          const { candidates } = JSON.parse(prompt);
          return candidates.filter((c: any) => c.start % 15 === 0).map((c: any, i: number) => ({
            startTime: c.start, endTime: c.end, score: 90 - i * 10, rationale: 'بداية قوية', transcript: c.text, title: `مقطع ${i + 1}`, description: 'وصف',
            breakdown: { hook: 95, completeness: 80, clarity: 85, standalone: 70 },
          }));
        },
      },
      captionTranslator: {
        translate: async (lines: string[], target: string) => {
          translations.push({ lines, target });
          return lines.map((l) => `EN: ${l}`);
        },
      },
      downloadRemote: async () => { throw new Error('not used'); },
      maxSourceMinutes: 60,
    };
    const translations: { lines: string[]; target: string }[] = [];

    const ingest = queued.find((q) => q.name === 'ingest' && q.data.projectId === id)!;
    await runJob(deps, ingest.data, { isFinal: false });
    const analyze = queued.find((q) => q.name === 'analyze' && q.data.projectId === id)!;
    expect(analyze).toBeTruthy();
    await runJob(deps, analyze.data, { isFinal: false });

    let detail = (await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: alice })).json();
    expect(detail.project.status).toBe('completed');
    expect(Number(detail.source.duration_seconds)).toBeCloseTo(30, 0);
    expect(detail.clips.length).toBe(2);
    expect(detail.clips[0].title).toBe('مقطع 1');
    expect(detail.clips[0].score_breakdown).toEqual({ hook: 95, completeness: 80, clarity: 85, standalone: 70 });
    expect(detail.jobs.every((j: any) => j.status === 'completed')).toBe(true);

    // ---- render the top clip
    const clipId = detail.clips[0].id;
    const renderRes = await app.inject({ method: 'POST', url: `/api/projects/${id}/clips/${clipId}/render`, headers: alice, payload: { aspectRatio: '9:16' } });
    expect(renderRes.statusCode).toBe(202);
    const render = queued.find((q) => q.name === 'render' && q.data.clipId === clipId)!;
    await runJob(deps, render.data, { isFinal: false });

    detail = (await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: alice })).json();
    expect(detail.clips[0].renders).toEqual([expect.objectContaining({ aspectRatio: '9:16', resolution: '1080x1920' })]);
    // Arabic speech, English captions requested: the clip's cues were sent for translation.
    expect(translations).toHaveLength(1);
    expect(translations[0].target).toBe('en');
    expect(translations[0].lines.join(' ')).toContain('جملة');

    const dl = await app.inject({ method: 'GET', url: `/api/projects/${id}/clips/${clipId}/download?aspectRatio=9:16`, headers: alice });
    expect(dl.statusCode).toBe(302);
    expect(dl.headers.location).toContain('/clips/');

    const asset = await pool.query('SELECT checksum_sha256 FROM rendered_assets WHERE clip_id = $1', [clipId]);
    expect(asset.rows[0].checksum_sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('marks the project failed with a clear code on a corrupt upload', async () => {
    const alice = await login('alice@example.com');
    const id = (await app.inject({ method: 'POST', url: '/api/projects', headers: alice, payload: { title: 'bad' } })).json().project.id;
    const boundary = 'b';
    const body = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="rightsConfirmed"\r\n\r\ntrue\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.mp4"\r\nContent-Type: video/mp4\r\n\r\nnot really a video\r\n--${boundary}--\r\n`
    );
    await app.inject({ method: 'POST', url: `/api/projects/${id}/source/upload`, payload: body, headers: { ...alice, 'content-type': `multipart/form-data; boundary=${boundary}` } });
    await app.inject({ method: 'POST', url: `/api/projects/${id}/process`, headers: alice });
    const { runJob } = await import('../workers/media-worker/processors');
    const ingest = queued.filter((q) => q.name === 'ingest' && q.data.projectId === id).at(-1)!;
    await runJob({
      db: pool, queue,
      storage: { downloadToFile: (k: string, f: string) => fs.copyFile(path.join(storageDir, k), f), uploadFile: async () => {} },
      transcriber: { transcribe: async () => ({ language: 'x', segments: [] }) },
      scorer: { scoreAndEnrich: async () => [] },
      downloadRemote: async () => '', maxSourceMinutes: 60,
    }, ingest.data, { isFinal: false });
    const detail = (await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: alice })).json();
    expect(detail.project.status).toBe('failed');
    expect(detail.jobs[0].error_code).toBe('INVALID_OR_CORRUPT_VIDEO');
  });
});
