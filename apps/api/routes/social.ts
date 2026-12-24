import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { SessionUser } from '../sessions';
import type { Queryable } from '../jobsService';
import { HttpError, loadOwnedProject } from '../projectAccess';
import type { AppConfig } from '../../../packages/server-common/config';
import { PLATFORMS, PLATFORM_RULES, weightedLength, type Platform } from '../../../packages/shared-types/campaignKit';
import {
  SocialError, callbackUrl, pkcePair, sealTokens, signMediaLink, socialClient, socialPlatforms, type FetchFn,
} from '../../../packages/server-common/social';
import type { Readable } from 'node:stream';

export interface SocialDeps {
  db: Queryable;
  config: AppConfig;
  requireUser: (req: FastifyRequest) => SessionUser;
  fetch?: FetchFn;
  /** Streams a stored file (for the signed video links the platforms fetch). */
  openStream?: (key: string) => Promise<Readable>;
}

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const PlatformParam = z.enum(PLATFORMS);
const STATE_TTL_MINUTES = 15;
/** How far ahead a post may be scheduled. */
const MAX_SCHEDULE_DAYS = 60;

const POST_COLUMNS = `p.id, p.platform, p.clip_id, p.project_id, p.clip_title, p.caption, p.title, p.scheduled_at, p.status, p.external_url,
  p.error_code, p.created_at, p.updated_at, a.display_name AS account_name`;

export function registerSocialRoutes(app: FastifyInstance, deps: SocialDeps) {
  const { db, config, requireUser } = deps;
  const f: FetchFn = deps.fetch ?? fetch;
  const platforms = socialPlatforms(config);

  /** Which platforms the site can publish to (keys set up) and the user's linked accounts. */
  app.get('/api/social/accounts', async (req) => {
    const user = requireUser(req);
    const accounts = await db.query(
      `SELECT id, platform, display_name, expires_at, created_at FROM social_accounts WHERE user_id = $1 ORDER BY platform, created_at`,
      [user.id]
    );
    return {
      platforms: PLATFORMS.map((p) => ({ platform: p, available: Boolean(socialClient(config, p)) })),
      accounts: accounts.rows,
    };
  });

  /** Starts linking an account: returns the platform's sign-in page to send the browser to. */
  app.post<{ Params: { platform: string } }>('/api/social/connect/:platform', { config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (req) => {
    const user = requireUser(req);
    const platform = PlatformParam.parse(req.params.platform);
    const client = socialClient(config, platform);
    if (!client) throw new HttpError(400, 'PLATFORM_NOT_CONFIGURED');
    const mod = platforms[platform];
    const state = crypto.randomBytes(24).toString('base64url');
    const pkce = mod.usesPkce ? pkcePair() : null;
    await db.query(`DELETE FROM oauth_states WHERE created_at < NOW() - INTERVAL '1 hour'`);
    await db.query(`INSERT INTO oauth_states (state, user_id, platform, code_verifier) VALUES ($1, $2, $3, $4)`, [
      state, user.id, platform, pkce?.verifier ?? null,
    ]);
    return { url: mod.authorizeUrl(client, callbackUrl(config.APP_ORIGIN, platform), state, pkce?.challenge) };
  });

  /** The platform sends the browser back here with a one-time code. */
  app.get<{ Params: { platform: string }; Querystring: Record<string, string | undefined> }>(
    '/api/social/callback/:platform',
    { config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } },
    async (req, reply) => {
      const back = (q: string) => reply.redirect(`/#/accounts?${q}`, 302);
      const parsed = PlatformParam.safeParse(req.params.platform);
      if (!parsed.success) return back('social_error=PLATFORM_UNKNOWN');
      const platform = parsed.data;
      const { code, state, error } = req.query;
      if (!state) return back('social_error=OAUTH_STATE_INVALID');
      const row = (
        await db.query(
          `DELETE FROM oauth_states WHERE state = $1 AND platform = $2 AND created_at > NOW() - make_interval(mins => $3) RETURNING user_id, code_verifier`,
          [state, platform, STATE_TTL_MINUTES]
        )
      ).rows[0];
      // The state must have been made for the person who is signed in now (no account can be slipped into another's).
      if (!row || !req.user || row.user_id !== req.user.id) return back('social_error=OAUTH_STATE_INVALID');
      if (error || !code) return back('social_error=OAUTH_DENIED');
      const client = socialClient(config, platform);
      if (!client) return back('social_error=PLATFORM_NOT_CONFIGURED');
      try {
        const accounts = await platforms[platform].exchange(client, callbackUrl(config.APP_ORIGIN, platform), code, row.code_verifier ?? undefined, f);
        for (const a of accounts) {
          await db.query(
            `INSERT INTO social_accounts (user_id, platform, external_id, display_name, tokens_enc, expires_at, meta)
             VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
             ON CONFLICT (user_id, platform, external_id) DO UPDATE SET display_name = EXCLUDED.display_name,
               tokens_enc = EXCLUDED.tokens_enc, expires_at = EXCLUDED.expires_at, meta = EXCLUDED.meta, updated_at = NOW()`,
            [row.user_id, platform, a.externalId.slice(0, 200), a.displayName.slice(0, 200), sealTokens(config.COOKIE_SECRET, a.tokens),
             a.tokens.expiresAt ? new Date(a.tokens.expiresAt) : null, JSON.stringify(a.meta ?? {})]
          );
        }
        await db.query(
          `INSERT INTO audit_events (actor_id, action, resource_type, redacted_metadata) VALUES ($1, 'SOCIAL_ACCOUNT_LINKED', 'social_account', $2::jsonb)`,
          [row.user_id, JSON.stringify({ platform, count: accounts.length })]
        );
        return back(`connected=${platform}`);
      } catch (e) {
        req.log.warn({ platform, code: e instanceof Error ? e.message : 'ERROR', detail: e instanceof SocialError ? e.detail?.slice(0, 300) : undefined }, 'social link failed');
        const code = e instanceof SocialError && /^[A-Z_]+$/.test(e.message) ? e.message : 'OAUTH_EXCHANGE_FAILED';
        return back(`social_error=${code}`);
      }
    }
  );

  /**
   * The video of a post being published, for platforms that fetch it from a link (Instagram, Facebook).
   * No session: the link is signed for that one post and expires; it only works while the post is going out.
   */
  app.get<{ Params: { file: string }; Querystring: { exp?: string; sig?: string } }>('/api/social/media/:file', async (req, reply) => {
    const postId = req.params.file.replace(/\.mp4$/, '');
    const exp = Number(req.query.exp);
    const sig = String(req.query.sig ?? '');
    const expected = isUuid(postId) && Number.isFinite(exp) ? signMediaLink(config.COOKIE_SECRET, postId, exp) : '';
    const valid = expected.length === sig.length && expected.length > 0 && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
    if (!valid || exp * 1000 < Date.now() || !deps.openStream) throw new HttpError(404, 'NOT_FOUND');
    const post = (await db.query(`SELECT storage_key FROM social_posts WHERE id = $1 AND status = 'publishing'`, [postId])).rows[0];
    if (!post) throw new HttpError(404, 'NOT_FOUND');
    reply.header('Content-Type', 'video/mp4').header('Cache-Control', 'private, no-store');
    return reply.send(await deps.openStream(post.storage_key));
  });

  app.delete<{ Params: { id: string } }>('/api/social/accounts/:id', async (req) => {
    const user = requireUser(req);
    if (!isUuid(req.params.id)) throw new HttpError(404, 'ACCOUNT_NOT_FOUND');
    const res = await db.query(`DELETE FROM social_accounts WHERE id = $1 AND user_id = $2 RETURNING id`, [req.params.id, user.id]);
    if (!res.rows[0]) throw new HttpError(404, 'ACCOUNT_NOT_FOUND');
    // Posts waiting for that account cannot go out any more.
    await db.query(
      `UPDATE social_posts SET status = 'cancelled', error_code = 'ACCOUNT_REMOVED', updated_at = NOW()
        WHERE user_id = $1 AND social_account_id IS NULL AND status = 'scheduled'`,
      [user.id]
    );
    return { ok: true };
  });

  /** Publish a reel now, or schedule it, on one or more linked accounts, each with its own description. */
  app.post<{ Params: { id: string; clipId: string } }>('/api/projects/:id/clips/:clipId/publish', { config: { rateLimit: { max: 30, timeWindow: '1 hour' } } }, async (req, reply) => {
    const user = requireUser(req);
    const project = await loadOwnedProject(db, req.params.id, user);
    if (!isUuid(req.params.clipId)) throw new HttpError(404, 'CLIP_NOT_FOUND');
    const body = z
      .object({
        targets: z
          .array(z.object({ accountId: z.string().uuid(), caption: z.string().max(6000), title: z.string().max(100).optional() }))
          .min(1)
          .max(10),
        scheduledAt: z.string().datetime({ offset: true }).nullable().optional(),
        aspectRatio: z.enum(['9:16', '16:9', '1:1', '4:5']).optional(),
      })
      .parse(req.body);

    const clip = (await db.query(`SELECT id, title FROM clip_candidates WHERE id = $1 AND project_id = $2`, [req.params.clipId, project.id])).rows[0];
    if (!clip) throw new HttpError(404, 'CLIP_NOT_FOUND');
    const asset = (
      await db.query(
        `SELECT storage_key FROM rendered_assets WHERE clip_id = $1 ORDER BY (aspect_ratio = $2) DESC, (aspect_ratio = '9:16') DESC, created_at DESC LIMIT 1`,
        [clip.id, body.aspectRatio ?? '9:16']
      )
    ).rows[0];
    if (!asset) throw new HttpError(400, 'CLIP_NOT_EXPORTED');

    const when = body.scheduledAt ? new Date(body.scheduledAt) : new Date();
    if (when.getTime() > Date.now() + MAX_SCHEDULE_DAYS * 86400_000) throw new HttpError(400, 'SCHEDULE_TOO_FAR');
    if (when.getTime() < Date.now() - 5 * 60_000) throw new HttpError(400, 'SCHEDULE_IN_PAST');

    // Check every target first, so a bad one never leaves the others half-created.
    const checked: { target: (typeof body.targets)[number]; account: { id: string; platform: Platform } }[] = [];
    for (const target of body.targets) {
      const account = (await db.query(`SELECT id, platform FROM social_accounts WHERE id = $1 AND user_id = $2`, [target.accountId, user.id])).rows[0];
      if (!account) throw new HttpError(404, 'ACCOUNT_NOT_FOUND');
      const rules = PLATFORM_RULES[account.platform as Platform];
      const length = rules.weighted ? weightedLength(target.caption) : Array.from(target.caption).length;
      if (length > rules.maxChars) throw new HttpError(400, 'CAPTION_TOO_LONG');
      checked.push({ target, account });
    }
    const created = [];
    for (const { target, account } of checked) {
      const platform = account.platform;
      const res = await db.query(
        `INSERT INTO social_posts (user_id, project_id, clip_id, social_account_id, platform, storage_key, clip_title, caption, title, scheduled_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [user.id, project.id, clip.id, account.id, platform, asset.storage_key, clip.title ?? '', target.caption, target.title ?? null, when]
      );
      created.push(res.rows[0].id);
    }
    const posts = await db.query(`SELECT ${POST_COLUMNS} FROM social_posts p LEFT JOIN social_accounts a ON a.id = p.social_account_id WHERE p.id = ANY($1::uuid[])`, [created]);
    return reply.code(201).send({ posts: posts.rows });
  });

  app.get<{ Params: { id: string } }>('/api/projects/:id/posts', async (req) => {
    const user = requireUser(req);
    const project = await loadOwnedProject(db, req.params.id, user);
    const posts = await db.query(
      `SELECT ${POST_COLUMNS} FROM social_posts p LEFT JOIN social_accounts a ON a.id = p.social_account_id
        WHERE p.user_id = $1 AND p.project_id = $2 ORDER BY p.scheduled_at DESC LIMIT 200`,
      [user.id, project.id]
    );
    return { posts: posts.rows };
  });

  /** All of the user's posts: what is coming up and what went out recently. */
  app.get('/api/posts', async (req) => {
    const user = requireUser(req);
    const posts = await db.query(
      `SELECT ${POST_COLUMNS} FROM social_posts p LEFT JOIN social_accounts a ON a.id = p.social_account_id
        WHERE p.user_id = $1 ORDER BY (p.status IN ('scheduled', 'publishing')) DESC, p.scheduled_at DESC LIMIT 100`,
      [user.id]
    );
    return { posts: posts.rows };
  });

  app.post<{ Params: { id: string } }>('/api/posts/:id/cancel', async (req) => {
    const user = requireUser(req);
    if (!isUuid(req.params.id)) throw new HttpError(404, 'POST_NOT_FOUND');
    const res = await db.query(
      `UPDATE social_posts SET status = 'cancelled', updated_at = NOW() WHERE id = $1 AND user_id = $2 AND status = 'scheduled' RETURNING id`,
      [req.params.id, user.id]
    );
    if (!res.rows[0]) {
      const mine = await db.query(`SELECT 1 FROM social_posts WHERE id = $1 AND user_id = $2`, [req.params.id, user.id]);
      throw mine.rows[0] ? new HttpError(409, 'POST_NOT_CANCELLABLE') : new HttpError(404, 'POST_NOT_FOUND');
    }
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/posts/:id/retry', async (req) => {
    const user = requireUser(req);
    if (!isUuid(req.params.id)) throw new HttpError(404, 'POST_NOT_FOUND');
    const res = await db.query(
      `UPDATE social_posts SET status = 'scheduled', scheduled_at = NOW(), error_code = NULL, updated_at = NOW()
        WHERE id = $1 AND user_id = $2 AND status = 'failed' AND social_account_id IS NOT NULL RETURNING id`,
      [req.params.id, user.id]
    );
    if (!res.rows[0]) {
      const mine = await db.query(`SELECT 1 FROM social_posts WHERE id = $1 AND user_id = $2`, [req.params.id, user.id]);
      throw mine.rows[0] ? new HttpError(409, 'POST_NOT_RETRYABLE') : new HttpError(404, 'POST_NOT_FOUND');
    }
    return { ok: true };
  });
}
