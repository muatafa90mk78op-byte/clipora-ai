import type { Readable } from 'node:stream';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { SessionUser } from '../sessions';
import type { Queryable } from '../jobsService';
import { HttpError, loadOwnedProject } from '../projectAccess';
import { loadCampaign } from '../../../packages/server-common/campaignStore';
import { clipFileBase } from '../../../packages/shared-types/campaignKit';
import { toSrt, toVtt, type SubtitleLine } from '../../../packages/shared-types/subtitles';
import { buildCaptionCues, mapCue, wordsOf, type CaptionCue } from '../../../workers/media-worker/captions';

export interface EditorDeps {
  db: Queryable;
  requireUser: (req: FastifyRequest) => SessionUser;
  assertEditable: (project: { status: string }) => void;
  openStretch?: (key: string, range?: string) => Promise<{ body: Readable; start: number; end: number; size: number; contentType: string } | null>;
  presignDownload: (key: string, filename: string, expiresInSeconds?: number, inline?: boolean, contentType?: string) => Promise<string>;
}

/** How far before and after the reel the editor lets its start and end move. */
const MARGIN_SECONDS = 45;
const SHORTEST = 3;
const LONGEST = 300;

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const seconds = z.number().finite().min(0).max(100_000);
const EditSchema = z.object({
  start: seconds,
  end: seconds,
  /** The words as the user left them; null = the automatic captions. */
  cues: z.array(z.object({
    start: seconds, end: seconds, text: z.string().max(300), words: z.array(seconds).max(60).optional(), raw: z.boolean().optional(),
  })).max(600).nullable(),
});

interface SavedCues { target: string; edited: boolean; from: number; to: number; cues: CaptionCue[] }

/** The reel editor: where the reel starts and ends, the words on it, and its subtitle files. */
export function registerEditorRoutes(app: FastifyInstance, deps: EditorDeps) {
  const { db, requireUser } = deps;

  async function load(req: FastifyRequest<{ Params: { id: string; clipId: string } }>) {
    const user = requireUser(req);
    const project = await loadOwnedProject(db, req.params.id, user);
    if (!isUuid(req.params.clipId)) throw new HttpError(404, 'CLIP_NOT_FOUND');
    const [clipRes, media] = await Promise.all([
      db.query(`SELECT id, title, start_time, end_time, caption_cues, edited_at FROM clip_candidates WHERE id = $1 AND project_id = $2`, [req.params.clipId, project.id]),
      db.query(`SELECT storage_key, duration_seconds FROM source_media WHERE project_id = $1`, [project.id]),
    ]);
    const clip = clipRes.rows[0];
    if (!clip) throw new HttpError(404, 'CLIP_NOT_FOUND');
    return { user, project, clip, source: media.rows[0] as { storage_key: string | null; duration_seconds: string | null } | undefined };
  }
  const segmentsOf = async (projectId: string) => (await db.query(`SELECT segments FROM transcripts WHERE project_id = $1`, [projectId])).rows[0]?.segments ?? [];
  const lastSecond = (source: { duration_seconds: string | null } | undefined, end: number) => Number(source?.duration_seconds) || end;

  app.get<{ Params: { id: string; clipId: string } }>('/api/projects/:id/clips/:clipId/editor', async (req) => {
    const { project, clip, source } = await load(req);
    const start = Number(clip.start_time), end = Number(clip.end_time);
    const from = Math.max(0, start - MARGIN_SECONDS), to = Math.max(end, Math.min(lastSecond(source, end), end + MARGIN_SECONDS));
    const heard = buildCaptionCues(await segmentsOf(project.id), from, to).map((c) => ({ ...mapCue(c, (t) => t + from), raw: true }));
    const saved = clip.caption_cues as SavedCues | null;
    const target = String(project.settings_json?.captionLanguage ?? 'original');
    // The reel's own words as they were last shown or corrected; around them, what was heard before and after it.
    const cues = saved && saved.target === target
      ? [...heard.filter((c) => c.end <= saved.from + 0.05), ...saved.cues, ...heard.filter((c) => c.start >= saved.to - 0.05)]
      : heard;
    return {
      start, end, windowStart: round3(from), windowEnd: round3(to), edited: saved?.edited === true && saved.target === target,
      cues: cues.map((c) => ({ ...mapCue(c, round3) })), sourceAvailable: Boolean(source?.storage_key),
    };
  });

  /** The original video, to watch the moment being trimmed. */
  app.get<{ Params: { id: string } }>('/api/projects/:id/source/preview', async (req, reply) => {
    const user = requireUser(req);
    const project = await loadOwnedProject(db, req.params.id, user);
    const key = (await db.query(`SELECT storage_key FROM source_media WHERE project_id = $1`, [project.id])).rows[0]?.storage_key;
    if (!key) throw new HttpError(404, 'SOURCE_EXPIRED');
    // Bigger uploads are kept in pieces: those are joined here, a stretch at a time.
    const part = await deps.openStretch?.(key, req.headers.range).catch((e) => {
      if (e instanceof RangeError) throw new HttpError(416, 'RANGE_OUTSIDE_FILE');
      if (e?.name === 'NoSuchKey') throw new HttpError(404, 'SOURCE_EXPIRED');
      throw e;
    });
    if (part) {
      return reply.code(206).headers({ 'Content-Type': part.contentType.startsWith('video/') ? part.contentType : 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store',
        'Content-Range': `bytes ${part.start}-${part.end}/${part.size}`, 'Content-Length': String(part.end - part.start + 1) }).send(part.body);
    }
    return reply.headers({ 'Cache-Control': 'private, max-age=1800', Vary: 'Cookie' }).redirect(await deps.presignDownload(key, 'source.mp4', 3600, true), 302);
  });

  app.put<{ Params: { id: string; clipId: string } }>('/api/projects/:id/clips/:clipId/edit', async (req) => {
    const { user, project, clip, source } = await load(req);
    deps.assertEditable(project);
    if (!source?.storage_key) throw new HttpError(400, 'SOURCE_EXPIRED');
    const body = EditSchema.parse(req.body);
    const start = round3(body.start), end = round3(Math.min(body.end, lastSecond(source, Number(clip.end_time))));
    const campaign = await loadCampaign(db, project.settings_json?.campaign, user.id);
    const shortest = Math.max(Math.min(SHORTEST, lastSecond(source, SHORTEST)), Number(campaign?.min_duration) || 0), longest = Math.min(LONGEST, Number(campaign?.max_duration) || LONGEST);
    if (end - start < shortest - 0.01 || end - start > longest + 0.01) throw new HttpError(400, 'CLIP_LENGTH');

    const cues = body.cues
      ?.map((c) => {
        const text = c.text.replace(/\s+/g, ' ').trim();
        const words = c.words?.length === wordsOf(text).length ? c.words : undefined;
        return { start: Math.max(start, c.start), end: Math.min(end, c.end), text, ...(words ? { words } : {}), ...(c.raw ? { raw: true } : {}) };
      })
      .filter((c) => c.text && c.end - c.start > 0.05)
      .sort((a, b) => a.start - b.start);
    const saved: SavedCues | null = cues ? { target: String(project.settings_json?.captionLanguage ?? 'original'), edited: true, from: start, to: end, cues } : null;
    const transcript = (cues ?? buildCaptionCues(await segmentsOf(project.id), start, end)).map((c) => c.text).join(' ');
    await db.query(
      `UPDATE clip_candidates SET start_time = $2, end_time = $3, caption_cues = $4::jsonb, transcript = CASE WHEN $4::jsonb IS NULL THEN COALESCE(NULLIF($5, ''), transcript) ELSE $5 END, edited_at = NOW() WHERE id = $1`,
      [clip.id, start, end, saved ? JSON.stringify(saved) : null, transcript]
    );
    return { ok: true, start, end };
  });

  /** The captions of an exported reel as a subtitle file, timed to that file. */
  app.get<{ Params: { id: string; clipId: string }; Querystring: { aspectRatio?: string; format?: string } }>(
    '/api/projects/:id/clips/:clipId/subtitles',
    async (req, reply) => {
      const { clip } = await load(req);
      const q = z.object({ aspectRatio: z.enum(['9:16', '16:9', '1:1', '4:5']).default('9:16'), format: z.enum(['srt', 'vtt']).default('srt') }).parse(req.query);
      const lines = (await db.query(`SELECT captions FROM rendered_assets WHERE clip_id = $1 AND aspect_ratio = $2`, [clip.id, q.aspectRatio])).rows[0]?.captions as SubtitleLine[] | null | undefined;
      if (!lines?.length) throw new HttpError(404, 'SUBTITLES_NOT_FOUND');
      const name = `${clipFileBase(clip.title)}.${q.format}`;
      return reply
        .header('Cache-Control', 'no-store')
        .header('Content-Disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`)
        .type(q.format === 'srt' ? 'application/x-subrip; charset=utf-8' : 'text/vtt; charset=utf-8')
        .send(q.format === 'srt' ? toSrt(lines) : toVtt(lines));
    }
  );
}
