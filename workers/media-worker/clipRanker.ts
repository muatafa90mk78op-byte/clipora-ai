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

export interface CandidateWindow {
  start: number;
  end: number;
  text: string;
}

export interface ClipScoringProvider {
  scoreAndEnrich: (prompt: string) => Promise<RankedClip[]>;
}

const MAX_CANDIDATES_SENT = 40;
/**
 * Groq's free tier caps a request at 8,000 tokens per minute (prompt + expected reply), and Arabic
 * text costs roughly one token per 2–3 characters, so the transcript text we send has a hard budget.
 */
const CANDIDATE_TEXT_BUDGET = 9_000;

/** Shortens each window's text (keeping its opening and ending, where hooks and payoffs live) to fit the budget. */
export function fitTextBudget(windows: CandidateWindow[], budget = CANDIDATE_TEXT_BUDGET): CandidateWindow[] {
  const total = windows.reduce((n, w) => n + w.text.length, 0);
  if (total <= budget || !windows.length) return windows;
  const perWindow = Math.max(80, Math.floor(budget / windows.length));
  return windows.map((w) => {
    if (w.text.length <= perWindow) return w;
    const head = Math.ceil(perWindow * 0.65);
    const tail = perWindow - head;
    return { ...w, text: `${w.text.slice(0, head).trimEnd()} … ${w.text.slice(-tail).trimStart()}` };
  });
}

const SENTENCE_END = /[.!?؟…]$/;
/** Below this share of punctuated segments, punctuation says nothing about where thoughts end. */
const MIN_PUNCTUATED_SHARE = 0.15;

/**
 * Builds sentence-aligned windows between minDuration and maxDuration seconds.
 * Speech-to-text often returns Arabic (and other) speech with almost no punctuation; requiring a
 * full stop then leaves only a handful of possible cut points for a whole video. In that case every
 * segment end (Whisper segments are short natural phrases) is accepted as a place to end a clip.
 */
export function buildCandidateWindows(
  segments: TranscriptSegment[],
  minDuration: number,
  maxDuration: number
): CandidateWindow[] {
  const windows: CandidateWindow[] = [];
  const punctuated = segments.filter((s) => SENTENCE_END.test(s.text.trim())).length;
  const usePunctuation = segments.length > 0 && punctuated / segments.length >= MIN_PUNCTUATED_SHARE;
  for (let i = 0; i < segments.length; i++) {
    const start = segments[i].start;
    let combinedText = '';
    for (let j = i; j < segments.length; j++) {
      const seg = segments[j];
      const dur = seg.end - start;
      if (dur > maxDuration) break;
      combinedText += (combinedText ? ' ' : '') + seg.text.trim();
      const endsSentence = !usePunctuation || SENTENCE_END.test(seg.text.trim());
      if (dur >= minDuration && (endsSentence || j === segments.length - 1)) {
        windows.push({ start, end: seg.end, text: combinedText });
      }
    }
  }
  return windows;
}

/** Picks at most `limit` windows spread evenly over the whole video instead of only its opening minutes. */
export function sampleEvenly<T>(items: T[], limit: number): T[] {
  if (items.length <= limit) return items;
  const step = items.length / limit;
  return Array.from({ length: limit }, (_, k) => items[Math.floor(k * step)]);
}

function isValidClip(clip: RankedClip, windows: CandidateWindow[], minDuration: number, maxDuration: number): boolean {
  if (![clip.startTime, clip.endTime, clip.score].every(Number.isFinite)) return false;
  const duration = clip.endTime - clip.startTime;
  if (duration < minDuration * 0.9 || duration > maxDuration * 1.05) return false;
  if (clip.score < 0 || clip.score > 100) return false;
  // The model must pick from the candidates we sent; never trust invented timestamps.
  return windows.some((w) => Math.abs(w.start - clip.startTime) < 0.5 && Math.abs(w.end - clip.endTime) < 0.5);
}

export async function generateAndRankClips(params: {
  segments: TranscriptSegment[];
  minDuration: number;
  maxDuration: number;
  targetCount: number;
  outputLanguage: SupportedLocale;
  llmProvider: ClipScoringProvider;
}): Promise<RankedClip[]> {
  if (!params.segments.length) return [];

  const windows = sampleEvenly(
    buildCandidateWindows(params.segments, params.minDuration, params.maxDuration),
    MAX_CANDIDATES_SENT
  );
  if (!windows.length) return [];
  const sent = fitTextBudget(windows).map((w) => ({ ...w, start: Math.round(w.start * 100) / 100, end: Math.round(w.end * 100) / 100 }));

  const prompt = JSON.stringify({
    instruction:
      'Pick the best moments for vertical short-form reels. Prefer segments whose first sentence grabs attention (a question, a bold claim, a surprising fact, a strong emotion) and that end on a complete thought. Score hook strength, narrative completeness, clarity, and standalone value. For each clip write a punchy on-screen hook headline. Explain rationale in plain language. Never claim guaranteed virality.',
    outputLanguage: params.outputLanguage,
    maxCandidates: params.targetCount,
    candidates: sent,
  });

  const scored = await params.llmProvider.scoreAndEnrich(prompt);

  const valid = scored
    .filter((clip) => isValidClip(clip, windows, params.minDuration, params.maxDuration))
    .map((clip) => {
      // Store the window's full transcript, not the shortened text the model was shown (or echoed back).
      const source = windows.find((w) => Math.abs(w.start - clip.startTime) < 0.5 && Math.abs(w.end - clip.endTime) < 0.5);
      return { ...clip, transcript: source?.text ?? clip.transcript, hook: sanitizeHook(clip.hook), breakdown: sanitizeBreakdown(clip.breakdown) };
    });

  const deduplicated: RankedClip[] = [];
  for (const clip of valid.sort((a, b) => b.score - a.score)) {
    const overlaps = deduplicated.some(
      (chosen) => Math.max(chosen.startTime, clip.startTime) < Math.min(chosen.endTime, clip.endTime)
    );
    if (!overlaps) deduplicated.push(clip);
    if (deduplicated.length >= params.targetCount) break;
  }

  return deduplicated;
}
