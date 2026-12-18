import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Queryable } from '../../apps/api/jobsService';
import type { Platform } from '../../packages/shared-types/campaignKit';
import {
  SocialError, openTokens, sealTokens, socialClient, socialPlatforms, type FetchFn, type SocialConfig,
} from '../../packages/server-common/social';

export interface PublisherDeps {
  db: Queryable;
  config: SocialConfig & { COOKIE_SECRET: string };
  fetch?: FetchFn;
  downloadToFile(key: string, filePath: string): Promise<void>;
  /** A temporary public link to the post's video (Instagram and Facebook fetch the file themselves). */
  mediaUrl(postId: string): string;
  pollMs?: number;
}

/** A post stuck in "publishing" this long (e.g. the server restarted mid-upload) is marked failed, never re-sent blindly. */
const STUCK_MINUTES = 30;

/**
 * Sends every post whose time has come. Each post is claimed first (so two workers never send it twice), then
 * published with the account's (refreshed) tokens, and marked published with its link, or failed with a reason.
 */
export async function publishDuePosts(deps: PublisherDeps, limit = 3): Promise<number> {
  const { db } = deps;
  await db.query(
    `UPDATE social_posts SET status = 'failed', error_code = 'PUBLISH_INTERRUPTED', updated_at = NOW()
      WHERE status = 'publishing' AND updated_at < NOW() - make_interval(mins => $1)`,
    [STUCK_MINUTES]
  );
  const claimed = await db.query(
    `UPDATE social_posts SET status = 'publishing', attempts = attempts + 1, updated_at = NOW()
      WHERE id IN (SELECT id FROM social_posts WHERE status = 'scheduled' AND scheduled_at <= NOW()
                    ORDER BY scheduled_at LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING *`,
    [limit]
  );
  for (const post of claimed.rows) await publishOne(deps, post);
  return claimed.rows.length;
}

async function publishOne(deps: PublisherDeps, post: any): Promise<void> {
  const { db, config } = deps;
  const f = deps.fetch ?? fetch;
  const fail = async (code: string, detail?: string) => {
    await db.query(`UPDATE social_posts SET status = 'failed', error_code = $2, updated_at = NOW() WHERE id = $1`, [post.id, code]);
    if (detail) {
      await db
        .query(
          `INSERT INTO audit_events (actor_id, action, resource_type, resource_id, redacted_metadata)
           VALUES ($1, 'SOCIAL_PUBLISH_FAILED', 'social_post', $2, $3::jsonb)`,
          [post.user_id, post.id, JSON.stringify({ platform: post.platform, code, detail: detail.slice(0, 1500) })]
        )
        .catch(() => undefined);
    }
  };

  const account = (
    await db.query(`SELECT * FROM social_accounts WHERE id = $1 AND user_id = $2`, [post.social_account_id, post.user_id])
  ).rows[0];
  if (!account) return fail('ACCOUNT_REMOVED');
  const platform = account.platform as Platform;
  const client = socialClient(config, platform);
  if (!client) return fail('PLATFORM_NOT_CONFIGURED');
  const mod = socialPlatforms(config)[platform];

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipora-post-'));
  try {
    let tokens = openTokens(config.COOKIE_SECRET, account.tokens_enc);
    const fresh = await mod.refresh?.(client, tokens, f);
    if (fresh) {
      tokens = fresh;
      await db.query(`UPDATE social_accounts SET tokens_enc = $2, expires_at = $3, updated_at = NOW() WHERE id = $1`, [
        account.id, sealTokens(config.COOKIE_SECRET, tokens), tokens.expiresAt ? new Date(tokens.expiresAt) : null,
      ]);
    }
    const filePath = path.join(dir, 'reel.mp4');
    await deps.downloadToFile(post.storage_key, filePath);
    const { size } = await fs.stat(filePath);
    const result = await mod.publish({
      client,
      account: { externalId: account.external_id, tokens, meta: account.meta ?? {} },
      video: { filePath, size, publicUrl: deps.mediaUrl(post.id) },
      caption: post.caption,
      title: post.title ?? undefined,
      fetch: f,
      pollMs: deps.pollMs,
    });
    await db.query(
      `UPDATE social_posts SET status = 'published', external_id = $2, external_url = $3,
         error_code = CASE WHEN $4 THEN 'PUBLISHED_PRIVATE' ELSE NULL END, updated_at = NOW() WHERE id = $1`,
      [post.id, result.externalId, result.url, Boolean(result.private)]
    );
  } catch (e) {
    if (e instanceof SocialError) await fail(/^[A-Z_]+$/.test(e.message) ? e.message : 'PLATFORM_ERROR', e.detail ?? e.message);
    else await fail('PUBLISH_FAILED', e instanceof Error ? `${e.name}: ${e.message}` : String(e));
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Checks for due posts every 30 seconds. */
export function startSocialPublisher(deps: PublisherDeps, everyMs = 30_000): { stop(): void } {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      while ((await publishDuePosts(deps)) > 0) {
        /* keep going while posts are due */
      }
    } catch (e) {
      console.error('social publisher:', e instanceof Error ? e.message : e);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, everyMs);
  timer.unref?.();
  setTimeout(tick, 5_000).unref?.();
  return { stop: () => clearInterval(timer) };
}
