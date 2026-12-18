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

  const assistantCalls: { ctx: any; history: any; image: any }[] = [];

  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: 'test', DATABASE_URL: DB_URL, DEV_AUTH: 'true', APP_ORIGIN: ORIGIN, ACCESS_PASSWORD: 'correct horse battery',
    });
    pool = new pg.Pool({ connectionString: DB_URL });
    await pool.query('TRUNCATE users, projects, sessions, audit_events, usage_ledger, access_codes, support_reports CASCADE');
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipora-store-'));

    const { getConfig } = await import('../packages/server-common/config');
    const { buildApp } = await import('../apps/api/app');
    app = await buildApp({
      config: getConfig(),
      db: pool,
      queue,
      storage,
      verifyGoogleIdToken: async () => { throw new Error('not used'); },
      assistant: {
        ask: async (ctx, history, image) => {
          assistantCalls.push({ ctx, history, image });
          return { reply: 'جواب تجريبي', report: !!image, summary: image ? 'Upload button fails' : null };
        },
      },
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

  it('keeps the clipping campaign an owner-only tool: settings, Shorts links and the watermark', async () => {
    const owner = await login('owner@clipora.local');
    const other = await login('campaign-other@example.com');
    const campaign = { campaign: 'ali-alhamed', osoulyWatermark: true };

    // Anyone else's settings never carry the campaign, on create or on update.
    const theirs = (await app.inject({ method: 'POST', url: '/api/projects', headers: other, payload: { title: 'x', settings: campaign } })).json().project;
    expect(theirs.settings_json).toMatchObject({ campaign: 'none', osoulyWatermark: false });
    await app.inject({ method: 'PATCH', url: `/api/projects/${theirs.id}`, headers: other, payload: { settings: campaign } });
    expect((await pool.query('SELECT settings_json FROM projects WHERE id = $1', [theirs.id])).rows[0].settings_json.campaign).toBe('none');

    const mine = (await app.inject({ method: 'POST', url: '/api/projects', headers: owner, payload: { title: 'حملة', settings: campaign } })).json().project;
    expect(mine.settings_json).toMatchObject(campaign);
    const shorts = await app.inject({ method: 'POST', url: `/api/projects/${mine.id}/source/url`, headers: owner, payload: { url: 'https://www.youtube.com/shorts/abc123', rightsConfirmed: true } });
    expect(shorts.json().error).toBe('CAMPAIGN_SHORTS_NOT_ALLOWED');

    // The campaign page lists the owner's campaign projects by source video, and only for the owner.
    const ep = (await app.inject({ method: 'POST', url: '/api/projects', headers: owner,
      payload: { title: 'حلقة 1', settings: { ...campaign, minDuration: 30, maxDuration: 50, framing: 'fill' } } })).json().project;
    await pool.query(`INSERT INTO source_media (project_id, provider, provider_video_id, source_url, rights_confirmed) VALUES ($1, 'youtube', 'vW-hzzYDNTA', 'https://youtu.be/vW-hzzYDNTA', TRUE)`, [ep.id]);
    await pool.query(`INSERT INTO source_media (project_id, provider, provider_video_id, source_url, rights_confirmed) VALUES ($1, 'youtube', 'bxaCRsjbtw4', 'https://youtu.be/bxaCRsjbtw4', TRUE)`, [theirs.id]);
    expect((await app.inject({ method: 'GET', url: '/api/admin/campaign-projects', headers: other })).statusCode).toBe(403);
    const listed = (await app.inject({ method: 'GET', url: '/api/admin/campaign-projects', headers: owner })).json().projects;
    expect(listed.map((p: { video_id: string }) => p.video_id)).toEqual(['vW-hzzYDNTA']);

    // Watermark: owner only, PNG only, stored and shown back as a preview.
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAABAAAAAQBPJcTWAAAAF0lEQVR4nGP4y8BAEiJN9aiGUQ1DSgMAfsz9ATa/hGgAAAAASUVORK5CYII=';
    expect((await app.inject({ method: 'PUT', url: '/api/admin/campaign-watermark', headers: other, payload: { png } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PUT', url: '/api/admin/campaign-watermark', headers: owner, payload: { png: 'data:image/png;base64,' + Buffer.from('<svg onload=alert(1)>'.repeat(4)).toString('base64') } })).json().error).toBe('WATERMARK_INVALID');
    const saved = await app.inject({ method: 'PUT', url: '/api/admin/campaign-watermark', headers: owner, payload: { png } });
    expect(saved.json()).toMatchObject({ configured: true, preview: png });
    expect((await app.inject({ method: 'GET', url: '/api/admin/campaign-watermark', headers: owner })).json().preview).toBe(png);
    await app.inject({ method: 'DELETE', url: '/api/admin/campaign-watermark', headers: owner });
    expect((await app.inject({ method: 'GET', url: '/api/admin/campaign-watermark', headers: owner })).json().configured).toBe(false);
  });

  it('lets the owner issue, limit and revoke access codes that work as accounts', async () => {
    const owner = await login('owner@clipora.local');
    const other = await login('mallory2@example.com');
    expect((await app.inject({ method: 'POST', url: '/api/admin/codes', headers: other, payload: { label: 'x' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/admin/codes', headers: other })).statusCode).toBe(403);

    const created = await app.inject({ method: 'POST', url: '/api/admin/codes', headers: owner, payload: { label: 'Ahmad' } });
    expect(created.statusCode).toBe(201);
    const { id, code } = created.json();
    expect(code).toMatch(/^CLP-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const stored = (await pool.query('SELECT code_hash, code_ciphertext FROM access_codes WHERE id = $1', [id])).rows[0];
    expect(stored.code_hash).not.toContain(code);
    expect(stored.code_ciphertext).not.toContain(code.slice(4));

    // Lower case and spaces are accepted; a wrong code is not.
    expect((await app.inject({ method: 'POST', url: '/api/auth/code', payload: { code: 'CLP-AAAA-BBBB-CCCC' } })).statusCode).toBe(401);
    const ok = await app.inject({ method: 'POST', url: '/api/auth/code', payload: { code: ` ${code.toLowerCase().replace(/-/g, ' ')} ` } });
    expect(ok.statusCode).toBe(200);
    const ahmad = { cookie: `clipora_session=${ok.cookies.find((c) => c.name === 'clipora_session')!.value}` };
    const me = (await app.inject({ method: 'GET', url: '/api/me', headers: ahmad })).json().user;
    expect(me.displayName).toBe('Ahmad');
    expect(me.isOwner).toBe(false);
    expect((await app.inject({ method: 'POST', url: '/api/projects', headers: ahmad, payload: { title: 'mine' } })).statusCode).toBe(201);

    const list = (await app.inject({ method: 'GET', url: '/api/admin/codes', headers: owner })).json().codes;
    expect(list.find((c: any) => c.id === id)).toMatchObject({ label: 'Ahmad', code, status: 'active', projectCount: 1 });

    // Revoking ends the session at once and blocks new sign-ins; restoring lets them back in.
    await app.inject({ method: 'PATCH', url: `/api/admin/codes/${id}`, headers: owner, payload: { revoked: true } });
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: ahmad })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/auth/code', payload: { code } })).statusCode).toBe(401);
    await app.inject({ method: 'PATCH', url: `/api/admin/codes/${id}`, headers: owner, payload: { revoked: false } });
    expect((await app.inject({ method: 'POST', url: '/api/auth/code', payload: { code } })).statusCode).toBe(200);

    // An expired code stops working, including existing sessions.
    const relog = await app.inject({ method: 'POST', url: '/api/auth/code', payload: { code } });
    const session2 = { cookie: `clipora_session=${relog.cookies.find((c) => c.name === 'clipora_session')!.value}` };
    await pool.query(`UPDATE access_codes SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [id]);
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: session2 })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/auth/code', payload: { code } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/admin/codes', headers: owner })).json().codes.find((c: any) => c.id === id).status).toBe('expired');

    const past = await app.inject({ method: 'POST', url: '/api/admin/codes', headers: owner, payload: { label: 'old', expiresAt: '2020-01-01T00:00:00Z' } });
    expect(past.json().error).toBe('EXPIRY_IN_PAST');
    const future = await app.inject({ method: 'POST', url: '/api/admin/codes', headers: owner, payload: { label: 'month', expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString() } });
    expect(future.statusCode).toBe(201);
  });

  it('answers with the AI assistant (with project context and screenshot) and lets users report problems to the owner only', async () => {
    const user = await login('helper-user@example.com');
    const owner = await login('owner@clipora.local');
    await app.inject({ method: 'POST', url: '/api/projects', headers: user, payload: { title: 'مشروعي' } });
    const png = 'data:image/png;base64,' + Buffer.from('fakepng').toString('base64');

    expect((await app.inject({ method: 'POST', url: '/api/assistant', payload: { messages: [{ role: 'user', content: 'hi' }] } })).statusCode).toBe(401);
    const bad = await app.inject({ method: 'POST', url: '/api/assistant', headers: user, payload: { messages: [{ role: 'user', content: 'x' }], image: 'data:text/html;base64,PHNjcmlwdD4=' } });
    expect(bad.statusCode).toBe(400);

    const res = await app.inject({
      method: 'POST', url: '/api/assistant', headers: user,
      payload: { messages: [{ role: 'user', content: 'ليش وقف الفيديو؟' }], image: png, page: '#/p/x', locale: 'ar' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ reply: 'جواب تجريبي', report: true, summary: 'Upload button fails' });
    const call = assistantCalls[assistantCalls.length - 1];
    expect(call.image).toBe(png);
    expect(call.ctx.projects.map((p: { title: string }) => p.title)).toContain('مشروعي');
    expect(call.ctx.locale).toBe('ar');

    const report = await app.inject({ method: 'POST', url: '/api/support/reports', headers: user, payload: { message: 'زر الرفع لا يعمل', summary: 'Upload button fails', image: png, page: '#/p/x' } });
    expect(report.statusCode).toBe(201);
    const id = report.json().id;

    expect((await app.inject({ method: 'GET', url: '/api/admin/reports', headers: user })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/api/admin/reports/${id}/screenshot`, headers: user })).statusCode).toBe(403);
    const list = (await app.inject({ method: 'GET', url: '/api/admin/reports', headers: owner })).json().reports;
    const mine = list.find((r: { id: string }) => r.id === id);
    expect(mine).toMatchObject({ message: 'زر الرفع لا يعمل', ai_summary: 'Upload button fails', status: 'open', has_screenshot: true, email: 'helper-user@example.com' });
    const shot = await app.inject({ method: 'GET', url: `/api/admin/reports/${id}/screenshot`, headers: owner });
    expect(shot.statusCode).toBe(200);
    expect(shot.headers['content-type']).toContain('image/png');
    expect(shot.rawPayload.toString()).toBe('fakepng');

    expect((await app.inject({ method: 'PATCH', url: `/api/admin/reports/${id}`, headers: owner, payload: { resolved: true } })).statusCode).toBe(200);
    const after = (await app.inject({ method: 'GET', url: '/api/admin/reports', headers: owner })).json().reports.find((r: { id: string }) => r.id === id);
    expect(after.status).toBe('resolved');
    const overview = (await app.inject({ method: 'GET', url: '/api/admin/overview', headers: owner })).json();
    expect(overview.projects).toBeGreaterThan(0);
    expect(overview.open_reports).toBe(0);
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
          const { lines } = JSON.parse(prompt);
          return lines.filter((l: any) => l[0] % 15 === 0).map((l: any, i: number) => ({
            startTime: l[0], endTime: l[1], score: 90 - i * 10, rationale: 'بداية قوية', transcript: l[2], title: `مقطع ${i + 1}`, description: 'وصف', hook: `هوك قوي ${i + 1}`,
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
    // Analysis hands straight over to the batch export of every reel.
    expect(detail.project.status).toBe('rendering');
    expect(Number(detail.source.duration_seconds)).toBeCloseTo(30, 0);
    expect(detail.clips.length).toBe(2);
    expect(detail.clips[0].title).toBe('مقطع 1');
    expect(detail.clips[0].hook_text).toBe('هوك قوي 1');
    expect(detail.clips[0].score_breakdown).toEqual({ hook: 95, completeness: 80, clarity: 85, standalone: 70 });

    const batch = queued.find((q) => q.name === 'render_batch' && q.data.projectId === id)!;
    expect(batch.data.aspectRatio).toBe('9:16');
    await runJob({ ...deps, renderMaxSide: 1280 }, batch.data, { isFinal: false });

    detail = (await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: alice })).json();
    expect(detail.project.status).toBe('completed');
    expect(detail.jobs.every((j: any) => j.status === 'completed')).toBe(true);
    for (const c of detail.clips) expect(c.renders).toEqual([expect.objectContaining({ aspectRatio: '9:16', resolution: '720x1280' })]);
    // Arabic speech, English captions requested: each reel's cues were sent for translation.
    expect(translations).toHaveLength(2);
    expect(translations[0].target).toBe('en');
    expect(translations[0].lines.join(' ')).toContain('جملة');

    // ---- re-export the top clip in another size
    const clipId = detail.clips[0].id;
    const renderRes = await app.inject({ method: 'POST', url: `/api/projects/${id}/clips/${clipId}/render`, headers: alice, payload: { aspectRatio: '1:1' } });
    expect(renderRes.statusCode).toBe(202);
    const render = queued.find((q) => q.name === 'render' && q.data.clipId === clipId)!;
    await runJob(deps, render.data, { isFinal: false });
    detail = (await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: alice })).json();
    expect(detail.clips[0].renders.map((r: any) => r.aspectRatio).sort()).toEqual(['1:1', '9:16']);

    const preview = await app.inject({ method: 'GET', url: `/api/projects/${id}/clips/${clipId}/download?aspectRatio=9:16&inline=1`, headers: alice });
    expect(preview.statusCode).toBe(302);

    const dl = await app.inject({ method: 'GET', url: `/api/projects/${id}/clips/${clipId}/download?aspectRatio=9:16`, headers: alice });
    expect(dl.statusCode).toBe(302);
    expect(dl.headers.location).toContain('/clips/');

    const asset = await pool.query('SELECT checksum_sha256 FROM rendered_assets WHERE clip_id = $1', [clipId]);
    expect(asset.rows[0].checksum_sha256).toMatch(/^[a-f0-9]{64}$/);

    // ---- "new reels" later: the reels already made stay, and only moments not used before are picked.
    const before = detail.clips.map((c: any) => [c.id, Number(c.start_time), Number(c.end_time)]);
    const moreRes = await app.inject({ method: 'POST', url: `/api/projects/${id}/more`, headers: { ...alice, 'idempotency-key': 'more-key-0001' }, payload: { count: 2 } });
    expect(moreRes.statusCode, moreRes.body).toBe(202);
    const more = queued.find((q) => q.name === 'analyze' && q.data.mode === 'more' && q.data.projectId === id)!;
    const everyLine = {
      scoreAndEnrich: async (prompt: string) => JSON.parse(prompt).lines.map((l: any, i: number) => ({
        startTime: l[0], endTime: l[1] + 5, score: 80, rationale: 'r', transcript: l[2], title: `جديد ${i + 1}`, description: 'd', hook: 'هوك',
        breakdown: { hook: 90 - i, completeness: 80, clarity: 80, standalone: 80 },
      })),
    };
    await runJob({ ...deps, scorer: everyLine }, more.data, { isFinal: false });
    detail = (await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: alice })).json();
    expect(detail.clips).toHaveLength(4);
    for (const [oldId] of before) expect(detail.clips.some((c: any) => c.id === oldId)).toBe(true);
    const fresh = detail.clips.filter((c: any) => !before.some(([oldId]: any) => oldId === c.id));
    expect(fresh.map((c: any) => c.rank).sort()).toEqual([3, 4]);
    for (const c of fresh) for (const [, s, e] of before) expect(Math.max(s, Number(c.start_time)) < Math.min(e, Number(c.end_time)) - 1).toBe(false);
    // Its export renders only the new reels.
    const moreBatch = queued.find((q) => q.name === 'render_batch' && q.data.projectId === id && q !== batch)!;
    await runJob({ ...deps, renderMaxSide: 1280 }, moreBatch.data, { isFinal: false });
    detail = (await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: alice })).json();
    expect(detail.project.status).toBe('completed');
    expect(detail.clips.every((c: any) => c.renders.some((r: any) => r.aspectRatio === '9:16'))).toBe(true);

    // Nothing new left: the reels stay and the run says so instead of failing.
    await app.inject({ method: 'POST', url: `/api/projects/${id}/more`, headers: { ...alice, 'idempotency-key': 'more-key-0002' }, payload: { count: 2 } });
    const none = queued.filter((q) => q.name === 'analyze' && q.data.mode === 'more' && q.data.projectId === id).at(-1)!;
    await runJob({ ...deps, scorer: { scoreAndEnrich: async () => [] } }, none.data, { isFinal: false });
    detail = (await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: alice })).json();
    expect(detail.project.status).toBe('completed');
    expect(detail.clips).toHaveLength(4);
    expect(detail.jobs[0]).toMatchObject({ status: 'completed', error_code: 'NO_NEW_CLIPS' });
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
