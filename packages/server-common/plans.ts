/**
 * What each account may do. The API and the media worker read the same table, so a limit shown on the plans page
 * is the limit that is applied.
 *   free     after the free week: one short video every 24 hours
 *   trial    the free week after a Google sign-in
 *   pro, business   paid time the owner switched on
 *   full     access codes and accounts opened without a time limit; owner: no limits
 */
export type Plan = 'owner' | 'free' | 'trial' | 'pro' | 'business' | 'full';
export type PaidTier = 'pro' | 'business';

export interface PlanRules {
  /** Videos started per 24 hours; null = decided by the server settings (trial, full) or no limit (owner). */
  dailyProcessing: number | null;
  /** Longest single video, in minutes; null = the server's own maximum. */
  maxSourceMinutes: number | null;
  /** Minutes of video analysed per 30 days; null = not counted. */
  monthlyMinutes: number | null;
  /** Reels from one video in one go; null = the normal maximum. */
  maxReels: number | null;
}

const OPEN: PlanRules = { dailyProcessing: null, maxSourceMinutes: null, monthlyMinutes: null, maxReels: null };
export const PLAN_RULES: Record<Plan, PlanRules> = {
  owner: OPEN,
  trial: OPEN,
  full: OPEN,
  free: { dailyProcessing: 1, maxSourceMinutes: 60, monthlyMinutes: null, maxReels: 3 },
  pro: { dailyProcessing: 10, maxSourceMinutes: null, monthlyMinutes: 600, maxReels: null },
  business: { dailyProcessing: 30, maxSourceMinutes: null, monthlyMinutes: 1800, maxReels: null },
};

export function planOf(user: { accessUntil: string | Date | null; planTier?: PaidTier | null }, owner = false, now = Date.now()): Plan {
  if (owner) return 'owner';
  if (user.accessUntil == null) return 'full';
  if (new Date(user.accessUntil).getTime() <= now) return 'free';
  return user.planTier ?? 'trial';
}
