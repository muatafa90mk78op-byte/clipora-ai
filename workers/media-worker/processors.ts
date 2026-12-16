import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Queryable } from '../../apps/api/jobsService';
import { enqueueProjectJob, type JobQueue } from '../../apps/api/jobsService';
import type { SupportedLocale } from '../../packages/i18n/locales';
import { generateAndRankClips, type ClipScoringProvider, type TranscriptSegment } from './clipRanker';
import { probeMediaFile, renderClipMp4, sha256File } from './mediaPipeline';
import { buildAssSubtitles, buildCaptionCues } from './captions';
import type { CaptionTranslator } from './captionTranslator';
import { transcribeMedia, type Transcriber } from './transcriber';

export interface MediaJobData {
  jobId: string;
  projectId: string;
  jobType: 'ingest' | 'analyze' | 'render';
  clipId?: string;
  aspectRatio?: '9:16' | '16:9' | '1:1' | '4:5';
}

export interface WorkerDeps {
  db: Queryable;
  queue: JobQueue;
  storage: {
    downloadToFile(key: string, filePath: string): Promise<void>;
    uploadFile(key: string, filePath: string, contentType: string): Promise<void>;
  };
  transcriber: Transcriber;
  scorer: ClipScoringProvider;
  captionTranslator?: CaptionTranslator;
  downloadRemote(rawUrl: string, workDir: string): Promise<string>;
  maxSourceMinutes: number;
  ffmpegPreset?: string;
}

export class PermanentJobError extends Error {}

/** Whisper reports the language as a name ("arabic") or a code ("ar"); normalise to our codes. */
export function spokenLanguageCode(language: unknown): string | undefined {
  if (typeof language !== 'string') return undefined;
  const l = language.trim().toLowerCase();
  const names: Record<string, string> = { arabic: 'ar', english: 'en', spanish: 'es', french: 'fr', german: 'de', turkish: 'tr' };
  return names[l] ?? (/^[a-z]{2}$/.test(l) ? l : undefined);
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
    `SELECT p.id, p.owner_user_id, p.settings_json, u.preferred_locale,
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

/** Brings the source into private storage, probes it, and transcribes it. */
export async function processIngest(deps: WorkerDeps, data: MediaJobData): Promise<void> {
  const { db } = deps;
  const project = await loadProject(db, data.projectId);

  await withWorkDir(async (dir) => {
    let localPath: string;
    let storageKey: string = project.storage_key;

    if (project.provider === 'upload' || storageKey) {
      // Uploads, and link sources already imported by an earlier attempt, come from our storage.
      localPath = path.join(dir, 'source');
      await deps.storage.downloadToFile(storageKey, localPath);
    } else {
      await setProjectStatus(db, data.projectId, 'importing');
      try {
        localPath = await deps.downloadRemote(project.source_url, dir);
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
        if (/not a bot|sign in to confirm|login required|cookies|HTTP Error 403|HTTP Error 429|rate.?limit/i.test(msg)) {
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
      probe = await probeMediaFile(localPath);
    } catch {
      throw new PermanentJobError('INVALID_OR_CORRUPT_VIDEO');
    }
    if (!probe.hasAudio) throw new PermanentJobError('NO_AUDIO_TRACK');
    if (probe.durationSeconds > deps.maxSourceMinutes * 60) throw new PermanentJobError('SOURCE_TOO_LONG');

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
  });

  await setJob(db, data.jobId, { progress: 100 });

  // Chain straight into analysis. Deterministic key: a retried ingest never double-enqueues.
  await enqueueProjectJob(db, deps.queue, {
    projectId: data.projectId,
    actorUserId: project.owner_user_id,
    actorRole: 'user',
    jobType: 'analyze',
    idempotencyKey: `auto-analyze:${data.jobId}`,
  });
}

/** Ranks clip candidates from the stored transcript with the LLM. */
export async function processAnalyze(deps: WorkerDeps, data: MediaJobData): Promise<void> {
  const { db } = deps;
  const project = await loadProject(db, data.projectId);
  await setProjectStatus(db, data.projectId, 'analyzing');

  const tr = await db.query(`SELECT segments FROM transcripts WHERE project_id = $1`, [data.projectId]);
  const segments: TranscriptSegment[] = tr.rows[0]?.segments ?? [];
  if (!segments.length) throw new PermanentJobError('TRANSCRIPT_MISSING');

  const settings = project.settings_json ?? {};
  const minDuration = clamp(Number(settings.minDuration ?? 20), 5, 180);
  const maxDuration = clamp(Number(settings.maxDuration ?? 60), minDuration + 5, 300);
  const targetCount = clamp(Number(settings.targetCount ?? 5), 1, 20);
  const outputLanguage: SupportedLocale = settings.outputLanguage ?? project.preferred_locale ?? 'ar';

  await setJob(db, data.jobId, { progress: 20 });
  const clips = await generateAndRankClips({
    segments,
    minDuration,
    maxDuration,
    targetCount,
    outputLanguage,
    llmProvider: deps.scorer,
  });
  await setJob(db, data.jobId, { progress: 80 });

  await db.query(`DELETE FROM clip_candidates WHERE project_id = $1`, [data.projectId]);
  let rank = 1;
  for (const c of clips) {
    await db.query(
      `INSERT INTO clip_candidates (project_id, start_time, end_time, score, rationale, transcript, title, description, rank, score_breakdown)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
      [data.projectId, c.startTime, c.endTime, c.score, c.rationale, c.transcript, c.title, c.description, rank++,
       c.breakdown ? JSON.stringify(c.breakdown) : null]
    );
  }
  if (!clips.length) throw new PermanentJobError('NO_CLIPS_FOUND');
}

/** Renders one clip to MP4 at the requested aspect ratio. */
export async function processRender(deps: WorkerDeps, data: MediaJobData): Promise<void> {
  const { db } = deps;
  const project = await loadProject(db, data.projectId);
  if (!data.clipId || !data.aspectRatio) throw new PermanentJobError('INVALID_RENDER_PAYLOAD');

  const clipRes = await db.query(
    `SELECT id, start_time, end_time, title FROM clip_candidates WHERE id = $1 AND project_id = $2`,
    [data.clipId, data.projectId]
  );
  const clip = clipRes.rows[0];
  if (!clip) throw new PermanentJobError('CLIP_NOT_FOUND');

  // Burned-in captions (on unless the project turned them off), from the stored transcript.
  let captionsFor: ((w: number, h: number) => string | null) | undefined;
  if ((project.settings_json ?? {}).captions !== false) {
    const tr = await db.query(`SELECT segments FROM transcripts WHERE project_id = $1`, [data.projectId]);
    let cues = buildCaptionCues(tr.rows[0]?.segments ?? [], Number(clip.start_time), Number(clip.end_time));
    const target = (project.settings_json ?? {}).captionLanguage;
    const spoken = spokenLanguageCode(tr.rows[0]?.language);
    if (cues.length && target && target !== 'original' && target !== spoken && deps.captionTranslator) {
      try {
        const lines = await deps.captionTranslator.translate(cues.map((c) => c.text), target);
        cues = cues.map((c, i) => ({ ...c, text: lines[i] || c.text }));
      } catch (err) {
        // A failed translation should not lose the export: fall back to the spoken-language captions.
        console.error(`caption translation failed for clip ${clip.id}: ${(err as Error).message}`);
      }
    }
    if (cues.length) captionsFor = (w, h) => buildAssSubtitles(cues, w, h);
  }

  await setProjectStatus(db, data.projectId, 'rendering');
  await withWorkDir(async (dir) => {
    const input = path.join(dir, 'source');
    const output = path.join(dir, 'clip.mp4');
    await deps.storage.downloadToFile(project.storage_key, input);
    await setJob(db, data.jobId, { progress: 30 });

    await renderClipMp4({
      workDir: dir,
      inputPath: input,
      outputPath: output,
      startSeconds: Number(clip.start_time),
      endSeconds: Number(clip.end_time),
      aspectRatio: data.aspectRatio!,
      preset: deps.ffmpegPreset,
      captions: captionsFor,
    });
    await setJob(db, data.jobId, { progress: 75 });

    await setProjectStatus(db, data.projectId, 'quality_checking');
    const probe = await probeMediaFile(output);
    const expected = Number(clip.end_time) - Number(clip.start_time);
    if (Math.abs(probe.durationSeconds - expected) > 1.5) throw new Error('RENDER_DURATION_MISMATCH');

    const checksum = await sha256File(output);
    const key = `projects/${data.projectId}/clips/${clip.id}-${data.aspectRatio!.replace(':', 'x')}.mp4`;
    await deps.storage.uploadFile(key, output, 'video/mp4');

    await db.query(
      `INSERT INTO rendered_assets (clip_id, storage_key, format, resolution, duration_seconds, checksum_sha256, aspect_ratio)
       VALUES ($1, $2, 'mp4', $3, $4, $5, $6)
       ON CONFLICT (clip_id, aspect_ratio) DO UPDATE
         SET storage_key = EXCLUDED.storage_key, resolution = EXCLUDED.resolution,
             duration_seconds = EXCLUDED.duration_seconds, checksum_sha256 = EXCLUDED.checksum_sha256,
             created_at = NOW()`,
      [clip.id, key, `${probe.width}x${probe.height}`, probe.durationSeconds.toFixed(2), checksum, data.aspectRatio]
    );
    await db.query(
      `INSERT INTO usage_ledger (user_id, project_id, idempotency_key, metric_type, quantity)
       VALUES ($1, $2, $3, 'render_minutes', $4) ON CONFLICT (idempotency_key) DO NOTHING`,
      [project.owner_user_id, data.projectId, `render:${data.jobId}`, (probe.durationSeconds / 60).toFixed(3)]
    );
  });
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
    if (data.jobType === 'ingest') await processIngest(deps, data);
    else if (data.jobType === 'analyze') await processAnalyze(deps, data);
    else if (data.jobType === 'render') await processRender(deps, data);
    else throw new PermanentJobError('UNKNOWN_JOB_TYPE');

    await setJob(db, data.jobId, { status: 'completed', progress: 100 });
    if (data.jobType !== 'ingest') await setProjectStatus(db, data.projectId, 'completed');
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
      await setProjectStatus(db, data.projectId, data.jobType === 'render' ? 'completed' : 'failed');
      if (permanent) return;
    } else {
      await setJob(db, data.jobId, { status: 'queued', errorCode: code });
    }
    throw err;
  } finally {
    clearInterval(heartbeat);
  }
}
