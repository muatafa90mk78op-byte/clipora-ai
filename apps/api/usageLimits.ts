import type { Queryable } from './jobsService';
import type { SessionUser } from './sessions';

/**
 * Fair-use limits per plan, so one account can't fill the queue or burn the free AI quota for everyone.
 *   owner — no limits
 *   trial — the free week after a Google sign-in
 *   full  — access codes and accounts the owner opened without a time limit
 * "Processing" = a video analysed from the start, or "more reels" from the same video.
 * Re-rendering a reel is cheaper and only counts toward the "running at once" cap.
 */
export type Plan = 'owner' | 'trial' | 'full';

export interface LimitsConfig {
  MAX_UPLOAD_MB: number;
  TRIAL_MAX_UPLOAD_MB: number;
  TRIAL_DAILY_PROCESSING: number;
  FULL_DAILY_PROCESSING: number;
  MAX_ACTIVE_JOBS_PER_USER: number;
}

export interface PlanLimits {
  plan: Plan;
  maxUploadMb: number;
  dailyProcessing: number | null; // null = unlimited
  maxActiveJobs: number | null;
}

export function limitsFor(user: SessionUser, owner: boolean, config: LimitsConfig): PlanLimits {
  if (owner) return { plan: 'owner', maxUploadMb: config.MAX_UPLOAD_MB, dailyProcessing: null, maxActiveJobs: null };
  if (user.accessUntil != null) {
    return {
      plan: 'trial',
      maxUploadMb: Math.min(config.TRIAL_MAX_UPLOAD_MB, config.MAX_UPLOAD_MB),
      dailyProcessing: config.TRIAL_DAILY_PROCESSING,
      maxActiveJobs: config.MAX_ACTIVE_JOBS_PER_USER,
    };
  }
  return { plan: 'full', maxUploadMb: config.MAX_UPLOAD_MB, dailyProcessing: config.FULL_DAILY_PROCESSING, maxActiveJobs: config.MAX_ACTIVE_JOBS_PER_USER };
}

/** Processing runs started in the last 24 hours and jobs still waiting or running, for one user. */
export async function usageOf(db: Queryable, userId: string): Promise<{ today: number; active: number }> {
  const res = await db.query(
    `SELECT COUNT(*) FILTER (WHERE j.created_at > NOW() - INTERVAL '24 hours'
                               AND (j.job_type = 'ingest' OR (j.job_type = 'analyze' AND j.payload->>'mode' = 'more')))::int AS today,
            COUNT(*) FILTER (WHERE j.status IN ('queued', 'running'))::int AS active
       FROM analysis_jobs j JOIN projects p ON p.id = j.project_id
      WHERE p.owner_user_id = $1 AND (j.created_at > NOW() - INTERVAL '24 hours' OR j.status IN ('queued', 'running'))`,
    [userId]
  );
  return { today: res.rows[0]?.today ?? 0, active: res.rows[0]?.active ?? 0 };
}

export type LimitError = 'DAILY_LIMIT_REACHED' | 'TOO_MANY_ACTIVE_JOBS';

/** Returns why a new job may not start now, or null when it may. A retry of a job that already exists is always allowed. */
export async function checkJobAllowed(
  db: Queryable,
  user: SessionUser,
  limits: PlanLimits,
  job: { projectId: string; idempotencyKey: string; countsAsProcessing: boolean }
): Promise<LimitError | null> {
  if (limits.plan === 'owner') return null;
  const existing = await db.query(`SELECT 1 FROM analysis_jobs WHERE project_id = $1 AND idempotency_key = $2`, [job.projectId, job.idempotencyKey]);
  if (existing.rows[0]) return null;
  const { today, active } = await usageOf(db, user.id);
  if (job.countsAsProcessing && limits.dailyProcessing != null && today >= limits.dailyProcessing) return 'DAILY_LIMIT_REACHED';
  if (limits.maxActiveJobs != null && active >= limits.maxActiveJobs) return 'TOO_MANY_ACTIVE_JOBS';
  return null;
}
