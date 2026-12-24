/**
 * Error monitoring (Sentry) — off unless SENTRY_DSN is set.
 *
 * Nothing secret leaves the server: cookies, auth headers, request bodies and IP addresses are never sent,
 * and every string is passed through scrubText(), which masks e-mails, access codes, API keys, bearer
 * tokens and sensitive URL parameters (OAuth codes, signed-link signatures).
 */
type SentryLike = {
  captureException: (err: unknown, hint?: { tags?: Record<string, string>; extra?: Record<string, unknown> }) => string;
  flush: (ms?: number) => Promise<boolean>;
};

let sentry: SentryLike | null = null;

const SENSITIVE_PARAM = /([?&#](?:code|state|token|access_token|refresh_token|id_token|key|api_key|secret|password|signature|sig|x-amz-[a-z-]+|credential)=)[^&#\s"']*/gi;
const PATTERNS: [RegExp, string][] = [
  [SENSITIVE_PARAM, '$1[redacted]'],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer [redacted]'],
  [/\b(?:gsk|sk|rk|pk|ghp|gho|github_pat|xox[abpr]|sbp|sb_secret|sb_publishable)_[A-Za-z0-9_-]{8,}/g, '[key]'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, '[jwt]'],
  [/\bCLP(?:[-\s]?[A-Z0-9]{4}){3}\b/gi, '[access-code]'],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[email]'],
  [/\b(postgres(?:ql)?|mysql|redis|amqps?):\/\/[^\s"']+/gi, '$1://[redacted]'],
];

/** Masks secrets and personal data in any text bound for logs or the error tracker. */
export function scrubText(text: string): string {
  // Cut first: masking an endless string would keep the server busy.
  let out = text.length > 8000 ? text.slice(0, 8000) : text;
  for (const [re, to] of PATTERNS) out = out.replace(re, to);
  return out;
}

/** Deep-scrubs an event-like object; drops keys that are secret by name. */
export function scrubValue<T>(value: T, depth = 0): T {
  if (depth > 8) return value;
  if (typeof value === 'string') return scrubText(value) as T;
  if (Array.isArray(value)) return value.map((v) => scrubValue(v, depth + 1)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/cookie|authorization|password|secret|token|api[-_]?key|set-cookie|^data$|^body$/i.test(k)) out[k] = '[redacted]';
      else out[k] = scrubValue(v, depth + 1);
    }
    return out as T;
  }
  return value;
}

export async function initMonitoring(opts: { dsn?: string; environment: string; release?: string }): Promise<boolean> {
  if (!opts.dsn) return false;
  const Sentry = await import('@sentry/node');
  Sentry.init({
    dsn: opts.dsn,
    environment: opts.environment,
    release: opts.release,
    sendDefaultPii: false,
    tracesSampleRate: 0, // errors only: stays inside the free quota
    defaultIntegrations: false,
    integrations: [Sentry.onUncaughtExceptionIntegration(), Sentry.onUnhandledRejectionIntegration(), Sentry.linkedErrorsIntegration(), Sentry.dedupeIntegration()],
    beforeSend(event) {
      delete event.user;
      if (event.request) {
        delete event.request.cookies;
        delete event.request.data;
        delete event.request.headers;
        if (event.request.url) event.request.url = scrubText(event.request.url);
        if (typeof event.request.query_string === 'string') event.request.query_string = scrubText(`?${event.request.query_string}`).slice(1);
        else delete event.request.query_string;
      }
      return scrubValue(event);
    },
    beforeBreadcrumb: (crumb) => scrubValue(crumb),
  });
  sentry = Sentry as unknown as SentryLike;
  return true;
}

/** Reports an unexpected failure. Safe to call when monitoring is off. */
export function captureError(err: unknown, context: { where: string; [key: string]: unknown }): void {
  if (!sentry) return;
  const { where, ...extra } = context;
  try {
    sentry.captureException(err, { tags: { where }, extra: scrubValue(extra) });
  } catch {
    /* never let monitoring break the app */
  }
}

export async function flushMonitoring(): Promise<void> {
  await sentry?.flush(2000).catch(() => false);
}
