/**
 * Social publishing: OAuth for each platform, token refresh, and the upload/publish calls.
 * Plain HTTPS calls (fetch), no SDKs. Each platform is switched on by its app keys in the environment.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type { Platform } from '../shared-types/campaignKit';
import { decryptSecret, encryptSecret } from './secrets';

export type FetchFn = typeof fetch;

export interface OAuthClient {
  id: string;
  secret: string;
}

export interface SocialTokens {
  accessToken: string;
  refreshToken?: string;
  /** Epoch ms. */
  expiresAt?: number;
}

export interface ConnectedAccount {
  externalId: string;
  displayName: string;
  tokens: SocialTokens;
  meta?: Record<string, unknown>;
}

export interface PublishInput {
  client: OAuthClient;
  account: { externalId: string; tokens: SocialTokens; meta: Record<string, any> };
  video: { filePath: string; size: number; publicUrl: string };
  caption: string;
  title?: string;
  fetch: FetchFn;
  /** Waits between status checks (tests pass 0). */
  pollMs?: number;
}

export interface PublishResult {
  externalId: string;
  url: string | null;
  /** True when the platform only allowed a private post (e.g. an app not yet reviewed by TikTok/YouTube). */
  private?: boolean;
}

export class SocialError extends Error {
  constructor(code: string, readonly detail?: string, readonly status?: number) {
    super(code);
  }
}

export interface PlatformModule {
  /** Space-separated OAuth scopes. */
  scopes: string;
  usesPkce: boolean;
  authorizeUrl(client: OAuthClient, redirectUri: string, state: string, codeChallenge?: string): string;
  exchange(client: OAuthClient, redirectUri: string, code: string, verifier: string | undefined, f: FetchFn): Promise<ConnectedAccount[]>;
  /** Returns fresh tokens, or null when the current ones are still good. */
  refresh?(client: OAuthClient, tokens: SocialTokens, f: FetchFn): Promise<SocialTokens | null>;
  publish(input: PublishInput): Promise<PublishResult>;
}

// ---------------------------------------------------------------- helpers

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const form = (data: Record<string, string>) => new URLSearchParams(data).toString();
const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };
const JSON_H = { 'Content-Type': 'application/json; charset=UTF-8' };

async function call(f: FetchFn, url: string, init: RequestInit = {}, code = 'PLATFORM_ERROR'): Promise<any> {
  let res: Response;
  try {
    res = await f(url, { ...init, signal: init.signal ?? AbortSignal.timeout(120_000) });
  } catch (e) {
    throw new SocialError('NETWORK_ERROR', e instanceof Error ? e.message : String(e));
  }
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text.slice(0, 500) };
  }
  if (!res.ok) {
    const detail = JSON.stringify(body).slice(0, 800);
    if (res.status === 401) throw new SocialError('ACCOUNT_RECONNECT_NEEDED', detail, 401);
    if (res.status === 429) throw new SocialError('PLATFORM_RATE_LIMITED', detail, 429);
    throw new SocialError(code, detail, res.status);
  }
  return body;
}

const inMs = (seconds: unknown) => (Number(seconds) > 0 ? Date.now() + Number(seconds) * 1000 : undefined);

async function readChunk(filePath: string, start: number, length: number): Promise<Buffer> {
  const fh = await fs.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, start);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(48).toString('base64url');
  return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') };
}

export const sealTokens = (secret: string, tokens: SocialTokens) => encryptSecret(secret, JSON.stringify(tokens));
export const openTokens = (secret: string, sealed: string): SocialTokens => JSON.parse(decryptSecret(secret, sealed));

// ---------------------------------------------------------------- Instagram (Instagram API with Instagram Login)

function instagram(graphVersion: string): PlatformModule {
  const G = `https://graph.instagram.com/${graphVersion}`;
  return {
    scopes: 'instagram_business_basic,instagram_business_content_publish',
    usesPkce: false,
    authorizeUrl: (c, redirectUri, state) =>
      `https://www.instagram.com/oauth/authorize?${form({ client_id: c.id, redirect_uri: redirectUri, response_type: 'code', scope: 'instagram_business_basic,instagram_business_content_publish', state })}`,
    async exchange(c, redirectUri, code, _v, f) {
      const short = await call(f, 'https://api.instagram.com/oauth/access_token', {
        method: 'POST', headers: FORM,
        body: form({ client_id: c.id, client_secret: c.secret, grant_type: 'authorization_code', redirect_uri: redirectUri, code }),
      }, 'OAUTH_EXCHANGE_FAILED');
      const first = short?.data?.[0] ?? short;
      const long = await call(f, `https://graph.instagram.com/access_token?${form({ grant_type: 'ig_exchange_token', client_secret: c.secret, access_token: first.access_token })}`, {}, 'OAUTH_EXCHANGE_FAILED');
      const me = await call(f, `${G}/me?${form({ fields: 'user_id,username', access_token: long.access_token })}`);
      return [{
        externalId: String(me.user_id ?? first.user_id),
        displayName: me.username ? `@${me.username}` : 'Instagram',
        tokens: { accessToken: long.access_token, expiresAt: inMs(long.expires_in) },
        meta: { username: me.username ?? null },
      }];
    },
    async refresh(_c, tokens, f) {
      // Long-lived tokens last 60 days; renew when under a week is left.
      if (tokens.expiresAt && tokens.expiresAt - Date.now() > 7 * 86400_000) return null;
      const r = await call(f, `https://graph.instagram.com/refresh_access_token?${form({ grant_type: 'ig_refresh_token', access_token: tokens.accessToken })}`, {}, 'ACCOUNT_RECONNECT_NEEDED');
      return { accessToken: r.access_token, expiresAt: inMs(r.expires_in) };
    },
    async publish({ account, video, caption, fetch: f, pollMs = 5000 }) {
      const token = account.tokens.accessToken;
      const container = await call(f, `${G}/${account.externalId}/media`, {
        method: 'POST', headers: FORM,
        body: form({ media_type: 'REELS', video_url: video.publicUrl, caption, share_to_feed: 'true', access_token: token }),
      });
      // Instagram fetches and processes the video; publishing works once the container is FINISHED.
      for (let i = 0; ; i++) {
        const st = await call(f, `${G}/${container.id}?${form({ fields: 'status_code,status', access_token: token })}`);
        if (st.status_code === 'FINISHED') break;
        if (st.status_code === 'ERROR' || st.status_code === 'EXPIRED') throw new SocialError('PLATFORM_REJECTED_VIDEO', JSON.stringify(st));
        if (i > 90) throw new SocialError('PLATFORM_TIMEOUT');
        await sleep(pollMs);
      }
      const media = await call(f, `${G}/${account.externalId}/media_publish`, {
        method: 'POST', headers: FORM, body: form({ creation_id: container.id, access_token: token }),
      });
      const info = await call(f, `${G}/${media.id}?${form({ fields: 'permalink', access_token: token })}`).catch(() => null);
      return { externalId: String(media.id), url: info?.permalink ?? null };
    },
  };
}

// ---------------------------------------------------------------- Facebook Pages (Reels)

function facebook(graphVersion: string): PlatformModule {
  const G = `https://graph.facebook.com/${graphVersion}`;
  const scopes = 'pages_show_list,pages_manage_posts,pages_read_engagement';
  return {
    scopes,
    usesPkce: false,
    authorizeUrl: (c, redirectUri, state) =>
      `https://www.facebook.com/${graphVersion}/dialog/oauth?${form({ client_id: c.id, redirect_uri: redirectUri, state, scope: scopes, response_type: 'code' })}`,
    async exchange(c, redirectUri, code, _v, f) {
      const short = await call(f, `${G}/oauth/access_token?${form({ client_id: c.id, client_secret: c.secret, redirect_uri: redirectUri, code })}`, {}, 'OAUTH_EXCHANGE_FAILED');
      const long = await call(f, `${G}/oauth/access_token?${form({ grant_type: 'fb_exchange_token', client_id: c.id, client_secret: c.secret, fb_exchange_token: short.access_token })}`, {}, 'OAUTH_EXCHANGE_FAILED');
      // Each Page the person manages becomes its own account; Page tokens from a long-lived user token do not expire.
      const pages = await call(f, `${G}/me/accounts?${form({ fields: 'id,name,access_token', limit: '100', access_token: long.access_token })}`);
      const list: ConnectedAccount[] = (pages?.data ?? []).map((p: any) => ({
        externalId: String(p.id),
        displayName: String(p.name ?? 'Facebook Page'),
        tokens: { accessToken: p.access_token },
        meta: { page: true },
      }));
      if (!list.length) throw new SocialError('NO_FACEBOOK_PAGE');
      return list;
    },
    async publish({ account, video, caption, fetch: f }) {
      const token = account.tokens.accessToken;
      const start = await call(f, `${G}/${account.externalId}/video_reels`, {
        method: 'POST', headers: FORM, body: form({ upload_phase: 'start', access_token: token }),
      });
      await call(f, start.upload_url ?? `https://rupload.facebook.com/video-upload/${graphVersion}/${start.video_id}`, {
        method: 'POST', headers: { Authorization: `OAuth ${token}`, file_url: video.publicUrl },
      });
      await call(f, `${G}/${account.externalId}/video_reels`, {
        method: 'POST', headers: FORM,
        body: form({ upload_phase: 'finish', video_id: String(start.video_id), video_state: 'PUBLISHED', description: caption, access_token: token }),
      });
      return { externalId: String(start.video_id), url: `https://www.facebook.com/reel/${start.video_id}` };
    },
  };
}

// ---------------------------------------------------------------- TikTok (Content Posting API, direct post)

const TT = 'https://open.tiktokapis.com/v2';

async function ttCall(f: FetchFn, url: string, token: string, body: unknown) {
  const out = await call(f, url, { method: 'POST', headers: { ...JSON_H, Authorization: `Bearer ${token}` }, body: JSON.stringify(body ?? {}) });
  if (out?.error?.code && out.error.code !== 'ok') {
    const code = out.error.code === 'unaudited_client_can_only_post_to_private_accounts' ? 'TIKTOK_PRIVATE_ACCOUNT_NEEDED' : 'PLATFORM_ERROR';
    throw new SocialError(code, JSON.stringify(out.error));
  }
  return out?.data ?? {};
}

function tiktok(): PlatformModule {
  const scopes = 'user.info.basic,video.publish';
  const tokensFrom = (t: any): SocialTokens => ({ accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: inMs(t.expires_in) });
  const token = async (f: FetchFn, body: Record<string, string>) => {
    const t = await call(f, `${TT}/oauth/token/`, { method: 'POST', headers: FORM, body: form(body) }, 'OAUTH_EXCHANGE_FAILED');
    if (t?.error) throw new SocialError('OAUTH_EXCHANGE_FAILED', JSON.stringify(t));
    return t;
  };
  return {
    scopes,
    usesPkce: false,
    authorizeUrl: (c, redirectUri, state) =>
      `https://www.tiktok.com/v2/auth/authorize/?${form({ client_key: c.id, scope: scopes, response_type: 'code', redirect_uri: redirectUri, state })}`,
    async exchange(c, redirectUri, code, _v, f) {
      const t = await token(f, { client_key: c.id, client_secret: c.secret, code, grant_type: 'authorization_code', redirect_uri: redirectUri });
      const me = await call(f, `${TT}/user/info/?fields=open_id,display_name`, { headers: { Authorization: `Bearer ${t.access_token}` } }).catch(() => null);
      return [{ externalId: String(t.open_id), displayName: me?.data?.user?.display_name ?? 'TikTok', tokens: tokensFrom(t) }];
    },
    async refresh(c, tokens, f) {
      if (tokens.expiresAt && tokens.expiresAt - Date.now() > 10 * 60_000) return null;
      if (!tokens.refreshToken) throw new SocialError('ACCOUNT_RECONNECT_NEEDED');
      return tokensFrom(await token(f, { client_key: c.id, client_secret: c.secret, grant_type: 'refresh_token', refresh_token: tokens.refreshToken }));
    },
    async publish({ account, video, caption, fetch: f, pollMs = 4000 }) {
      const tok = account.tokens.accessToken;
      const creator = await ttCall(f, `${TT}/post/publish/creator_info/query/`, tok, {});
      const options: string[] = creator.privacy_level_options ?? [];
      // Until TikTok audits the app, only private (SELF_ONLY) posts are possible.
      const privacy = options.includes('PUBLIC_TO_EVERYONE') ? 'PUBLIC_TO_EVERYONE' : options.includes('SELF_ONLY') ? 'SELF_ONLY' : options[0] ?? 'SELF_ONLY';
      const MAX_SINGLE = 64 * 1024 * 1024;
      const chunk = video.size <= MAX_SINGLE ? video.size : 10 * 1024 * 1024;
      const chunks = video.size <= MAX_SINGLE ? 1 : Math.floor(video.size / chunk);
      const init = await ttCall(f, `${TT}/post/publish/video/init/`, tok, {
        post_info: { title: Array.from(caption).slice(0, 2200).join(''), privacy_level: privacy, disable_comment: false, disable_duet: false, disable_stitch: false },
        source_info: { source: 'FILE_UPLOAD', video_size: video.size, chunk_size: chunk, total_chunk_count: chunks },
      });
      for (let i = 0; i < chunks; i++) {
        const start = i * chunk;
        const end = i === chunks - 1 ? video.size - 1 : start + chunk - 1; // the last chunk takes the remainder
        const bytes = await readChunk(video.filePath, start, end - start + 1);
        await call(f, init.upload_url, {
          method: 'PUT',
          headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(bytes.length), 'Content-Range': `bytes ${start}-${end}/${video.size}` },
          body: new Uint8Array(bytes),
        });
      }
      for (let i = 0; ; i++) {
        const st = await ttCall(f, `${TT}/post/publish/status/fetch/`, tok, { publish_id: init.publish_id });
        if (st.status === 'PUBLISH_COMPLETE') {
          const id = st.publicaly_available_post_id?.[0];
          const user = creator.creator_username;
          return {
            externalId: String(id ?? init.publish_id),
            url: id && user ? `https://www.tiktok.com/@${user}/video/${id}` : null,
            private: privacy !== 'PUBLIC_TO_EVERYONE',
          };
        }
        if (st.status === 'FAILED') throw new SocialError('PLATFORM_REJECTED_VIDEO', String(st.fail_reason ?? ''));
        if (i > 75) throw new SocialError('PLATFORM_TIMEOUT');
        await sleep(pollMs);
      }
    },
  };
}

// ---------------------------------------------------------------- YouTube Shorts (YouTube Data API v3)

function youtube(): PlatformModule {
  const scopes = 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly';
  const tokenUrl = 'https://oauth2.googleapis.com/token';
  return {
    scopes,
    usesPkce: true,
    authorizeUrl: (c, redirectUri, state, challenge) =>
      `https://accounts.google.com/o/oauth2/v2/auth?${form({
        client_id: c.id, redirect_uri: redirectUri, response_type: 'code', scope: scopes, access_type: 'offline', prompt: 'consent',
        include_granted_scopes: 'true', state, code_challenge: challenge ?? '', code_challenge_method: 'S256',
      })}`,
    async exchange(c, redirectUri, code, verifier, f) {
      const t = await call(f, tokenUrl, {
        method: 'POST', headers: FORM,
        body: form({ code, client_id: c.id, client_secret: c.secret, redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: verifier ?? '' }),
      }, 'OAUTH_EXCHANGE_FAILED');
      const ch = await call(f, 'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', { headers: { Authorization: `Bearer ${t.access_token}` } });
      const item = ch?.items?.[0];
      if (!item) throw new SocialError('NO_YOUTUBE_CHANNEL');
      return [{
        externalId: String(item.id),
        displayName: item.snippet?.customUrl ?? item.snippet?.title ?? 'YouTube',
        tokens: { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: inMs(t.expires_in) },
      }];
    },
    async refresh(c, tokens, f) {
      if (tokens.expiresAt && tokens.expiresAt - Date.now() > 5 * 60_000) return null;
      if (!tokens.refreshToken) throw new SocialError('ACCOUNT_RECONNECT_NEEDED');
      const t = await call(f, tokenUrl, {
        method: 'POST', headers: FORM,
        body: form({ client_id: c.id, client_secret: c.secret, refresh_token: tokens.refreshToken, grant_type: 'refresh_token' }),
      }, 'ACCOUNT_RECONNECT_NEEDED');
      return { accessToken: t.access_token, refreshToken: t.refresh_token ?? tokens.refreshToken, expiresAt: inMs(t.expires_in) };
    },
    async publish({ account, video, caption, title, fetch: f }) {
      const auth = { Authorization: `Bearer ${account.tokens.accessToken}` };
      let res: Response;
      try {
        res = await f('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
          method: 'POST',
          headers: { ...auth, ...JSON_H, 'X-Upload-Content-Length': String(video.size), 'X-Upload-Content-Type': 'video/mp4' },
          body: JSON.stringify({
            snippet: { title: title || 'Short', description: caption, categoryId: '22' },
            status: { privacyStatus: 'public', selfDeclaredMadeForKids: false },
          }),
          signal: AbortSignal.timeout(60_000),
        });
      } catch (e) {
        throw new SocialError('NETWORK_ERROR', e instanceof Error ? e.message : String(e));
      }
      const uploadUrl = res.headers.get('location');
      if (!res.ok || !uploadUrl) {
        const detail = (await res.text()).slice(0, 800);
        if (res.status === 401) throw new SocialError('ACCOUNT_RECONNECT_NEEDED', detail, 401);
        if (/quotaExceeded|uploadLimitExceeded/.test(detail)) throw new SocialError('PLATFORM_RATE_LIMITED', detail, res.status);
        throw new SocialError('PLATFORM_ERROR', detail, res.status);
      }
      const bytes = await fs.readFile(video.filePath);
      const done = await call(f, uploadUrl, { method: 'PUT', headers: { ...auth, 'Content-Type': 'video/mp4' }, body: new Uint8Array(bytes), signal: AbortSignal.timeout(15 * 60_000) });
      return { externalId: String(done.id), url: `https://youtube.com/shorts/${done.id}`, private: done.status?.privacyStatus === 'private' };
    },
  };
}

// ---------------------------------------------------------------- X (API v2, OAuth 2.0 with PKCE)

function x(): PlatformModule {
  const scopes = 'tweet.read tweet.write users.read media.write offline.access';
  const API = 'https://api.x.com/2';
  const basic = (c: OAuthClient) => ({ Authorization: `Basic ${Buffer.from(`${c.id}:${c.secret}`).toString('base64')}` });
  const tokensFrom = (t: any): SocialTokens => ({ accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: inMs(t.expires_in) });
  return {
    scopes,
    usesPkce: true,
    authorizeUrl: (c, redirectUri, state, challenge) =>
      `https://x.com/i/oauth2/authorize?${form({ response_type: 'code', client_id: c.id, redirect_uri: redirectUri, scope: scopes, state, code_challenge: challenge ?? '', code_challenge_method: 'S256' })}`,
    async exchange(c, redirectUri, code, verifier, f) {
      const t = await call(f, `${API}/oauth2/token`, {
        method: 'POST', headers: { ...FORM, ...basic(c) },
        body: form({ code, grant_type: 'authorization_code', redirect_uri: redirectUri, code_verifier: verifier ?? '', client_id: c.id }),
      }, 'OAUTH_EXCHANGE_FAILED');
      const me = await call(f, `${API}/users/me`, { headers: { Authorization: `Bearer ${t.access_token}` } });
      return [{ externalId: String(me.data.id), displayName: `@${me.data.username}`, tokens: tokensFrom(t), meta: { username: me.data.username } }];
    },
    async refresh(c, tokens, f) {
      if (tokens.expiresAt && tokens.expiresAt - Date.now() > 5 * 60_000) return null;
      if (!tokens.refreshToken) throw new SocialError('ACCOUNT_RECONNECT_NEEDED');
      return tokensFrom(await call(f, `${API}/oauth2/token`, {
        method: 'POST', headers: { ...FORM, ...basic(c) },
        body: form({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken, client_id: c.id }),
      }, 'ACCOUNT_RECONNECT_NEEDED'));
    },
    async publish({ account, video, caption, fetch: f, pollMs = 3000 }) {
      const auth = { Authorization: `Bearer ${account.tokens.accessToken}` };
      const init = await call(f, `${API}/media/upload/initialize`, {
        method: 'POST', headers: { ...auth, ...JSON_H },
        body: JSON.stringify({ media_type: 'video/mp4', total_bytes: video.size, media_category: 'tweet_video' }),
      });
      const mediaId = String(init.data.id);
      const CHUNK = 4 * 1024 * 1024;
      for (let i = 0, start = 0; start < video.size; i++, start += CHUNK) {
        const body = new FormData();
        body.append('media', new Blob([new Uint8Array(await readChunk(video.filePath, start, Math.min(CHUNK, video.size - start)))], { type: 'video/mp4' }));
        body.append('segment_index', String(i));
        await call(f, `${API}/media/upload/${mediaId}/append`, { method: 'POST', headers: auth, body });
      }
      let info = (await call(f, `${API}/media/upload/${mediaId}/finalize`, { method: 'POST', headers: auth }))?.data?.processing_info;
      for (let i = 0; info && info.state !== 'succeeded'; i++) {
        if (info.state === 'failed') throw new SocialError('PLATFORM_REJECTED_VIDEO', JSON.stringify(info));
        if (i > 60) throw new SocialError('PLATFORM_TIMEOUT');
        await sleep(pollMs ? Math.max(pollMs, Number(info.check_after_secs ?? 0) * 1000) : 0);
        info = (await call(f, `${API}/media/upload?${form({ command: 'STATUS', media_id: mediaId })}`, { headers: auth }))?.data?.processing_info;
      }
      const post = await call(f, `${API}/tweets`, { method: 'POST', headers: { ...auth, ...JSON_H }, body: JSON.stringify({ text: caption, media: { media_ids: [mediaId] } }) });
      const user = account.meta?.username;
      return { externalId: String(post.data.id), url: `https://x.com/${user ?? 'i/web'}/status/${post.data.id}` };
    },
  };
}

// ---------------------------------------------------------------- registry

export interface SocialConfig {
  INSTAGRAM_APP_ID?: string;
  INSTAGRAM_APP_SECRET?: string;
  FACEBOOK_APP_ID?: string;
  FACEBOOK_APP_SECRET?: string;
  TIKTOK_CLIENT_KEY?: string;
  TIKTOK_CLIENT_SECRET?: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  X_CLIENT_ID?: string;
  X_CLIENT_SECRET?: string;
  META_GRAPH_VERSION?: string;
}

export function socialPlatforms(cfg: SocialConfig): Record<Platform, PlatformModule> {
  const v = cfg.META_GRAPH_VERSION || 'v23.0';
  return { instagram: instagram(v), facebook: facebook(v), tiktok: tiktok(), youtube: youtube(), x: x() };
}

/** The app keys for a platform, or null when the owner has not set them up (the platform is then switched off). */
export function socialClient(cfg: SocialConfig, platform: Platform): OAuthClient | null {
  const pair: Record<Platform, [string | undefined, string | undefined]> = {
    instagram: [cfg.INSTAGRAM_APP_ID, cfg.INSTAGRAM_APP_SECRET],
    facebook: [cfg.FACEBOOK_APP_ID, cfg.FACEBOOK_APP_SECRET],
    tiktok: [cfg.TIKTOK_CLIENT_KEY, cfg.TIKTOK_CLIENT_SECRET],
    youtube: [cfg.GOOGLE_OAUTH_CLIENT_ID, cfg.GOOGLE_OAUTH_CLIENT_SECRET],
    x: [cfg.X_CLIENT_ID, cfg.X_CLIENT_SECRET],
  };
  const [id, secret] = pair[platform];
  return id && secret ? { id, secret } : null;
}

/** A link the platforms can fetch the video from, valid for a few hours and only for that post. */
export function signMediaLink(secret: string, postId: string, expiresAt: number): string {
  return crypto.createHmac('sha256', `clipora-media-link:${secret}`).update(`${postId}.${expiresAt}`).digest('base64url');
}

export function mediaLink(origin: string, secret: string, postId: string, hours = 6): string {
  const exp = Math.floor(Date.now() / 1000) + hours * 3600;
  return `${origin.replace(/\/+$/, '')}/api/social/media/${postId}.mp4?exp=${exp}&sig=${signMediaLink(secret, postId, exp)}`;
}

export const callbackUrl = (origin: string, platform: Platform) => `${origin.replace(/\/+$/, '')}/api/social/callback/${platform}`;
