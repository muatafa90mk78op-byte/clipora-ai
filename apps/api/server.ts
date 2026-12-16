import { getConfig } from '../../packages/server-common/config';
import { getPool, closePool } from '../../packages/server-common/db';
import { getJobQueue } from '../../packages/server-common/jobQueue';
import { ensureBucket, presignDownload, uploadStream } from '../../packages/server-common/storage';
import { verifyGoogleIdToken } from './authGoogle';
import { buildApp } from './app';

const config = getConfig();
await ensureBucket();
const queue = await getJobQueue();

const app = await buildApp({
  config,
  db: getPool(),
  queue,
  storage: { uploadStream, presignDownload },
  verifyGoogleIdToken,
});

let stopWorker: (() => Promise<void>) | undefined;
if (config.RUN_WORKER_IN_PROCESS) {
  if (config.QUEUE_DRIVER !== 'postgres') throw new Error('RUN_WORKER_IN_PROCESS requires QUEUE_DRIVER=postgres');
  const { createWorkerDeps } = await import('../../workers/media-worker/deps');
  const { startPgWorker } = await import('../../workers/media-worker/pgWorker');
  stopWorker = startPgWorker(createWorkerDeps(queue), { concurrency: config.WORKER_CONCURRENCY }).stop;
  app.log.info('media worker running in-process');

  // Free hosts (e.g. Render) put a web service to sleep after ~15 minutes without inbound requests,
  // which would kill a long job mid-way. While jobs are queued or running, request our own public
  // health URL every few minutes so the instance stays awake; once idle it is allowed to sleep.
  const keepAwake = setInterval(async () => {
    try {
      const active = await getPool().query(
        `SELECT 1 FROM analysis_jobs WHERE status IN ('queued', 'running') AND updated_at > NOW() - INTERVAL '6 hours' LIMIT 1`
      );
      if (active.rows.length) await fetch(new URL('/api/health', config.APP_ORIGIN), { signal: AbortSignal.timeout(15_000) });
    } catch {
      /* best effort */
    }
  }, 4 * 60_000);
  keepAwake.unref();
}

await app.listen({ host: config.HOST, port: config.PORT });

async function shutdown() {
  await app.close();
  await stopWorker?.();
  await queue.close?.();
  await closePool();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
