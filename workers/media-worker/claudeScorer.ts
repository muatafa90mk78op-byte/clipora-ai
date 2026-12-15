import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import type { ClipScoringProvider, RankedClip } from './clipRanker';

const ClipsSchema = z.object({
  clips: z.array(
    z.object({
      startTime: z.number().describe('Copy exactly from the chosen candidate.start'),
      endTime: z.number().describe('Copy exactly from the chosen candidate.end'),
      score: z.number().describe('0-100 overall quality score'),
      rationale: z.string().describe('One or two sentences on why this works as a standalone short'),
      transcript: z.string().describe('The candidate text, lightly cleaned'),
      title: z.string().describe('Short, honest title, no clickbait claims'),
      description: z.string().describe('One or two sentence post description'),
    })
  ),
});

const SYSTEM_PROMPT = `You are the clip editor for CLIPORA AI. You receive candidate segments from a video transcript, chosen by sentence boundaries, as JSON.

Pick the strongest candidates (at most maxCandidates) for standalone short-form clips and score each 0-100 on: hook strength in the first seconds, narrative completeness (it makes sense without the rest of the video), clarity, and standalone value.

Rules:
- Only choose from the given candidates; copy their start and end values exactly into startTime and endTime.
- Prefer candidates that do not overlap each other.
- Write rationale, title and description in the language given by outputLanguage (ar, en, es, fr, de or tr).
- Titles and descriptions must be accurate to what is said. Never promise or imply guaranteed views or virality.
- If no candidate is usable, return an empty clips array.`;

export class ClaudeClipScorer implements ClipScoringProvider {
  private readonly client: Anthropic;

  constructor(private readonly model: string = 'claude-opus-5-5', client?: Anthropic) {
    // Credentials come from ANTHROPIC_API_KEY (or another standard SDK credential source).
    this.client = client ?? new Anthropic();
  }

  async scoreAndEnrich(prompt: string): Promise<RankedClip[]> {
    const response = await this.client.beta.messages.parse({
      model: this.model,
      max_tokens: 16000,
      // Server-side fallback: if a safety classifier declines, the API retries on a suitable model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      // Opus 5.5 defaults to medium; set explicitly. Ranking is judgment-heavy but bounded.
      output_config: { effort: 'medium', format: betaZodOutputFormat(ClipsSchema) },
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: prompt }],
    });

    if (response.stop_reason === 'refusal') throw new Error('LLM_REFUSED');
    if (response.stop_reason === 'max_tokens') throw new Error('LLM_OUTPUT_TRUNCATED');
    if (!response.parsed_output) throw new Error('LLM_INVALID_OUTPUT');
    return response.parsed_output.clips;
  }
}
