import { z } from 'zod';
import type { ClipScoringProvider, RankedClip } from './clipRanker';
import { CLIP_EDITOR_SYSTEM_PROMPT } from './scorerPrompt';

const ClipsSchema = z.object({
  clips: z.array(
    z.object({
      startTime: z.coerce.number(),
      endTime: z.coerce.number(),
      score: z.coerce.number(),
      rationale: z.string(),
      transcript: z.string(),
      title: z.string(),
      description: z.string(),
      hook: z.string().optional().catch(undefined),
      breakdown: z
        .object({ hook: z.coerce.number(), completeness: z.coerce.number(), clarity: z.coerce.number(), standalone: z.coerce.number() })
        .optional()
        .catch(undefined),
    })
  ),
});

const JSON_SHAPE_HINT = `Reply with ONLY a JSON object of this exact shape, no prose:
{"clips":[{"startTime":number,"endTime":number,"score":number,"rationale":string,"transcript":string,"title":string,"description":string,"hook":string,"breakdown":{"hook":number,"completeness":number,"clarity":number,"standalone":number}}]}`;

/**
 * Free-tier clip scorer using Groq's OpenAI-compatible chat completions endpoint.
 * Same contract as ClaudeClipScorer; output is validated with zod and again by clipRanker.
 */
export class GroqClipScorer implements ClipScoringProvider {
  constructor(
    private readonly opts: { apiKey?: string; model?: string; baseUrl?: string; timeoutMs?: number } = {}
  ) {}

  async scoreAndEnrich(prompt: string): Promise<RankedClip[]> {
    const res = await fetch(`${(this.opts.baseUrl ?? 'https://api.groq.com/openai/v1').replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.opts.apiKey ? { Authorization: `Bearer ${this.opts.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: this.opts.model ?? 'openai/gpt-oss-120b',
        response_format: { type: 'json_object' },
        temperature: 0.3,
        messages: [
          { role: 'system', content: `${CLIP_EDITOR_SYSTEM_PROMPT}\n\n${JSON_SHAPE_HINT}` },
          { role: 'user', content: prompt },
        ],
      }),
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 120_000),
    });
    if (res.status === 429) throw new Error('LLM_RATE_LIMITED');
    if (!res.ok) {
      // Groq's error body names the cause (e.g. json_validate_failed, request too large); it holds no secrets.
      const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300);
      console.error(`[groq] HTTP ${res.status}: ${detail}`);
      throw new Error(`LLM_HTTP_${res.status}`);
    }
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: unknown };
    if (process.env.GROQ_DEBUG) console.error('[groq] usage', JSON.stringify(body.usage));
    const content = body.choices?.[0]?.message?.content;
    if (!content) throw new Error('LLM_EMPTY_OUTPUT');
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new Error('LLM_INVALID_OUTPUT');
    }
    const result = ClipsSchema.safeParse(parsed);
    if (!result.success) throw new Error('LLM_INVALID_OUTPUT');
    return result.data.clips;
  }
}
