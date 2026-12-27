import type { Queryable } from './jobsService';
import type { SessionUser } from './sessions';
import { hasProMontage, PLAN_RULES, planOf, type Plan } from '../../packages/server-common/plans';

/**
 * Fair-use limits per plan, so one account can't fill the queue or burn the free AI quota for everyone.
 * The plans themselves are in packages/server-common/plans.ts.
 * "Processing" = a video analysed from the start, or "more reels" from the same video.
 * Re-rendering a reel is cheaper and only counts toward the "running at once" cap.
 */

export interface LimitsConfig {
  MAX_UPLOAD_MB: number;
  TRIAL_MAX_UPLOAD_MB: number;
  GUEST_MAX_UPLOAD_MB: number;
  TRIAL_DAILY_PROCESSING: number;
  FULL_DAILY_PROCESSING: number;
  MAX_ACTIVE_JOBS_PER_USER: number;
}

export interface PlanLimits {
  plan: Plan;
  maxUploadMb: number;
  dailyProcessing: number | null; // null = unlimited
  maxActiveJobs: number | null;
  maxSourceMinutes: number | null;
  monthlyMinutes: number | null;
  maxReels: number | null;
  /** The professional montage is for subscribers. */
  proMontage: boolean;
}

export function limitsFor(user: SessionUser, owner: boolean, config: LimitsConfig): PlanLimits {
  const plan = planOf(user, owner);
  const rules = { ...PLAN_RULES[plan], proMontage: hasProMontage(plan) };
  if (plan === 'owner') return { plan, ...rules, maxUploadMb: config.MAX_UPLOAD_MB, maxActiveJobs: null };
  if (plan === 'guest') return { plan, ...rules, maxUploadMb: Math.min(config.GUEST_MAX_UPLOAD_MB, config.MAX_UPLOAD_MB), maxActiveJobs: 1 };
  const small = plan === 'trial' || plan === 'free';
  return {
    plan,
    ...rules,
    maxUploadMb: small ? Math.min(config.TRIAL_MAX_UPLOAD_MB, config.MAX_UPLOAD_MB) : config.MAX_UPLOAD_MB,
    dailyProcessing: plan === 'trial' ? config.TRIAL_DAILY_PROCESSING : plan === 'full' ? config.FULL_DAILY_PROCESSING : rules.dailyProcessing,
    maxActiveJobs: config.MAX_ACTIVE_JOBS_PER_USER,
  };
}

/** Failed runs are given back (a link YouTube refused should not cost the day), up to this many per 24 hours. */
const FREE_FAILURES = 5;

/**
 * Processing runs started in the last 24 hours, jobs still waiting or running, and when the oldest counted run
 * stops counting (that is when one more video becomes available).
 */
export async function usageOf(db: Queryable, userId: string): Promise<{ today: number; active: number; nextAt: string | null }> {
  const counted = `j.created_at > NOW() - INTERVAL '24 hours' AND (j.job_type = 'ingest' OR (j.job_type = 'analyze' AND j.payload->>'mode' = 'more'))`;
  const res = await db.query(
    `SELECT (COUNT(*) FILTER (WHERE ${counted} AND j.status <> 'failed')
             + GREATEST(0, COUNT(*) FILTER (WHERE ${counted} AND j.status = 'failed') - ${FREE_FAILURES}))::int AS today,
            MIN(j.created_at) FILTER (WHERE ${counted} AND j.status <> 'failed') + INTERVAL '24 hours' AS next_at,
            COUNT(*) FILTER (WHERE j.status IN ('queued', 'running'))::int AS active
       FROM analysis_jobs j JOIN projects p ON p.id = j.project_id
      WHERE p.owner_user_id = $1 AND (j.created_at > NOW() - INTERVAL '24 hours' OR j.status IN ('queued', 'running'))`,
    [userId]
  );
  const row = res.rows[0];
  return { today: row?.today ?? 0, active: row?.active ?? 0, nextAt: row?.next_at ? new Date(row.next_at).toISOString() : null };
}

/** Minutes of video analysed in the last 30 days (paid plans have a monthly amount). */
export async function minutesUsed(db: Queryable, userId: string): Promise<number> {
  const res = await db.query(
    `SELECT COALESCE(SUM(quantity), 0)::float AS m FROM usage_ledger
      WHERE user_id = $1 AND metric_type = 'analysis_minutes' AND created_at > NOW() - INTERVAL '30 days'`,
    [userId]
  );
  return Math.round(res.rows[0].m);
}

export type LimitError = 'DAILY_LIMIT_REACHED' | 'TOO_MANY_ACTIVE_JOBS' | 'PLAN_MINUTES_REACHED';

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
  if (job.countsAsProcessing && limits.monthlyMinutes != null && (await minutesUsed(db, user.id)) >= limits.monthlyMinutes) return 'PLAN_MINUTES_REACHED';
  if (limits.maxActiveJobs != null && active >= limits.maxActiveJobs) return 'TOO_MANY_ACTIVE_JOBS';
  return null;
}

/** Counts each person's AI requests per 24 hours, so one account can't use up the shared AI quota. Kept in memory. */
export function dailyCounter(now: () => number = Date.now) {
  const seen = new Map<string, { since: number; n: number }>();
  return (what: string, userId: string, max: number): boolean => {
    const key = `${what}:${userId}`;
    const t = now();
    if (seen.size > 5000) for (const [k, v] of seen) if (t - v.since > 86_400_000) seen.delete(k);
    let e = seen.get(key);
    if (!e || t - e.since > 86_400_000) seen.set(key, (e = { since: t, n: 0 }));
    if (e.n >= max) return false;
    e.n++;
    return true;
  };
}
export type DailyCounter = ReturnType<typeof dailyCounter>;
