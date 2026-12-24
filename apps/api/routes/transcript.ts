import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import crypto from 'node:crypto';
import { z } from 'zod';
import type { SessionUser } from '../sessions';
import type { DailyCounter } from '../usageLimits';
import { enqueueProjectJob, type JobQueue, type Queryable } from '../jobsService';
import { HttpError, loadOwnedProject } from '../projectAccess';
import { loadCampaign } from '../../../packages/server-common/campaignStore';
import { zipStream } from '../../../packages/server-common/zipStream';
import { clipFileBase, findForbiddenWords } from '../../../packages/shared-types/campaignKit';
import { CAPTION_LANGUAGE_CODES } from '../../../packages/shared-types/captionLanguages';
import { toSrt, toVtt } from '../../../packages/shared-types/subtitles';
import { clock, docxParts, paragraphs, subtitleLines, type SpokenLine } from '../../../packages/shared-types/transcriptFiles';

export interface TranscriptDeps {
  db: Queryable;
  queue: JobQueue;
  requireUser: (req: FastifyRequest) => SessionUser;
  assertEditable: (project: { status: string }) => void;
  assertJobAllowed: (user: SessionUser, projectId: string, idempotencyKey: string, countsAsProcessing: boolean) => Promise<void>;
  inTurn: <T>(userId: string, work: () => Promise<T>) => Promise<T>;
  aiAllowed: DailyCounter;
  /** Reels per video on the user's plan, or null for no limit. */
  maxReels: (user: SessionUser) => number | null;
}

/** AI texts (notes and translations) one person can ask for in a day. */
const WRITES_PER_DAY = 10;
const RTL = new Set(['ar', 'fa', 'ur', 'he']);
const Language = z.enum(CAPTION_LANGUAGE_CODES as [string, ...string[]]);
type Req = FastifyRequest<{ Params: { id: string } }>;

/** The transcript tool: read, search, correct and download everything that was said, and cut reels out of the text. */
export function registerTranscriptRoutes(app: FastifyInstance, deps: TranscriptDeps) {
  const { db, requireUser } = deps;

  async function load(req: Req) {
    const user = requireUser(req);
    const project = await loadOwnedProject(db, req.params.id, user);
    const row = (await db.query(`SELECT language, segments FROM transcripts WHERE project_id = $1`, [project.id])).rows[0];
    return { user, project, language: (row?.language ?? null) as string | null, lines: (row?.segments ?? []) as (SpokenLine & { words?: unknown })[] };
  }
  const start = async (user: SessionUser, projectId: string, jobType: 'write' | 'render' | 'analyze', payload: Record<string, unknown>, reply: FastifyReply, key = crypto.randomUUID() as string, counts = false) => {
    await deps.assertJobAllowed(user, projectId, key, counts);
    const result = await enqueueProjectJob(db, deps.queue, { projectId, actorUserId: user.id, actorRole: user.role, jobType, idempotencyKey: key, payload });
    if (!result.deduplicated) await db.query(`UPDATE projects SET status = 'queued', updated_at = NOW() WHERE id = $1`, [projectId]);
    return reply.code(202).send(result);
  };

  app.get<{ Params: { id: string } }>('/api/projects/:id/transcript', async (req) => {
    const { project, language, lines } = await load(req);
    const [source, outputs, job, clips] = await Promise.all([
      db.query(`SELECT provider, source_url, original_filename, source_title, duration_seconds, storage_key IS NOT NULL AS stored, COALESCE(width, 1) > 0 AS has_video FROM source_media WHERE project_id = $1`, [project.id]),
      db.query(`SELECT kind, language, status, CASE WHEN status = 'ready' THEN content END AS content FROM transcript_outputs WHERE project_id = $1 ORDER BY updated_at DESC`, [project.id]),
      db.query(`SELECT job_type, status, progress, error_code, payload FROM analysis_jobs WHERE project_id = $1 ORDER BY created_at DESC LIMIT 1`, [project.id]),
      db.query(`SELECT COUNT(*)::int AS n FROM clip_candidates WHERE project_id = $1`, [project.id]),
    ]);
    const s = source.rows[0];
    return {
      project: { id: project.id, title: project.title, status: project.status, purpose: project.settings_json?.purpose ?? 'reels' },
      source: s ? { name: s.provider === 'upload' ? s.original_filename : s.source_url, duration: Number(s.duration_seconds) || null, stored: s.stored, hasVideo: s.has_video } : null,
      job: job.rows[0] ?? null, reels: clips.rows[0].n, language,
      lines: lines.map((l) => ({ start: l.start, end: l.end, text: l.text.trim() })),
      outputs: outputs.rows,
    };
  });

  /** Corrects one line. */
  app.put<{ Params: { id: string; line: string } }>('/api/projects/:id/transcript/lines/:line', async (req) => {
    const { project, lines } = await load(req);
    deps.assertEditable(project);
    const n = z.coerce.number().int().min(0).parse(req.params.line);
    const text = z.object({ text: z.string().max(2000) }).parse(req.body).text.replace(/\s+/g, ' ').trim();
    if (!lines[n]) throw new HttpError(404, 'NOT_FOUND');
    if (!text) throw new HttpError(400, 'VALIDATION_FAILED');
    // Word times no longer match corrected words; captions then share the line's own time.
    await db.query(`UPDATE transcripts SET segments = jsonb_set(segments, ARRAY[$2::text], ((segments->($2::int)) - 'words') || jsonb_build_object('text', $3::text)) WHERE project_id = $1`, [project.id, n, text]);
    return { ok: true, text };
  });

  /** Asks for the summary and the rest, or for a translation. */
  app.post<{ Params: { id: string } }>('/api/projects/:id/transcript/write', async (req, reply) => {
    const user = requireUser(req);
    return deps.inTurn(user.id, async () => {
      const { project, lines } = await load(req);
      deps.assertEditable(project);
      const { kind, language } = z.object({ kind: z.enum(['notes', 'translation']), language: Language }).parse(req.body);
      if (!lines.length) throw new HttpError(400, 'TRANSCRIPT_MISSING');
      const key = crypto.randomUUID();
      await deps.assertJobAllowed(user, project.id, key, false);
      if (!deps.aiAllowed('transcript', user.id, WRITES_PER_DAY)) throw new HttpError(429, 'TEXT_LIMIT');
      await db.query(
        `INSERT INTO transcript_outputs (project_id, kind, language) VALUES ($1, $2, $3)
         ON CONFLICT (project_id, kind, language) DO UPDATE SET status = 'queued', content = CASE WHEN transcript_outputs.status = 'failed' THEN transcript_outputs.content ELSE '{}'::jsonb END, updated_at = NOW()`,
        [project.id, kind, language]
      );
      return start(user, project.id, 'write', { kind, language }, reply, key);
    });
  });

  /** A reel from the lines the user picked, exported at once. */
  app.post<{ Params: { id: string } }>('/api/projects/:id/transcript/reel', async (req, reply) => {
    const user = requireUser(req);
    return deps.inTurn(user.id, async () => {
      const { project, lines } = await load(req);
      deps.assertEditable(project);
      const { from, to } = z.object({ from: z.number().int().min(0), to: z.number().int().min(0) }).parse(req.body);
      if (!lines[from] || !lines[to] || to < from) throw new HttpError(400, 'VALIDATION_FAILED');
      const source = (await db.query(`SELECT storage_key, width, duration_seconds FROM source_media WHERE project_id = $1`, [project.id])).rows[0];
      if (!source?.storage_key) throw new HttpError(400, 'SOURCE_EXPIRED');
      // A new video was put in its place and not read yet: these words are not its words.
      if (source.duration_seconds == null) throw new HttpError(400, 'TRANSCRIPT_MISSING');
      if (source.width === 0) throw new HttpError(400, 'NO_VIDEO_TRACK');
      const campaign = await loadCampaign(db, project.settings_json?.campaign, user.id);
      const begin = lines[from].start, end = lines[to].end, text = lines.slice(from, to + 1).map((l) => l.text.trim()).join(' ');
      if (end - begin < Math.max(3, Number(campaign?.min_duration) || 0) || end - begin > Math.min(300, Number(campaign?.max_duration) || 300)) throw new HttpError(400, 'CLIP_LENGTH');
      if (findForbiddenWords(text, campaign?.forbidden_words ?? []).length) throw new HttpError(400, 'CAMPAIGN_FORBIDDEN_WORDS');
      const most = deps.maxReels(user);
      const have = (await db.query(`SELECT COUNT(*)::int AS n, COALESCE(MAX(rank), 0)::int AS last FROM clip_candidates WHERE project_id = $1`, [project.id])).rows[0];
      if (most != null && have.n >= most) throw new HttpError(429, 'REELS_LIMIT');
      const key = crypto.randomUUID();
      await deps.assertJobAllowed(user, project.id, key, false);
      const words = text.split(/\s+/);
      const clip = (await db.query(
        `INSERT INTO clip_candidates (project_id, start_time, end_time, transcript, title, rank, hand_picked) VALUES ($1, $2, $3, $4, $5, $6, TRUE) RETURNING id`,
        [project.id, begin, end, text, words.slice(0, 9).join(' ').slice(0, 90), have.last + 1]
      )).rows[0];
      const aspectRatio = z.enum(['9:16', '16:9', '1:1', '4:5']).catch('9:16').parse(project.settings_json?.aspectRatio);
      return start(user, project.id, 'render', { clipId: clip.id, aspectRatio }, reply, key);
    });
  });

  /** The best moments of a video that was only read so far. The video itself was already counted. */
  app.post<{ Params: { id: string } }>('/api/projects/:id/transcript/best-reels', async (req, reply) => {
    const user = requireUser(req);
    return deps.inTurn(user.id, async () => {
      const { project, lines } = await load(req);
      deps.assertEditable(project);
      if (!lines.length) throw new HttpError(400, 'TRANSCRIPT_MISSING');
      const source = (await db.query(`SELECT storage_key, width, duration_seconds FROM source_media WHERE project_id = $1`, [project.id])).rows[0];
      if (!source?.storage_key) throw new HttpError(400, 'SOURCE_EXPIRED');
      // A new video was put in its place and not read yet: these words are not its words.
      if (source.duration_seconds == null) throw new HttpError(400, 'TRANSCRIPT_MISSING');
      if (source.width === 0) throw new HttpError(400, 'NO_VIDEO_TRACK');
      const before = (await db.query(`SELECT 1 FROM analysis_jobs WHERE project_id = $1 AND job_type = 'analyze' LIMIT 1`, [project.id])).rows.length > 0;
      return start(user, project.id, 'analyze', { mode: 'more', count: Math.min(20, Number(project.settings_json?.targetCount) || 5) }, reply, crypto.randomUUID(), before);
    });
  });

  /** Everything said, as a file: plain text, Word, SRT or VTT, in the spoken language or a finished translation. */
  app.get<{ Params: { id: string } }>('/api/projects/:id/transcript/file', async (req, reply) => {
    const { project, language, lines } = await load(req);
    const q = z.object({ format: z.enum(['txt', 'docx', 'srt', 'vtt']).default('txt'), language: z.string().max(12).optional(), times: z.enum(['0', '1']).default('0') }).parse(req.query);
    if (!lines.length) throw new HttpError(404, 'TRANSCRIPT_MISSING');
    let spoken: SpokenLine[] = lines, lang = language ?? '';
    if (q.language) {
      const done = (await db.query(`SELECT content FROM transcript_outputs WHERE project_id = $1 AND kind = 'translation' AND language = $2 AND status = 'ready'`, [project.id, q.language])).rows[0];
      if (!done) throw new HttpError(404, 'NOT_FOUND');
      spoken = lines.map((l, i) => ({ ...l, text: String(done.content.lines?.[i] ?? '') }));
      lang = q.language;
    }
    const name = `${clipFileBase(project.title)}${q.language ? `-${q.language}` : ''}.${q.format}`;
    reply.header('Cache-Control', 'private, no-store')
      .header('Content-Disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    if (q.format === 'srt') return reply.type('application/x-subrip; charset=utf-8').send(toSrt(subtitleLines(spoken)));
    if (q.format === 'vtt') return reply.type('text/vtt; charset=utf-8').send(toVtt(subtitleLines(spoken)));
    const body = paragraphs(spoken).map((p) => ({ ...(q.times === '1' ? { time: clock(p.start) } : {}), text: p.text }));
    if (q.format === 'txt') return reply.type('text/plain; charset=utf-8').send('\ufeff' + body.map((p) => (p.time ? `[${p.time}] ` : '') + p.text).join('\r\n\r\n') + '\r\n');
    // Speech-to-text gives the language as a code or an English name.
    const rtl = RTL.has(lang) || /^(arabic|persian|urdu|hebrew)$/i.test(lang);
    async function* files() { yield* docxParts(project.title, body, rtl); }
    return reply.type('application/vnd.openxmlformats-officedocument.wordprocessingml.document').send(zipStream(files()));
  });
}
