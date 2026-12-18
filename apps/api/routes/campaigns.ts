import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { SessionUser } from '../sessions';
import type { Queryable } from '../jobsService';
import { HttpError } from '../projectAccess';
import { loadCampaign, type CampaignRow } from '../../../packages/server-common/campaignStore';
import { PLATFORMS, buildCaption, captionIssues, requiredHashtags, checkSource, isShortsLink, parseSourceRef, splitList } from '../../../packages/shared-types/campaignKit';

const SourceSchema = z.object({
  url: z.string().trim().min(4).max(500),
  label: z.string().trim().max(120).optional().default(''),
});
const TagSchema = z.string().trim().max(100).regex(/^@?[\p{L}\p{N}._-]*$/u, 'TAG_INVALID');

const CampaignSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    allowedSources: z.array(SourceSchema).max(60).default([]),
    rulesText: z.string().max(8000).default(''),
    forbiddenWords: z.union([z.array(z.string().trim().max(100)).max(300), z.string().max(12000)]).default([]),
    blockShorts: z.boolean().default(true),
    minDuration: z.number().int().min(5).max(180).nullable().default(null),
    maxDuration: z.number().int().min(10).max(300).nullable().default(null),
    captionFirstLine: z.string().max(300).default(''),
    captionTemplate: z.string().max(2000).default(''),
    hashtags: z.string().max(1000).default(''),
    accountTags: z.object(Object.fromEntries([...PLATFORMS, 'default'].map((p) => [p, TagSchema.optional()])) as Record<(typeof PLATFORMS)[number] | 'default', z.ZodOptional<typeof TagSchema>>).default({}),
  })
  .strict()
  .refine((c) => c.minDuration == null || c.maxDuration == null || c.maxDuration > c.minDuration, { message: 'maxDuration must exceed minDuration' })
  .refine((c) => c.allowedSources.every((s) => parseSourceRef(s.url)), { message: 'SOURCE_URL_INVALID' });

type CampaignInput = z.infer<typeof CampaignSchema>;

const columnsFrom = (c: CampaignInput) => [
  c.name,
  JSON.stringify(c.allowedSources.map((s) => ({ url: s.url, label: s.label }))),
  c.rulesText,
  JSON.stringify(Array.isArray(c.forbiddenWords) ? splitList(c.forbiddenWords.join('\n'), 300) : splitList(c.forbiddenWords, 300)),
  c.blockShorts,
  c.minDuration,
  c.maxDuration,
  c.captionFirstLine.trim(),
  c.captionTemplate.trim(),
  c.hashtags.trim(),
  JSON.stringify(Object.fromEntries(Object.entries(c.accountTags).filter(([, v]) => v))),
];

/** What the browser sees (no owner id). */
export function publicCampaign(row: CampaignRow) {
  const { owner_user_id: _owner, ...rest } = row;
  return rest;
}

export function registerCampaignRoutes(app: FastifyInstance, ctx: { db: Queryable; requireUser: (req: FastifyRequest) => SessionUser }) {
  const { db, requireUser } = ctx;
  const owned = async (req: FastifyRequest<{ Params: { id: string } }>) => {
    const user = requireUser(req);
    const campaign = await loadCampaign(db, req.params.id, user.id);
    if (!campaign) throw new HttpError(404, 'CAMPAIGN_NOT_FOUND');
    return { user, campaign };
  };

  app.get('/api/campaigns', async (req) => {
    const user = requireUser(req);
    const res = await db.query(
      `SELECT c.*, (SELECT COUNT(*)::int FROM projects p WHERE p.owner_user_id = c.owner_user_id AND p.deleted_at IS NULL
                     AND p.settings_json->>'campaign' = c.id::text) AS project_count
         FROM campaigns c WHERE c.owner_user_id = $1 ORDER BY c.updated_at DESC LIMIT 100`,
      [user.id]
    );
    return { campaigns: res.rows.map((r) => ({ ...publicCampaign(r as CampaignRow), project_count: r.project_count })) };
  });

  app.post('/api/campaigns', async (req, reply) => {
    const user = requireUser(req);
    const body = CampaignSchema.parse(req.body);
    const count = (await db.query(`SELECT COUNT(*)::int AS n FROM campaigns WHERE owner_user_id = $1`, [user.id])).rows[0].n;
    if (count >= 50) throw new HttpError(400, 'CAMPAIGN_LIMIT');
    const res = await db.query(
      `INSERT INTO campaigns (owner_user_id, name, allowed_sources, rules_text, forbidden_words, block_shorts, min_duration, max_duration,
         caption_first_line, caption_template, hashtags, account_tags)
       VALUES ($1, $2, $3::jsonb, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, $12::jsonb) RETURNING *`,
      [user.id, ...columnsFrom(body)]
    );
    return reply.code(201).send({ campaign: publicCampaign(res.rows[0] as CampaignRow) });
  });

  /** Live preview of the descriptions while editing (nothing is saved). */
  app.post('/api/campaigns/preview', async (req) => {
    requireUser(req);
    const body = z
      .object({
        captionFirstLine: z.string().max(300).default(''),
        captionTemplate: z.string().max(2000).default(''),
        hashtags: z.string().max(1000).default(''),
        accountTags: z.record(z.string(), z.string().max(100)).default({}),
        title: z.string().max(300).default(''),
        hook: z.string().max(300).default(''),
        description: z.string().max(600).default(''),
        forbiddenWords: z.string().max(12000).default(''),
        lang: z.string().max(5).default('ar'),
      })
      .parse(req.body);
    const draft = {
      caption_first_line: body.captionFirstLine, caption_template: body.captionTemplate, hashtags: body.hashtags,
      account_tags: Object.fromEntries([...PLATFORMS, 'default'].map((p) => [p, body.accountTags[p] ?? ''])),
      forbidden_words: splitList(body.forbiddenWords, 300),
    };
    const clip = { title: body.title, hook_text: body.hook || body.title, description: body.description };
    const captions = Object.fromEntries(PLATFORMS.map((p) => [p, buildCaption(draft, clip, p, { lang: body.lang })]));
    return { captions, issues: Object.fromEntries(PLATFORMS.map((p) => [p, captionIssues(draft, captions[p], p)])), hashtags: requiredHashtags(draft.hashtags) };
  });

  app.get<{ Params: { id: string } }>('/api/campaigns/:id', async (req) => {
    const { user, campaign } = await owned(req);
    const projects = await db.query(
      `SELECT p.id, p.title, p.status, s.provider_video_id AS video_id,
              (SELECT COUNT(*)::int FROM clip_candidates c WHERE c.project_id = p.id) AS clip_count
         FROM projects p LEFT JOIN source_media s ON s.project_id = p.id
        WHERE p.owner_user_id = $1 AND p.deleted_at IS NULL AND p.settings_json->>'campaign' = $2
        ORDER BY p.created_at DESC LIMIT 200`,
      [user.id, campaign.id]
    );
    return { campaign: publicCampaign(campaign), projects: projects.rows };
  });

  app.patch<{ Params: { id: string } }>('/api/campaigns/:id', async (req) => {
    const { campaign } = await owned(req);
    const body = CampaignSchema.parse(req.body);
    const res = await db.query(
      `UPDATE campaigns SET name = $2, allowed_sources = $3::jsonb, rules_text = $4, forbidden_words = $5::jsonb, block_shorts = $6,
         min_duration = $7, max_duration = $8, caption_first_line = $9, caption_template = $10, hashtags = $11,
         account_tags = $12::jsonb, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [campaign.id, ...columnsFrom(body)]
    );
    return { campaign: publicCampaign(res.rows[0] as CampaignRow) };
  });

  app.delete<{ Params: { id: string } }>('/api/campaigns/:id', async (req) => {
    const { user, campaign } = await owned(req);
    await db.query(`DELETE FROM campaigns WHERE id = $1`, [campaign.id]);
    // Its projects stay, as ordinary projects.
    await db.query(
      `UPDATE projects SET settings_json = settings_json || '{"campaign":"none"}'::jsonb
        WHERE owner_user_id = $1 AND settings_json->>'campaign' = $2`,
      [user.id, campaign.id]
    );
    return { ok: true };
  });

  /** Quick check while typing a link: allowed? Shorts? (Channels are confirmed after the import.) */
  app.post<{ Params: { id: string } }>('/api/campaigns/:id/check-source', async (req) => {
    const { campaign } = await owned(req);
    const { url } = z.object({ url: z.string().trim().min(4).max(2048) }).parse(req.body);
    const ref = parseSourceRef(url);
    const check = checkSource(campaign.allowed_sources ?? [], {
      provider: ref?.kind === 'video' ? ref.provider : 'link',
      videoId: ref?.kind === 'video' ? ref.id : null,
      channelHandle: ref?.kind === 'channel' ? ref.handle ?? null : null,
      channelId: ref?.kind === 'channel' ? ref.channelId ?? null : null,
      url,
    });
    return { ...check, shorts: isShortsLink(url), shortsBlocked: campaign.block_shorts && isShortsLink(url) };
  });
}
