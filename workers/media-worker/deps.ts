import { createReadStream } from 'node:fs';
import type { JobQueue } from '../../apps/api/jobsService';
import { getConfig } from '../../packages/server-common/config';
import { getPool } from '../../packages/server-common/db';
import { downloadToFile, uploadStream } from '../../packages/server-common/storage';
import { ClaudeClipScorer } from './claudeScorer';
import { GroqClipScorer } from './groqScorer';
import { GroqCaptionTranslator } from './captionTranslator';
import { HttpWhisperTranscriber } from './transcriber';
import { downloadRemoteSource } from './sourceDownloader';
import { CAMPAIGN_WATERMARK_SECRET, YOUTUBE_COOKIES_SECRET, loadSecret } from '../../packages/server-common/secrets';
import type { WorkerDeps } from './processors';

export function createWorkerDeps(queue: JobQueue): WorkerDeps {
  const cfg = getConfig();
  return {
    db: getPool(),
    queue,
    storage: {
      downloadToFile,
      uploadFile: (key, filePath, contentType) => uploadStream(key, createReadStream(filePath), contentType),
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
    downloadRemote: async (rawUrl, workDir) =>
      downloadRemoteSource({
        rawUrl,
        workDir,
        ytDlpPath: cfg.YTDLP_PATH,
        maxFilesizeMb: Math.max(cfg.MAX_UPLOAD_MB, 4000),
        youtubeCookies: await loadSecret(getPool(), cfg.COOKIE_SECRET, YOUTUBE_COOKIES_SECRET),
      }),
    captionTranslator: new GroqCaptionTranslator({ apiKey: cfg.GROQ_API_KEY, model: cfg.GROQ_MODEL }),
    maxSourceMinutes: cfg.MAX_SOURCE_MINUTES,
    ffmpegPreset: cfg.FFMPEG_PRESET,
    renderMaxSide: cfg.RENDER_MAX_SIDE,
    loadWatermark: async () => {
      const b64 = await loadSecret(getPool(), cfg.COOKIE_SECRET, CAMPAIGN_WATERMARK_SECRET);
      return b64 ? Buffer.from(b64, 'base64') : null;
    },
  };
}
