import { getConfig } from '../../packages/server-common/config';
import { getPool, closePool } from '../../packages/server-common/db';
import { getJobQueue } from '../../packages/server-common/jobQueue';
import { deleteStored, downloadToFile, ensureBucket, openObjectStream, presignDownload, uploadStream } from '../../packages/server-common/storage';
import { migrateLegacyCampaign } from '../../packages/server-common/campaignStore';
import { mediaLink } from '../../packages/server-common/social';
import { verifyGoogleIdToken } from './authGoogle';
import { buildApp } from './app';
import { flushMonitoring, initMonitoring } from '../../packages/server-common/monitoring';
import { groqCaptionWriter } from '../../workers/media-worker/captionWriter';
import { createCampaignAnalyzer } from '../../workers/media-worker/campaignAnalyzer';
import { YOUTUBE_COOKIES_SECRET, loadSecret } from '../../packages/server-common/secrets';
import { createOwnerNotifier } from '../../packages/server-common/notify';

const config = getConfig();
const monitoring = await initMonitoring({ dsn: config.SENTRY_DSN, environment: config.NODE_ENV, release: process.env.RENDER_GIT_COMMIT });
await ensureBucket();
const queue = await getJobQueue();

const app = await buildApp({
  config,
  db: getPool(),
  queue,
  storage: { uploadStream, presignDownload, openStream: openObjectStream, remove: deleteStored },
  verifyGoogleIdToken,
  notifyOwner: createOwnerNotifier(config.NTFY_TOPIC),
  captionWriter: config.GROQ_API_KEY ? groqCaptionWriter({ apiKey: config.GROQ_API_KEY, model: config.GROQ_MODEL }) : undefined,
  campaignAnalyzer: createCampaignAnalyzer({
    groqApiKey: config.GROQ_API_KEY,
    groqModel: config.GROQ_MODEL,
    ytDlpPath: config.YTDLP_PATH ?? 'yt-dlp',
    youtubeCookies: () => loadSecret(getPool(), config.COOKIE_SECRET, YOUTUBE_COOKIES_SECRET),
  }),
});

// The first (owner-only) Ali Al-Hamed campaign becomes a saved campaign in Campaign Mode; runs once.
await migrateLegacyCampaign(getPool(), { ownerEmail: config.OWNER_EMAIL, masterSecret: config.COOKIE_SECRET }).catch((e) =>
  app.log.error({ err: e }, 'legacy campaign migration failed')
);

let stopWorker: (() => Promise<void>) | undefined;
let stopPublisher: (() => void) | undefined;
if (config.RUN_WORKER_IN_PROCESS) {
  if (config.QUEUE_DRIVER !== 'postgres') throw new Error('RUN_WORKER_IN_PROCESS requires QUEUE_DRIVER=postgres');
  const { createWorkerDeps } = await import('../../workers/media-worker/deps');
  const { startPgWorker } = await import('../../workers/media-worker/pgWorker');
  stopWorker = startPgWorker(createWorkerDeps(queue), { concurrency: config.WORKER_CONCURRENCY }).stop;
  app.log.info('media worker running in-process');
  const { startYtDlpUpdater } = await import('../../workers/media-worker/ytdlpUpdater');
  startYtDlpUpdater((m) => app.log.info(m));

  // Campaign Mode: sends scheduled social posts when their time comes.
  const { startSocialPublisher } = await import('../../workers/media-worker/socialPublisher');
  stopPublisher = startSocialPublisher({
    db: getPool(),
    config,
    downloadToFile,
    mediaUrl: (postId) => mediaLink(config.APP_ORIGIN, config.COOKIE_SECRET, postId),
  }).stop;

  // Free hosts (e.g. Render) put a web service to sleep after ~15 minutes without inbound requests,
  // which would kill a long job mid-way. While jobs are queued or running, request our own public
  // health URL every few minutes so the instance stays awake; once idle it is allowed to sleep.
  const keepAwake = setInterval(async () => {
    try {
      // Also stay up for social posts due in the next quarter hour (or being sent now).
      const active = await getPool().query(
        `SELECT 1 FROM analysis_jobs WHERE status IN ('queued', 'running') AND updated_at > NOW() - INTERVAL '6 hours'
         UNION ALL
         SELECT 1 FROM social_posts WHERE status = 'publishing' OR (status = 'scheduled' AND scheduled_at < NOW() + INTERVAL '15 minutes')
         LIMIT 1`
      );
      if (active.rows.length) await fetch(new URL('/api/health', config.APP_ORIGIN), { signal: AbortSignal.timeout(15_000) });
    } catch {
      /* best effort */
    }
  }, 4 * 60_000);
  keepAwake.unref();

  // Automatic clean-up of temp folders, old videos and reels, deleted projects and old sessions: hourly.
  const { runCleanup } = await import('../../workers/media-worker/cleanup');
  const clean = () =>
    runCleanup({
      db: getPool(),
      connect: () => getPool().connect(),
      remove: deleteStored,
      sourceRetentionDays: config.SOURCE_RETENTION_DAYS,
      renderRetentionDays: config.RENDER_RETENTION_DAYS,
      paidRenderRetentionDays: config.PAID_RENDER_RETENTION_DAYS,
      ownerEmail: config.OWNER_EMAIL,
      log: (m) => app.log.info(m),
    }).catch((e) => app.log.error({ err: { message: String((e as Error)?.message) } }, 'cleanup failed'));
  setTimeout(clean, 60_000).unref();
  setInterval(clean, 3600_000).unref();
}

await app.listen({ host: config.HOST, port: config.PORT });
app.log.info(monitoring ? 'error alerts: on (Sentry)' : 'error alerts: off (set SENTRY_DSN to switch on)');

async function shutdown() {
  await app.close();
  stopPublisher?.();
  await stopWorker?.();
  await queue.close?.();
  await closePool();
  await flushMonitoring();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
