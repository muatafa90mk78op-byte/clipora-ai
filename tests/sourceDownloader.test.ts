import { describe, it, expect } from 'vitest';
import { cookiesExpired, downloadAttempts, isVideoGone, sourceFormat } from '../workers/media-worker/sourceDownloader';

describe('YouTube download attempts', () => {
  it('tries several players, and finally without expired cookies', () => {
    const withCookies = downloadAttempts('youtube', true);
    expect(withCookies.map((a) => a.name)).toEqual(['default', 'tv', 'mobile', 'no-cookies']);
    expect(withCookies.at(-1)!.cookies).toBe(false);
    expect(downloadAttempts('youtube', false).every((a) => !a.cookies)).toBe(true);
    expect(downloadAttempts('youtube', false)).toHaveLength(3);
  });
  it('tries other sites once, as before', () => {
    expect(downloadAttempts('instagram', true)).toEqual([{ name: 'default', cookies: false, extra: [] }]);
  });
  it('tells a gone video and expired cookies apart from a refusal', () => {
    expect(isVideoGone('ERROR: [youtube] x: Video unavailable')).toBe(true);
    expect(isVideoGone("Sign in to confirm you're not a bot")).toBe(false);
    expect(cookiesExpired('The provided YouTube account cookies are no longer valid.')).toBe(true);
    expect(cookiesExpired('HTTP Error 429: Too Many Requests')).toBe(false);
  });
  it('asks for a sharp copy only while it is small enough, then 720p', () => {
    const f = sourceFormat(1080, 300).split('/');
    expect(f[0]).toBe('bv*[height=1080][ext=mp4][vcodec^=avc1][filesize<300M]+ba[ext=m4a]');
    expect(f[1]).toContain('height<=720');
    expect(sourceFormat(2160, 900)).toMatch(/^bv\*\[height=2160\]/);
    expect(sourceFormat(1080, 0)).toBe(sourceFormat(720, 300));
  });
});
