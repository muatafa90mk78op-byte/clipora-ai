import crypto from 'node:crypto';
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
    async openStream(key: string) { return createReadStream(path.join(storageDir, key)); },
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
  const ownerPings: string[] = [];
  const captionWrites: { hook: string; body: string }[] = [];
  const analyzedUrls: string[] = [];

  /** Signs in through the Google route (with its one-time nonce cookie). */
  async function googleLogin(who: string) {
    const cfg = await app.inject({ method: 'GET', url: '/api/auth/config' });
    const nonce = cfg.cookies.find((c) => c.name === 'clipora_g_nonce')!;
    const res = await app.inject({ method: 'POST', url: '/api/auth/google', headers: { origin: ORIGIN, cookie: `clipora_g_nonce=${nonce.value}` }, payload: { credential: `google-${who}-token-xxxxxxxx` } });
    expect(res.statusCode).toBe(200);
    return { cookie: `clipora_session=${res.cookies.find((c) => c.name === 'clipora_session')!.value}` };
  }

  beforeAll(async () => {
    Object.assign(process.env, {
      NODE_ENV: 'test', DATABASE_URL: DB_URL, DEV_AUTH: 'true', APP_ORIGIN: ORIGIN, ACCESS_PASSWORD: 'correct horse battery', DORMANT_FEATURES: 'true', PLATFORM_LINKS: 'true',
      TIKTOK_CLIENT_KEY: 'tt-key', TIKTOK_CLIENT_SECRET: 'tt-secret',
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
      notifyOwner: async (text: string) => { ownerPings.push(text); },
      verifyGoogleIdToken: async (credential: string) => {
        if (!credential.startsWith('google-')) throw new Error('bad token');
        const who = credential.slice(7, 40);
        return { sub: `sub-${who}`, email: `${who}@gmail.com`, emailVerified: true, name: who };
      },
      campaignAnalyzer: {
        discover: async ({ terms }) => {
          const { basicDiscovery, mergeDiscovery } = await import('../packages/shared-types/campaignDiscovery');
          // The "assistant" invents a hashtag that is not in the terms: it must be dropped.
          return { ai: true, discovery: mergeDiscovery(terms, basicDiscovery(terms), {
            firstLine: 'تابع الحساب الرسمي', mainTag: '@ali_official', hashtags: ['#علي_الحامد', '#مخترع'], forbiddenWords: ['السياسة'],
            notes: ['انشر ريلز من قناة علي فقط'], blockShorts: true } ) };
        },
        listVideos: async (url: string) => {
          analyzedUrls.push(url);
          if (url.includes('@alihamed')) return [
            { url: 'https://www.youtube.com/watch?v=AAAAAAAAAAA', id: 'AAAAAAAAAAA', title: 'حلقة طويلة', duration: 3600, from: url },
            { url: 'https://www.youtube.com/watch?v=BBBBBBBBBBB', id: 'BBBBBBBBBBB', title: 'شورت', duration: 40, from: url },
          ];
          if (url.includes('broken')) throw new Error('yt-dlp failed');
          return [];
        },
      },
      captionWriter: { write: async () => { const next = captionWrites.shift(); if (!next) throw new Error('none'); return next; } },
      socialFetch: (async (input: any) => {
        const url = String(input);
        const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
        if (/oauth\/token/.test(url)) return json({ access_token: 'tt-access-token', refresh_token: 'r', open_id: 'open-1', expires_in: 86400 });
        if (/user\/info/.test(url)) return json({ data: { user: { display_name: 'Alice TT' } } });
        return new Response('{}', { status: 404 });
      }) as any,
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

  it('holds the limits against many requests at the same instant, uploads and reports', async () => {
    const h = { ...(await googleLogin('racer')), origin: ORIGIN };
    const me = (await pool.query(`SELECT id FROM users WHERE email LIKE 'racer%'`)).rows[0].id;
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) {
      const id = (await app.inject({ method: 'POST', url: '/api/projects', headers: h, payload: { title: `r${i}` } })).json().project.id;
      await app.inject({ method: 'POST', url: `/api/projects/${id}/source/url`, headers: h, payload: { url: 'https://youtu.be/AAAAAAAAAAA', rightsConfirmed: true } });
      ids.push(id);
    }
    const codes = (await Promise.all(ids.map((id) => app.inject({ method: 'POST', url: `/api/projects/${id}/process`, headers: h })))).map((r) => r.statusCode);
    expect(codes.filter((c) => c === 202)).toHaveLength(2); // two at once, however fast they arrive
    expect(codes.filter((c) => c === 429)).toHaveLength(4);
    await pool.query(`UPDATE analysis_jobs SET status = 'failed' WHERE project_id = ANY($1::uuid[])`, [ids]);

    await pool.query(`INSERT INTO audit_events (actor_id, action, resource_type, redacted_metadata) SELECT $1, 'RIGHTS_CONFIRMED', 'project', '{"provider":"upload"}'::jsonb FROM generate_series(1, 9)`, [me]);
    const idle = ids[codes.indexOf(429)]; // whichever project was turned away: the others count as busy
    const up = await app.inject({ method: 'POST', url: `/api/projects/${idle}/source/upload`, headers: { ...h, 'content-type': 'multipart/form-data; boundary=x' }, payload: '--x--\r\n' });
    expect([up.statusCode, up.json().error]).toEqual([429, 'UPLOADS_LIMIT']);

    await pool.query(`INSERT INTO support_reports (user_id, message) SELECT $1, 'm' FROM generate_series(1, 10)`, [me]);
    const rep = await app.inject({ method: 'POST', url: '/api/support/reports', headers: h, payload: { message: 'x' } });
    expect([rep.statusCode, rep.json().error]).toEqual([429, 'REPORTS_LIMIT']);
    await pool.query(`DELETE FROM users WHERE id = $1`, [me]).catch(() => pool.query(`UPDATE projects SET deleted_at = NOW() WHERE owner_user_id = $1`, [me]));
    await pool.query(`DELETE FROM support_reports WHERE message IN ('m', 'x')`);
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

  it('saves campaigns per user, checks sources against them and builds per-platform captions', async () => {
    const owner = await login('owner@clipora.local');
    const other = await login('campaign-other@example.com');

    const payload = {
      name: 'حملة تجريبية',
      allowedSources: [{ url: 'https://youtu.be/vW-hzzYDNTA', label: 'حلقة 1' }, { url: 'https://www.youtube.com/@alialhamed.97', label: 'القناة' }],
      rulesText: 'ممنوع ذكر السياسة',
      forbiddenWords: 'سياسة، انتخابات',
      blockShorts: true, minDuration: 30, maxDuration: 50,
      captionFirstLine: 'تابع الحساب الرسمي ل {tag}',
      hashtags: '#حملة #ريلز',
      accountTags: { instagram: '@official.ig', tiktok: 'official.tt' },
    };
    const created = await app.inject({ method: 'POST', url: '/api/campaigns', headers: owner, payload });
    expect(created.statusCode, created.body).toBe(201);
    const campaign = created.json().campaign;
    expect(campaign).toMatchObject({ name: 'حملة تجريبية', forbidden_words: ['سياسة', 'انتخابات'], block_shorts: true });
    expect(campaign.owner_user_id).toBeUndefined();

    // Someone else cannot see, change, delete or use it.
    expect((await app.inject({ method: 'GET', url: '/api/campaigns', headers: other })).json().campaigns).toEqual([]);
    expect((await app.inject({ method: 'GET', url: `/api/campaigns/${campaign.id}`, headers: other })).statusCode).toBe(404);
    expect((await app.inject({ method: 'PATCH', url: `/api/campaigns/${campaign.id}`, headers: other, payload: { name: 'x' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/campaigns/${campaign.id}`, headers: other })).statusCode).toBe(404);
    const styled = await app.inject({ method: 'POST', url: '/api/projects', headers: other, payload: { title: 'x', settings: { captionFont: 'ruqaa', captionColor: 'black' } } });
    expect(styled.json().project.settings_json ?? styled.json().project.settings).toMatchObject({ captionFont: 'ruqaa', captionColor: 'black' });
    const badFont = await app.inject({ method: 'POST', url: '/api/projects', headers: other, payload: { title: 'x', settings: { captionFont: 'comic' } } });
    expect(badFont.statusCode).toBe(400);
    const stolen = await app.inject({ method: 'POST', url: '/api/projects', headers: other, payload: { title: 'x', settings: { campaign: campaign.id } } });
    expect(stolen.json().error).toBe('CAMPAIGN_NOT_FOUND');
    // Old settings (the former built-in campaign and its watermark) are ignored, not errors.
    const legacy = (await app.inject({ method: 'POST', url: '/api/projects', headers: other, payload: { title: 'x', settings: { campaign: 'ali-alhamed', osoulyWatermark: true } } })).json().project;
    expect(legacy.settings_json.campaign).toBe('none');
    expect(legacy.settings_json.osoulyWatermark).toBeUndefined();

    // Source check before importing.
    const check = (url: string) => app.inject({ method: 'POST', url: `/api/campaigns/${campaign.id}/check-source`, headers: owner, payload: { url } }).then((r) => r.json());
    expect(await check('https://www.youtube.com/watch?v=vW-hzzYDNTA')).toMatchObject({ status: 'allowed', matched: 'حلقة 1' });
    expect(await check('https://youtu.be/zzzzzzzzzzz')).toMatchObject({ status: 'unknown' });
    expect(await check('https://www.youtube.com/@someone')).toMatchObject({ status: 'not_allowed' });
    expect(await check('https://www.youtube.com/shorts/abc123')).toMatchObject({ shorts: true, shortsBlocked: true });

    const project = (await app.inject({ method: 'POST', url: '/api/projects', headers: owner, payload: { title: 'حلقة', settings: { campaign: campaign.id } } })).json().project;
    expect(project.settings_json.campaign).toBe(campaign.id);
    const shorts = await app.inject({ method: 'POST', url: `/api/projects/${project.id}/source/url`, headers: owner, payload: { url: 'https://www.youtube.com/shorts/abc123', rightsConfirmed: true } });
    expect(shorts.json().error).toBe('CAMPAIGN_SHORTS_NOT_ALLOWED');
    const src = await app.inject({ method: 'POST', url: `/api/projects/${project.id}/source/url`, headers: owner, payload: { url: 'https://youtu.be/vW-hzzYDNTA', rightsConfirmed: true } });
    expect(src.json().campaignCheck).toMatchObject({ status: 'allowed', matched: 'حلقة 1' });

    // Captions are built from the template for each platform.
    await pool.query(
      `INSERT INTO clip_candidates (project_id, start_time, end_time, title, hook_text, score, rank)
       VALUES ($1, 0, 40, 'لحظة قوية', 'هوك', 90, 1)`,
      [project.id]
    );
    const detail = (await app.inject({ method: 'GET', url: `/api/projects/${project.id}`, headers: owner })).json();
    expect(detail.campaign).toMatchObject({ id: campaign.id, name: 'حملة تجريبية' });
    const caps = detail.clips[0].captions;
    expect(caps.instagram.split('\n')[0]).toBe('تابع الحساب الرسمي ل @official.ig');
    expect(caps.tiktok).toContain('@official.tt');
    // Order: first line + tag, hook, explanation, call to action, then the required hashtags exactly as written.
    expect(caps.instagram).toContain('هوك');
    expect(caps.instagram.endsWith('#حملة #ريلز')).toBe(true);
    expect(caps.x.endsWith('#حملة #ريلز')).toBe(true);
    expect(detail.clips[0].hashtags).toBe('#حملة #ريلز');
    expect(detail.clips[0].caption_issues.instagram).toMatchObject({ forbidden: [], missingFirstLine: false, missingHashtags: false });
    const clipId = detail.clips[0].id;

    // Edit: saved per platform, checked against the forbidden words; empty text goes back to the generated one.
    const edit = await app.inject({ method: 'PUT', url: `/api/projects/${project.id}/clips/${clipId}/caption`, headers: owner,
      payload: { platform: 'tiktok', text: 'تابع الحساب الرسمي ل @official.tt\n\nكلام عن السياسة\n\n#حملة #ريلز' } });
    expect(edit.json()).toMatchObject({ edited: true, issues: { forbidden: ['سياسة'], missingFirstLine: false, missingHashtags: false } });
    expect((await app.inject({ method: 'PUT', url: `/api/projects/${project.id}/clips/${clipId}/caption`, headers: other,
      payload: { platform: 'tiktok', text: 'x' } })).statusCode).toBe(404);
    const capCheck = await app.inject({ method: 'POST', url: `/api/projects/${project.id}/caption-check`, headers: owner, payload: { platform: 'instagram', text: 'انتخابات' } });
    expect(capCheck.json().issues).toMatchObject({ forbidden: ['انتخابات'], missingFirstLine: true, missingHashtags: true });

    // Regenerate: a new hook and explanation from the AI (one with a forbidden word is refused), next call to action, edits cleared.
    captionWrites.push({ hook: 'خطاف جديد قوي', body: 'شرح قصير جديد.' });
    const regen = (await app.inject({ method: 'POST', url: `/api/projects/${project.id}/clips/${clipId}/caption/regenerate`, headers: owner })).json();
    expect(regen.ai).toBe(true);
    expect(regen.edited.tiktok).toBe(false);
    expect(regen.captions.instagram).toContain('خطاف جديد قوي\nشرح قصير جديد.');
    expect(regen.captions.instagram.endsWith('#حملة #ريلز')).toBe(true);
    captionWrites.push({ hook: 'عن الانتخابات', body: 'x' });
    const refused = (await app.inject({ method: 'POST', url: `/api/projects/${project.id}/clips/${clipId}/caption/regenerate`, headers: owner })).json();
    expect(refused.ai).toBe(false);
    expect(refused.captions.instagram).toContain('خطاف جديد قوي');

    // The caption as a text file named like the MP4.
    const txt = await app.inject({ method: 'GET', url: `/api/projects/${project.id}/clips/${clipId}/caption.txt?platform=tiktok`, headers: owner });
    expect(txt.headers['content-disposition']).toContain(encodeURIComponent('لحظة_قوية.txt'));
    expect(txt.body).toContain('@official.tt');
    expect(txt.body.trimEnd().endsWith('#حملة #ريلز')).toBe(true);

    // Listing, editing, and deleting (projects keep their reels, just leave the campaign).
    const list = (await app.inject({ method: 'GET', url: '/api/campaigns', headers: owner })).json().campaigns;
    expect(list.find((c: any) => c.id === campaign.id).project_count).toBe(1);
    const edited = await app.inject({ method: 'PATCH', url: `/api/campaigns/${campaign.id}`, headers: owner, payload: { ...payload, name: 'اسم جديد' } });
    expect(edited.json().campaign.name).toBe('اسم جديد');
    expect((await app.inject({ method: 'GET', url: `/api/campaigns/${campaign.id}`, headers: owner })).json().projects.map((p: any) => p.id)).toEqual([project.id]);
    expect((await app.inject({ method: 'DELETE', url: `/api/campaigns/${campaign.id}`, headers: owner })).statusCode).toBe(200);
    expect((await pool.query('SELECT settings_json FROM projects WHERE id = $1', [project.id])).rows[0].settings_json.campaign).toBe('none');
  });

  it('links social accounts safely (OAuth state bound to the user) and keeps them per user', async () => {
    const alice = await login('social-alice@example.com');
    const bob = await login('social-bob@example.com');
    const accounts = (await app.inject({ method: 'GET', url: '/api/social/accounts', headers: alice })).json();
    expect(accounts.platforms.find((p: any) => p.platform === 'tiktok').available).toBe(true);
    expect(accounts.platforms.find((p: any) => p.platform === 'x').available).toBe(false);
    expect((await app.inject({ method: 'POST', url: '/api/social/connect/x', headers: alice })).json().error).toBe('PLATFORM_NOT_CONFIGURED');

    const start = (await app.inject({ method: 'POST', url: '/api/social/connect/tiktok', headers: alice })).json();
    const state = new URL(start.url).searchParams.get('state')!;
    expect(start.url).toContain('tiktok.com');

    // Bob cannot finish Alice's sign-in (and it burns the state), a made-up state fails.
    const forged = await app.inject({ method: 'GET', url: `/api/social/callback/tiktok?code=c&state=nope`, headers: alice });
    expect(forged.headers.location).toBe('/#/accounts?social_error=OAUTH_STATE_INVALID');
    const hijack = await app.inject({ method: 'GET', url: `/api/social/callback/tiktok?code=c&state=${state}`, headers: bob });
    expect(hijack.headers.location).toContain('OAUTH_STATE_INVALID');
    expect((await pool.query('SELECT count(*)::int AS n FROM social_accounts')).rows[0].n).toBe(0);

    const again = new URL((await app.inject({ method: 'POST', url: '/api/social/connect/tiktok', headers: alice })).json().url).searchParams.get('state')!;
    const ok = await app.inject({ method: 'GET', url: `/api/social/callback/tiktok?code=good&state=${again}`, headers: alice });
    expect(ok.headers.location).toBe('/#/accounts?connected=tiktok');
    const mine = (await app.inject({ method: 'GET', url: '/api/social/accounts', headers: alice })).json().accounts;
    expect(mine).toEqual([expect.objectContaining({ platform: 'tiktok', display_name: 'Alice TT' })]);
    expect(JSON.stringify(mine)).not.toContain('tt-access-token');
    const stored = (await pool.query('SELECT tokens_enc FROM social_accounts')).rows[0].tokens_enc;
    expect(stored).not.toContain('tt-access-token');
    expect((await app.inject({ method: 'GET', url: '/api/social/accounts', headers: bob })).json().accounts).toEqual([]);
    expect((await app.inject({ method: 'DELETE', url: `/api/social/accounts/${mine[0].id}`, headers: bob })).statusCode).toBe(404);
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

  it('gives Google sign-ins three free days, then one video a day until they subscribe', async () => {
    const g = await googleLogin('trialuser');
    const me = (await app.inject({ method: 'GET', url: '/api/me', headers: g })).json().user;
    expect(me.access.limited).toBe(true);
    expect(me.access.ended).toBe(false);
    expect(me.access.daysLeft).toBe(3);
    expect((await app.inject({ method: 'GET', url: '/api/projects', headers: g })).statusCode).toBe(200);

    // Signing in again does not restart them.
    await pool.query(`UPDATE users SET access_until = NOW() - INTERVAL '1 minute' WHERE email LIKE 'trialuser%'`);
    const again = await googleLogin('trialuser');
    expect((await app.inject({ method: 'GET', url: '/api/projects', headers: again })).statusCode).toBe(200);
    const ended = (await app.inject({ method: 'GET', url: '/api/me', headers: g })).json().user;
    expect(ended.access.ended).toBe(true);
    expect(ended.limits).toMatchObject({ plan: 'free', dailyProcessing: 1, maxReels: 3, maxSourceMinutes: 60 });
    // They can still ask the owner to renew.
    const ask = await app.inject({ method: 'POST', url: '/api/support/reports', headers: { ...g, origin: ORIGIN }, payload: { message: 'please renew' } });
    expect(ask.statusCode).toBe(201);
    // The end-of-trial survey: required answers, saved once per person (a second answer replaces the first).
    expect(ended.access.feedbackGiven).toBe(false);
    expect(ended.access.feedbackDue).toBe(true);
    const bad = await app.inject({ method: 'POST', url: '/api/feedback/trial', headers: { ...g, origin: ORIGIN }, payload: { rating: 9, liked: true } });
    expect(bad.statusCode).toBe(400);
    for (const rating of [3, 5]) {
      const fb = await app.inject({ method: 'POST', url: '/api/feedback/trial', headers: { ...g, origin: ORIGIN }, payload: { rating, liked: true, wantsContinue: true, comment: 'nice' } });
      expect(fb.statusCode).toBe(201);
    }
    const afterFb = (await app.inject({ method: 'GET', url: '/api/me', headers: g })).json().user.access;
    expect(afterFb).toMatchObject({ feedbackGiven: true, feedbackDue: false });

    // Someone still using the site is asked only after a few finished videos.
    const busy = await googleLogin('surveyuser');
    const meNow = async () => (await app.inject({ method: 'GET', url: '/api/me', headers: busy })).json().user.access;
    expect((await meNow()).feedbackDue).toBe(false);
    for (let i = 0; i < 3; i++) {
      const id = (await app.inject({ method: 'POST', url: '/api/projects', headers: { ...busy, origin: ORIGIN }, payload: { title: `done ${i}` } })).json().project.id;
      await pool.query(`UPDATE projects SET status = 'completed' WHERE id = $1`, [id]);
      expect((await meNow()).feedbackDue).toBe(i === 2);
    }

    // Only the owner sees and renews them.
    const owner = await login('owner@clipora.local');
    expect((await app.inject({ method: 'GET', url: '/api/admin/users', headers: g })).statusCode).not.toBe(200);
    const list = (await app.inject({ method: 'GET', url: '/api/admin/users', headers: owner })).json().users;
    const row = list.find((u: any) => u.email.startsWith('trialuser'));
    expect(row.status).toBe('free');
    expect((await app.inject({ method: 'GET', url: '/api/admin/feedback', headers: g })).statusCode).not.toBe(200);
    const fbList = (await app.inject({ method: 'GET', url: '/api/admin/feedback', headers: owner })).json();
    expect(fbList.feedback.filter((f: any) => f.email.startsWith('trialuser'))).toHaveLength(1);
    expect(fbList.feedback.find((f: any) => f.email.startsWith('trialuser')).rating).toBe(5);
    expect(fbList.summary.n).toBeGreaterThanOrEqual(1);
    const renew = await app.inject({ method: 'PATCH', url: `/api/admin/users/${row.id}`, headers: { ...owner, origin: ORIGIN }, payload: { action: 'extend', days: 7 } });
    expect(renew.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/projects', headers: g })).statusCode).toBe(200);
    await app.inject({ method: 'PATCH', url: `/api/admin/users/${row.id}`, headers: { ...owner, origin: ORIGIN }, payload: { action: 'unlimited' } });
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: g })).json().user.access.limited).toBe(false);
    // A later sign-in never puts an unlimited account back on a trial.
    await googleLogin('trialuser');
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: g })).json().user.access.limited).toBe(false);
    await app.inject({ method: 'PATCH', url: `/api/admin/users/${row.id}`, headers: { ...owner, origin: ORIGIN }, payload: { action: 'stop' } });
    const stopped = await app.inject({ method: 'GET', url: '/api/projects', headers: g });
    expect([stopped.statusCode, stopped.json().error]).toEqual([402, 'TRIAL_ENDED']);
    // Asking for a plan reaches the owner once; the owner switches it on for 30 days from today.
    const pings = ownerPings.length;
    for (let i = 0; i < 2; i++) expect((await app.inject({ method: 'POST', url: '/api/subscription-requests', headers: { ...g, origin: ORIGIN }, payload: { plan: 'pro' } })).statusCode).toBe(201);
    expect(ownerPings.length - pings).toBe(1);
    const sub = (body: object, h = owner) => app.inject({ method: 'PATCH', url: `/api/admin/users/${row.id}`, headers: { ...h, origin: ORIGIN }, payload: body });
    expect((await sub({ action: 'subscribe', tier: 'pro', days: 30 }, g)).statusCode).not.toBe(200);
    expect((await sub({ action: 'subscribe', tier: 'pro', days: 30 })).statusCode).toBe(200);
    const pro = (await app.inject({ method: 'GET', url: '/api/me', headers: g })).json().user;
    expect(pro.access).toMatchObject({ ended: false, stopped: false, daysLeft: 30 });
    expect(pro.limits).toMatchObject({ plan: 'pro', dailyProcessing: 10, monthlyMinutes: 900, minutesUsed: 0, keepReelDays: 30 });
    // The owner is never limited, and the owner account is not in the list.
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: owner })).json().user.access.limited).toBe(false);
  });

  it('works out a campaign from its sources and terms, and lists the videos to pick', async () => {
    const u = await login('campaign-simple@example.com');
    const h = { ...u, origin: ORIGIN };
    const terms = 'شروط حملة علي الحامد\nالمقطع من 30 إلى 50 ثانية.\nاعمل منشن @ali_official واستخدم #علي_الحامد\nمصدر إضافي: https://youtu.be/CCCCCCCCCCC';
    const created = await app.inject({ method: 'POST', url: '/api/campaigns', headers: h, payload: {
      name: 'علي', allowedSources: [{ url: 'https://www.youtube.com/@alihamed', label: '' }, { url: 'https://www.youtube.com/@broken', label: '' }], rulesText: terms } });
    expect(created.statusCode).toBe(201);
    const id = created.json().campaign.id;
    const start = await app.inject({ method: 'POST', url: `/api/campaigns/${id}/analyze`, headers: h, payload: { lang: 'ar' } });
    expect(start.statusCode).toBe(202);
    expect(start.json().started).toBe(true);
    await (app as any).campaignAnalyses.get(id);

    const c = (await app.inject({ method: 'GET', url: `/api/campaigns/${id}`, headers: u })).json().campaign;
    expect(c.analysis_status).toBe('done');
    expect(c.min_duration).toBe(30);
    expect(c.max_duration).toBe(50);
    expect(c.account_tags.default).toBe('@ali_official');
    expect(c.caption_first_line).toBe('تابع الحساب الرسمي');
    expect(c.hashtags).toBe('#علي_الحامد'); // the invented #مخترع is not in the terms
    expect(c.forbidden_words).toEqual(['السياسة']);
    expect(c.discovered.notes).toEqual(['انشر ريلز من قناة علي فقط']);
    expect(c.discovered.failedSources).toEqual(['https://www.youtube.com/@broken']);
    // The link inside the terms became a source; a channel's short video is left out.
    expect(c.allowed_sources.map((s: any) => s.url)).toContain('https://youtu.be/CCCCCCCCCCC');
    expect(c.source_videos.map((v: any) => v.id)).toEqual(['AAAAAAAAAAA', 'CCCCCCCCCCC']);

    // Editing only the name keeps everything that was worked out.
    const renamed = await app.inject({ method: 'PATCH', url: `/api/campaigns/${id}`, headers: h, payload: { name: 'علي ٢' } });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().campaign.hashtags).toBe('#علي_الحامد');
    expect(renamed.json().campaign.rules_text).toBe(terms);

    // A start while one is running is ignored; a run stuck for over 10 minutes (server restart) can start again.
    await pool.query(`UPDATE campaigns SET analysis_status = 'running', analysis_started_at = NOW() WHERE id = $1`, [id]);
    expect((await app.inject({ method: 'POST', url: `/api/campaigns/${id}/analyze`, headers: h, payload: {} })).json().started).toBe(false);
    await pool.query(`UPDATE campaigns SET analysis_started_at = NOW() - INTERVAL '11 minutes' WHERE id = $1`, [id]);
    expect((await app.inject({ method: 'POST', url: `/api/campaigns/${id}/analyze`, headers: h, payload: {} })).json().started).toBe(true);
    await (app as any).campaignAnalyses.get(id);

    // Someone else cannot read or analyse it.
    const other = await login('campaign-other@example.com');
    expect((await app.inject({ method: 'POST', url: `/api/campaigns/${id}/analyze`, headers: { ...other, origin: ORIGIN }, payload: {} })).statusCode).toBe(404);
  });

  it('reads the text and video links out of an uploaded terms file', async () => {
    const u = await login('campaign-file@example.com');
    const send = (name: string, type: string, data: Buffer | string) => {
      const boundary = '----clipora' + Math.random().toString(16).slice(2);
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`),
        Buffer.isBuffer(data) ? data : Buffer.from(data),
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      return app.inject({ method: 'POST', url: '/api/campaigns/extract-text', headers: { ...u, origin: ORIGIN, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: body });
    };
    const txt = await send('terms.txt', 'text/plain', 'الشروط\nhttps://www.youtube.com/@alihamed و youtu.be/DDDDDDDDDDD.\nhttps://example.com/not-video');
    expect(txt.statusCode).toBe(200);
    expect(txt.json().text).toContain('الشروط');
    expect(txt.json().links).toEqual(['https://www.youtube.com/@alihamed', 'https://youtu.be/DDDDDDDDDDD']);
    const exe = await send('evil.exe', 'application/octet-stream', Buffer.from([0x4d, 0x5a, 0, 0]));
    expect(exe.statusCode).toBe(415);
    const fakePdf = await send('terms.pdf', 'application/pdf', '%PDF-1.4 not really a pdf');
    expect(fakePdf.statusCode).toBe(400);
  });

  it('lets search engines and AI assistants read the public pages without running the app', async () => {
    const get = (url: string) => app.inject({ method: 'GET', url });
    const [ar, en] = [await get('/'), await get('/en')];
    expect(ar.body).toContain('<html lang="ar" dir="rtl" ');
    expect(en.body).toContain('<html lang="en" dir="ltr" ');
    expect(en.body).toMatch(/<h1>Got a long episode\?/);
    expect(ar.body.split('<body')[0]).toContain('<meta name="msvalidate.01" content="E15B2E1F5336712560F97EC73E65146F" />');
    const paths = [...(await get('/sitemap.xml')).body.matchAll(/<loc>[^<]*?:\/\/[^/<]+(\/[^<]*)<\/loc>/g)].map((m) => m[1]);
    expect(paths.length).toBeGreaterThanOrEqual(9);
    const gone = await get('/ar/clipping-campaigns'); // a guide that left the site: old links land on the closest one
    expect([gone.statusCode, gone.headers.location]).toEqual([301, '/ar/strong-hook']);
    expect((await get('/en/about')).body).toContain('Mustafa Mohammed Fares Abu Maamar');
    for (const p of paths) {
      const res = await get(p);
      expect(res.statusCode, p).toBe(200);
      for (const [, json] of res.body.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)) expect(() => JSON.parse(json), p).not.toThrow();
      if (p !== '/privacy') expect(res.body, p).toContain(`rel="canonical" href="${ORIGIN}${p}"`);
    }
    const robots = (await get('/robots.txt')).body;
    expect(robots).toContain('Disallow: /api/');
    expect(robots).toContain('/sitemap.xml');
    expect((await get('/llms.txt')).body).toContain('$14 a month');
    // Google Search Console checks this file again from time to time; removing it loses the ownership.
    expect((await get('/google54ab0db733d5cbcd.html')).body).toBe('google-site-verification: google54ab0db733d5cbcd.html');
  });

  it('caches site files by version and lets browsers reuse the translations', async () => {
    const page = await app.inject({ method: 'GET', url: '/' });
    expect(page.statusCode).toBe(200);
    expect(page.headers['cache-control']).toBe('no-cache');
    const script = page.body.match(/src="(\/app\.js\?v=[0-9a-f]{12})"/)?.[1];
    expect(script).toBeTruthy();
    const js = await app.inject({ method: 'GET', url: script!, headers: { 'accept-encoding': 'identity' } });
    expect(js.statusCode).toBe(200);
    expect(js.headers['cache-control']).toContain('immutable');
    const unknown = await app.inject({ method: 'GET', url: '/projects/anything' });
    expect([unknown.statusCode, unknown.body === page.body]).toEqual([404, true]);
    const ico = await app.inject({ method: 'GET', url: '/favicon.ico' });
    expect([ico.statusCode, ico.headers['content-type']]).toEqual([200, 'image/png']);

    const i18n = await app.inject({ method: 'GET', url: '/api/i18n' });
    expect(i18n.json().dictionary.ar.loadMore).toBe('عرض المزيد');
    const again = await app.inject({ method: 'GET', url: '/api/i18n', headers: { 'if-none-match': i18n.headers.etag as string } });
    expect(again.statusCode).toBe(304);
    const one = await app.inject({ method: 'GET', url: '/api/i18n?lang=tr' });
    expect(Object.keys(one.json().dictionary)).toEqual(['tr']);
    expect(Object.keys(one.json().locales)).toHaveLength(6);
    expect(one.body.length).toBeLessThan(i18n.body.length / 3);
    expect((await app.inject({ method: 'GET', url: '/api/i18n?lang=constructor' })).json().dictionary.ar).toBeTruthy();
  });

  it('makes one access code per request, even when the request is sent twice', async () => {
    const owner = await login('owner@clipora.local');
    const headers = { ...owner, 'idempotency-key': 'code-request-12345' };
    const send = () => app.inject({ method: 'POST', url: '/api/admin/codes', headers, payload: { label: 'Twice' } });
    const [a, b] = await Promise.all([send(), send()]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 201]);
    expect(a.json().code).toBe(b.json().code);
    const again = await send();
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(a.json().id);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM access_codes WHERE label = 'Twice'`)).rows[0].n).toBe(1);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM users WHERE display_name = 'Twice'`)).rows[0].n).toBe(1);
    // Without a key, each click is a new code (as before).
    const plain = await app.inject({ method: 'POST', url: '/api/admin/codes', headers: owner, payload: { label: 'Twice' } });
    expect(plain.statusCode).toBe(201);
    expect(plain.json().code).not.toBe(a.json().code);
  });

  it('blocks cross-origin state-changing requests (CSRF)', async () => {
    const alice = await login('alice@example.com');
    const res = await app.inject({
      method: 'POST', url: '/api/projects', headers: { ...alice, origin: 'https://evil.example' }, payload: { title: 'x' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('answers a hidden character the database cannot store as a bad request, not a crash', async () => {
    const alice = await login('alice@example.com');
    const res = await app.inject({ method: 'POST', url: '/api/projects', remoteAddress: '203.0.113.9', headers: { ...alice, origin: ORIGIN }, payload: { title: 'a\u0000b' } });
    expect(res.statusCode).toBe(400);
  });

  it('lets a finished free week ask for more days, and the owner approve or decline', async () => {
    const g = await googleLogin('extuser');
    const post = (headers: any, payload: any = {}) => app.inject({ method: 'POST', url: '/api/extension-requests', headers: { ...headers, origin: ORIGIN }, payload });
    await pool.query(`UPDATE users SET access_until = NOW() - INTERVAL '1 minute' WHERE email LIKE 'extuser%'`);
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: g })).json().user.access.ended).toBe(true);

    // Asking twice keeps one open request (the note is updated), and the owner's phone is pinged once.
    const pingsBefore = ownerPings.length;
    expect((await post(g, { message: 'please, 3 more videos' })).statusCode).toBe(201);
    expect((await post(g, { message: 'any time is fine' })).statusCode).toBe(201);
    expect(ownerPings.length - pingsBefore).toBe(1);
    expect(ownerPings.at(-1)).not.toMatch(/extuser|@/); // no name or email leaves the site
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: g })).json().user.access.extensionRequested).toBe(true);

    // Only the owner sees and answers requests.
    const owner = await login('owner@clipora.local');
    expect((await app.inject({ method: 'GET', url: '/api/admin/extension-requests', headers: g })).statusCode).not.toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/admin/overview', headers: owner })).json().pending_extensions).toBeGreaterThanOrEqual(1);
    const list = (await app.inject({ method: 'GET', url: '/api/admin/extension-requests', headers: owner })).json().requests;
    const mine = list.filter((r: any) => r.email.startsWith('extuser'));
    expect(mine).toHaveLength(1);
    expect(mine[0].message).toBe('any time is fine');
    const reqId = mine[0].id;
    expect((await app.inject({ method: 'PATCH', url: `/api/admin/extension-requests/${reqId}`, headers: { ...g, origin: ORIGIN }, payload: { action: 'approve', days: 10 } })).statusCode).not.toBe(200);
    expect((await app.inject({ method: 'PATCH', url: `/api/admin/extension-requests/${reqId}`, headers: { ...owner, origin: ORIGIN }, payload: { action: 'approve', days: 0 } })).statusCode).toBe(400);

    // +10 days: the account opens again, about ten days from now.
    const ok = await app.inject({ method: 'PATCH', url: `/api/admin/extension-requests/${reqId}`, headers: { ...owner, origin: ORIGIN }, payload: { action: 'approve', days: 10 } });
    expect(ok.statusCode).toBe(200);
    const daysLeft = (new Date(ok.json().accessUntil).getTime() - Date.now()) / 86_400_000;
    expect(daysLeft).toBeGreaterThan(9.9);
    expect(daysLeft).toBeLessThan(10.1);
    expect((await app.inject({ method: 'GET', url: '/api/projects', headers: g })).statusCode).toBe(200);
    // Answering twice does nothing more.
    expect((await app.inject({ method: 'PATCH', url: `/api/admin/extension-requests/${reqId}`, headers: { ...owner, origin: ORIGIN }, payload: { action: 'approve', days: 10 } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: g })).json().user.access.extensionRequested).toBe(false);

    // A later request can be declined: the account keeps only the free daily allowance.
    await pool.query(`UPDATE users SET access_until = NOW() - INTERVAL '1 minute' WHERE email LIKE 'extuser%'`);
    expect((await post(g)).statusCode).toBe(201);
    const again = (await app.inject({ method: 'GET', url: '/api/admin/extension-requests', headers: owner })).json().requests.find((r: any) => r.email.startsWith('extuser'));
    const no = await app.inject({ method: 'PATCH', url: `/api/admin/extension-requests/${again.id}`, headers: { ...owner, origin: ORIGIN }, payload: { action: 'decline' } });
    expect(no.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: g })).json().user.limits.plan).toBe('free');

    // The owner and unlimited accounts have nothing to ask for.
    expect((await post(owner)).statusCode).toBe(409);

    // The owner can send one test alert to their phone; nobody else can.
    expect((await app.inject({ method: 'GET', url: '/api/admin/extension-requests', headers: owner })).json().notify).toBe(true);
    const testUrl = { method: 'POST' as const, url: '/api/admin/notify-test', payload: {} };
    expect((await app.inject({ ...testUrl, headers: { ...g, origin: ORIGIN } })).statusCode).not.toBe(200);
    expect((await app.inject({ ...testUrl, headers: { origin: ORIGIN } })).statusCode).toBe(401);
    const before = ownerPings.length;
    expect((await app.inject({ ...testUrl, headers: { ...owner, origin: ORIGIN } })).statusCode).toBe(200);
    expect(ownerPings.length - before).toBe(1);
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

  it('pages the project list 20 at a time, with filters, search and counts', async () => {
    const pager = await login('pager@example.com');
    for (let i = 0; i < 23; i++) {
      await app.inject({ method: 'POST', url: '/api/projects', headers: pager, payload: { title: i === 7 ? 'Special 50%_x' : `Episode ${i}` } });
    }
    const first = (await app.inject({ method: 'GET', url: '/api/projects', headers: pager })).json();
    expect(first.projects).toHaveLength(20);
    expect(first.hasMore).toBe(true);
    expect(first.counts.all).toBe(23);
    expect(first.counts.draft).toBe(23);
    const second = (await app.inject({ method: 'GET', url: `/api/projects?cursor=${encodeURIComponent(first.nextCursor)}`, headers: pager })).json();
    expect(second.projects).toHaveLength(3);
    expect(second.hasMore).toBe(false);
    const ids = new Set([...first.projects, ...second.projects].map((p: any) => p.id));
    expect(ids.size).toBe(23);

    // Projects saved within the same millisecond are not skipped between pages.
    await pool.query(`UPDATE projects p SET updated_at = '2026-01-01T00:00:00.123Z'::timestamptz + n.i * interval '1 microsecond'
      FROM (SELECT id, row_number() OVER () AS i FROM projects WHERE id = ANY($1)) n WHERE n.id = p.id`, [[...ids]]);
    const a = (await app.inject({ method: 'GET', url: '/api/projects', headers: pager })).json();
    const b = (await app.inject({ method: 'GET', url: `/api/projects?cursor=${encodeURIComponent(a.nextCursor)}`, headers: pager })).json();
    expect(new Set([...a.projects, ...b.projects].map((p: any) => p.id)).size).toBe(23);

    // Search treats % and _ literally; filters narrow the list.
    const found = (await app.inject({ method: 'GET', url: '/api/projects?q=50%25_', headers: pager })).json();
    expect(found.projects.map((p: any) => p.title)).toEqual(['Special 50%_x']);
    expect((await app.inject({ method: 'GET', url: '/api/projects?status=failed', headers: pager })).json().projects).toEqual([]);
    // Out-of-range input falls back to the first page of 20 instead of dumping everything.
    expect((await app.inject({ method: 'GET', url: '/api/projects?limit=500', headers: pager })).json().projects).toHaveLength(20);
    expect((await app.inject({ method: 'GET', url: '/api/projects?cursor=garbage', headers: pager })).json().projects).toHaveLength(20);
  });

  it('applies fair-use limits per plan: daily processing, jobs at once, file size', async () => {
    const trial = await googleLogin('limits');
    const me = (await app.inject({ method: 'GET', url: '/api/me', headers: trial })).json().user;
    expect(me.limits).toMatchObject({ plan: 'trial', dailyProcessing: 3, maxActiveJobs: 2, maxUploadMb: 1024, usedToday: 0 });
    const newProject = async () => {
      const id = (await app.inject({ method: 'POST', url: '/api/projects', headers: trial, payload: { title: 'limit' } })).json().project.id;
      await pool.query(`INSERT INTO source_media (project_id, provider, storage_key, rights_confirmed) VALUES ($1, 'upload', 'x', TRUE)`, [id]);
      return id;
    };
    const start = (id: string, key = crypto.randomUUID()) =>
      app.inject({ method: 'POST', url: `/api/projects/${id}/process`, headers: { ...trial, 'idempotency-key': key } });

    const a = await newProject();
    const keyA = crypto.randomUUID();
    expect((await start(a, keyA)).statusCode).toBe(202);
    const waiting = (await app.inject({ method: 'GET', url: `/api/projects/${a}`, headers: trial })).json();
    expect(waiting.project.status).toBe('queued');
    expect(typeof waiting.queue.ahead).toBe('number');
    expect((await start(await newProject())).statusCode).toBe(202);
    // Two already waiting: a third must wait for them.
    const busy = await start(await newProject());
    expect(busy.statusCode).toBe(429);
    expect(busy.json().error).toBe('TOO_MANY_ACTIVE_JOBS');
    // Retrying the same request while it runs says "busy", never "limit reached".
    expect((await start(a, keyA)).json().error).toBe('PROJECT_BUSY');

    // Once those finish, a third run is fine, a fourth hits the daily limit.
    await pool.query(`UPDATE analysis_jobs SET status = 'completed' WHERE project_id IN (SELECT id FROM projects WHERE title = 'limit')`);
    expect((await start(await newProject())).statusCode).toBe(202);
    await pool.query(`UPDATE analysis_jobs SET status = 'completed' WHERE project_id IN (SELECT id FROM projects WHERE title = 'limit')`);
    const daily = await start(await newProject());
    expect(daily.statusCode).toBe(429);
    expect(daily.json().error).toBe('DAILY_LIMIT_REACHED');
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: trial })).json().user.limits.usedToday).toBe(3);

    // After the free week: one video every 24 hours, and a run that failed is given back.
    await pool.query(`UPDATE users SET access_until = NOW() - INTERVAL '1 minute' WHERE email LIKE 'limits%'`);
    const over = await start(await newProject());
    expect([over.statusCode, over.json().error]).toEqual([429, 'DAILY_LIMIT_REACHED']);
    await pool.query(`UPDATE analysis_jobs SET status = 'failed' WHERE project_id IN (SELECT id FROM projects WHERE title = 'limit')`);
    expect((await start(await newProject())).statusCode).toBe(202);
    const free = (await app.inject({ method: 'GET', url: '/api/me', headers: trial })).json().user.limits;
    expect(free).toMatchObject({ plan: 'free', usedToday: 1 });
    expect((new Date(free.nextAt).getTime() - Date.now()) / 3_600_000).toBeCloseTo(24, 0);

    // A paid plan has a monthly amount of video.
    await pool.query(`UPDATE users SET access_until = NOW() + INTERVAL '30 days', plan_tier = 'pro' WHERE email LIKE 'limits%'`);
    await pool.query(`UPDATE analysis_jobs SET status = 'completed' WHERE project_id IN (SELECT id FROM projects WHERE title = 'limit')`);
    await pool.query(`INSERT INTO usage_ledger (user_id, idempotency_key, metric_type, quantity) SELECT id, 'test-minutes-' || id, 'analysis_minutes', 900 FROM users WHERE email LIKE 'limits%'`);
    expect((await start(await newProject())).json().error).toBe('PLAN_MINUTES_REACHED');
    // Moving to a larger plan keeps the value of the days left: 30 days of $14 are about 15.6 days of $27.
    const payer = (await pool.query(`SELECT id FROM users WHERE email LIKE 'limits%'`)).rows[0].id;
    const boss = { ...(await login('owner@clipora.local')), origin: ORIGIN };
    const buy = async (tier: string, days: number) => app.inject({ method: 'PATCH', url: `/api/admin/users/${payer}`, headers: boss, payload: { action: 'subscribe', tier, days } });
    const daysLeft = async () => (new Date((await pool.query('SELECT access_until FROM users WHERE id = $1', [payer])).rows[0].access_until).getTime() - Date.now()) / 86_400_000;
    expect((await buy('business', 30)).statusCode).toBe(200);
    expect(await daysLeft()).toBeCloseTo(45.56, 1);
    await buy('business', 365);
    expect(await daysLeft()).toBeCloseTo(410.56, 1);
    expect((await buy('agency', 30)).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: trial })).json().user.limits).toMatchObject({ plan: 'agency', monthlyMinutes: 3600 });
    expect((await buy('gold', 30)).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/subscription-requests', headers: trial, payload: { plan: 'starter' } })).statusCode).toBe(201);
    expect((await pool.query(`SELECT message FROM support_reports WHERE user_id = $1`, [payer])).rows[0].message).toContain('9$');
    await pool.query(`UPDATE users SET access_until = NOW() + INTERVAL '30 days' WHERE id = $1`, [payer]);
    await pool.query(`UPDATE users SET plan_tier = NULL WHERE email LIKE 'limits%'`);

    // A file bigger than the plan allows is refused before it is stored.
    const big = await app.inject({
      method: 'POST', url: `/api/projects/${await newProject()}/source/upload`,
      headers: { ...trial, 'content-type': 'multipart/form-data; boundary=x', 'content-length': String(1025 * 1024 * 1024) },
      payload: '--x--',
    });
    expect(big.statusCode).toBe(413);
    expect(big.json().error).toBe('FILE_TOO_LARGE');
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

  it('turns platform links away before anything is saved, unless they are switched on', async () => {
    const { getConfig } = await import('../packages/server-common/config');
    const config = getConfig() as { PLATFORM_LINKS: boolean };
    const alice = await login('alice@example.com');
    const id = (await app.inject({ method: 'POST', url: '/api/projects', headers: alice, payload: { title: 'p' } })).json().project.id;
    const add = () => app.inject({ method: 'POST', url: `/api/projects/${id}/source/url`, headers: alice, payload: { url: 'https://youtu.be/dQw4w9WgXcQ', rightsConfirmed: true } });
    config.PLATFORM_LINKS = false;
    try {
      const refused = await add();
      expect([refused.statusCode, refused.json().error]).toEqual([400, 'SOURCE_BLOCKED_BY_PLATFORM']);
      expect((await pool.query('SELECT 1 FROM source_media WHERE project_id = $1', [id])).rowCount).toBe(0);
    } finally { config.PLATFORM_LINKS = true; }
    expect((await add()).statusCode).toBe(200);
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
    for (const c of detail.clips) expect(c.renders).toEqual([expect.objectContaining({ aspectRatio: '9:16', resolution: '720x1280', cover: true })]);

    // ---- each reel has a cover: a real JPEG frame taken from the reel, same size, served only to the owner
    const coverClip = detail.clips[0].id;
    const coverFile = path.join(storageDir, `projects/${id}/clips/${coverClip}-9x16-cover.jpg`);
    const jpeg = await fs.readFile(coverFile);
    expect(jpeg.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    const coverProbe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', coverFile]).toString());
    expect([coverProbe.streams[0].width, coverProbe.streams[0].height]).toEqual([720, 1280]);
    const coverRes = await app.inject({ method: 'GET', url: `/api/projects/${id}/clips/${coverClip}/cover?aspectRatio=9:16`, headers: alice });
    expect(coverRes.statusCode).toBe(302);
    expect(coverRes.headers.location).toContain('-cover.jpg');
    const bobCover = await login('bob-cover@example.com');
    expect((await app.inject({ method: 'GET', url: `/api/projects/${id}/clips/${coverClip}/cover`, headers: bobCover })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${id}/clips/${coverClip}/cover` })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${id}/clips/not-a-uuid/cover`, headers: alice })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/projects/${id}/clips/${coverClip}/cover?aspectRatio=../../x`, headers: alice })).statusCode).toBe(400);
    const listed = (await app.inject({ method: 'GET', url: '/api/projects', headers: alice })).json().projects.find((p: any) => p.id === id);
    expect(listed.cover).toEqual({ clipId: coverClip, aspectRatio: '9:16' });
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
    expect(preview.headers.vary).toContain('Cookie'); // the next account on the same browser never gets it from the cache
    // The address opened as a page: words for people, not a line of code.
    const opened = (headers: Record<string, string>) => app.inject({ method: 'GET', url: `/api/projects/${id}/export.zip`, headers: { ...headers, 'sec-fetch-dest': 'document' } });
    expect((await opened({})).headers.location).toBe('/#/login');
    const other = await opened(await login('passer-by@example.com'));
    expect([other.statusCode, other.headers['content-type']]).toEqual([404, 'text/html; charset=utf-8']);
    expect(preview.statusCode).toBe(302);

    const dl = await app.inject({ method: 'GET', url: `/api/projects/${id}/clips/${clipId}/download?aspectRatio=9:16`, headers: alice });
    expect(dl.statusCode).toBe(302);
    expect(dl.headers.location).toContain('/clips/');

    const asset = await pool.query('SELECT checksum_sha256 FROM rendered_assets WHERE clip_id = $1', [clipId]);
    expect(asset.rows[0].checksum_sha256).toMatch(/^[a-f0-9]{64}$/);

    // ---- the reel editor: trim the reel, correct a word, export again, and take the subtitle file
    expect(translations).toHaveLength(2); // the second size reused the finished captions instead of asking the AI again
    const editUrl = `/api/projects/${id}/clips/${clipId}`;
    const ed = (await app.inject({ method: 'GET', url: `${editUrl}/editor`, headers: alice })).json();
    expect(ed).toMatchObject({ edited: false, sourceAvailable: true, start: Number(detail.clips[0].start_time) });
    expect(ed.cues.some((c: any) => c.text.startsWith('EN: ') && !c.raw)).toBe(true);
    const bobEd = await login('bob@example.com');
    for (const url of [`${editUrl}/editor`, `${editUrl}/subtitles`, `/api/projects/${id}/source/preview`]) {
      expect((await app.inject({ method: 'GET', url, headers: bobEd })).statusCode).toBe(404);
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
    }
    const put = (payload: any, headers: any = alice) => app.inject({ method: 'PUT', url: `${editUrl}/edit`, headers, payload });
    expect((await put({ start: ed.start, end: ed.end, cues: null }, bobEd)).statusCode).toBe(404);
    expect((await put({ start: 2, end: 3, cues: null })).json().error).toBe('CLIP_LENGTH');
    const [from, to] = [ed.start + 1, ed.start + 9];
    const kept = ed.cues.filter((c: any) => c.end > from && c.start < to).map((c: any, i: number) => (i === 0 ? { ...c, text: 'كلمة <b>مصحّحة</b>' } : c));
    expect((await put({ start: from, end: to, cues: kept })).statusCode).toBe(200);
    // The user's own logo: kept per user, and drawn on the next export.
    const logoFile = path.join(storageDir, 'logo.png');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=200x100', '-frames:v', '1', logoFile]);
    const logoPng = (await fs.readFile(logoFile)).toString('base64');
    expect((await app.inject({ method: 'PUT', url: '/api/me/logo', headers: alice, payload: { png: Buffer.from('nope'.repeat(40)).toString('base64') } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: '/api/me/logo', payload: { png: logoPng } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'PUT', url: '/api/me/logo', headers: alice, payload: { png: logoPng } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/me/logo', headers: bobEd })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/me/logo', headers: alice })).headers['content-type']).toBe('image/png');
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: alice })).json().user.hasLogo).toBe(true);
    await pool.query(`UPDATE projects SET settings_json = settings_json || '{"logo":"tl"}' WHERE id = $1`, [id]);
    detail = (await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: alice })).json();
    expect(detail.clips[0].renders.every((r: any) => r.stale)).toBe(true);
    const redo = await app.inject({ method: 'POST', url: `${editUrl}/render`, headers: alice, payload: { aspectRatio: '9:16' } });
    expect(redo.statusCode).toBe(202);
    await runJob({ ...deps, renderMaxSide: 640 }, queued.filter((q) => q.name === 'render' && q.data.clipId === clipId).at(-1)!.data, { isFinal: false });
    detail = (await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: alice })).json();
    const redone = detail.clips[0].renders.find((r: any) => r.aspectRatio === '9:16');
    expect(redone).toMatchObject({ stale: false, subtitles: true });
    expect(Math.abs(Number(redone.durationSeconds) - 8)).toBeLessThan(0.3);
    const dot = execFileSync('ffmpeg', ['-v', 'error', '-ss', '1', '-i', path.join(storageDir, `projects/${id}/clips/${clipId}-9x16.mp4`), '-frames:v', '1', '-vf', 'crop=8:8:36:66,scale=1:1,format=rgb24', '-f', 'rawvideo', '-']);
    expect(dot[0]).toBeGreaterThan(200); // the red logo, in the top left corner
    expect(dot[1]).toBeLessThan(60);
    const srt = await app.inject({ method: 'GET', url: `${editUrl}/subtitles?aspectRatio=9:16&format=srt`, headers: alice });
    expect(srt.headers['content-disposition']).toContain('.srt');
    expect(srt.body).toMatch(/^1\r\n00:00:00,000 --> /);
    expect(srt.body).toContain('كلمة <b>مصحّحة</b>');
    expect((await app.inject({ method: 'GET', url: `${editUrl}/subtitles?format=vtt`, headers: alice })).body).toContain('كلمة &lt;b&gt;مصحّحة&lt;/b&gt;');

    // Put the reel back as it was, for the steps below.
    await pool.query('UPDATE clip_candidates SET start_time = $2, end_time = $3, caption_cues = NULL, edited_at = NULL WHERE id = $1', [clipId, ed.start, ed.end]);
    detail = (await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: alice })).json();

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

    // ---- all reels with their caption files in one ZIP
    const zip = await app.inject({ method: 'GET', url: `/api/projects/${id}/export.zip?aspectRatio=9:16&platform=x`, headers: alice });
    expect(zip.statusCode).toBe(200);
    expect(zip.headers['content-type']).toBe('application/zip');
    const zipPath = path.join(storageDir, 'reels.zip');
    await fs.writeFile(zipPath, zip.rawPayload);
    const listing = execFileSync('unzip', ['-t', zipPath]).toString();
    expect(listing).toContain('No errors detected');
    const names = execFileSync('zipinfo', ['-1', zipPath]).toString().trim().split('\n');
    expect(names).toHaveLength(detail.clips.length * 2);
    expect(names.filter((n) => n.endsWith('.mp4'))).toHaveLength(detail.clips.length);
    expect(names.map((n) => n.replace(/\.(mp4|txt)$/, '')).sort()).toEqual(names.filter((n) => n.endsWith('.txt')).flatMap((n) => [n.slice(0, -4), n.slice(0, -4)]).sort());
    expect((await app.inject({ method: 'GET', url: `/api/projects/${id}/export.zip`, headers: await login('zip-mallory@example.com') })).statusCode).toBe(404);

    // ---- publishing a rendered reel: now, scheduled, cancel, retry, and the background sender
    const { sealTokens } = await import('../packages/server-common/social');
    const { getConfig: cfgOf } = await import('../packages/server-common/config');
    const secret = cfgOf().COOKIE_SECRET;
    const bob = await login('social-bob@example.com');
    const aliceId = (await pool.query(`SELECT id FROM users WHERE email = 'alice@example.com'`)).rows[0].id;
    const acct = (await pool.query(
      `INSERT INTO social_accounts (user_id, platform, external_id, display_name, tokens_enc) VALUES ($1, 'tiktok', 'open-a', 'alice.tt', $2) RETURNING id`,
      [aliceId, sealTokens(secret, { accessToken: 'tok', expiresAt: Date.now() + 86400_000 })]
    )).rows[0].id;
    const reel = detail.clips[0].id;
    const publish = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: `/api/projects/${id}/clips/${reel}/publish`, headers: alice, payload });
    expect((await publish({ targets: [{ accountId: acct, caption: 'x'.repeat(2201) }] })).json().error).toBe('CAPTION_TOO_LONG');
    expect((await publish({ targets: [{ accountId: acct, caption: 'x' }], scheduledAt: new Date(Date.now() + 90 * 86400_000).toISOString() })).json().error).toBe('SCHEDULE_TOO_FAR');
    expect((await publish({ targets: [{ accountId: acct, caption: 'x' }], scheduledAt: new Date(Date.now() - 3600_000).toISOString() })).json().error).toBe('SCHEDULE_IN_PAST');
    const bobAcct = (await pool.query(
      `INSERT INTO social_accounts (user_id, platform, external_id, display_name, tokens_enc)
       SELECT id, 'tiktok', 'open-b', 'bob', 'x' FROM users WHERE email = 'social-bob@example.com' RETURNING id`
    )).rows[0].id;
    // Someone else's account cannot be used, and nothing is half-created.
    expect((await publish({ targets: [{ accountId: acct, caption: 'ok' }, { accountId: bobAcct, caption: 'x' }] })).json().error).toBe('ACCOUNT_NOT_FOUND');
    expect((await pool.query('SELECT count(*)::int AS n FROM social_posts')).rows[0].n).toBe(0);

    const later = await publish({ targets: [{ accountId: acct, caption: 'لاحقاً' }], scheduledAt: new Date(Date.now() + 86400_000).toISOString() });
    expect(later.statusCode, later.body).toBe(201);
    const laterId = later.json().posts[0].id;
    expect(later.json().posts[0]).toMatchObject({ status: 'scheduled', platform: 'tiktok', account_name: 'alice.tt' });
    expect((await app.inject({ method: 'POST', url: `/api/posts/${laterId}/cancel`, headers: bob })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `/api/posts/${laterId}/cancel`, headers: alice })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/api/posts/${laterId}/cancel`, headers: alice })).json().error).toBe('POST_NOT_CANCELLABLE');

    const now = await publish({ targets: [{ accountId: acct, caption: 'الآن #ريلز' }] });
    const nowId = now.json().posts[0].id;
    const { publishDuePosts } = await import('../workers/media-worker/socialPublisher');
    const sent: string[] = [];
    const ttFetch = (async (input: any, init: any = {}) => {
      const url = String(input);
      sent.push(url);
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
      if (/creator_info/.test(url)) return json({ data: { privacy_level_options: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'], creator_username: 'alice.tt' }, error: { code: 'ok' } });
      if (/video\/init/.test(url)) return json({ data: { publish_id: 'pub-1', upload_url: 'https://upload.example/u' }, error: { code: 'ok' } });
      if (/upload\.example/.test(url)) { expect(init.body.length).toBeGreaterThan(1000); return new Response(null, { status: 201 }); }
      if (/status\/fetch/.test(url)) return json({ data: { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [7123] }, error: { code: 'ok' } });
      return new Response('{}', { status: 404 });
    }) as any;
    const pubDeps = {
      db: pool, config: cfgOf(), fetch: ttFetch, pollMs: 0,
      downloadToFile: (key: string, file: string) => fs.copyFile(path.join(storageDir, key), file),
      mediaUrl: (postId: string) => `${ORIGIN}/api/social/media/${postId}.mp4`,
    };
    expect(await publishDuePosts(pubDeps)).toBe(1);
    expect(await publishDuePosts(pubDeps)).toBe(0); // never sent twice
    let posts = (await app.inject({ method: 'GET', url: `/api/projects/${id}/posts`, headers: alice })).json().posts;
    expect(posts.find((p: any) => p.id === nowId)).toMatchObject({ status: 'published', external_url: 'https://www.tiktok.com/@alice.tt/video/7123' });
    expect(posts.find((p: any) => p.id === laterId).status).toBe('cancelled');

    // A failure is reported with a reason and can be retried by hand.
    const failing = (await publish({ targets: [{ accountId: acct, caption: 'x' }] })).json().posts[0].id;
    await publishDuePosts({ ...pubDeps, fetch: (async () => new Response('{"error":"x"}', { status: 401 })) as any });
    posts = (await app.inject({ method: 'GET', url: '/api/posts', headers: alice })).json().posts;
    expect(posts.find((p: any) => p.id === failing)).toMatchObject({ status: 'failed', error_code: 'ACCOUNT_RECONNECT_NEEDED' });
    expect((await app.inject({ method: 'POST', url: `/api/posts/${failing}/retry`, headers: alice })).statusCode).toBe(200);
    expect((await pool.query('SELECT status FROM social_posts WHERE id = $1', [failing])).rows[0].status).toBe('scheduled');
    await pool.query(`UPDATE social_posts SET status = 'cancelled' WHERE id = $1`, [failing]);

    // The signed video link works only with a valid signature and only while the post is going out.
    const { mediaLink } = await import('../packages/server-common/social');
    const link = new URL(mediaLink(ORIGIN, secret, nowId));
    expect((await app.inject({ method: 'GET', url: `${link.pathname}?exp=${link.searchParams.get('exp')}&sig=bad` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: link.pathname + link.search })).statusCode).toBe(404); // already published
    await pool.query(`UPDATE social_posts SET status = 'publishing' WHERE id = $1`, [nowId]);
    const media = await app.inject({ method: 'GET', url: link.pathname + link.search });
    expect(media.statusCode).toBe(200);
    expect(media.headers['content-type']).toBe('video/mp4');
    expect(media.rawPayload.length).toBeGreaterThan(1000);
    await pool.query(`UPDATE social_posts SET status = 'published' WHERE id = $1`, [nowId]);

    // Nothing new left: the reels stay and the run says so instead of failing.
    await app.inject({ method: 'POST', url: `/api/projects/${id}/more`, headers: { ...alice, 'idempotency-key': 'more-key-0002' }, payload: { count: 2 } });
    const none = queued.filter((q) => q.name === 'analyze' && q.data.mode === 'more' && q.data.projectId === id).at(-1)!;
    await runJob({ ...deps, scorer: { scoreAndEnrich: async () => [] } }, none.data, { isFinal: false });
    detail = (await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: alice })).json();
    expect(detail.project.status).toBe('completed');
    expect(detail.clips).toHaveLength(4);
    expect(detail.jobs[0]).toMatchObject({ status: 'completed', error_code: 'NO_NEW_CLIPS' });
  });

  it('takes one upload at a time per person, and lets go when the connection breaks', async () => {
    const zed = { ...(await login('zed-upload@example.com')), origin: ORIGIN };
    const id = (await app.inject({ method: 'POST', url: '/api/projects', headers: zed, payload: { title: 'z' } })).json().project.id;
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const http = await import('node:http');
    const head = `--b\r\nContent-Disposition: form-data; name="rightsConfirmed"\r\n\r\ntrue\r\n--b\r\nContent-Disposition: form-data; name="file"; filename="v.mp4"\r\nContent-Type: video/mp4\r\n\r\n`;
    const send = () => {
      const req = http.request(`${address}/api/projects/${id}/source/upload`, { method: 'POST', headers: { ...zed, 'content-type': 'multipart/form-data; boundary=b' } });
      const answer = new Promise<number>((done) => { req.on('response', (r) => { r.resume(); done(r.statusCode!); }); req.on('error', () => done(0)); });
      req.write(head + '\0\0\0\x18ftypisom' + 'x'.repeat(200_000));
      return { req, answer, finish: () => { req.end('\r\n--b--\r\n'); return answer; } };
    };
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const first = send();
    await wait(300);
    expect(await send().finish()).toBe(409);
    first.req.destroy();
    await wait(300);
    expect(await send().finish()).toBe(200);
  });

  it('refuses a file that only claims to be a video, and stores nothing of it', async () => {
    const liar = { ...(await login('liar-upload@example.com')), origin: ORIGIN };
    const id = (await app.inject({ method: 'POST', url: '/api/projects', headers: liar, payload: { title: 'l' } })).json().project.id;
    const send = (content: string) => app.inject({
      method: 'POST', url: `/api/projects/${id}/source/upload`, headers: { ...liar, 'content-type': 'multipart/form-data; boundary=b' },
      payload: `--b\r\nContent-Disposition: form-data; name="rightsConfirmed"\r\n\r\ntrue\r\n--b\r\nContent-Disposition: form-data; name="file"; filename="v.mp4"\r\nContent-Type: video/mp4\r\n\r\n${content}\r\n--b--\r\n`,
    });
    for (const content of ['', 'MZ', '<html><script>alert(1)</script>'.repeat(5000), '#EXTM3U\nfile:///etc/passwd\n']) {
      const res = await send(content);
      expect(res.statusCode, content.slice(0, 20)).toBe(415);
      expect(res.json().error).toBe('UNSUPPORTED_MEDIA_TYPE');
    }
    expect((await pool.query('SELECT 1 FROM source_media WHERE project_id = $1', [id])).rowCount).toBe(0);
    expect((await fs.readdir(path.join(storageDir, 'projects', id)).catch(() => []))).toEqual([]);
  });

  it('ends the old session when the same browser signs in again', async () => {
    const before = await login('twice@example.com');
    const again = await app.inject({ method: 'POST', url: '/api/auth/dev', headers: { ...before, origin: ORIGIN }, payload: { email: 'twice@example.com', name: 'T' } });
    expect(again.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: before })).statusCode).toBe(401);
  });

  it('opens the professional montage to subscribers only', async () => {
    const kim = { ...(await login('kim-pro@example.com')), origin: ORIGIN };
    const ask = () => app.inject({ method: 'POST', url: '/api/projects', remoteAddress: '10.9.9.8', headers: kim, payload: { title: 'x', settings: { purpose: 'montage', proMontage: true } } });
    const may = async () => (await app.inject({ method: 'GET', url: '/api/me', headers: kim })).json().user.limits.proMontage;
    const set = (sql: string) => pool.query(`UPDATE users SET ${sql} WHERE email = 'kim-pro@example.com'`);
    await set(`access_until = NOW() + INTERVAL '2 days', plan_tier = NULL`);
    expect(await may()).toBe(false);
    expect((await ask()).json().error).toBe('PRO_MONTAGE_PLAN');
    await set(`plan_tier = 'starter'`);
    expect(await may()).toBe(true);
    const made = await ask();
    expect(made.statusCode).toBe(201);
    // A subscription that ended closes it again, on a project that already has it too.
    await set(`access_until = NOW() - INTERVAL '1 hour'`);
    expect((await app.inject({ method: 'PATCH', url: `/api/projects/${made.json().project.id}`, headers: kim, payload: { settings: { purpose: 'montage', proMontage: true } } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PATCH', url: `/api/projects/${made.json().project.id}`, headers: kim, payload: { settings: { purpose: 'montage' } } })).statusCode).toBe(200);
  });

  it('edits a short video as one reel: silences out, signs in, nothing ranked', async () => {
    const sam = { ...(await login('sam-montage@example.com')), origin: ORIGIN };
    const { runJob } = await import('../workers/media-worker/processors');
    const asked: string[][] = [];
    const deps = {
      db: pool, queue,
      storage: { downloadToFile: (key: string, file: string) => fs.copyFile(path.join(storageDir, key), file), uploadFile: (key: string, file: string) => storage.uploadStream(key, createReadStream(file)) },
      transcriber: { transcribe: async () => ({ language: 'arabic', segments: [{ start: 0, end: 4, text: 'أكبر غلطة عملتها.' }, { start: 6, end: 10, text: 'دفعت 500 دولار.' }] }) },
      scorer: { scoreAndEnrich: async () => { throw new Error('a montage ranks nothing'); } },
      montageDirector: { pick: async (lines: string[]) => { asked.push(lines); return [{ line: 0, words: 'أكبر غلطة', icon: 'cross' }]; } },
      downloadRemote: async () => { throw new Error('not used'); }, maxSourceMinutes: 60, ffmpegPreset: 'ultrafast', renderMaxSide: 640,
    } as any;
    const make = async (seconds: number, size = '320x180') => {
      const id = (await app.inject({ method: 'POST', url: '/api/projects', remoteAddress: '10.9.9.9', headers: sam, payload: { title: 'فيديو قصير', settings: { purpose: 'montage', outputLanguage: 'ar', captionStyle: 'highlight' } } })).json().project.id;
      const file = path.join(storageDir, `montage-${seconds}.mp4`);
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc=s=${size}:r=${size === '320x180' ? 10 : 1}:d=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`,
        '-af', "volume=enable='between(t,4,6)':volume=0", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file]);
      const body = Buffer.concat([Buffer.from('--b\r\nContent-Disposition: form-data; name="rightsConfirmed"\r\n\r\ntrue\r\n--b\r\nContent-Disposition: form-data; name="file"; filename="m.mp4"\r\nContent-Type: video/mp4\r\n\r\n'), await fs.readFile(file), Buffer.from('\r\n--b--\r\n')]);
      expect((await app.inject({ method: 'POST', url: `/api/projects/${id}/source/upload`, payload: body, headers: { ...sam, 'content-type': 'multipart/form-data; boundary=b' } })).statusCode).toBe(200);
      expect((await app.inject({ method: 'POST', url: `/api/projects/${id}/process`, headers: { ...sam, 'idempotency-key': `montage-key-${seconds}` } })).statusCode).toBe(202);
      return id;
    };
    const run = (id: string, name: string) => runJob(deps, [...queued].reverse().find((q) => q.name === name && q.data.projectId === id)!.data, { isFinal: false });

    const id = await make(10);
    for (const step of ['ingest', 'analyze', 'render_batch']) await run(id, step);
    const detail = (await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: sam })).json();
    expect(detail.project.status).toBe('completed');
    expect(detail.clips).toHaveLength(1);
    expect(detail.clips[0].title).toBe('فيديو قصير');
    expect(detail.clips[0].score).toBeNull();
    expect(asked).toHaveLength(1);
    const reel = path.join(storageDir, `projects/${id}/clips/${detail.clips[0].id}-9x16.mp4`);
    const long = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', reel]).toString());
    expect(long).toBeGreaterThan(7.5); // ten seconds, less the two silent ones
    expect(long).toBeLessThan(8.6);

    const tooLong = await make(303);
    await run(tooLong, 'ingest').catch(() => {});
    expect((await app.inject({ method: 'GET', url: `/api/projects/${tooLong}`, headers: sam })).json().project.status).toBe('failed');

    // A picture bigger than the server's memory can take is refused before anything opens it.
    const huge = await make(1, '6000x3400');
    await run(huge, 'ingest').catch(() => {});
    const refused = (await app.inject({ method: 'GET', url: `/api/projects/${huge}`, headers: sam })).json();
    expect([refused.project.status, refused.jobs[0].error_code]).toEqual(['failed', 'VIDEO_TOO_BIG_PICTURE']);
  });

  it('writes down a whole video, corrects it, translates it, and cuts a reel out of the text', async () => {
    const eve = { ...(await login('eve-text@example.com')), origin: ORIGIN };
    const other = { ...(await login('mallory-text@example.com')), origin: ORIGIN };
    const { runJob } = await import('../workers/media-worker/processors');
    let writerFails = false;
    const deps = {
      db: pool, queue,
      storage: { downloadToFile: (key: string, file: string) => fs.copyFile(path.join(storageDir, key), file), uploadFile: (key: string, file: string) => storage.uploadStream(key, createReadStream(file)) },
      transcriber: { transcribe: async () => ({ language: 'arabic', segments: Array.from({ length: 6 }, (_, i) => ({ start: i * 5, end: i * 5 + 5, text: `جملة رقم ${i}.`, words: [{ start: i * 5, end: i * 5 + 1, word: 'جملة' }] })) }) },
      scorer: { scoreAndEnrich: async () => [] },
      transcriptWriter: {
        readPart: async () => ({ gist: 'g', points: ['نقطة'], chapters: [{ line: 0, title: 'البداية' }], quotes: [{ from: 1, to: 2 }] }),
        sumUp: async () => ({ summary: 'ملخص', points: ['نقطة'], titles: ['عنوان'], post: 'منشور' }),
        translate: async (lines: string[]) => { if (writerFails) throw new Error('LLM_HTTP_500'); return lines.map((l) => `EN ${l}`); },
      },
      downloadRemote: async () => { throw new Error('not used'); }, maxSourceMinutes: 60, ffmpegPreset: 'ultrafast', renderMaxSide: 640,
    } as any;
    const make = async (name: string, type: string, args: string[], purpose: string) => {
      const id = (await app.inject({ method: 'POST', url: '/api/projects', headers: eve, payload: { title: 'حلقة', settings: { purpose, outputLanguage: 'ar', captions: false } } })).json().project.id;
      const file = path.join(storageDir, name);
      execFileSync('ffmpeg', ['-y', '-v', 'error', ...args, file]);
      const body = Buffer.concat([Buffer.from(`--b\r\nContent-Disposition: form-data; name="rightsConfirmed"\r\n\r\ntrue\r\n--b\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`), await fs.readFile(file), Buffer.from('\r\n--b--\r\n')]);
      const up = await app.inject({ method: 'POST', url: `/api/projects/${id}/source/upload`, payload: body, headers: { ...eve, 'content-type': 'multipart/form-data; boundary=b' } });
      return { id, up };
    };
    const run = async (id: string, name: string, isFinal = false) => runJob(deps, [...queued].reverse().find((q) => q.name === name && q.data.projectId === id)!.data, { isFinal });
    const sound = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=30'];

    // Sound alone is refused for reels, welcome for text; but no reel can come out of it.
    expect((await make('a.mp3', 'audio/mpeg', sound, 'reels')).up.statusCode).toBe(415);
    const audio = await make('b.mp3', 'audio/mpeg', sound, 'text');
    expect(audio.up.statusCode, audio.up.body).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/api/projects/${audio.id}/process`, headers: eve })).statusCode).toBe(202);
    await run(audio.id, 'ingest');
    await run(audio.id, 'write');
    expect((await app.inject({ method: 'POST', url: `/api/projects/${audio.id}/transcript/reel`, headers: eve, payload: { from: 0, to: 1 } })).json().error).toBe('NO_VIDEO_TRACK');

    const { id } = await make('c.mp4', 'video/mp4', ['-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=10:duration=30', ...sound, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest'], 'text');
    await app.inject({ method: 'POST', url: `/api/projects/${id}/process`, headers: eve });
    await run(id, 'ingest');
    expect(queued.some((q) => q.name === 'analyze' && q.data.projectId === id)).toBe(false); // only the text was asked for
    const url = `/api/projects/${id}/transcript`;
    const get = async () => (await app.inject({ method: 'GET', url, headers: eve })).json();
    expect((await get()).lines.length).toBe(6); // readable while the summary is still being written
    await run(id, 'write');
    let page = await get();
    expect(page.project).toMatchObject({ status: 'completed', purpose: 'text' });
    expect(page.outputs[0]).toMatchObject({ kind: 'notes', status: 'ready', content: { summary: 'ملخص', chapters: [{ start: 0, title: 'البداية' }], quotes: [{ from: 1, to: 2, text: 'جملة رقم 1. جملة رقم 2.' }] } });

    // Nobody else can read, change or download it.
    for (const [method, path_, payload] of [['GET', url], ['GET', `${url}/file`], ['PUT', `${url}/lines/0`, { text: 'x' }], ['POST', `${url}/write`, { kind: 'notes', language: 'ar' }], ['POST', `${url}/reel`, { from: 0, to: 1 }], ['POST', `${url}/best-reels`, {}]] as const)
      expect((await app.inject({ method, url: path_, headers: other, ...(payload ? { payload } : {}) })).statusCode).toBe(404);

    expect((await app.inject({ method: 'PUT', url: `${url}/lines/1`, headers: eve, payload: { text: "  جملة '\"مصححة  " } })).json().text).toBe("جملة '\"مصححة");
    expect((await app.inject({ method: 'PUT', url: `${url}/lines/99`, headers: eve, payload: { text: 'x' } })).statusCode).toBe(404);
    expect((await pool.query('SELECT segments->1 AS s FROM transcripts WHERE project_id = $1', [id])).rows[0].s).toEqual({ start: 5, end: 10, text: "جملة '\"مصححة" });

    // A translation that fails leaves the text usable and can be asked for again.
    const ask = () => app.inject({ method: 'POST', url: `${url}/write`, headers: eve, payload: { kind: 'translation', language: 'en' } });
    expect((await ask()).statusCode).toBe(202);
    expect((await ask()).statusCode).toBe(409);
    writerFails = true;
    await run(id, 'write', true).catch(() => {});
    page = await get();
    expect([page.project.status, page.outputs.find((o: any) => o.kind === 'translation').status]).toEqual(['completed', 'failed']);
    writerFails = false;
    await ask();
    await run(id, 'write');
    const file = async (q: string) => app.inject({ method: 'GET', url: `${url}/file?${q}`, headers: eve });
    expect((await file('format=srt&language=en')).body).toContain('EN جملة رقم 0.');
    expect((await file('format=txt&times=1')).body).toContain('[00:00] ');
    expect((await file('format=docx')).rawPayload.subarray(0, 2).toString()).toBe('PK');
    expect((await file('format=txt&language=fr')).statusCode).toBe(404);

    // Lines 1 to 2 become a real exported reel.
    expect((await app.inject({ method: 'POST', url: `${url}/reel`, headers: eve, payload: { from: 2, to: 1 } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `${url}/reel`, headers: eve, payload: { from: 1, to: 2 } })).statusCode).toBe(202);
    await run(id, 'render');
    const detail = (await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: eve })).json();
    expect(detail.hasTranscript).toBe(true);
    expect(detail.clips[0]).toMatchObject({ score: null, rank: 1, renders: [expect.objectContaining({ aspectRatio: '9:16' })] });
    expect([Number(detail.clips[0].start_time), Number(detail.clips[0].end_time)]).toEqual([5, 15]);
    const list = (await app.inject({ method: 'GET', url: '/api/projects?purpose=text', headers: eve })).json();
    expect(list.projects.map((p: any) => p.purpose)).toEqual(['text', 'text']);
    expect(list.total).toBe(2);
    // A new video put in its place: the old words must not cut it.
    await pool.query('UPDATE source_media SET duration_seconds = NULL WHERE project_id = $1', [id]);
    expect((await app.inject({ method: 'POST', url: `${url}/reel`, headers: eve, payload: { from: 0, to: 1 } })).json().error).toBe('TRANSCRIPT_MISSING');
    await pool.query('UPDATE source_media SET duration_seconds = 30 WHERE project_id = $1', [id]);
    // Free accounts keep their number of reels per video.
    await pool.query(`UPDATE users SET access_until = NOW() - INTERVAL '1 day' WHERE email = 'eve-text@example.com'`);
    await pool.query(`INSERT INTO clip_candidates (project_id, start_time, end_time, rank) VALUES ($1, 0, 5, 2), ($1, 5, 10, 3)`, [id]);
    expect((await app.inject({ method: 'POST', url: `${url}/reel`, headers: eve, payload: { from: 0, to: 1 } })).json().error).toBe('REELS_LIMIT');
  });

  describe('trying it without signing in', () => {
    const start = async (from = '10.1.1.1') => {
      const res = await app.inject({ method: 'POST', url: '/api/try', remoteAddress: from, headers: { origin: ORIGIN }, payload: { locale: 'ar' } });
      const cookie = res.cookies.find((c) => c.name === 'clipora_session');
      return { status: res.statusCode, body: res.json(), cookie, h: { cookie: `clipora_session=${cookie?.value}`, origin: ORIGIN } };
    };
    const addLink = (id: string, h: any) => app.inject({ method: 'POST', url: `/api/projects/${id}/source/url`, headers: h, payload: { url: 'https://youtu.be/AAAAAAAAAAA', rightsConfirmed: true } });

    it('gives one video, only the listed routes, and hands the project over on sign-in', async () => {
      const g = await start();
      expect(g.status).toBe(201);
      expect(g.cookie!.maxAge).toBe(24 * 3600);
      const id = g.body.projectId;
      // Asking again keeps the same one.
      for (let i = 0; i < 17; i++) expect((await app.inject({ method: 'POST', url: '/api/try', headers: g.h, payload: {} })).json().projectId).toBe(id); // starting again is never counted against them
      const me = (await app.inject({ method: 'GET', url: '/api/me', headers: g.h })).json().user;
      expect(me).toMatchObject({ guest: true, isOwner: false, limits: { plan: 'guest', dailyProcessing: 1, maxUploadMb: 300 } });

      const refused: [string, string][] = [
        ['GET', '/api/projects'], ['POST', '/api/projects'], ['PATCH', `/api/projects/${id}`], ['DELETE', `/api/projects/${id}`],
        ['POST', `/api/projects/${id}/more`], ['POST', `/api/projects/${id}/render-all`], ['GET', '/api/campaigns'], ['GET', '/api/admin/users'],
        ['POST', '/api/subscription-requests'], ['POST', '/api/support/reports'], ['POST', '/api/extension-requests'], ['POST', '/api/feedback/trial'], ['PATCH', '/api/me'],
      ];
      for (const [method, url] of refused) {
        const r = await app.inject({ method: method as any, url, headers: g.h, ...(method === 'GET' || method === 'DELETE' ? {} : { payload: {} }) });
        expect([url, r.statusCode, r.json().error]).toEqual([url, 403, 'SIGN_IN_NEEDED']);
      }
      // Somebody else's project stays invisible, in both directions.
      const alice = await login('alice@example.com');
      const hers = (await app.inject({ method: 'POST', url: '/api/projects', headers: alice, payload: { title: 'hers' } })).json().project.id;
      expect((await app.inject({ method: 'GET', url: `/api/projects/${hers}`, headers: g.h })).statusCode).toBe(404);
      expect((await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: alice })).statusCode).toBe(404);

      expect((await addLink(id, g.h)).statusCode).toBe(200);
      expect((await app.inject({ method: 'POST', url: `/api/projects/${id}/process`, headers: { ...g.h, 'idempotency-key': 'process-try-1' } })).statusCode).toBe(202);
      await pool.query(`UPDATE analysis_jobs SET status = 'completed' WHERE project_id = $1`, [id]);
      await pool.query(`UPDATE projects SET status = 'completed' WHERE id = $1`, [id]);
      const second = await app.inject({ method: 'POST', url: `/api/projects/${id}/process`, headers: { ...g.h, 'idempotency-key': 'process-try-2' } });
      expect([second.statusCode, second.json().error]).toEqual([429, 'DAILY_LIMIT_REACHED']);

      // Signing in with Google from the same browser keeps the result and ends the guest session.
      const cfg = await app.inject({ method: 'GET', url: '/api/auth/config', headers: g.h });
      const nonce = cfg.cookies.find((c) => c.name === 'clipora_g_nonce')!.value;
      const signed = await app.inject({ method: 'POST', url: '/api/auth/google', headers: { origin: ORIGIN, cookie: `${g.h.cookie}; clipora_g_nonce=${nonce}` }, payload: { credential: 'google-keeper-token-xxxxxxxx' } });
      expect(signed.statusCode).toBe(200);
      const keeper = { cookie: `clipora_session=${signed.cookies.find((c) => c.name === 'clipora_session')!.value}` };
      expect((await app.inject({ method: 'GET', url: `/api/projects/${id}`, headers: keeper })).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: '/api/me', headers: g.h })).statusCode).toBe(401);
      expect((await app.inject({ method: 'POST', url: '/api/try', headers: { ...keeper, origin: ORIGIN }, payload: {} })).json().error).toBe('ALREADY_SIGNED_IN');
    });

    it('never gives out more places than the day has, however fast they arrive', async () => {
      await pool.query(`INSERT INTO users (display_name, email, is_guest, guest_started_at) SELECT 'g', 'cap' || n || '@guest.clipora.local', TRUE, NOW() FROM generate_series(1, 5) n`);
      const guests = [await start('10.1.1.2'), await start('10.1.1.3'), await start('10.1.1.4'), await start('10.1.1.5')]; // one place already used above, five here: two left
      expect(guests.map((g) => g.status)).toEqual([201, 201, 201, 201]);
      const codes = (await Promise.all(guests.map((g) => addLink(g.body.projectId, g.h)))).map((r) => r.statusCode).sort();
      expect(codes).toEqual([200, 200, 429, 429]);
      expect((await app.inject({ method: 'GET', url: '/api/try' })).json().open).toBe(false);
      expect((await start('10.1.1.6')).body.error).toBe('TRY_FULL');
      // One address can only ask a few times a day.
      let last;
      for (let i = 0; i < 16; i++) last = await app.inject({ method: 'POST', url: '/api/try', remoteAddress: '10.1.1.7', headers: { origin: ORIGIN }, payload: {} });
      expect([last!.statusCode, last!.json().error, last!.headers['x-ratelimit-remaining']]).toEqual([429, 'TRY_FULL', '0']);
    });
  });

  it('marks the project failed with a clear code on a corrupt upload', async () => {
    const alice = await login('alice@example.com');
    const id = (await app.inject({ method: 'POST', url: '/api/projects', headers: alice, payload: { title: 'bad' } })).json().project.id;
    const boundary = 'b';
    const body = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="rightsConfirmed"\r\n\r\ntrue\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.mp4"\r\nContent-Type: video/mp4\r\n\r\n\0\0\0\x18ftypisom not really a video\r\n--${boundary}--\r\n`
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
