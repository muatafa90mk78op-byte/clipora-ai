import { describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { extractDocText } from '../apps/api/docText';
import { dailyCounter } from '../apps/api/usageLimits';
import { verifyGoogleIdToken } from '../apps/api/authGoogle';
import { childEnv } from '../packages/server-common/childEnv';
import { sslFor } from '../packages/server-common/db';

describe('hardening', () => {
  it('never hands the app’s secrets to the programs it starts', () => {
    const env = childEnv({ PATH: '/bin', HOME: '/tmp', DATABASE_URL: 'x', DATABASE_PASSWORD: 'x', COOKIE_SECRET: 'x', GROQ_API_KEY: 'x', S3_SECRET_KEY: 'x', ACCESS_PASSWORD: 'x' });
    expect(env).toEqual({ PATH: '/bin', HOME: '/tmp' });
  });

  it('starts every program with that short environment', async () => {
    const files = ['workers/media-worker/mediaPipeline.ts', 'workers/media-worker/speechCleanup.ts', 'workers/media-worker/sourceDownloader.ts', 'workers/media-worker/campaignAnalyzer.ts', 'workers/media-worker/ytdlpUpdater.ts', 'apps/api/docText.ts'];
    for (const f of files) {
      const src = await fs.readFile(f, 'utf8');
      expect((src.match(/env: childEnv\(\)/g) ?? []).length, f).toBe((src.match(/(?<!function )(?:execFileAsync|execFile|quietExec)\(\s*['"\w]/g) ?? []).length);
    }
  });

  it('reads a hostile text file quickly', async () => {
    const t = Date.now();
    await extractDocText(Buffer.from(' '.repeat(10 * 1024 * 1024 - 1) + 'x'), 'a.txt');
    expect(Date.now() - t).toBeLessThan(2000);
  });

  it('refuses Google tokens when no client id is set', async () => {
    const before = process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_ID;
    await expect(verifyGoogleIdToken('x', 'n')).rejects.toThrow('GOOGLE_NOT_CONFIGURED');
    if (before) process.env.GOOGLE_CLIENT_ID = before;
  });

  it('encrypts the hosted database connection', () => {
    expect(sslFor('postgres://u@aws-0-x.pooler.supabase.com:6543/postgres')).toBeTruthy();
    expect(sslFor('postgres://u@aws-0-x.pooler.supabase.com:6543/postgres?sslmode=require')).toBeUndefined();
    expect(sslFor('postgres://u@localhost:5432/x')).toBeUndefined();
  });

  it('caps AI requests per person per day', () => {
    let now = 0;
    const ok = dailyCounter(() => now);
    expect([ok('a', 'u', 2), ok('a', 'u', 2), ok('a', 'u', 2), ok('a', 'v', 2)]).toEqual([true, true, false, true]);
    now = 86_400_001;
    expect(ok('a', 'u', 2)).toBe(true);
  });

  it('keeps features no page uses closed, and lets pictures in only from our own storage', async () => {
    const { buildApp } = await import('../apps/api/app');
    const { getConfig } = await import('../packages/server-common/config');
    const app = await buildApp({
      config: { ...getConfig(), NODE_ENV: 'test', DORMANT_FEATURES: false, S3_ENDPOINT: 'https://files.example.com/storage/v1/s3', S3_FORCE_PATH_STYLE: true },
      db: { query: async () => ({ rows: [], rowCount: 0 }) } as any, queue: {} as any, storage: {} as any, verifyGoogleIdToken: async () => { throw new Error('no'); },
    });
    for (const url of ['/api/campaigns', '/api/posts', '/api/social/accounts', '/api/social/callback/tiktok', '/api/social/media/x.mp4', '/api/projects/1/transcript']) {
      expect((await app.inject({ url })).statusCode, url).toBe(404);
    }
    const csp = String((await app.inject({ url: '/' })).headers['content-security-policy']);
    expect(csp).toContain("img-src 'self' data: blob: https://*.googleusercontent.com https://files.example.com;");
    expect(csp).toContain("media-src 'self' blob: https://files.example.com");
    expect(csp).not.toContain('https: ');
    await app.close();
  });

  it('pins every GitHub action to an exact version', async () => {
    for (const f of await fs.readdir('.github/workflows')) {
      for (const [, ref] of (await fs.readFile(path.join('.github/workflows', f), 'utf8')).matchAll(/uses: \S+@(\S+)/g)) expect(ref, f).toMatch(/^[0-9a-f]{40}$/);
    }
  });

  (process.env.TEST_DATABASE_URL ? it : it.skip)('keeps every table closed to the hosted web API', async () => {
    const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    try {
      const open = await pool.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND NOT rowsecurity`);
      expect(open.rows).toEqual([]);
    } finally { await pool.end(); }
    expect(await fs.readFile(path.join('infra/migrations/020_lock_data_api.sql'), 'utf8')).toContain('REVOKE ALL ON ALL TABLES');
  });
});
