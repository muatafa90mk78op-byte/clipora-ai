import { captureError } from '../../../packages/server-common/monitoring';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { SessionUser } from '../sessions';
import type { DailyCounter } from '../usageLimits';
import type { Queryable } from '../jobsService';
import { HttpError } from '../projectAccess';
import { loadCampaign, type CampaignRow } from '../../../packages/server-common/campaignStore';
import type { CampaignAnalyzer } from '../../../workers/media-worker/campaignAnalyzer';
import { extractLinks, type SourceVideo } from '../../../packages/shared-types/campaignDiscovery';
import { extractDocText, MAX_DOC_BYTES } from '../docText';
import { PLATFORMS, buildCaption, captionIssues, requiredHashtags, checkSource, isShortsLink, parseSourceRef, splitList } from '../../../packages/shared-types/campaignKit';

const SourceSchema = z.object({
  url: z.string().trim().min(4).max(500),
  label: z.string().trim().max(120).optional().default(''),
});
const TagSchema = z.string().trim().max(100).regex(/^@?[\p{L}\p{N}._-]*$/u, 'TAG_INVALID');

const CampaignFields = z
  .object({
    name: z.string().trim().min(1).max(120),
    allowedSources: z.array(SourceSchema).max(60).default([]),
    rulesText: z.string().max(40000).default(''),
    forbiddenWords: z.union([z.array(z.string().trim().max(100)).max(300), z.string().max(12000)]).default([]),
    blockShorts: z.boolean().default(true),
    minDuration: z.number().int().min(5).max(180).nullable().default(null),
    maxDuration: z.number().int().min(10).max(300).nullable().default(null),
    captionFirstLine: z.string().max(300).default(''),
    captionTemplate: z.string().max(2000).default(''),
    hashtags: z.string().max(1000).default(''),
    accountTags: z.object(Object.fromEntries([...PLATFORMS, 'default'].map((p) => [p, TagSchema.optional()])) as Record<(typeof PLATFORMS)[number] | 'default', z.ZodOptional<typeof TagSchema>>).default({}),
  })
  .strict();
const sourcesOk = (list?: { url: string }[]) => (list ?? []).every((s) => parseSourceRef(s.url));
const CampaignSchema = CampaignFields
  .refine((c) => c.minDuration == null || c.maxDuration == null || c.maxDuration > c.minDuration, { message: 'maxDuration must exceed minDuration' })
  .refine((c) => sourcesOk(c.allowedSources), { message: 'SOURCE_URL_INVALID' });
/** Editing changes only what is sent (the simple form sends name, sources and terms; the rest comes from the analysis). */
const CampaignPatchSchema = z
  .object(Object.fromEntries(Object.entries(CampaignFields.shape).map(([k, v]) => [k, (v instanceof z.ZodDefault ? (v.unwrap() as z.ZodTypeAny) : (v as z.ZodTypeAny)).optional()])) as {
    [K in keyof typeof CampaignFields.shape]: z.ZodOptional<z.ZodTypeAny>;
  })
  .strict()
  .refine((c) => sourcesOk(c.allowedSources as { url: string }[] | undefined), { message: 'SOURCE_URL_INVALID' });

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

/** Analysis older than this that never finished (e.g. the server restarted) may be started again. */
const STALE_ANALYSIS_MS = 10 * 60_000;
const MAX_SOURCE_VIDEOS = 120;

/**
 * Works out the campaign's rules from its terms, adds links found in the terms to its sources, and lists the videos in
 * those sources so the user can pick which to clip. Runs in the background; the campaign's analysis_status tells the page.
 */
const MAX_PARALLEL_ANALYSES = 3;

export async function runCampaignAnalysis(db: Queryable, analyzer: CampaignAnalyzer, campaignId: string, language: string): Promise<void> {
  try {
    const row = (await db.query(`SELECT * FROM campaigns WHERE id = $1`, [campaignId])).rows[0] as (CampaignRow & { rules_text: string }) | undefined;
    if (!row) return;
    const { discovery, ai } = await analyzer.discover({ terms: row.rules_text ?? '', sources: row.allowed_sources ?? [], language });

    const sources = [...(row.allowed_sources ?? [])];
    const known = new Set(sources.map((s) => s.url));
    for (const link of discovery.links) if (!known.has(link) && sources.length < 60) { sources.push({ url: link, label: '' }); known.add(link); }

    const videos: SourceVideo[] = [];
    const failed: string[] = [];
    const seen = new Set<string>();
    for (const s of sources) {
      if (videos.length >= MAX_SOURCE_VIDEOS) break;
      const ref = parseSourceRef(s.url);
      let found: SourceVideo[] = [];
      try { found = await analyzer.listVideos(s.url, 25); } catch { found = []; }
      if (!found.length && ref?.kind === 'video') found = [{ url: s.url, id: ref.id, title: '', duration: null, from: s.url }];
      if (!found.length) failed.push(s.url);
      for (const v of found) {
        if (seen.has(v.id)) continue;
        if (discovery.blockShorts && ref?.kind === 'channel' && v.duration != null && v.duration <= 60) continue;
        seen.add(v.id);
        videos.push({ ...v, title: v.title || s.label || '' });
      }
    }

    const tags: Record<string, string> = { ...(row.account_tags ?? {}) };
    if (discovery.mainTag) tags.default = discovery.mainTag;
    for (const [p, tag] of Object.entries(discovery.platformTags)) if (tag) tags[p] = tag;
    await db.query(
      `UPDATE campaigns SET
         allowed_sources = $2::jsonb,
         caption_first_line = CASE WHEN $3 <> '' THEN $3 ELSE caption_first_line END,
         hashtags = CASE WHEN $4 <> '' THEN $4 ELSE hashtags END,
         forbidden_words = CASE WHEN jsonb_array_length($5::jsonb) > 0 THEN $5::jsonb ELSE forbidden_words END,
         min_duration = COALESCE($6, min_duration), max_duration = COALESCE($7, max_duration),
         block_shorts = $8, account_tags = $9::jsonb,
         discovered = $10::jsonb, source_videos = $11::jsonb,
         analysis_status = 'done', analysis_error = NULL, analyzed_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [
        campaignId, JSON.stringify(sources), discovery.firstLine, discovery.hashtags, JSON.stringify(discovery.forbiddenWords),
        discovery.minDuration, discovery.maxDuration, discovery.blockShorts, JSON.stringify(tags),
        JSON.stringify({ notes: discovery.notes, ai, failedSources: failed, addedSources: sources.length - (row.allowed_sources ?? []).length }),
        JSON.stringify(videos),
      ]
    );
  } catch (e) {
    captureError(e, { where: 'campaign-analysis' });
    await db
      .query(`UPDATE campaigns SET analysis_status = 'failed', analysis_error = $2, updated_at = NOW() WHERE id = $1`, [
        campaignId,
        (e instanceof Error ? e.message : 'ANALYSIS_FAILED').slice(0, 120),
      ])
      .catch(() => {});
  }
}

export function registerCampaignRoutes(
  app: FastifyInstance,
  ctx: { db: Queryable; requireUser: (req: FastifyRequest) => SessionUser; aiAllowed: DailyCounter; analyzer?: CampaignAnalyzer }
) {
  const { db, requireUser } = ctx;
  /** Analyses in flight in this process (tests await them). */
  const running = new Map<string, Promise<void>>();
  const startAnalysis = async (campaign: CampaignRow, language: string) => {
    if (!ctx.analyzer) throw new HttpError(503, 'ANALYZER_UNAVAILABLE');
    // These run inside the web server: a few at once at most, so the site stays responsive for everyone.
    if (running.size >= MAX_PARALLEL_ANALYSES) throw new HttpError(429, 'ANALYZER_BUSY');
    const claimed = await db.query(
      `UPDATE campaigns SET analysis_status = 'running', analysis_started_at = NOW(), analysis_error = NULL
        WHERE id = $1 AND (analysis_status <> 'running' OR analysis_started_at < NOW() - make_interval(secs => $2)) RETURNING id`,
      [campaign.id, STALE_ANALYSIS_MS / 1000]
    );
    if (!claimed.rows[0]) return false;
    const job = runCampaignAnalysis(db, ctx.analyzer, campaign.id, language).finally(() => running.delete(campaign.id));
    running.set(campaign.id, job);
    return true;
  };
  (app as FastifyInstance & { campaignAnalyses?: Map<string, Promise<void>> }).campaignAnalyses = running;
  const owned = async (req: FastifyRequest<{ Params: { id: string } }>) => {
    const user = requireUser(req);
    const campaign = await loadCampaign(db, req.params.id, user.id);
    if (!campaign) throw new HttpError(404, 'CAMPAIGN_NOT_FOUND');
    return { user, campaign };
  };

  app.get('/api/campaigns', async (req) => {
    const user = requireUser(req);
    // 20 at a time; a project's campaign picker asks for up to 50 (the per-user maximum).
    const page = z.object({ limit: z.coerce.number().int().min(1).max(50).default(20), offset: z.coerce.number().int().min(0).max(100_000).default(0) })
      .safeParse(req.query ?? {});
    const { limit, offset } = page.success ? page.data : { limit: 20, offset: 0 };
    const res = await db.query(
      `SELECT c.*, (SELECT COUNT(*)::int FROM projects p WHERE p.owner_user_id = c.owner_user_id AND p.deleted_at IS NULL
                     AND p.settings_json->>'campaign' = c.id::text) AS project_count
         FROM campaigns c WHERE c.owner_user_id = $1 ORDER BY c.updated_at DESC, c.id LIMIT $2 OFFSET $3`,
      [user.id, limit, offset]
    );
    const total = (await db.query(`SELECT COUNT(*)::int AS n FROM campaigns WHERE owner_user_id = $1`, [user.id])).rows[0].n;
    return {
      campaigns: res.rows.map((r) => ({ ...publicCampaign(r as CampaignRow), project_count: r.project_count })),
      total,
      hasMore: offset + res.rows.length < total,
    };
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
    const body = CampaignPatchSchema.parse(req.body) as Partial<CampaignInput>;
    const merged = CampaignSchema.parse({
      name: campaign.name,
      allowedSources: campaign.allowed_sources ?? [],
      rulesText: campaign.rules_text ?? '',
      forbiddenWords: campaign.forbidden_words ?? [],
      blockShorts: campaign.block_shorts,
      minDuration: campaign.min_duration,
      maxDuration: campaign.max_duration,
      captionFirstLine: campaign.caption_first_line ?? '',
      captionTemplate: campaign.caption_template ?? '',
      hashtags: campaign.hashtags ?? '',
      accountTags: campaign.account_tags ?? {},
      ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)),
    });
    const res = await db.query(
      `UPDATE campaigns SET name = $2, allowed_sources = $3::jsonb, rules_text = $4, forbidden_words = $5::jsonb, block_shorts = $6,
         min_duration = $7, max_duration = $8, caption_first_line = $9, caption_template = $10, hashtags = $11,
         account_tags = $12::jsonb, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [campaign.id, ...columnsFrom(merged)]
    );
    return { campaign: publicCampaign(res.rows[0] as CampaignRow) };
  });

  /** Reads its sources and terms: rules, extra links, and the videos to pick from. Runs in the background. */
  app.post<{ Params: { id: string } }>('/api/campaigns/:id/analyze', { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const { user, campaign } = await owned(req);
    const { lang } = z.object({ lang: z.enum(['ar', 'en', 'es', 'fr', 'de', 'tr']).optional() }).parse(req.body ?? {});
    if (user.role !== 'admin' && !ctx.aiAllowed('analyze', user.id, 40)) throw new HttpError(429, 'ANALYZER_BUSY');
    const started = await startAnalysis(campaign, lang ?? (user.preferredLocale || 'ar'));
    return reply.code(202).send({ started });
  });

  /** Text (and the video links in it) from an uploaded terms or sources file: PDF, Word or text. Nothing is stored. */
  app.post('/api/campaigns/extract-text', { config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } }, async (req) => {
    requireUser(req);
    const file = await req.file({ limits: { fileSize: MAX_DOC_BYTES, files: 1 } });
    if (!file) throw new HttpError(400, 'FILE_REQUIRED');
    let data: Buffer;
    try {
      data = await file.toBuffer();
    } catch {
      throw new HttpError(413, 'DOC_TOO_LARGE');
    }
    let text: string;
    try {
      text = await extractDocText(data, file.filename ?? '');
    } catch (e) {
      throw new HttpError(e instanceof Error && e.message === 'UNSUPPORTED_DOC_TYPE' ? 415 : 400, e instanceof Error ? e.message : 'DOC_UNREADABLE');
    }
    return { text, links: extractLinks(text) };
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
