import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { socialPlatforms, openTokens, sealTokens, pkcePair, mediaLink, signMediaLink, SocialError, type FetchFn } from '../packages/server-common/social';

const client = { id: 'app-id', secret: 'app-secret' };
const mods = socialPlatforms({ META_GRAPH_VERSION: 'v23.0' });
let video: { filePath: string; size: number; publicUrl: string };

beforeAll(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'social-test-'));
  const filePath = path.join(dir, 'reel.mp4');
  await fs.writeFile(filePath, Buffer.alloc(9 * 1024 * 1024, 7)); // 9 MB: X sends it in 3 parts
  video = { filePath, size: 9 * 1024 * 1024, publicUrl: 'https://clipora.example/api/social/media/x.mp4?sig=1' };
});

/** A fake platform: answers by URL pattern and records every request. */
function fakeFetch(routes: Array<[RegExp, (url: string, init: RequestInit) => unknown]>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (input: any, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const route = routes.find(([re]) => re.test(url));
    if (!route) return new Response(JSON.stringify({ error: 'no route' }), { status: 404 });
    const out = route[1](url, init);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as FetchFn;
  return { f, calls };
}

const account = (meta: Record<string, unknown> = {}) => ({ externalId: 'acct-1', tokens: { accessToken: 'tok', refreshToken: 'ref', expiresAt: Date.now() + 3600_000 }, meta });

describe('linking accounts', () => {
  it('builds sign-in links with state (and PKCE where the platform needs it)', () => {
    const { challenge } = pkcePair();
    const yt = new URL(mods.youtube.authorizeUrl(client, 'https://site/cb', 'st8', challenge));
    expect(yt.searchParams.get('code_challenge')).toBe(challenge);
    expect(yt.searchParams.get('access_type')).toBe('offline');
    expect(new URL(mods.x.authorizeUrl(client, 'https://site/cb', 'st8', challenge)).searchParams.get('code_challenge_method')).toBe('S256');
    expect(new URL(mods.tiktok.authorizeUrl(client, 'https://site/cb', 'st8')).searchParams.get('scope')).toBe('user.info.basic,video.publish');
    expect(new URL(mods.instagram.authorizeUrl(client, 'https://site/cb', 'st8')).searchParams.get('state')).toBe('st8');
    expect(mods.facebook.authorizeUrl(client, 'https://site/cb', 'st8')).toContain('/v23.0/dialog/oauth');
  });

  it('turns an Instagram code into a long-lived token and the account name', async () => {
    const { f } = fakeFetch([
      [/api\.instagram\.com\/oauth\/access_token/, () => ({ data: [{ access_token: 'short', user_id: 17 }] })],
      [/graph\.instagram\.com\/access_token/, () => ({ access_token: 'long', expires_in: 5184000 })],
      [/graph\.instagram\.com\/v23\.0\/me/, () => ({ user_id: '1784', username: 'clipora' })],
    ]);
    const [a] = await mods.instagram.exchange(client, 'https://site/cb', 'code', undefined, f);
    expect(a).toMatchObject({ externalId: '1784', displayName: '@clipora', tokens: { accessToken: 'long' } });
    expect(a.tokens.expiresAt).toBeGreaterThan(Date.now() + 50 * 86400_000);
  });

  it('links every Facebook Page the person manages as its own account', async () => {
    const { f } = fakeFetch([
      [/oauth\/access_token\?client_id/, () => ({ access_token: 'short' })],
      [/fb_exchange_token/, () => ({ access_token: 'long' })],
      [/me\/accounts/, () => ({ data: [{ id: '11', name: 'Page A', access_token: 'pa' }, { id: '22', name: 'Page B', access_token: 'pb' }] })],
    ]);
    const pages = await mods.facebook.exchange(client, 'https://site/cb', 'code', undefined, f);
    expect(pages.map((p) => [p.externalId, p.displayName, p.tokens.accessToken])).toEqual([['11', 'Page A', 'pa'], ['22', 'Page B', 'pb']]);
  });

  it('refreshes expiring tokens and keeps fresh ones', async () => {
    const { f, calls } = fakeFetch([[/oauth2\.googleapis\.com\/token/, () => ({ access_token: 'new', expires_in: 3600 })]]);
    expect(await mods.youtube.refresh!(client, { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3600_000 }, f)).toBeNull();
    const fresh = await mods.youtube.refresh!(client, { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 60_000 }, f);
    expect(fresh).toMatchObject({ accessToken: 'new', refreshToken: 'r' });
    expect(String(calls[0].init.body)).toContain('grant_type=refresh_token');
  });

  it('keeps tokens encrypted at rest', () => {
    const sealed = sealTokens('master-secret-0123456789-0123456789', { accessToken: 'very-secret' });
    expect(sealed).not.toContain('very-secret');
    expect(openTokens('master-secret-0123456789-0123456789', sealed).accessToken).toBe('very-secret');
  });
});

describe('publishing', () => {
  it('Instagram: container from the video link, waits until ready, publishes, returns the permalink', async () => {
    let checks = 0;
    const { f, calls } = fakeFetch([
      [/acct-1\/media_publish/, () => ({ id: 'M1' })],
      [/acct-1\/media$/, () => ({ id: 'C1' })],
      [/C1\?/, () => ({ status_code: ++checks < 2 ? 'IN_PROGRESS' : 'FINISHED' })],
      [/M1\?/, () => ({ permalink: 'https://www.instagram.com/reel/abc/' })],
    ]);
    const out = await mods.instagram.publish({ client, account: account(), video, caption: 'سطر أول', fetch: f, pollMs: 0 });
    expect(out).toEqual({ externalId: 'M1', url: 'https://www.instagram.com/reel/abc/' });
    const create = new URLSearchParams(String(calls[0].init.body));
    expect(create.get('media_type')).toBe('REELS');
    expect(create.get('video_url')).toBe(video.publicUrl);
    expect(create.get('caption')).toBe('سطر أول');
  });

  it('Instagram: a rejected video is reported, not published', async () => {
    const { f } = fakeFetch([[/acct-1\/media$/, () => ({ id: 'C1' })], [/C1\?/, () => ({ status_code: 'ERROR', status: 'bad format' })]]);
    await expect(mods.instagram.publish({ client, account: account(), video, caption: 'x', fetch: f, pollMs: 0 })).rejects.toThrow('PLATFORM_REJECTED_VIDEO');
  });

  it('Facebook: Reels upload in three steps with the description', async () => {
    const { f, calls } = fakeFetch([
      [/video_reels/, (_u, init) => (String(init.body).includes('upload_phase=start') ? { video_id: 'V9', upload_url: 'https://rupload.facebook.com/video-upload/v23.0/V9' } : { success: true })],
      [/rupload\.facebook\.com/, () => ({ success: true })],
    ]);
    const out = await mods.facebook.publish({ client, account: account(), video, caption: 'وصف', fetch: f });
    expect(out.url).toBe('https://www.facebook.com/reel/V9');
    expect((calls[1].init.headers as Record<string, string>).file_url).toBe(video.publicUrl);
    expect(new URLSearchParams(String(calls[2].init.body)).get('description')).toBe('وصف');
  });

  it('TikTok: uploads the file and reports a private post when the app is not audited yet', async () => {
    const { f, calls } = fakeFetch([
      [/creator_info/, () => ({ data: { privacy_level_options: ['SELF_ONLY'], creator_username: 'me' }, error: { code: 'ok' } })],
      [/video\/init/, () => ({ data: { publish_id: 'P1', upload_url: 'https://upload.tiktokapis.com/u/1' }, error: { code: 'ok' } })],
      [/upload\.tiktokapis\.com/, () => new Response(null, { status: 201 })],
      [/status\/fetch/, () => ({ data: { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [] }, error: { code: 'ok' } })],
    ]);
    const out = await mods.tiktok.publish({ client, account: account(), video, caption: 'ت'.repeat(3000), fetch: f, pollMs: 0 });
    expect(out.private).toBe(true);
    const init = JSON.parse(String(calls[1].init.body));
    expect(init.post_info.privacy_level).toBe('SELF_ONLY');
    expect(Array.from(init.post_info.title as string)).toHaveLength(2200);
    expect(init.source_info).toEqual({ source: 'FILE_UPLOAD', video_size: video.size, chunk_size: video.size, total_chunk_count: 1 });
    expect((calls[2].init.headers as Record<string, string>)['Content-Range']).toBe(`bytes 0-${video.size - 1}/${video.size}`);
  });

  it('TikTok: explains the private-account rule for unaudited apps', async () => {
    const { f } = fakeFetch([
      [/creator_info/, () => ({ data: { privacy_level_options: ['SELF_ONLY'] }, error: { code: 'ok' } })],
      [/video\/init/, () => ({ error: { code: 'unaudited_client_can_only_post_to_private_accounts', message: 'x' } })],
    ]);
    await expect(mods.tiktok.publish({ client, account: account(), video, caption: 'x', fetch: f, pollMs: 0 })).rejects.toThrow('TIKTOK_PRIVATE_ACCOUNT_NEEDED');
  });

  it('YouTube: resumable upload with the Shorts title and the description', async () => {
    const { f, calls } = fakeFetch([
      [/upload\/youtube\/v3\/videos\?uploadType=resumable/, () => new Response(null, { status: 200, headers: { location: 'https://www.googleapis.com/upload/session/1' } })],
      [/upload\/session\/1/, () => ({ id: 'YT1', status: { privacyStatus: 'public' } })],
    ]);
    const out = await mods.youtube.publish({ client, account: account(), video, caption: 'desc', title: 'Title #Shorts', fetch: f });
    expect(out).toEqual({ externalId: 'YT1', url: 'https://youtube.com/shorts/YT1', private: false });
    expect(JSON.parse(String(calls[0].init.body)).snippet).toMatchObject({ title: 'Title #Shorts', description: 'desc' });
    expect((calls[1].init.body as Uint8Array).length).toBe(video.size);
  });

  it('YouTube: an expired login asks to reconnect', async () => {
    const { f } = fakeFetch([[/uploadType=resumable/, () => new Response('{"error":"auth"}', { status: 401 })]]);
    await expect(mods.youtube.publish({ client, account: account(), video, caption: 'd', fetch: f })).rejects.toThrow('ACCOUNT_RECONNECT_NEEDED');
  });

  it('X: chunked media upload, waits for processing, then posts', async () => {
    let status = 0;
    const { f, calls } = fakeFetch([
      [/media\/upload\/initialize/, () => ({ data: { id: 'MX' } })],
      [/media\/upload\/MX\/append/, () => new Response(null, { status: 204 })],
      [/media\/upload\/MX\/finalize/, () => ({ data: { processing_info: { state: 'pending', check_after_secs: 1 } } })],
      [/command=STATUS/, () => ({ data: { processing_info: { state: ++status < 2 ? 'in_progress' : 'succeeded' } } })],
      [/2\/tweets/, () => ({ data: { id: 'T1' } })],
    ]);
    const out = await mods.x.publish({ client, account: account({ username: 'clipora' }), video, caption: 'نص', fetch: f, pollMs: 0 });
    expect(out.url).toBe('https://x.com/clipora/status/T1');
    expect(calls.filter((c) => /append/.test(c.url))).toHaveLength(3);
    expect(JSON.parse(String(calls.at(-1)!.init.body))).toEqual({ text: 'نص', media: { media_ids: ['MX'] } });
  });

  it('maps platform failures to clear codes', async () => {
    const { f } = fakeFetch([[/media\/upload\/initialize/, () => new Response('{"title":"Too Many Requests"}', { status: 429 })]]);
    const err = await mods.x.publish({ client, account: account(), video, caption: 'x', fetch: f, pollMs: 0 }).catch((e) => e);
    expect(err).toBeInstanceOf(SocialError);
    expect(err.message).toBe('PLATFORM_RATE_LIMITED');
  });
});

describe('signed video links', () => {
  it('are bound to one post and expire', () => {
    const link = new URL(mediaLink('https://site.example/', 'secret-secret-secret-secret-secret', 'post-1'));
    expect(link.pathname).toBe('/api/social/media/post-1.mp4');
    const exp = Number(link.searchParams.get('exp'));
    expect(exp).toBeGreaterThan(Date.now() / 1000);
    expect(link.searchParams.get('sig')).toBe(signMediaLink('secret-secret-secret-secret-secret', 'post-1', exp));
    expect(signMediaLink('secret-secret-secret-secret-secret', 'post-2', exp)).not.toBe(link.searchParams.get('sig'));
  });
});
