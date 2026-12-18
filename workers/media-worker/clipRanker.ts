import type { SupportedLocale } from '../../packages/i18n/locales';

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  speaker?: string;
}

export interface RankedClip {
  startTime: number;
  endTime: number;
  score: number;
  rationale: string;
  transcript: string;
  title: string;
  description: string;
  /** Short on-screen headline shown on top of the reel. */
  hook?: string;
  /** Per-criterion 0-100 scores that explain the overall score. */
  breakdown?: ScoreBreakdown;
}

export interface ScoreBreakdown {
  hook: number;
  completeness: number;
  clarity: number;
  standalone: number;
}

const clampScore = (n: unknown) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));

export function sanitizeBreakdown(b: Partial<ScoreBreakdown> | undefined | null): ScoreBreakdown | undefined {
  if (!b || typeof b !== 'object') return undefined;
  const keys = ['hook', 'completeness', 'clarity', 'standalone'] as const;
  if (!keys.every((k) => Number.isFinite(Number(b[k])))) return undefined;
  return { hook: clampScore(b.hook), completeness: clampScore(b.completeness), clarity: clampScore(b.clarity), standalone: clampScore(b.standalone) };
}

export function sanitizeHook(h: unknown): string | undefined {
  if (typeof h !== 'string') return undefined;
  const text = h.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^["'«“]+|["'»”]+$/g, '');
  return text ? text.slice(0, 80) : undefined;
}

export interface ClipScoringProvider {
  scoreAndEnrich: (prompt: string) => Promise<RankedClip[]>;
}

/**
 * Transcript characters sent per request. Groq's free tier allows 8,000 tokens per minute (prompt + reply) and Arabic
 * costs roughly one token per 2–3 characters, so one slice of the transcript fits in one request.
 */
const CHUNK_TEXT_BUDGET = 8_000;
/** Caps the number of requests (about one per minute on the free tier) for very long videos. */
const MAX_CHUNKS = 15;

export interface TranscriptChunk {
  segments: TranscriptSegment[];
}

/** Picks at most `limit` items spread evenly over the whole list instead of only its start. */
export function sampleEvenly<T>(items: T[], limit: number): T[] {
  if (items.length <= limit) return items;
  const step = items.length / limit;
  return Array.from({ length: limit }, (_, k) => items[Math.floor(k * step)]);
}

/**
 * Splits the whole transcript into consecutive slices that each fit one request. Slices overlap by maxDuration
 * seconds so a moment that straddles a boundary is still seen whole by one of them.
 */
export function buildChunks(segments: TranscriptSegment[], maxDuration: number, budget = CHUNK_TEXT_BUDGET): TranscriptChunk[] {
  const chunks: TranscriptChunk[] = [];
  let i = 0;
  while (i < segments.length) {
    let chars = 0;
    let j = i;
    while (j < segments.length && (j === i || chars + segments[j].text.length <= budget)) {
      chars += segments[j].text.length + 16; // + timestamps
      j++;
    }
    chunks.push({ segments: segments.slice(i, j) });
    if (j >= segments.length) break;
    // Next slice starts maxDuration seconds before this one ended (but always moves forward).
    const overlapFrom = segments[j - 1].end - maxDuration;
    let next = j;
    while (next - 1 > i + 1 && segments[next - 1].start >= overlapFrom) next--;
    i = next;
  }
  return sampleEvenly(chunks, MAX_CHUNKS);
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The model must start a clip exactly where a transcript line starts and end it where a line ends. Returns the clip
 * snapped to those exact times, or null if it does not match the lines we sent or breaks the duration limits.
 */
function snapToLines(clip: RankedClip, segments: TranscriptSegment[], minDuration: number, maxDuration: number): RankedClip | null {
  if (![clip.startTime, clip.endTime, clip.score].every(Number.isFinite)) return null;
  const first = segments.findIndex((s) => Math.abs(s.start - clip.startTime) <= 0.15);
  if (first < 0) return null;
  let last = -1;
  for (let k = first; k < segments.length; k++) if (Math.abs(segments[k].end - clip.endTime) <= 0.15) { last = k; break; }
  if (last < 0) return null;
  const startTime = segments[first].start;
  const endTime = segments[last].end;
  const duration = endTime - startTime;
  if (duration < minDuration * 0.9 || duration > maxDuration * 1.05) return null;
  const transcript = segments.slice(first, last + 1).map((s) => s.text.trim()).join(' ');
  return { ...clip, startTime, endTime, transcript };
}

/** Overall score weighted toward the opening: on short-form video the first seconds decide whether anyone stays. */
/** Minimum hook score (0–100) for a reel; the editor prompt scores a generic or slow opening below 50. */
export const HOOK_FLOOR = 55;

function weightedScore(clip: RankedClip): number {
  const b = clip.breakdown;
  if (!b) return Math.max(0, Math.min(100, Math.round(clip.score)));
  return Math.round(b.hook * 0.4 + b.completeness * 0.25 + b.standalone * 0.2 + b.clarity * 0.15);
}

export async function generateAndRankClips(params: {
  segments: TranscriptSegment[];
  minDuration: number;
  maxDuration: number;
  targetCount: number;
  outputLanguage: SupportedLocale;
  llmProvider: ClipScoringProvider;
  /** Called after each slice of the transcript is read (done, total). */
  onProgress?: (done: number, total: number) => Promise<void> | void;
  /** Campaign rules the editor model must follow (they override its defaults). */
  extraRules?: string;
  /** Hard filter after the model: clips it rejects are never kept (e.g. a forbidden topic in the transcript). */
  acceptClip?: (clip: RankedClip) => boolean;
  /** Last rewrite of a kept clip's text fields (e.g. campaign-safe wording). */
  rewriteClip?: (clip: RankedClip) => RankedClip;
  /** Moments already turned into reels ([start, end] seconds): never picked again, so "more reels" are always new. */
  usedRanges?: Array<[number, number]>;
}): Promise<RankedClip[]> {
  const used = (params.usedRanges ?? []).filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s);
  const isUsed = (start: number, end: number) => used.some(([s, e]) => Math.max(s, start) < Math.min(e, end) - 1);
  // Lines inside a used moment are hidden from the model, so it spends its picks on the rest of the video.
  const segments = params.segments.filter(
    (s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.text?.trim() && !isUsed(s.start, s.end)
  );
  if (!segments.length) return [];

  const chunks = buildChunks(segments, params.maxDuration);
  const perChunk = Math.min(5, Math.max(2, Math.ceil((params.targetCount * 2) / chunks.length)));
  const found: RankedClip[] = [];
  let firstError: unknown;
  let failures = 0;

  for (let c = 0; c < chunks.length; c++) {
    const chunk = chunks[c].segments;
    const prompt = JSON.stringify({
      task: 'Find the strongest moments in this slice of the transcript for vertical short-form reels.',
      outputLanguage: params.outputLanguage,
      maxClips: perChunk,
      minDuration: params.minDuration,
      maxDuration: params.maxDuration,
      ...(params.extraRules ? { campaignRules: params.extraRules } : {}),
      lines: chunk.map((s) => [round1(s.start), round1(s.end), s.text.trim()]),
    });
    try {
      const scored = await params.llmProvider.scoreAndEnrich(prompt);
      for (const clip of scored) {
        const snapped = snapToLines(clip, chunk, params.minDuration, params.maxDuration);
        if (!snapped) continue;
        const breakdown = sanitizeBreakdown(snapped.breakdown);
        let ready: RankedClip = { ...snapped, hook: sanitizeHook(snapped.hook), breakdown };
        if (isUsed(ready.startTime, ready.endTime)) continue; // could span the gap a hidden moment left
        if (params.acceptClip && !params.acceptClip(ready)) continue;
        if (params.rewriteClip) ready = params.rewriteClip(ready);
        found.push({ ...ready, score: weightedScore(ready) });
      }
    } catch (err) {
      // One unreadable slice should not lose the whole video; the job only fails if every slice failed.
      failures++;
      firstError ??= err;
    }
    await params.onProgress?.(c + 1, chunks.length);
  }
  if (failures === chunks.length && firstError) throw firstError;

  // Only moments that really stop the scroll: a weak opening (hook score under the floor) is not worth a reel.
  // If a video has none at all, its best two are still returned rather than nothing.
  const pick = (pool: RankedClip[], limit: number) => {
    const chosen: RankedClip[] = [];
    for (const clip of [...pool].sort((a, b) => b.score - a.score)) {
      if (chosen.length >= limit) break;
      if (!chosen.some((k) => Math.max(k.startTime, clip.startTime) < Math.min(k.endTime, clip.endTime))) chosen.push(clip);
    }
    return chosen;
  };
  const strong = pick(found.filter((c) => (c.breakdown?.hook ?? 100) >= HOOK_FLOOR), params.targetCount);
  return strong.length ? strong : pick(found, Math.min(2, params.targetCount));
}
