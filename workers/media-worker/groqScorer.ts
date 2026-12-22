import { z } from 'zod';
import type { ClipScoringProvider, HookVerdict, RankedClip } from './clipRanker';
import { CLIP_EDITOR_SYSTEM_PROMPT, HOOK_JUDGE_PROMPT } from './scorerPrompt';
import { groqJsonChat } from './groqChat';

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

const HooksSchema = z.object({
  clips: z.array(z.object({ id: z.coerce.number().int(), start: z.coerce.number().int().catch(0), hook: z.coerce.number(), headline: z.string().optional().catch(undefined) })),
});

const JSON_SHAPE_HINT = `Reply with ONLY a JSON object of this exact shape, no prose:
{"clips":[{"startTime":number,"endTime":number,"score":number,"rationale":string,"transcript":string,"title":string,"description":string,"hook":string,"breakdown":{"hook":number,"completeness":number,"clarity":number,"standalone":number}}]}`;

/**
 * Free-tier clip scorer using Groq's OpenAI-compatible chat completions endpoint.
 * Same contract as ClaudeClipScorer; output is validated with zod and again by clipRanker.
 */
export class GroqClipScorer implements ClipScoringProvider {
  constructor(
    private readonly opts: { apiKey?: string; model?: string; baseUrl?: string; timeoutMs?: number; reasoningEffort?: 'low' | 'medium' | 'high'; retryDelayScale?: number } = {}
  ) {}

  async scoreAndEnrich(prompt: string): Promise<RankedClip[]> {
    const parsed = await groqJsonChat({
      apiKey: this.opts.apiKey,
      baseUrl: this.opts.baseUrl,
      model: this.opts.model ?? 'openai/gpt-oss-120b',
      system: `${CLIP_EDITOR_SYSTEM_PROMPT}\n\n${JSON_SHAPE_HINT}`,
      user: prompt,
      temperature: 0.3,
      reasoningEffort: this.opts.reasoningEffort,
      timeoutMs: this.opts.timeoutMs ?? 120_000,
      logTag: 'groq',
      retryDelayScale: this.opts.retryDelayScale,
    });
    const result = ClipsSchema.safeParse(parsed);
    if (!result.success) throw new Error('LLM_INVALID_OUTPUT');
    return result.data.clips;
  }

  async judgeHooks(prompt: string): Promise<HookVerdict[]> {
    const parsed = await groqJsonChat({
      apiKey: this.opts.apiKey,
      baseUrl: this.opts.baseUrl,
      model: this.opts.model ?? 'openai/gpt-oss-120b',
      system: HOOK_JUDGE_PROMPT,
      user: prompt,
      temperature: 0.2,
      reasoningEffort: this.opts.reasoningEffort,
      timeoutMs: this.opts.timeoutMs ?? 120_000,
      logTag: 'groq hooks',
      retryDelayScale: this.opts.retryDelayScale,
    });
    const result = HooksSchema.safeParse(parsed);
    if (!result.success) throw new Error('LLM_INVALID_OUTPUT');
    return result.data.clips;
  }
}
