/**
 * What each account may do. The API and the media worker read the same table, so a limit shown on the plans page
 * is the limit that is applied.
 *   guest    trying the site without signing in: one short video, deleted after a day
 *   free     after the free days: one short video every 24 hours
 *   trial    the free days after a Google sign-in
 *   starter … max   paid time the owner switched on
 *   full     access codes and accounts opened without a time limit; owner: no limits
 */
export const PAID_TIERS = ['starter', 'pro', 'business', 'agency', 'company', 'max'] as const;
export type PaidTier = (typeof PAID_TIERS)[number];
export type Plan = 'owner' | 'guest' | 'free' | 'trial' | PaidTier | 'full';

/** US dollars a month, each a little under a known rival (OpusClip 15 and 29, Submagic 39, Klap 79 and 189; December 2026). The only place prices are written. */
export const PLAN_PRICES: Record<PaidTier, number> = { starter: 9, pro: 14, business: 27, agency: 37, company: 75, max: 179 };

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
  guest: { dailyProcessing: 1, maxSourceMinutes: 15, monthlyMinutes: null, maxReels: 2 },
  free: { dailyProcessing: 1, maxSourceMinutes: 60, monthlyMinutes: null, maxReels: 3 },
  starter: { dailyProcessing: 5, maxSourceMinutes: 180, monthlyMinutes: 600, maxReels: 10 },
  pro: { dailyProcessing: 10, maxSourceMinutes: null, monthlyMinutes: 900, maxReels: null },
  business: { dailyProcessing: 20, maxSourceMinutes: null, monthlyMinutes: 2100, maxReels: null },
  agency: { dailyProcessing: 30, maxSourceMinutes: null, monthlyMinutes: 3600, maxReels: null },
  company: { dailyProcessing: 60, maxSourceMinutes: null, monthlyMinutes: 9000, maxReels: null },
  max: { dailyProcessing: 150, maxSourceMinutes: null, monthlyMinutes: 24000, maxReels: null },
};

/** The professional montage comes with every subscription (and with access codes); not with the free days or the free plan. */
export const hasProMontage = (plan: Plan) => !['guest', 'free', 'trial'].includes(plan);

export function planOf(user: { accessUntil: string | Date | null; planTier?: PaidTier | null; guest?: boolean }, owner = false, now = Date.now()): Plan {
  if (owner) return 'owner';
  if (user.guest) return 'guest';
  if (user.accessUntil == null) return 'full';
  if (new Date(user.accessUntil).getTime() <= now) return 'free';
  return user.planTier ?? 'trial';
}
