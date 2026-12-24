import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Readable } from 'node:stream';
import crypto from 'node:crypto';
import { z } from 'zod';
import type { SessionUser } from '../sessions';
import type { DailyCounter } from '../usageLimits';
import type { Queryable } from '../jobsService';
import { HttpError, loadOwnedProject } from '../projectAccess';
import { loadCampaign } from '../../../packages/server-common/campaignStore';
import { zipStream } from '../../../packages/server-common/zipStream';
import { PLATFORMS, captionIssues, clipCaptions, clipFileBase, type Platform } from '../../../packages/shared-types/campaignKit';
import type { CaptionWriter } from '../../../workers/media-worker/captionWriter';

export interface CaptionDeps {
  db: Queryable;
  requireUser: (req: FastifyRequest) => SessionUser;
  aiAllowed: DailyCounter;
  openStream?: (key: string) => Promise<Readable>;
  captionWriter?: CaptionWriter;
}

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const PlatformSchema = z.enum(PLATFORMS);
const ASPECTS = ['9:16', '16:9', '1:1', '4:5'] as const;
const CLIP_COLUMNS = `id, title, description, hook_text, transcript, rank, caption_hook, caption_body, caption_variant, caption_overrides`;

/** The text file that goes with a downloaded reel: its final caption, ready to paste. */
const captionFile = (caption: string) => caption.replace(/\r?\n/g, '\r\n') + '\r\n';
const attachment = (name: string) => `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`;

export function registerCaptionRoutes(app: FastifyInstance, deps: CaptionDeps) {
  const { db, requireUser } = deps;

  async function context(req: FastifyRequest<{ Params: { id: string; clipId?: string } }>) {
    const user = requireUser(req);
    const project = await loadOwnedProject(db, req.params.id, user);
    const campaign = await loadCampaign(db, project.settings_json?.campaign, user.id);
    const lang = String(project.settings_json?.outputLanguage ?? 'ar');
    let clip = null;
    if (req.params.clipId !== undefined) {
      if (!isUuid(req.params.clipId)) throw new HttpError(404, 'CLIP_NOT_FOUND');
      clip = (await db.query(`SELECT ${CLIP_COLUMNS} FROM clip_candidates WHERE id = $1 AND project_id = $2`, [req.params.clipId, project.id])).rows[0];
      if (!clip) throw new HttpError(404, 'CLIP_NOT_FOUND');
    }
    return { user, project, campaign, lang, clip };
  }

  /** Saves the user's own caption for one platform (empty text goes back to the generated one). */
  app.put<{ Params: { id: string; clipId: string } }>('/api/projects/:id/clips/:clipId/caption', async (req) => {
    const { campaign, lang, clip } = await context(req);
    const body = z.object({ platform: PlatformSchema, text: z.string().max(6000).nullable() }).parse(req.body);
    const text = body.text?.trim() ? body.text.replace(/\r\n?/g, '\n').trim() : null;
    await db.query(
      `UPDATE clip_candidates SET caption_overrides = CASE WHEN $2::text IS NULL THEN caption_overrides - $3 ELSE caption_overrides || jsonb_build_object($3, $2::text) END
        WHERE id = $1`,
      [clip.id, text, body.platform]
    );
    const fresh = (await db.query(`SELECT ${CLIP_COLUMNS} FROM clip_candidates WHERE id = $1`, [clip.id])).rows[0];
    const out = clipCaptions(campaign, fresh, lang);
    return { caption: out.captions[body.platform], issues: out.issues[body.platform], edited: out.edited[body.platform] };
  });

  /** Checks any caption text against the campaign (forbidden words, length, required parts) without saving. */
  app.post<{ Params: { id: string } }>('/api/projects/:id/caption-check', async (req) => {
    const { campaign } = await context(req);
    const body = z.object({ platform: PlatformSchema, text: z.string().max(6000) }).parse(req.body);
    return { issues: captionIssues(campaign ?? {}, body.text, body.platform) };
  });

  /** A new wording: a fresh hook and explanation (when the AI is available) and the next call-to-action line. Edits are cleared. */
  app.post<{ Params: { id: string; clipId: string } }>(
    '/api/projects/:id/clips/:clipId/caption/regenerate',
    { config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } },
    async (req) => {
      const { user, campaign, lang, clip } = await context(req);
      let hook: string | null = clip.caption_hook;
      let body: string | null = clip.caption_body;
      let ai = false;
      if (deps.captionWriter && deps.aiAllowed('caption', user.id, 150)) {
        try {
          const before = clipCaptions(campaign, clip, lang).captions.instagram;
          const fresh = await deps.captionWriter.write({
            title: clip.title ?? '', hook: clip.caption_hook ?? clip.hook_text ?? '', transcript: clip.transcript ?? clip.description ?? '',
            language: lang, avoid: campaign?.forbidden_words ?? [], previous: before,
          });
          // A rewrite that slips in a forbidden word is not used.
          if (!captionIssues(campaign ?? {}, `${fresh.hook}\n${fresh.body}`, 'instagram').forbidden.length) {
            hook = fresh.hook; body = fresh.body; ai = true;
          }
        } catch (e) {
          req.log.warn({ err: e instanceof Error ? e.message : 'ERROR' }, 'caption rewrite failed');
        }
      }
      await db.query(
        `UPDATE clip_candidates SET caption_hook = $2, caption_body = $3, caption_variant = caption_variant + 1, caption_overrides = '{}'::jsonb WHERE id = $1`,
        [clip.id, hook, body]
      );
      const fresh = (await db.query(`SELECT ${CLIP_COLUMNS} FROM clip_candidates WHERE id = $1`, [clip.id])).rows[0];
      const out = clipCaptions(campaign, fresh, lang);
      return { ...out, ai };
    }
  );

  /** The caption as a text file named like the reel's MP4. */
  app.get<{ Params: { id: string; clipId: string }; Querystring: { platform?: string } }>('/api/projects/:id/clips/:clipId/caption.txt', async (req, reply) => {
    const { campaign, lang, clip } = await context(req);
    const platform = PlatformSchema.catch('instagram').parse(req.query.platform);
    const text = clipCaptions(campaign, clip, lang).captions[platform];
    return reply
      .header('Content-Type', 'text/plain; charset=utf-8')
      .header('Content-Disposition', attachment(`${clipFileBase(clip.title)}.txt`))
      .header('Cache-Control', 'private, no-store')
      .send('\ufeff' + captionFile(text));
  });

  /** Every exported reel of the project (one aspect ratio) with its caption file, in one ZIP. */
  app.get<{ Params: { id: string }; Querystring: { aspectRatio?: string; platform?: string } }>(
    '/api/projects/:id/export.zip',
    { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } },
    async (req, reply) => {
      const { user, project, campaign, lang } = await context(req);
      if (!deps.openStream) throw new HttpError(501, 'ZIP_NOT_AVAILABLE');
      const aspectRatio = z.enum(ASPECTS).catch('9:16').parse(req.query.aspectRatio);
      const platform = PlatformSchema.catch('instagram').parse(req.query.platform) as Platform;
      const rows = (
        await db.query(
          `SELECT ${CLIP_COLUMNS.split(', ').map((c) => `c.${c}`).join(', ')}, a.storage_key
             FROM clip_candidates c JOIN rendered_assets a ON a.clip_id = c.id AND a.aspect_ratio = $2
            WHERE c.project_id = $1 ORDER BY c.rank ASC NULLS LAST`,
          [project.id, aspectRatio]
        )
      ).rows;
      if (!rows.length) throw new HttpError(404, 'RENDER_NOT_FOUND');
      await db.query(
        `INSERT INTO usage_ledger (user_id, project_id, idempotency_key, metric_type, quantity) VALUES ($1, $2, $3, 'export_count', $4)`,
        [user.id, project.id, `export-zip:${crypto.randomUUID()}`, rows.length]
      );
      const openStream = deps.openStream;
      const used = new Set<string>();
      async function* entries() {
        for (const r of rows) {
          let base = `${String(r.rank ?? '').padStart(2, '0')}-${clipFileBase(r.title)}`;
          for (let n = 2; used.has(base); n++) base = `${base}-${n}`;
          used.add(base);
          yield { name: `${base}.mp4`, data: await openStream(r.storage_key) };
          yield { name: `${base}.txt`, data: Buffer.from('\ufeff' + captionFile(clipCaptions(campaign, r, lang).captions[platform]), 'utf8') };
        }
      }
      return reply
        .header('Content-Type', 'application/zip')
        .header('Content-Disposition', attachment(`${clipFileBase(project.title)}-reels.zip`))
        .header('Cache-Control', 'private, no-store')
        .send(zipStream(entries()));
    }
  );
}
