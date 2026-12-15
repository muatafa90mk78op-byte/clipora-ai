import { Worker, UnrecoverableError } from 'bullmq';
import { createReadStream } from 'node:fs';
import { getConfig } from '../../packages/server-common/config';
import { getPool, closePool } from '../../packages/server-common/db';
import { MEDIA_QUEUE_NAME, createRedisConnection, getMediaQueue } from '../../packages/server-common/queue';
import { downloadToFile, uploadStream, ensureBucket } from '../../packages/server-common/storage';
import { ClaudeClipScorer } from './claudeScorer';
import { GroqClipScorer } from './groqScorer';
import { HttpWhisperTranscriber } from './transcriber';
import { downloadRemoteSource } from './sourceDownloader';
import { runJob, type MediaJobData, type WorkerDeps } from './processors';

const cfg = getConfig();

const deps: WorkerDeps = {
  db: getPool(),
  queue: getMediaQueue(),
  storage: {
    downloadToFile,
    uploadFile: (key, filePath, contentType) => uploadStream(key, createReadStream(filePath), contentType),
  },
  transcriber: new HttpWhisperTranscriber({
    baseUrl: cfg.TRANSCRIBE_BASE_URL,
    apiKey: cfg.TRANSCRIBE_API_KEY ?? cfg.GROQ_API_KEY,
    model: cfg.TRANSCRIBE_MODEL,
  }),
  scorer:
    cfg.CLIP_SCORER === 'claude'
      ? new ClaudeClipScorer(cfg.ANTHROPIC_MODEL)
      : new GroqClipScorer({ apiKey: cfg.GROQ_API_KEY, model: cfg.GROQ_MODEL }),
  downloadRemote: (rawUrl, workDir) =>
    downloadRemoteSource({ rawUrl, workDir, ytDlpPath: cfg.YTDLP_PATH, maxFilesizeMb: cfg.MAX_UPLOAD_MB }),
  maxSourceMinutes: cfg.MAX_SOURCE_MINUTES,
};

await ensureBucket();

const worker = new Worker<MediaJobData>(
  MEDIA_QUEUE_NAME,
  async (job) => {
    const isFinal = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    try {
      await runJob(deps, job.data, { isFinal });
    } catch (err) {
      if (isFinal) throw new UnrecoverableError(err instanceof Error ? err.message : 'INTERNAL_ERROR');
      throw err;
    }
  },
  { connection: createRedisConnection(), concurrency: cfg.WORKER_CONCURRENCY, lockDuration: 10 * 60_000 }
);

worker.on('failed', (job, err) => console.error(`job ${job?.id} (${job?.name}) failed: ${err.message}`));
worker.on('completed', (job) => console.log(`job ${job.id} (${job.name}) completed`));
console.log(`media worker listening on queue "${MEDIA_QUEUE_NAME}"`);

async function shutdown() {
  await worker.close();
  await closePool();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
