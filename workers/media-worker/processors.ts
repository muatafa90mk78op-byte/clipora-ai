import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Queryable } from '../../apps/api/jobsService';
import { enqueueProjectJob, type JobQueue } from '../../apps/api/jobsService';
import type { SupportedLocale } from '../../packages/i18n/locales';
import { generateAndRankClips, type ClipScoringProvider, type TranscriptSegment } from './clipRanker';
import {
  ALI_CAMPAIGN,
  ALI_CAMPAIGN_RULES,
  CAMPAIGN_MIN_CLIP_SECONDS,
  campaignSafeText,
  mentionsForbiddenTopic,
} from '../../packages/shared-types/campaigns';
import { checkSource, findForbiddenWords } from '../../packages/shared-types/campaignKit';
import { loadCampaign, type CampaignRow } from '../../packages/server-common/campaignStore';
import { isVideoGone, type DownloadedSource } from './sourceDownloader';
import { hasProMontage, PLAN_RULES, planOf } from '../../packages/server-common/plans';
import { CAPTION_LANGUAGES } from '../../packages/shared-types/captionLanguages';
import { MONTAGE_PAUSE, cutFilters, cutTotal, findPauses, planCuts, shiftCues, shiftTime, type Cut, realPauses, spokenTimes } from './speechCleanup';
import { leadingSilence, probeMediaFile, qualitySide, renderClipMp4, sha256File } from './mediaPipeline';
import { CAPTION_FONTS, CAPTION_STYLES, buildAssSubtitles, buildCaptionCues, mapCue, withText, type CaptionCue } from './captions';
import { planPro, PRO_COLOUR, PRO_VOICE, proAss, shotFilter, type ProDirector, type ProPlan } from './proMontage';
import { planMontage, pushFilter, withSigns, type MontageDirector, type MontagePlan } from './montage';
import { checkVideo, type VideoNote } from './videoCheck';
import type { CaptionTranslator } from './captionTranslator';
import { writeNotes, writeTranslation, type TranscriptWriter } from './transcriptWriter';
import { transcribeMedia, type Transcriber } from './transcriber';

export interface MediaJobData {
  jobId: string;
  projectId: string;
  jobType: 'ingest' | 'analyze' | 'render' | 'render_batch' | 'write';
  clipId?: string;
  aspectRatio?: '9:16' | '16:9' | '1:1' | '4:5';
  /** analyze: 'more' keeps the project's reels and adds new ones from moments not used before. */
  mode?: 'more';
  count?: number;
  /** write: what to write from the transcript, and in which language. */
  kind?: 'notes' | 'translation';
  language?: string;
}

export interface WorkerDeps {
  db: Queryable;
  queue: JobQueue;
  storage: {
    downloadToFile(key: string, filePath: string): Promise<void>;
    uploadFile(key: string, filePath: string, contentType: string): Promise<void>;
    remove?(key: string): Promise<void>;
  };
  transcriber: Transcriber;
  scorer: ClipScoringProvider;
  captionTranslator?: CaptionTranslator;
  /** Chooses the words that get a sign in a montage; without it a built-in word list does. */
  montageDirector?: MontageDirector;
  /** Chooses the scenes of the professional montage; without it they are read from the words themselves. */
  proDirector?: ProDirector;
  /** Looks at a finished reel before it is handed over (replaced in tests). */
  checkVideo?: typeof checkVideo;
  /** Summary, chapters, quotes and translations of a whole transcript. */
  transcriptWriter?: TranscriptWriter;
  /** Returns the downloaded file, and what is known of who published it (older callers return the path only). */
  downloadRemote(rawUrl: string, workDir: string, maxMb?: number): Promise<string | DownloadedSource>;
  maxSourceMinutes: number;
  /** Largest linked file of a trial or free account, in MB: the same as for its uploads. */
  smallPlanMaxMb?: number;
  ffmpegPreset?: string;
  /** Longest side of rendered clips in pixels. */
  renderMaxSide?: number;
  /** Seconds of silence at a clip's start (tests replace it). */
  leadingSilence?(inputPath: string, startSeconds: number): Promise<number>;
  /** Lets one waiting job of another person through (between two reels of a batch). */
  letOthers?(ownerId: string): Promise<void>;
  findPauses?(inputPath: string, startSeconds: number, durationSeconds: number, minPause?: number): Promise<Cut[]>;
}

export class PermanentJobError extends Error {}

/** The whole video is edited as one reel, so it has a length limit of its own. */
export const MONTAGE_MAX_SECONDS = 300;

/** Visitors without an account: the same ceiling for a linked video as for an uploaded one. */
const GUEST_MAX_LINK_MB = 300;

/** The project's campaign (Campaign Mode), or null. */
async function projectCampaign(db: Queryable, project: { owner_user_id: string; settings_json?: any }): Promise<CampaignRow | null> {
  return loadCampaign(db, project.settings_json?.campaign, project.owner_user_id);
}

/** Checks the project's source against the campaign's allowed sources (channels are known once the video is imported). */
async function updateCampaignCheck(db: Queryable, projectId: string, campaign: CampaignRow, extra: Record<string, unknown> = {}) {
  const src = (
    await db.query(
      `SELECT provider, provider_video_id, source_url, channel_id, channel_handle, campaign_check FROM source_media WHERE project_id = $1`,
      [projectId]
    )
  ).rows[0];
  if (!src) return null;
  const check = {
    ...(src.campaign_check ?? {}),
    ...checkSource(campaign.allowed_sources ?? [], {
      provider: src.provider,
      videoId: src.provider_video_id,
      url: src.source_url,
      channelId: src.channel_id,
      channelHandle: src.channel_handle,
    }),
    ...extra,
  };
  await db.query(`UPDATE source_media SET campaign_check = $2::jsonb WHERE project_id = $1`, [projectId, JSON.stringify(check)]);
  return check;
}

/** Whisper reports the language as a name ("arabic") or a code ("ar"); normalise to our codes. */
export function spokenLanguageCode(language: unknown): string | undefined {
  if (typeof language !== 'string') return undefined;
  const l = language.trim().toLowerCase();
  const known = Object.entries(CAPTION_LANGUAGES).find(([, v]) => v.name.toLowerCase().split(' (')[0] === l)?.[0] ?? { portuguese: 'pt', chinese: 'zh', tagalog: 'tl' }[l];
  return known ?? (/^[a-z]{2}$/.test(l) ? l : undefined);
}

async function setJob(db: Queryable, jobId: string, fields: { status?: string; progress?: number; errorCode?: string | null }) {
  await db.query(
    `UPDATE analysis_jobs
       SET status = COALESCE($2, status),
           progress = COALESCE($3, progress),
           error_code = CASE WHEN $4::boolean THEN $5 ELSE error_code END,
           attempts = attempts + CASE WHEN $2 = 'running' THEN 1 ELSE 0 END,
           updated_at = NOW()
     WHERE id = $1`,
    [jobId, fields.status ?? null, fields.progress ?? null, fields.errorCode !== undefined, fields.errorCode ?? null]
  );
}

async function setProjectStatus(db: Queryable, projectId: string, status: string) {
  await db.query(`UPDATE projects SET status = $2, updated_at = NOW() WHERE id = $1`, [projectId, status]);
}

async function withWorkDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'clipora-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function loadProject(db: Queryable, projectId: string) {
  const res = await db.query(
    `SELECT p.id, p.title, p.owner_user_id, p.settings_json, u.preferred_locale, u.access_until, u.plan_tier, u.is_guest,
            s.provider, s.storage_key, s.source_url, s.rights_confirmed, s.duration_seconds
       FROM projects p
       JOIN users u ON u.id = p.owner_user_id
       LEFT JOIN source_media s ON s.project_id = p.id
      WHERE p.id = $1 AND p.deleted_at IS NULL`,
    [projectId]
  );
  const project = res.rows[0];
  if (!project) throw new PermanentJobError('PROJECT_NOT_FOUND');
  if (!project.provider) throw new PermanentJobError('SOURCE_MISSING');
  if (!project.rights_confirmed) throw new PermanentJobError('RIGHTS_NOT_CONFIRMED');
  return project;
}

/** The largest picture opened, in dots: a little above what phones and action cameras film (5.3K). */
const MAX_PICTURE = 5400 * 3100;

/** Brings the source into private storage, probes it, and transcribes it. */
export async function processIngest(deps: WorkerDeps, data: MediaJobData): Promise<void> {
  const { db } = deps;
  const project = await loadProject(db, data.projectId);

  await withWorkDir(async (dir) => {
    let localPath: string;
    let storageKey: string = project.storage_key;

    if (project.provider === 'upload' && !storageKey) throw new PermanentJobError('SOURCE_EXPIRED');
    if (project.provider === 'upload' || storageKey) {
      // Uploads, and link sources already imported by an earlier attempt, come from our storage.
      localPath = path.join(dir, 'source');
      await deps.storage.downloadToFile(storageKey, localPath);
    } else {
      await setProjectStatus(db, data.projectId, 'importing');
      try {
        const got = await deps.downloadRemote(project.source_url, dir, project.is_guest ? GUEST_MAX_LINK_MB : ['trial', 'free'].includes(planOf({ accessUntil: project.access_until, planTier: project.plan_tier, guest: false })) ? deps.smallPlanMaxMb : undefined);
        localPath = typeof got === 'string' ? got : got.filePath;
        if (typeof got !== 'string') {
          await db.query(
            `UPDATE source_media SET channel_id = $2, channel_handle = $3, source_title = $4 WHERE project_id = $1`,
            [data.projectId, got.info.channelId, got.info.channelHandle, got.info.title]
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`remote download failed for project ${data.projectId}: ${msg.slice(-1500)}`);
        await db
          .query(
            `INSERT INTO audit_events (actor_id, action, resource_type, resource_id, redacted_metadata)
             VALUES ($1, 'SOURCE_DOWNLOAD_FAILED', 'project', $2, $3::jsonb)`,
            [project.owner_user_id, data.projectId, JSON.stringify({ detail: msg.slice(-1500) })]
          )
          .catch(() => undefined);
        if (msg === 'LINK_NOT_PUBLIC' || msg === 'FILE_TOO_LARGE') throw new PermanentJobError(msg);
        if (isVideoGone(msg)) throw new PermanentJobError('REMOTE_DOWNLOAD_FAILED');
        if (/not a bot|sign in to confirm|login required|cookies|HTTP Error 403|HTTP Error 429|rate.?limit/i.test(msg)) {
          // Final: a refusal is about our server's address and did not pass with waiting. The person is offered
          // the ways that always work (the file, or a Drive / Dropbox link) at once.
          throw new PermanentJobError('SOURCE_BLOCKED_BY_PLATFORM');
        }
        if (/unavailable|private video|does not exist|not found|HTTP Error 404/i.test(msg)) {
          throw new PermanentJobError('REMOTE_DOWNLOAD_FAILED');
        }
        throw new Error('REMOTE_DOWNLOAD_FAILED');
      }
      storageKey = `projects/${data.projectId}/source.mp4`;
      await deps.storage.uploadFile(storageKey, localPath, 'video/mp4');
      // Remember the import at once so a retry skips the download.
      await db.query(`UPDATE source_media SET storage_key = $2 WHERE project_id = $1`, [data.projectId, storageKey]);
    }
    await setJob(db, data.jobId, { progress: 20 });

    await setProjectStatus(db, data.projectId, 'validating');
    let probe;
    try {
      probe = await probeMediaFile(localPath, project.settings_json?.purpose === 'text');
    } catch {
      throw new PermanentJobError('INVALID_OR_CORRUPT_VIDEO');
    }
    // A picture this big needs more memory than the server has: one such file would stop the site for everyone.
    if (probe.dots > MAX_PICTURE) throw new PermanentJobError('VIDEO_TOO_BIG_PICTURE');
    if (!probe.hasAudio) throw new PermanentJobError('NO_AUDIO_TRACK');
    if (probe.durationSeconds > deps.maxSourceMinutes * 60) throw new PermanentJobError('SOURCE_TOO_LONG');
    if (project.settings_json?.purpose === 'montage' && probe.durationSeconds > MONTAGE_MAX_SECONDS + 1) throw new PermanentJobError('MONTAGE_TOO_LONG');
    const rules = PLAN_RULES[planOf({ accessUntil: project.access_until, planTier: project.plan_tier, guest: project.is_guest })];
    const minutes = probe.durationSeconds / 60;
    if (rules.maxSourceMinutes != null && minutes > rules.maxSourceMinutes) throw new PermanentJobError(project.is_guest ? 'SOURCE_TOO_LONG_TRY' : 'SOURCE_TOO_LONG_FREE');
    // The same video of the same project counts once, however many times it is processed.
    // An imported link is always stored under one name, so the link itself is part of the key.
    const from = project.source_url ? `:${crypto.createHash('sha256').update(project.source_url).digest('hex').slice(0, 16)}` : '';
    const meterKey = `analysis:${data.projectId}:${storageKey}:${Math.round(probe.durationSeconds)}${from}`;
    if (rules.monthlyMinutes != null) {
      const used = await db.query(
        `SELECT COALESCE(SUM(quantity), 0)::float AS m FROM usage_ledger
          WHERE user_id = $1 AND metric_type = 'analysis_minutes' AND created_at > NOW() - INTERVAL '30 days' AND idempotency_key <> $2`,
        [project.owner_user_id, meterKey]
      );
      if (used.rows[0].m + minutes > rules.monthlyMinutes) throw new PermanentJobError('PLAN_MINUTES_REACHED');
      await db.query(
        `INSERT INTO usage_ledger (user_id, project_id, idempotency_key, metric_type, quantity)
         VALUES ($1, $2, $3, 'analysis_minutes', $4) ON CONFLICT (idempotency_key) DO NOTHING`,
        [project.owner_user_id, data.projectId, meterKey, minutes.toFixed(3)]
      );
    }

    await db.query(
      `UPDATE source_media SET storage_key = $2, duration_seconds = $3, width = $4, height = $5 WHERE project_id = $1`,
      [data.projectId, storageKey, probe.durationSeconds.toFixed(2), probe.width, probe.height]
    );
    await setJob(db, data.jobId, { progress: 30 });

    await setProjectStatus(db, data.projectId, 'transcribing');
    const transcript = await transcribeMedia({
      transcriber: deps.transcriber,
      inputPath: localPath,
      durationSeconds: probe.durationSeconds,
      workDir: dir,
      onProgress: (f) => setJob(db, data.jobId, { progress: 30 + Math.round(f * 65) }),
      cache: {
        get: async (index) => {
          const r = await db.query(
            `SELECT result FROM transcript_chunks WHERE project_id = $1 AND source_key = $2 AND chunk_index = $3`,
            [data.projectId, storageKey, index]
          );
          return r.rows[0]?.result ?? null;
        },
        set: async (index, part) => {
          await db.query(
            `INSERT INTO transcript_chunks (project_id, source_key, chunk_index, result) VALUES ($1, $2, $3, $4::jsonb)
             ON CONFLICT (project_id, source_key, chunk_index) DO UPDATE SET result = EXCLUDED.result`,
            [data.projectId, storageKey, index, JSON.stringify(part)]
          );
        },
      },
    });
    if (!transcript.segments.length) throw new PermanentJobError('NO_SPEECH_DETECTED');

    await db.query(
      `INSERT INTO transcripts (project_id, language, segments) VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (project_id) DO UPDATE SET language = EXCLUDED.language, segments = EXCLUDED.segments`,
      [data.projectId, transcript.language, JSON.stringify(transcript.segments)]
    );
    await db.query(`DELETE FROM transcript_outputs WHERE project_id = $1`, [data.projectId]);
  });

  await setJob(db, data.jobId, { progress: 100 });

  // The transcript tool stops at the text, and has its summary written.
  if (project.settings_json?.purpose === 'text') {
    const language = project.settings_json.outputLanguage ?? project.preferred_locale ?? 'ar';
    await db.query(`INSERT INTO transcript_outputs (project_id, kind, language) VALUES ($1, 'notes', $2) ON CONFLICT (project_id, kind, language) DO UPDATE SET status = 'queued'`, [data.projectId, language]);
    await enqueueProjectJob(db, deps.queue, {
      projectId: data.projectId, actorUserId: project.owner_user_id, actorRole: 'user', jobType: 'write',
      idempotencyKey: `auto-notes:${data.jobId}`, payload: { kind: 'notes', language },
    });
    return;
  }

  // Chain straight into analysis. Deterministic key: a retried ingest never double-enqueues.
  await enqueueProjectJob(db, deps.queue, {
    projectId: data.projectId,
    actorUserId: project.owner_user_id,
    actorRole: 'user',
    jobType: 'analyze',
    idempotencyKey: `auto-analyze:${data.jobId}`,
  });
}

/** Writes the notes or a translation of the whole transcript. Finished slices are kept, so a retry carries on. */
export async function processWrite(deps: WorkerDeps, data: MediaJobData): Promise<void> {
  const { db } = deps;
  const { kind, language } = data;
  if (!kind || !language) throw new PermanentJobError('UNKNOWN_JOB_TYPE');
  if (!deps.transcriptWriter) throw new PermanentJobError('LLM_NOT_CONFIGURED');
  await setProjectStatus(db, data.projectId, 'analyzing');
  const segments: TranscriptSegment[] = (await db.query(`SELECT segments FROM transcripts WHERE project_id = $1`, [data.projectId])).rows[0]?.segments ?? [];
  if (!segments.length) throw new PermanentJobError('TRANSCRIPT_MISSING');
  const had = (await db.query(`SELECT content FROM transcript_outputs WHERE project_id = $1 AND kind = $2 AND language = $3`, [data.projectId, kind, language])).rows[0]?.content ?? {};
  const save = (status: 'working' | 'ready', content: unknown) => db.query(
    `INSERT INTO transcript_outputs (project_id, kind, language, status, content) VALUES ($1, $2, $3, $4, $5::jsonb)
     ON CONFLICT (project_id, kind, language) DO UPDATE SET status = EXCLUDED.status, content = EXCLUDED.content, updated_at = NOW()`,
    [data.projectId, kind, language, status, JSON.stringify(content)]);
  const step = async (content: unknown, done: number) => { await save('working', content); await setJob(db, data.jobId, { progress: Math.min(98, 3 + Math.round(done * 95)) }); };
  if (kind === 'notes') await save('ready', await writeNotes(deps.transcriptWriter, segments, language, had.parts ?? [], (parts, done) => step({ parts }, done)));
  else await save('ready', { lines: await writeTranslation(deps.transcriptWriter, segments, language, had.lines ?? [], (lines, done) => step({ lines }, done)) });
}

/** A new run replaces the reels: their files go too, or nothing would ever find them again. */
async function dropReels(deps: WorkerDeps, projectId: string): Promise<void> {
  const files = await deps.db.query(
    `SELECT a.storage_key, a.cover_key FROM rendered_assets a JOIN clip_candidates c ON c.id = a.clip_id WHERE c.project_id = $1`, [projectId]);
  await deps.db.query(`DELETE FROM clip_candidates WHERE project_id = $1`, [projectId]);
  for (const f of files.rows) for (const key of [f.storage_key, f.cover_key]) {
    if (key) await deps.storage.remove?.(key).catch((e) => console.error(`old reel not removed: ${(e as Error).message}`));
  }
}

/** Ranks clip candidates from the stored transcript with the LLM. */
export async function processAnalyze(deps: WorkerDeps, data: MediaJobData): Promise<boolean> {
  const { db } = deps;
  const project = await loadProject(db, data.projectId);
  await setProjectStatus(db, data.projectId, 'analyzing');

  const tr = await db.query(`SELECT segments FROM transcripts WHERE project_id = $1`, [data.projectId]);
  const segments: TranscriptSegment[] = tr.rows[0]?.segments ?? [];
  if (!segments.length) throw new PermanentJobError('TRANSCRIPT_MISSING');

  const settings = project.settings_json ?? {};
  // Montage: nothing is picked out. The whole video is one reel, edited around what the person says.
  if (settings.purpose === 'montage') {
    const length = Number(project.duration_seconds) || segments[segments.length - 1].end;
    const words = segments.map((s) => s.text.trim()).join(' ');
    await dropReels(deps, data.projectId);
    await db.query(
      `INSERT INTO clip_candidates (project_id, start_time, end_time, transcript, title, description, rank, hook_text) VALUES ($1, 0, $2, $3, $4, '', 1, $5)`,
      [data.projectId, Math.min(length, MONTAGE_MAX_SECONDS).toFixed(2), words, project.title, segments[0].text.trim().slice(0, 200)]
    );
    await enqueueProjectJob(db, deps.queue, {
      projectId: data.projectId, actorUserId: project.owner_user_id, actorRole: 'user', jobType: 'render_batch',
      idempotencyKey: `auto-render:${data.jobId}`, payload: { aspectRatio: ASPECTS.includes(settings.aspectRatio) ? settings.aspectRatio : '9:16' },
    });
    return true;
  }
  const campaign = await projectCampaign(db, project);
  const aliRules = campaign?.preset === ALI_CAMPAIGN;
  if (campaign) await updateCampaignCheck(db, data.projectId, campaign);
  // A campaign's clip-length limits are hard limits on top of the project's own.
  const minDuration = clamp(
    Math.max(Number(settings.minDuration ?? 20), campaign?.min_duration ?? 0),
    aliRules ? CAMPAIGN_MIN_CLIP_SECONDS : 5,
    180
  );
  const maxDuration = clamp(Math.min(Number(settings.maxDuration ?? 60), campaign?.max_duration ?? 300), minDuration + 5, 300);
  const forbidden: string[] = campaign?.forbidden_words ?? [];
  let rejected = 0;
  const more = data.mode === 'more';
  const targetCount = clamp(Number((more ? data.count : undefined) ?? settings.targetCount ?? 5), 1, PLAN_RULES[planOf({ accessUntil: project.access_until, planTier: project.plan_tier, guest: project.is_guest })].maxReels ?? 20);
  // "More reels": every moment already made into a reel is off-limits, so each request brings new ones.
  const existing = more
    ? (await db.query(`SELECT start_time, end_time, rank FROM clip_candidates WHERE project_id = $1`, [data.projectId])).rows
    : [];
  const usedRanges = existing.map((r): [number, number] => [Number(r.start_time), Number(r.end_time)]);
  const outputLanguage: SupportedLocale = settings.outputLanguage ?? project.preferred_locale ?? 'ar';

  await setJob(db, data.jobId, { progress: 20 });
  const clips = await generateAndRankClips({
    segments,
    minDuration,
    maxDuration,
    targetCount,
    outputLanguage,
    llmProvider: deps.scorer,
    // Long videos are read in slices (about one a minute on the free tier): move the bar from 20% to 80% as they finish.
    usedRanges,
    onProgress: (done, total) => setJob(db, data.jobId, { progress: 20 + Math.round((60 * done) / total) }),
    ...(campaign
      ? {
          extraRules: [
            aliRules ? ALI_CAMPAIGN_RULES : '',
            campaign.rules_text.trim() ? `Campaign terms (binding):\n${campaign.rules_text.trim()}` : '',
            forbidden.length ? `Never pick a moment that contains any of these words or phrases: ${forbidden.join(', ')}` : '',
          ].filter(Boolean).join('\n\n') || undefined,
          // Hard rule, not left to the model: a clip whose text has a forbidden word is dropped.
          acceptClip: (c) => {
            const text = `${c.transcript} ${c.title} ${c.description} ${c.hook ?? ''}`;
            const ok = !findForbiddenWords(text, forbidden).length && !(aliRules && mentionsForbiddenTopic(text));
            if (!ok) rejected++;
            return ok;
          },
          ...(aliRules
            ? {
                rewriteClip: (c) => ({
                  ...c,
                  title: campaignSafeText(c.title) ?? '',
                  description: campaignSafeText(c.description) ?? '',
                  rationale: campaignSafeText(c.rationale) ?? '',
                  hook: campaignSafeText(c.hook),
                }),
              }
            : {}),
        }
      : {}),
  });
  if (campaign) await updateCampaignCheck(db, data.projectId, campaign, { rejectedClips: rejected });
  await setJob(db, data.jobId, { progress: 80 });

  if (more && !clips.length) {
    // Nothing new left worth a reel: the existing reels stay as they are.
    await setJob(db, data.jobId, { errorCode: 'NO_NEW_CLIPS' });
    return false;
  }
  if (!more) await dropReels(deps, data.projectId);
  let rank = more ? Math.max(0, ...existing.map((r) => Number(r.rank) || 0)) + 1 : 1;
  for (const c of clips) {
    await db.query(
      `INSERT INTO clip_candidates (project_id, start_time, end_time, score, rationale, transcript, title, description, rank, score_breakdown, hook_text)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11)`,
      [data.projectId, c.startTime, c.endTime, c.score, c.rationale, c.transcript, c.title, c.description, rank++,
       c.breakdown ? JSON.stringify(c.breakdown) : null, c.hook ?? null]
    );
  }
  if (!clips.length) throw new PermanentJobError('NO_CLIPS_FOUND');

  // Like the other sites: hand back finished reels, not just suggestions. One batch job downloads the source once.
  if (settings.autoExport === false) return false;
  await enqueueProjectJob(db, deps.queue, {
    projectId: data.projectId,
    actorUserId: project.owner_user_id,
    actorRole: 'user',
    jobType: 'render_batch',
    idempotencyKey: `auto-render:${data.jobId}`,
    payload: { aspectRatio: ASPECTS.includes(settings.aspectRatio) ? settings.aspectRatio : '9:16' },
  });
  return true;
}

const ASPECTS = ['9:16', '16:9', '1:1', '4:5'];

type Aspect = '9:16' | '16:9' | '1:1' | '4:5';
type ProjectRow = Awaited<ReturnType<typeof loadProject>>;

/** Renders one clip from an already-downloaded source and records the asset. */
async function renderClipAsset(
  deps: WorkerDeps,
  project: ProjectRow,
  clip: { id: string; start_time: string | number; end_time: string | number; title: string; hook_text?: string | null; edited_at?: string | null;
    caption_cues?: { target: string; edited: boolean; from: number; to: number; cues: CaptionCue[] } | null },
  aspectRatio: Aspect,
  input: string,
  dir: string,
  jobId: string
): Promise<void> {
  const { db } = deps;
  const settings = project.settings_json ?? {};
  const end = Number(clip.end_time);
  const campaign = await projectCampaign(db, project);
  const spokenFrom = Number(clip.start_time);
  let start = spokenFrom;
  // The hook must land at once: dead air before the first word is cut, unless it would break a campaign's shortest length.
  // A start the user picked in the editor is kept as it is.
  const lead = clip.edited_at ? 0 : await (deps.leadingSilence ?? leadingSilence)(input, start).catch(() => 0);
  const shortest = Math.max(5, campaign?.min_duration ?? 0, campaign?.preset === ALI_CAMPAIGN ? CAMPAIGN_MIN_CLIP_SECONDS : 0);
  if (lead >= 0.15 && end - start - lead >= shortest) start += lead;
  const tr = await db.query(`SELECT segments, language FROM transcripts WHERE project_id = $1`, [project.id]);
  // Dead air in the middle of the reel is cut too. Never for a campaign: its rules may ask for the clip as it was said.
  // The professional montage is made only while the account is subscribed; otherwise the reel gets the usual montage.
  const pro = settings.proMontage === true && !campaign && hasProMontage(planOf({ accessUntil: project.access_until, planTier: project.plan_tier, guest: project.is_guest }));
  const montage = (settings.montage === true || settings.proMontage === true || settings.purpose === 'montage') && !campaign;
  const cuts = (settings.tighten === true || montage) && !campaign
    ? planCuts(realPauses(await (deps.findPauses ?? findPauses)(input, start, end - start, montage ? MONTAGE_PAUSE : undefined).catch(() => [] as Cut[]), spokenTimes(tr.rows[0]?.segments ?? [], start, end)), end - start,
        settings.purpose === 'montage' ? 3 : Math.max(shortest, Math.min(end - start, Number(settings.minDuration) || 0)), montage)
    : [];
  const length = end - start - cutTotal(cuts);

  // Captions: what the user corrected in the editor, or the transcript (proofread, then translated when asked).
  // They are timed in the original video's seconds until the very end, so trimming never loses or shifts a word.
  const spoken = spokenLanguageCode(tr.rows[0]?.language);
  const target = String(settings.captionLanguage ?? 'original');
  const translating = target !== 'original' && target !== spoken;
  const burned = settings.captions !== false;
  const saved = clip.caption_cues;
  const reuse = saved && saved.target === target && (saved.edited || (saved.from === spokenFrom && saved.to === end));
  let cues: CaptionCue[] = reuse
    ? saved.cues
    : buildCaptionCues(tr.rows[0]?.segments ?? [], spokenFrom, end).map((c) => ({ ...mapCue(c, (t) => t + spokenFrom), raw: true }));
  const fresh = cues.filter((c) => c.raw);
  if (burned && fresh.length) {
    let lines = fresh.map((c) => c.text);
    let done = !translating;
    // Speech recognition mishears words (especially in dialects): proofread the spoken-language captions first.
    if (deps.captionTranslator?.proofread) {
      try {
        const fixed = await deps.captionTranslator.proofread(lines, spoken ?? 'ar', clip.title);
        lines = lines.map((l, i) => fixed[i] || l);
      } catch (err) {
        done = false;
        console.error(`caption proofreading failed for clip ${clip.id}: ${(err as Error).message}`);
      }
    }
    if (translating && deps.captionTranslator) {
      try {
        const translated = await deps.captionTranslator.translate(lines, target);
        lines = lines.map((l, i) => translated[i] || l);
        done = true;
      } catch (err) {
        // A failed translation should not lose the export: fall back to the spoken-language captions.
        console.error(`caption translation failed for clip ${clip.id}: ${(err as Error).message}`);
      }
    }
    let i = 0;
    cues = cues.map((c) => {
      if (!c.raw) return c;
      const { raw: _raw, ...next } = withText(c, lines[i++]);
      return done ? next : { ...next, raw: true };
    });
    // Kept for the editor and for the next export. Lines the AI could not finish are tried again next time.
    if (done) await db.query(
      `UPDATE clip_candidates SET caption_cues = $2::jsonb WHERE id = $1 AND edited_at::text IS NOT DISTINCT FROM $3::text`,
      [clip.id, JSON.stringify({ target, edited: saved?.edited === true && reuse === true, from: spokenFrom, to: end, cues }), clip.edited_at ?? null]
    );
  }
  let shown = cues
    .map((c) => mapCue(c, (t) => Math.min(end, Math.max(start, t)) - start))
    .filter((c) => c.end - c.start > 0.05 && c.text.trim());
  if (cuts.length) shown = shiftCues(shown, cuts);
  let plan: MontagePlan | null = null, proPlan: ProPlan | null = null;
  if (montage) {
    // A failed choice never loses the export: what plain reading finds in the words takes over.
    const failed = (err: unknown) => { console.error(`montage choice failed for clip ${clip.id}: ${(err as Error).message}`); return []; };
    const lines = shown.map((c) => c.text), joins = cuts.map((c) => shiftTime(c.to, cuts));
    if (pro) proPlan = planPro(shown, length, await deps.proDirector?.beats(lines).catch(failed) ?? [], joins);
    else plan = planMontage(shown, length, await deps.montageDirector?.pick(lines).catch(failed) ?? [], joins);
  }
  const language = translating && !shown.some((c) => c.raw) ? target : spoken;
  const captionsText = (w: number, h: number) =>
      buildAssSubtitles(burned ? shown : [], w, h, {
        language,
        font: settings.captionFont in CAPTION_FONTS ? settings.captionFont : 'sans',
        color: settings.captionColor === 'black' ? 'black' : 'white',
        style: CAPTION_STYLES.includes(settings.captionStyle) ? settings.captionStyle : 'plain',
      });
  const captionsFor = proPlan ? (w: number, h: number) => proAss(proPlan!, w, h, { captions: burned, language }) : plan?.signs.length ? (w: number, h: number) => withSigns(captionsText(w, h), plan!.signs, w, h)
    : burned && shown.length ? captionsText : undefined;

  // The user's own logo. Never on a campaign's reels: campaigns want the clip clean.
  let logo: { path: string; corner: 'tr' | 'tl' } | undefined;
  if (!campaign && ['tr', 'tl'].includes(settings.logo)) {
    const png = (await db.query(`SELECT png FROM brand_logos WHERE user_id = $1`, [project.owner_user_id])).rows[0]?.png;
    if (png) {
      logo = { path: path.join(dir, 'logo.png'), corner: settings.logo };
      await fs.writeFile(logo.path, png);
    }
  }

  const output = path.join(dir, `clip-${clip.id}.mp4`);
  const coverFile = path.join(dir, `clip-${clip.id}-cover.jpg`);
  const rendered = await renderClipMp4({
    workDir: dir,
    inputPath: input,
    outputPath: output,
    startSeconds: start,
    endSeconds: end,
    aspectRatio,
    preset: deps.ffmpegPreset,
    // Campaign: no frame or odd background, the speaker fills the screen.
    framing: campaign ? 'fill' : ['blur', 'fill', 'fit', 'split'].includes(settings.framing) ? settings.framing : 'fill',
    maxSide: qualitySide(settings.quality, deps.renderMaxSide),
    captions: captionsFor,
    pushes: proPlan ? (w, h) => shotFilter(proPlan!, w, h) : plan ? (w, h) => pushFilter(plan!.pushes, w, h) : undefined,
    colour: proPlan ? PRO_COLOUR : undefined,
    sound: proPlan ? PRO_VOICE : undefined,
    logo,
    cuts: cuts.length ? cutFilters(cuts) : undefined,
    coverPath: coverFile,
  });

  const probe = await probeMediaFile(output);
  if (Math.abs(probe.durationSeconds - length) > 1.5) throw new Error('RENDER_DURATION_MISMATCH');
  // Somebody has to look at the reel before its owner does. A check that cannot run never holds a good reel back.
  const notes = await (deps.checkVideo ?? checkVideo)(output, probe.durationSeconds, { path: input, start, seconds: end - start }).catch((err): VideoNote[] => {
    if ((err as Error).message === 'RENDER_BROKEN') throw err;
    console.error(`reel check failed for clip ${clip.id}: ${(err as Error).message}`);
    return [];
  });

  const checksum = await sha256File(output);
  const key = `projects/${project.id}/clips/${clip.id}-${aspectRatio.replace(':', 'x')}.mp4`;
  await deps.storage.uploadFile(key, output, 'video/mp4');
  await fs.rm(output, { force: true });
  let coverKey: string | null = null;
  if (rendered?.cover) {
    coverKey = key.replace(/\.mp4$/, '-cover.jpg');
    await deps.storage.uploadFile(coverKey, coverFile, 'image/jpeg').catch((err) => {
      console.error(`cover upload failed for clip ${clip.id}: ${(err as Error).message}`);
      coverKey = null;
    });
    await fs.rm(coverFile, { force: true });
  }

  await db.query(
    `INSERT INTO rendered_assets (clip_id, storage_key, format, resolution, duration_seconds, checksum_sha256, aspect_ratio, cover_key, captions, notes)
     VALUES ($1, $2, 'mp4', $3, $4, $5, $6, $7, $8::jsonb, $9)
     ON CONFLICT (clip_id, aspect_ratio) DO UPDATE
       SET storage_key = EXCLUDED.storage_key, resolution = EXCLUDED.resolution,
           duration_seconds = EXCLUDED.duration_seconds, checksum_sha256 = EXCLUDED.checksum_sha256,
           cover_key = EXCLUDED.cover_key, captions = EXCLUDED.captions, notes = EXCLUDED.notes, created_at = NOW()`,
    [clip.id, key, `${probe.width}x${probe.height}`, probe.durationSeconds.toFixed(2), checksum, aspectRatio, coverKey,
     JSON.stringify(shown.map((c) => ({ start: Math.round(c.start * 1000) / 1000, end: Math.round(c.end * 1000) / 1000, text: c.text }))), notes]
  );
  await db.query(
    `INSERT INTO usage_ledger (user_id, project_id, idempotency_key, metric_type, quantity)
     VALUES ($1, $2, $3, 'render_minutes', $4) ON CONFLICT (idempotency_key) DO NOTHING`,
    [project.owner_user_id, project.id, `render:${jobId}:${clip.id}`, (probe.durationSeconds / 60).toFixed(3)]
  );
}

const CLIP_COLUMNS = 'id, start_time, end_time, title, hook_text, caption_cues, edited_at::text';

/** Renders one clip to MP4 at the requested aspect ratio. */
export async function processRender(deps: WorkerDeps, data: MediaJobData): Promise<void> {
  const { db } = deps;
  const project = await loadProject(db, data.projectId);
  if (!data.clipId || !data.aspectRatio) throw new PermanentJobError('INVALID_RENDER_PAYLOAD');

  const clipRes = await db.query(`SELECT ${CLIP_COLUMNS} FROM clip_candidates WHERE id = $1 AND project_id = $2`, [data.clipId, data.projectId]);
  const clip = clipRes.rows[0];
  if (!clip) throw new PermanentJobError('CLIP_NOT_FOUND');

  if (!project.storage_key) throw new PermanentJobError('SOURCE_EXPIRED');
  await setProjectStatus(db, data.projectId, 'rendering');
  await withWorkDir(async (dir) => {
    const input = path.join(dir, 'source');
    await deps.storage.downloadToFile(project.storage_key, input);
    await setJob(db, data.jobId, { progress: 30 });
    await renderClipAsset(deps, project, clip, data.aspectRatio!, input, dir, data.jobId);
  });
}

/** Renders every clip of the project that has no file yet at this aspect ratio, downloading the source once. */
export async function processRenderBatch(deps: WorkerDeps, data: MediaJobData): Promise<void> {
  const { db } = deps;
  const project = await loadProject(db, data.projectId);
  const aspectRatio = (data.aspectRatio && ASPECTS.includes(data.aspectRatio) ? data.aspectRatio : '9:16') as Aspect;
  const res = await db.query(
    `SELECT ${CLIP_COLUMNS.split(', ').map((c) => 'c.' + c).join(', ')}
       FROM clip_candidates c
      WHERE c.project_id = $1
        AND NOT EXISTS (SELECT 1 FROM rendered_assets a WHERE a.clip_id = c.id AND a.aspect_ratio = $2 AND (c.edited_at IS NULL OR a.created_at >= c.edited_at))
      ORDER BY c.rank ASC NULLS LAST`,
    [data.projectId, aspectRatio]
  );
  if (!res.rows.length) return;
  if (!project.storage_key) throw new PermanentJobError('SOURCE_EXPIRED');

  await setProjectStatus(db, data.projectId, 'rendering');
  let failed = 0;
  await withWorkDir(async (dir) => {
    const input = path.join(dir, 'source');
    await deps.storage.downloadToFile(project.storage_key, input);
    await setJob(db, data.jobId, { progress: 10 });
    for (let i = 0; i < res.rows.length; i++) {
      try {
        await renderClipAsset(deps, project, res.rows[i], aspectRatio, input, dir, data.jobId);
      } catch (err) {
        failed++;
        console.error(`batch render failed for clip ${res.rows[i].id}: ${(err as Error).message}`);
      }
      await setJob(db, data.jobId, { progress: 10 + Math.round(((i + 1) / res.rows.length) * 90) });
      if (i + 1 < res.rows.length) await deps.letOthers?.(project.owner_user_id);
    }
  });
  if (failed === res.rows.length) throw new Error('RENDER_FAILED');
}

function clamp(n: number, lo: number, hi: number): number {
  if (!Number.isFinite(n)) return lo;
  return Math.min(hi, Math.max(lo, n));
}

/** Runs one job with status bookkeeping. Returns normally for permanent failures so BullMQ won't retry. */
export async function runJob(
  deps: WorkerDeps,
  data: MediaJobData,
  attempt: { isFinal: boolean }
): Promise<void> {
  const { db } = deps;
  await setJob(db, data.jobId, { status: 'running', errorCode: null });
  // Heartbeat: long steps (a big download, a rate-limited transcription) must not look stale.
  const heartbeat = setInterval(() => {
    db.query(`UPDATE analysis_jobs SET updated_at = NOW() WHERE id = $1 AND status = 'running'`, [data.jobId]).catch(() => undefined);
  }, 60_000);
  heartbeat.unref?.();
  try {
    let chained = false;
    if (data.jobType === 'ingest') await processIngest(deps, data);
    else if (data.jobType === 'analyze') chained = await processAnalyze(deps, data);
    else if (data.jobType === 'render') await processRender(deps, data);
    else if (data.jobType === 'render_batch') await processRenderBatch(deps, data);
    else if (data.jobType === 'write') await processWrite(deps, data);
    else throw new PermanentJobError('UNKNOWN_JOB_TYPE');

    await setJob(db, data.jobId, { status: 'completed', progress: 100 });
    // Ingest chains into analysis, and analysis into the batch export: the project stays busy until the reels exist.
    if (data.jobType !== 'ingest') await setProjectStatus(db, data.projectId, chained ? 'rendering' : 'completed');
  } catch (err) {
    const permanent = err instanceof PermanentJobError;
    const code = err instanceof Error && /^[A-Z0-9_]+$/.test(err.message) ? err.message : 'INTERNAL_ERROR';
    if (code === 'INTERNAL_ERROR') {
      // Keep the technical reason for diagnosis (owner-visible only via the database, never in the UI).
      const detail = err instanceof Error ? `${err.name}: ${err.message}\n${(err.stack ?? '').split('\n').slice(1, 6).join('\n')}` : String(err);
      await db
        .query(
          `INSERT INTO audit_events (action, resource_type, resource_id, redacted_metadata)
           VALUES ('JOB_INTERNAL_ERROR', 'job', $1, $2::jsonb)`,
          [data.jobId, JSON.stringify({ jobType: data.jobType, projectId: data.projectId, detail: detail.slice(0, 2000) })]
        )
        .catch(() => undefined);
    }
    if (permanent || attempt.isFinal) {
      await setJob(db, data.jobId, { status: 'failed', errorCode: code });
      // A failed render leaves the analysed project usable; other failures mark the project failed.
      await setProjectStatus(db, data.projectId, ['render', 'render_batch', 'write'].includes(data.jobType) ? 'completed' : 'failed');
      if (data.jobType === 'write') await db.query(`UPDATE transcript_outputs SET status = 'failed' WHERE project_id = $1 AND kind = $2 AND language = $3`, [data.projectId, data.kind, data.language]);
      if (permanent) return;
    } else {
      await setJob(db, data.jobId, { status: 'queued', errorCode: code });
    }
    throw err;
  } finally {
    clearInterval(heartbeat);
  }
}
