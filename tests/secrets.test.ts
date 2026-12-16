import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, normalizeYoutubeCookies } from '../packages/server-common/secrets';

const SAMPLE = [
  '# Netscape HTTP Cookie File',
  '.youtube.com\tTRUE\t/\tTRUE\t1800000000\tLOGIN_INFO\tabc',
  '#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1800000000\tSID\tdef',
  '.google.com\tTRUE\t/\tTRUE\t1800000000\tNID\tghi',
  '.evil.example\tTRUE\t/\tTRUE\t1800000000\tX\tshould-drop',
  '',
].join('\r\n');

describe('app secrets', () => {
  it('round-trips with AES-GCM and rejects the wrong key or tampering', () => {
    const master = 'm'.repeat(40);
    const enc = encryptSecret(master, 'hello');
    expect(enc).not.toContain('hello');
    expect(decryptSecret(master, enc)).toBe('hello');
    expect(() => decryptSecret('x'.repeat(40), enc)).toThrow();
    const parts = enc.split('.');
    parts[3] = Buffer.from('tampered').toString('base64');
    expect(() => decryptSecret(master, parts.join('.'))).toThrow();
  });

  it('keeps only YouTube/Google cookie lines', () => {
    const out = normalizeYoutubeCookies(SAMPLE);
    expect(out).toContain('LOGIN_INFO');
    expect(out).toContain('#HttpOnly_.youtube.com');
    expect(out).toContain('NID');
    expect(out).not.toContain('evil');
    expect(out).not.toContain('\r');
  });

  it('rejects text that is not a YouTube cookies export', () => {
    expect(() => normalizeYoutubeCookies('hello world this is not cookies')).toThrow('COOKIES_INVALID');
    expect(() => normalizeYoutubeCookies('.google.com\tTRUE\t/\tTRUE\t1\tNID\tx')).toThrow('COOKIES_INVALID');
  });
});
