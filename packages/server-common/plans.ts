/**
 * What each account may do. The API and the media worker read the same table, so a limit shown on the plans page
 * is the limit that is applied.
 *   free     after the free days: one short video every 24 hours
 *   trial    the free days after a Google sign-in
 *   starter … max   paid time the owner switched on
 *   full     access codes and accounts opened without a time limit; owner: no limits
 */
export const PAID_TIERS = ['starter', 'pro', 'business', 'agency', 'company', 'max'] as const;
export type PaidTier = (typeof PAID_TIERS)[number];
export type Plan = 'owner' | 'free' | 'trial' | PaidTier | 'full';

/** US dollars a month. The only place prices are written. */
export const PLAN_PRICES: Record<PaidTier, number> = { starter: 15, pro: 20, business: 30, agency: 60, company: 280, max: 300 };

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
  starter: { dailyProcessing: 5, maxSourceMinutes: 180, monthlyMinutes: 600, maxReels: 10 },
  pro: { dailyProcessing: 10, maxSourceMinutes: null, monthlyMinutes: 900, maxReels: null },
  business: { dailyProcessing: 20, maxSourceMinutes: null, monthlyMinutes: 1800, maxReels: null },
  agency: { dailyProcessing: 60, maxSourceMinutes: null, monthlyMinutes: 4800, maxReels: null },
  company: { dailyProcessing: 150, maxSourceMinutes: null, monthlyMinutes: 24000, maxReels: null },
  max: { dailyProcessing: 200, maxSourceMinutes: null, monthlyMinutes: 30000, maxReels: null },
};

export function planOf(user: { accessUntil: string | Date | null; planTier?: PaidTier | null }, owner = false, now = Date.now()): Plan {
  if (owner) return 'owner';
  if (user.accessUntil == null) return 'full';
  if (new Date(user.accessUntil).getTime() <= now) return 'free';
  return user.planTier ?? 'trial';
}
