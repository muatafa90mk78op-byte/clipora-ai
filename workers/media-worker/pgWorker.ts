import { captureError, scrubText } from '../../packages/server-common/monitoring';
import type { Queryable } from '../../apps/api/jobsService';
import { runJob, type MediaJobData, type WorkerDeps } from './processors';

const MAX_ATTEMPTS = 3;
/** A running job says it is alive every half minute; after this long in silence its server is gone (a restart or a new version). */
const STALE_AFTER_MINUTES = 4;
const BEAT_MS = 30_000;

/**
 * Claims the oldest runnable job. SKIP LOCKED lets several worker processes poll safely.
 * The status stays 'queued' here; runJob moves it to 'running' and counts the attempt.
 */
export async function claimNextJob(db: Queryable): Promise<(MediaJobData & { attempts: number }) | null> {
  const res = await db.query(
    `UPDATE analysis_jobs j
        SET run_after = NOW() + make_interval(mins => ${STALE_AFTER_MINUTES}), updated_at = NOW()
      WHERE j.id = (
        SELECT id FROM analysis_jobs
         WHERE status = 'queued' AND run_after <= NOW()
         ORDER BY created_at
         FOR UPDATE SKIP LOCKED
         LIMIT 1)
      RETURNING j.id, j.project_id, j.job_type, j.payload, j.attempts`
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    ...(row.payload ?? {}),
    jobId: row.id,
    projectId: row.project_id,
    jobType: row.job_type,
    attempts: row.attempts,
  };
}

/** Jobs left 'running' by a crashed process go back to the queue, unless they have had their attempts: the job itself may be what stops the server. */
export async function requeueStaleJobs(db: Queryable): Promise<void> {
  await db.query(
    `WITH dead AS (
       UPDATE analysis_jobs SET status = 'failed', error_code = 'INTERNAL_ERROR', updated_at = NOW()
        WHERE status = 'running' AND attempts >= ${MAX_ATTEMPTS} AND updated_at < NOW() - make_interval(mins => ${STALE_AFTER_MINUTES})
        RETURNING project_id)
     UPDATE projects SET status = 'failed', updated_at = NOW() WHERE id IN (SELECT project_id FROM dead) AND deleted_at IS NULL`
  );
  await db.query(
    `UPDATE analysis_jobs SET status = 'queued', run_after = NOW()
      WHERE status = 'running' AND updated_at < NOW() - make_interval(mins => ${STALE_AFTER_MINUTES})`
  );
}

export async function processOneJob(deps: WorkerDeps): Promise<boolean> {
  const job = await claimNextJob(deps.db);
  if (!job) return false;
  const { attempts, ...data } = job;
  const isFinal = attempts + 1 >= MAX_ATTEMPTS;
  const beat = setInterval(() => deps.db.query(`UPDATE analysis_jobs SET updated_at = NOW() WHERE id = $1 AND status = 'running'`, [data.jobId]).catch(() => {}), BEAT_MS);
  try {
    await runJob(deps, data, { isFinal });
  } catch (err) {
    if (!isFinal) {
      // Exponential backoff: 10 s, 40 s, ...
      const delaySeconds = 10 * 4 ** attempts;
      await deps.db.query(
        `UPDATE analysis_jobs SET run_after = NOW() + make_interval(secs => $2) WHERE id = $1 AND status = 'queued'`,
        [data.jobId, delaySeconds]
      );
    }
    console.error(`job ${data.jobId} (${data.jobType}) attempt ${attempts + 1} failed: ${scrubText((err as Error).message)}`);
    // Alert only when the job has really failed (not on a retry that may still succeed).
    if (isFinal) captureError(err, { where: 'worker', jobType: data.jobType, jobId: data.jobId });
  } finally {
    clearInterval(beat);
  }
  return true;
}

/** Polls the database for work until stop() is called. */
export function startPgWorker(deps: WorkerDeps, opts: { concurrency?: number; idleMs?: number } = {}) {
  let stopped = false;
  const idleMs = opts.idleMs ?? 2000;
  const loops = Array.from({ length: opts.concurrency ?? 1 }, async () => {
    while (!stopped) {
      try {
        const didWork = await processOneJob(deps);
        if (!didWork) await new Promise((r) => setTimeout(r, idleMs));
      } catch (err) {
        console.error('worker loop error', scrubText(String((err as Error)?.stack ?? err)));
        captureError(err, { where: 'worker-loop' });
        await new Promise((r) => setTimeout(r, idleMs * 5));
      }
    }
  });
  const staleTimer = setInterval(() => requeueStaleJobs(deps.db).catch(() => {}), 60_000);
  return {
    async stop() {
      stopped = true;
      clearInterval(staleTimer);
      await Promise.all(loops);
    },
  };
}

/** Queue adapter for enqueueProjectJob: the analysis_jobs row already is the queue entry. */
export const postgresQueue = { add: async () => undefined };
