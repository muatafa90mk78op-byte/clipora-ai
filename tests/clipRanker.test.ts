import { describe, it, expect } from 'vitest';
import { buildChunks, generateAndRankClips, sampleEvenly, type RankedClip, type TranscriptSegment } from '../workers/media-worker/clipRanker';

/** A long, unpunctuated Arabic transcript like Whisper returns for a podcast (69 minutes, ~2-second phrases). */
const podcast: TranscriptSegment[] = Array.from({ length: 2000 }, (_, i) => ({ start: i * 2.08, end: i * 2.08 + 2.08, text: `كلام عادي رقم ${i}` }));

describe('buildChunks', () => {
  it('covers the whole video in slices that each fit one request, overlapping by the longest clip', () => {
    const chunks = buildChunks(podcast, 60, 8000);
    expect(chunks.length).toBeGreaterThan(5);
    expect(chunks.length).toBeLessThanOrEqual(15);
    expect(chunks[0].segments[0].start).toBe(0);
    expect(chunks.at(-1)!.segments.at(-1)!.end).toBeCloseTo(podcast.at(-1)!.end);
    for (const c of chunks) expect(c.segments.reduce((n, s) => n + s.text.length + 16, 0)).toBeLessThanOrEqual(8000 + 60);
    for (let k = 1; k < chunks.length; k++) {
      const prevEnd = chunks[k - 1].segments.at(-1)!.end;
      const nextStart = chunks[k].segments[0].start;
      expect(nextStart).toBeLessThan(prevEnd); // overlap, so no moment is split between two slices
      expect(prevEnd - nextStart).toBeLessThanOrEqual(62);
    }
  });

  it('samples at most 15 slices across a very long video', () => {
    const long = Array.from({ length: 12000 }, (_, i) => ({ start: i * 2, end: i * 2 + 2, text: `جملة طويلة نسبيا من حلقة طويلة جدا ${i}` }));
    const chunks = buildChunks(long, 60, 8000);
    expect(chunks).toHaveLength(15);
    expect(chunks.at(-1)!.segments[0].start).toBeGreaterThan(long.at(-1)!.start * 0.8);
  });

  it('samples evenly across the whole list', () => {
    expect(sampleEvenly(Array.from({ length: 100 }, (_, i) => i), 10)).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
  });
});

describe('generateAndRankClips', () => {
  const segs: TranscriptSegment[] = Array.from({ length: 60 }, (_, i) => ({ start: i * 3, end: i * 3 + 3, text: `سطر ${i}` }));
  const clip = (startTime: number, endTime: number, hook: number, extra: Partial<RankedClip> = {}): RankedClip => ({
    startTime, endTime, score: 50, rationale: 'r', transcript: 'short', title: 't', description: 'd', hook: ' «هوك» ',
    breakdown: { hook, completeness: 80, clarity: 80, standalone: 80 }, ...extra,
  });
  const run = (clips: RankedClip[], targetCount = 5) =>
    generateAndRankClips({ segments: segs, minDuration: 20, maxDuration: 60, targetCount, outputLanguage: 'ar', llmProvider: { scoreAndEnrich: async () => clips } });

  it('snaps clips to exact transcript lines and stores their full text', async () => {
    const [c] = await run([clip(30.04, 60.1, 90)]);
    expect([c.startTime, c.endTime]).toEqual([30, 60]);
    expect(c.transcript).toBe(Array.from({ length: 10 }, (_, k) => `سطر ${10 + k}`).join(' '));
    expect(c.hook).toBe('هوك');
  });

  it('keeps only strong hooks, but never returns nothing when a video has none', async () => {
    const out = await run([clip(0, 30, 40), clip(60, 90, 70), clip(120, 150, 90)]);
    expect(out.map((c) => c.startTime)).toEqual([120, 60]);
    const weakOnly = await run([clip(0, 30, 30), clip(60, 90, 40), clip(120, 150, 20)]);
    expect(weakOnly.map((c) => c.startTime)).toEqual([60, 0]);
  });

  it('never picks a moment already made into a reel, and hides those lines from the model', async () => {
    let sent = '';
    const out = await generateAndRankClips({
      segments: segs, minDuration: 20, maxDuration: 60, targetCount: 5, outputLanguage: 'ar', usedRanges: [[30, 60]],
      llmProvider: { scoreAndEnrich: async (prompt) => { sent = prompt; return [clip(30, 60, 99), clip(24, 66, 99), clip(90, 120, 80)]; } },
    });
    expect(out.map((c) => [c.startTime, c.endTime])).toEqual([[90, 120]]);
    const lines = JSON.parse(sent).lines as Array<[number, number, string]>;
    expect(lines.some(([a]) => a >= 30 && a < 60)).toBe(false);
  });

  it('rejects clips that do not start and end on a line, or break the duration limits', async () => {
    const out = await run([clip(31.5, 60, 90), clip(30, 61.5, 90), clip(30, 39, 90), clip(0, 120, 90)]);
    expect(out).toEqual([]);
  });

  it('ranks by a hook-weighted score and drops overlapping clips', async () => {
    const out = await run([clip(0, 30, 60), clip(90, 120, 95), clip(93, 120, 99), clip(150, 177, 80)]);
    expect(out.map((c) => c.startTime)).toEqual([93, 150, 0]);
    expect(out[0].score).toBe(Math.round(99 * 0.4 + 80 * 0.25 + 80 * 0.2 + 80 * 0.15));
  });

  it('sends every slice with timed lines and reports progress', async () => {
    const prompts: any[] = [];
    const progress: number[] = [];
    await generateAndRankClips({
      segments: podcast, minDuration: 20, maxDuration: 60, targetCount: 5, outputLanguage: 'ar',
      llmProvider: { scoreAndEnrich: async (p) => { prompts.push(JSON.parse(p)); return []; } },
      onProgress: (done) => { progress.push(done); },
    });
    expect(prompts.length).toBeGreaterThan(5);
    expect(prompts[0].lines[0]).toEqual([0, 2.1, podcast[0].text]);
    expect(prompts[0]).toMatchObject({ maxClips: 2, minDuration: 20, maxDuration: 60, outputLanguage: 'ar' });
    expect(progress).toEqual(prompts.map((_, i) => i + 1));
  });

  it('survives one failed slice but fails when every slice fails', async () => {
    let calls = 0;
    const flaky = { scoreAndEnrich: async () => { if (calls++ === 0) throw new Error('LLM_HTTP_500'); return [] as RankedClip[]; } };
    await expect(generateAndRankClips({ segments: podcast, minDuration: 20, maxDuration: 60, targetCount: 5, outputLanguage: 'ar', llmProvider: flaky })).resolves.toEqual([]);
    const broken = { scoreAndEnrich: async (): Promise<RankedClip[]> => { throw new Error('LLM_RATE_LIMITED'); } };
    await expect(generateAndRankClips({ segments: podcast, minDuration: 20, maxDuration: 60, targetCount: 5, outputLanguage: 'ar', llmProvider: broken })).rejects.toThrow('LLM_RATE_LIMITED');
  });
});
