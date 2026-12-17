/**
 * One JSON-returning chat call to Groq's OpenAI-compatible endpoint (free tier), shared by the clip scorer and the
 * caption translator/proofreader.
 *
 * Groq's strict JSON mode sometimes rejects a reply with HTTP 400 `json_validate_failed` (the model produced no or
 * malformed JSON). That is a flaky model output, not a bad request, so it is retried once without strict mode and the
 * JSON object is read out of the plain reply instead.
 */
export interface GroqChatOptions {
  apiKey?: string;
  baseUrl?: string;
  model: string;
  system: string;
  user: string;
  temperature: number;
  reasoningEffort?: 'low' | 'medium' | 'high';
  timeoutMs?: number;
  /** Prefix for server logs, e.g. "groq" or "groq captions". */
  logTag?: string;
  /** Multiplies rate-limit waits (tests use 0). */
  retryDelayScale?: number;
}

/** Free-tier tokens-per-minute budget we stay under (Groq allows 8,000; leave room for estimation error). */
const TOKENS_PER_MINUTE = 7_000;
/** Longest we wait for the per-minute window before sending anyway. */
const MAX_PACE_WAIT_MS = 75_000;
/** When the big model's daily quota is used up, this smaller free model (separate quota) takes over. */
const DAILY_FALLBACK_MODEL = 'openai/gpt-oss-20b';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Recent token use per model in this process: [timestamp ms, tokens]. */
const usageLog = new Map<string, [number, number][]>();
const exhaustedToday = new Map<string, number>();

function recentTokens(model: string, now: number): [number, number][] {
  const log = (usageLog.get(model) ?? []).filter(([t]) => now - t < 60_000);
  usageLog.set(model, log);
  return log;
}

/** Waits until this request fits in the model's per-minute token budget (several requests per video). */
async function pace(model: string, estimate: number): Promise<void> {
  const started = Date.now();
  for (;;) {
    const now = Date.now();
    const log = recentTokens(model, now);
    const used = log.reduce((n, [, t]) => n + t, 0);
    if (!log.length || used + estimate <= TOKENS_PER_MINUTE || now - started > MAX_PACE_WAIT_MS) return;
    await sleep(Math.max(500, 60_000 - (now - log[0][0]) + 250));
  }
}

function retryAfterMs(headers: Headers | undefined): number {
  const v = Number(headers?.get('retry-after'));
  return Number.isFinite(v) && v > 0 ? v * 1000 : 20_000;
}

export async function groqJsonChat(opts: GroqChatOptions): Promise<unknown> {
  let model = (exhaustedToday.get(opts.model) ?? 0) > Date.now() ? DAILY_FALLBACK_MODEL : opts.model;
  let strictJson = true;
  for (let attempt = 0; attempt < 5; attempt++) {
    if ((opts.retryDelayScale ?? 1) > 0) await pace(model, Math.ceil((opts.system.length + opts.user.length) / 2.2) + 2_000);
    const r = await send({ ...opts, model }, strictJson);
    if (r.ok) return r.json;
    if (r.status === 400 && r.detail.includes('json_validate_failed') && strictJson) {
      strictJson = false; // flaky model output: retry once, reading the JSON out of the plain reply
      continue;
    }
    if (r.status === 429) {
      const wait = retryAfterMs(r.headers);
      // A daily quota (minutes-to-hours wait) moves to the fallback model instead of stalling the job.
      if ((/per day|TPD|RPD/i.test(r.detail) || wait > 120_000) && model !== DAILY_FALLBACK_MODEL) {
        exhaustedToday.set(opts.model, Date.now() + Math.min(wait, 6 * 3_600_000));
        model = DAILY_FALLBACK_MODEL;
        continue;
      }
      if (wait > 120_000) return fail(opts, r);
      await sleep((wait + 500) * (opts.retryDelayScale ?? 1));
      continue;
    }
    return fail(opts, r);
  }
  throw new Error('LLM_RATE_LIMITED');
}

type SendResult = { ok: true; json: unknown } | { ok: false; status: number; detail: string; headers?: Headers };

function fail(opts: GroqChatOptions, r: Extract<SendResult, { ok: false }>): never {
  if (r.status === 429) throw new Error('LLM_RATE_LIMITED');
  if (r.status === 0) throw new Error(r.detail);
  // Groq's error body names the cause (request too large, json_validate_failed, …); it holds no secrets.
  console.error(`[${opts.logTag ?? 'groq'}] HTTP ${r.status}: ${r.detail}`);
  throw new Error(`LLM_HTTP_${r.status}`);
}

async function send(opts: GroqChatOptions, strictJson: boolean): Promise<SendResult> {
  const res = await fetch(`${(opts.baseUrl ?? 'https://api.groq.com/openai/v1').replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(opts.apiKey ? { Authorization: `Bearer ${opts.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: opts.model,
      ...(strictJson ? { response_format: { type: 'json_object' } } : {}),
      temperature: opts.temperature,
      // Room for the model's hidden reasoning plus the JSON; too little returns an empty reply.
      max_completion_tokens: 4_096,
      ...(opts.reasoningEffort && opts.model.startsWith('openai/gpt-oss') ? { reasoning_effort: opts.reasoningEffort } : {}),
      messages: [
        { role: 'system', content: opts.system },
        { role: 'user', content: opts.user },
      ],
    }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
    return { ok: false, status: res.status, detail, headers: res.headers };
  }
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { total_tokens?: number } };
  const now = Date.now();
  recentTokens(opts.model, now).push([now, Number(body.usage?.total_tokens) || 4_000]);
  if (process.env.GROQ_DEBUG) console.error(`[${opts.logTag ?? 'groq'}] usage`, JSON.stringify(body.usage));
  const content = body.choices?.[0]?.message?.content;
  if (!content) return { ok: false, status: 0, detail: 'LLM_EMPTY_OUTPUT' };
  const json = extractJsonObject(content);
  if (json === undefined) return { ok: false, status: 0, detail: 'LLM_INVALID_OUTPUT' };
  return { ok: true, json };
}

/** Parses a reply that should be a JSON object, tolerating code fences or prose around it. */
export function extractJsonObject(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    const from = content.indexOf('{');
    const to = content.lastIndexOf('}');
    if (from < 0 || to <= from) return undefined;
    try {
      return JSON.parse(content.slice(from, to + 1));
    } catch {
      return undefined;
    }
  }
}
