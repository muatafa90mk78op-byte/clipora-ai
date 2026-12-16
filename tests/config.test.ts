import { describe, it, expect, vi } from 'vitest';

describe('config', () => {
  it('injects DATABASE_PASSWORD into DATABASE_URL, URL-encoded', async () => {
    vi.resetModules();
    vi.stubEnv('DATABASE_URL', 'postgres://postgres.ref@pooler.example.com:5432/postgres?sslmode=require');
    vi.stubEnv('DATABASE_PASSWORD', 'p@ss/w:rd#1');
    const { getConfig } = await import('../packages/server-common/config');
    const url = new URL(getConfig().DATABASE_URL);
    expect(decodeURIComponent(url.password)).toBe('p@ss/w:rd#1');
    expect(url.username).toBe('postgres.ref');
    expect(url.searchParams.get('sslmode')).toBe('require');
    vi.unstubAllEnvs();
  });
});
