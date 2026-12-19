import { describe, it, expect } from 'vitest';
import { cookiesExpired, downloadAttempts, isVideoGone } from '../workers/media-worker/sourceDownloader';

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
});
