import { createReadStream } from 'node:fs';
import type { JobQueue } from '../../apps/api/jobsService';
import { getConfig } from '../../packages/server-common/config';
import { getPool } from '../../packages/server-common/db';
import { deleteStored, downloadToFile, uploadStream } from '../../packages/server-common/storage';
import { ClaudeClipScorer } from './claudeScorer';
import { GroqClipScorer } from './groqScorer';
import { GroqCaptionTranslator } from './captionTranslator';
import { groqMontageDirector } from './montage';
import { groqProDirector } from './proMontage';
import { groqTranscriptWriter } from './transcriptWriter';
import { HttpWhisperTranscriber } from './transcriber';
import { downloadRemoteSource } from './sourceDownloader';
import { YOUTUBE_COOKIES_SECRET, loadSecret } from '../../packages/server-common/secrets';
import type { WorkerDeps } from './processors';

export function createWorkerDeps(queue: JobQueue): WorkerDeps {
  const cfg = getConfig();
  return {
    db: getPool(),
    queue,
    storage: {
      downloadToFile,
      uploadFile: (key, filePath, contentType) => uploadStream(key, createReadStream(filePath), contentType),
      remove: deleteStored,
    },
    transcriber: new HttpWhisperTranscriber({
      baseUrl: cfg.TRANSCRIBE_BASE_URL,
      apiKey: cfg.TRANSCRIBE_API_KEY ?? cfg.GROQ_API_KEY,
      model: cfg.TRANSCRIBE_MODEL,
      fallbackModels: cfg.TRANSCRIBE_FALLBACK_MODELS.split(',').map((m) => m.trim()).filter(Boolean),
    }),
    scorer:
      cfg.CLIP_SCORER === 'claude'
        ? new ClaudeClipScorer(cfg.ANTHROPIC_MODEL)
        : new GroqClipScorer({ apiKey: cfg.GROQ_API_KEY, model: cfg.GROQ_MODEL }),
    downloadRemote: async (rawUrl, workDir, maxMb) =>
      downloadRemoteSource({
        rawUrl,
        workDir,
        ytDlpPath: cfg.YTDLP_PATH,
        maxFilesizeMb: maxMb ?? Math.max(cfg.MAX_UPLOAD_MB, 4000),
        maxHeight: cfg.SOURCE_MAX_HEIGHT,
        hdMaxMb: cfg.SOURCE_HD_MAX_MB,
        youtubeCookies: await loadSecret(getPool(), cfg.COOKIE_SECRET, YOUTUBE_COOKIES_SECRET),
      }),
    captionTranslator: new GroqCaptionTranslator({ apiKey: cfg.GROQ_API_KEY, model: cfg.GROQ_MODEL }),
    montageDirector: groqMontageDirector({ apiKey: cfg.GROQ_API_KEY, model: cfg.GROQ_MODEL }),
    proDirector: groqProDirector({ apiKey: cfg.GROQ_API_KEY, model: cfg.GROQ_MODEL }),
    transcriptWriter: groqTranscriptWriter({ apiKey: cfg.GROQ_API_KEY, model: cfg.GROQ_MODEL }),
    maxSourceMinutes: cfg.MAX_SOURCE_MINUTES,
    smallPlanMaxMb: cfg.TRIAL_MAX_UPLOAD_MB,
    ffmpegPreset: cfg.FFMPEG_PRESET,
    renderMaxSide: cfg.RENDER_MAX_SIDE,
  };
}
