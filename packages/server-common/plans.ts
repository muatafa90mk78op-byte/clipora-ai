/**
 * What each account may do. The API and the media worker read the same table, so a limit shown on the plans page
 * is the limit that is applied.
 *   free     after the free days: one short video every 24 hours
 *   trial    the free days after a Google sign-in
 *   starter, pro, business, agency   paid time the owner switched on
 *   full     access codes and accounts opened without a time limit; owner: no limits
 */
export const PAID_TIERS = ['starter', 'pro', 'business', 'agency'] as const;
export type PaidTier = (typeof PAID_TIERS)[number];
export type Plan = 'owner' | 'free' | 'trial' | PaidTier | 'full';

/** How long a payment lasts, in days. */
export const PERIOD_DAYS = { month: 30, quarter: 91, year: 365 } as const;
export type Period = keyof typeof PERIOD_DAYS;
/** US dollars for the whole period. A year costs ten months. The only place prices are written. */
export const PLAN_PRICES: Record<PaidTier, Record<Period, number>> = {
  starter: { month: 5, quarter: 13, year: 50 },
  pro: { month: 9, quarter: 24, year: 90 },
  business: { month: 25, quarter: 67, year: 250 },
  agency: { month: 59, quarter: 159, year: 590 },
};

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
  starter: { dailyProcessing: 3, maxSourceMinutes: 120, monthlyMinutes: 240, maxReels: 10 },
  pro: { dailyProcessing: 10, maxSourceMinutes: null, monthlyMinutes: 600, maxReels: null },
  business: { dailyProcessing: 30, maxSourceMinutes: null, monthlyMinutes: 1800, maxReels: null },
  agency: { dailyProcessing: 60, maxSourceMinutes: null, monthlyMinutes: 4800, maxReels: null },
};

export function planOf(user: { accessUntil: string | Date | null; planTier?: PaidTier | null }, owner = false, now = Date.now()): Plan {
  if (owner) return 'owner';
  if (user.accessUntil == null) return 'full';
  if (new Date(user.accessUntil).getTime() <= now) return 'free';
  return user.planTier ?? 'trial';
}
