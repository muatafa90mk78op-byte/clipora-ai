import { getConfig } from '../../packages/server-common/config';
import { closePool } from '../../packages/server-common/db';
import { getJobQueue } from '../../packages/server-common/jobQueue';
import { ensureBucket } from '../../packages/server-common/storage';
import { createWorkerDeps } from './deps';
import { runJob, type MediaJobData } from './processors';
import { startPgWorker } from './pgWorker';

const cfg = getConfig();
await ensureBucket();
const queue = await getJobQueue();
const deps = createWorkerDeps(queue);

let stop: () => Promise<void>;

if (cfg.QUEUE_DRIVER === 'bullmq') {
  const { Worker, UnrecoverableError } = await import('bullmq');
  const { MEDIA_QUEUE_NAME, createRedisConnection } = await import('../../packages/server-common/queue');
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
  stop = () => worker.close();
} else {
  stop = startPgWorker(deps, { concurrency: cfg.WORKER_CONCURRENCY, light: true }).stop;
}
console.log(`media worker started (queue driver: ${cfg.QUEUE_DRIVER})`);

async function shutdown() {
  await stop();
  await queue.close?.();
  await closePool();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
