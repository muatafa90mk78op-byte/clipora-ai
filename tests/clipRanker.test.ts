import { describe, it, expect } from 'vitest';
import { buildCandidateWindows, generateAndRankClips, sampleEvenly, type RankedClip } from '../workers/media-worker/clipRanker';

const segments = Array.from({ length: 15 }, (_, i) => ({ start: i * 10, end: i * 10 + 10, text: `Sentence number ${i}.` }));

const clip = (startTime: number, endTime: number, score: number): RankedClip => ({
  startTime, endTime, score, rationale: 'r', transcript: 't', title: 'x', description: 'd',
});

describe('clipRanker', () => {
  it('builds windows within duration bounds', () => {
    const w = buildCandidateWindows(segments, 20, 40);
    expect(w.length).toBeGreaterThan(0);
    for (const win of w) {
      expect(win.end - win.start).toBeGreaterThanOrEqual(20);
      expect(win.end - win.start).toBeLessThanOrEqual(40);
    }
  });

  it('finds cut points in an unpunctuated (typical Arabic speech-to-text) transcript of a long video', () => {
    // 69 minutes of 2-second Whisper segments, only 12 of them ending with punctuation (as seen in production).
    const arabic = Array.from({ length: 2000 }, (_, i) => ({ start: i * 2, end: i * 2 + 2, text: i % 166 === 165 ? 'جملة منتهية.' : 'كلام متواصل بدون علامات' }));
    const windows = buildCandidateWindows(arabic, 20, 60);
    const sampled = sampleEvenly(windows, 40);
    // Enough candidates spread over the whole video for 5 non-overlapping reels.
    // Before the fix every window had to end on one of the 12 punctuated segments, so the model could only
    // choose between 12 cut points (most candidates overlapping); now each candidate has its own ending.
    expect(new Set(sampled.map((w) => w.end)).size).toBeGreaterThanOrEqual(35);
    let lastEnd = -1, nonOverlapping = 0;
    for (const w of sampled) if (w.start >= lastEnd) { nonOverlapping++; lastEnd = w.end; }
    expect(nonOverlapping).toBeGreaterThanOrEqual(20);
    expect(sampled[sampled.length - 1].start).toBeGreaterThan(3000);
    for (const w of windows) { expect(w.end - w.start).toBeGreaterThanOrEqual(20); expect(w.end - w.start).toBeLessThanOrEqual(60); }
  });

  it('still ends clips only on full sentences when the transcript is punctuated', () => {
    const mixed = Array.from({ length: 30 }, (_, i) => ({ start: i * 5, end: i * 5 + 5, text: i % 2 ? 'End of thought.' : 'and then' }));
    const windows = buildCandidateWindows(mixed, 20, 40);
    expect(windows.length).toBeGreaterThan(0);
    for (const w of windows) expect(w.text.endsWith('.')).toBe(true);
  });

  it('samples candidates across the whole video, not just the start', () => {
    const sampled = sampleEvenly(Array.from({ length: 100 }, (_, i) => i), 10);
    expect(sampled).toHaveLength(10);
    expect(sampled[9]).toBeGreaterThanOrEqual(90);
  });

  it('drops invented timestamps, out-of-range scores, and overlaps; keeps best first', async () => {
    let sentPrompt = '';
    const result = await generateAndRankClips({
      segments, minDuration: 20, maxDuration: 30, targetCount: 3, outputLanguage: 'ar',
      llmProvider: {
        scoreAndEnrich: async (prompt) => {
          sentPrompt = prompt;
          return [
            clip(0, 20, 70),
            clip(10, 30, 95), // overlaps the 0-20 clip but scores higher, so it wins
            clip(100, 120, 80),
            clip(5, 25, 99), // not a candidate window: invented
            clip(60, 80, 150), // score out of range
            clip(120, 140, 60),
            clip(40, 60, 50), // beyond targetCount
          ];
        },
      },
    });
    expect(JSON.parse(sentPrompt).outputLanguage).toBe('ar');
    expect(result.map((c) => [c.startTime, c.score])).toEqual([[10, 95], [100, 80], [120, 60]]);
  });

  it('returns nothing for an empty transcript without calling the model', async () => {
    const result = await generateAndRankClips({
      segments: [], minDuration: 20, maxDuration: 30, targetCount: 3, outputLanguage: 'en',
      llmProvider: { scoreAndEnrich: async () => { throw new Error('should not be called'); } },
    });
    expect(result).toEqual([]);
  });
});

describe('fitTextBudget', () => {
  it('keeps the request under the text budget while preserving each window start and end text', async () => {
    const { fitTextBudget } = await import('../workers/media-worker/clipRanker');
    const windows = Array.from({ length: 40 }, (_, i) => ({ start: i * 60, end: i * 60 + 58, text: `بداية${i} ` + 'كلام '.repeat(200) + ` نهاية${i}` }));
    const out = fitTextBudget(windows, 9000);
    expect(out.reduce((n, w) => n + w.text.length, 0)).toBeLessThanOrEqual(9000 + 40 * 4);
    expect(out[7].text.startsWith('بداية7')).toBe(true);
    expect(out[7].text.endsWith('نهاية7')).toBe(true);
    expect(out[7].start).toBe(420);
    const small = [{ start: 0, end: 30, text: 'قصير' }];
    expect(fitTextBudget(small, 9000)).toBe(small);
  });
});

describe('generateAndRankClips transcript', () => {
  it('saves the full window transcript even when the model saw shortened text', async () => {
    const { generateAndRankClips } = await import('../workers/media-worker/clipRanker');
    const segments = Array.from({ length: 300 }, (_, i) => ({ start: i * 2, end: i * 2 + 2, text: `جملة طويلة رقم ${i} ` + 'كلام '.repeat(20) }));
    let seen = '';
    const llmProvider = {
      async scoreAndEnrich(prompt: string) {
        seen = prompt;
        const c = JSON.parse(prompt).candidates[3];
        return [{ startTime: c.start, endTime: c.end, score: 80, rationale: 'r', transcript: c.text, title: 't', description: 'd', hook: 'h' }];
      },
    };
    const clips = await generateAndRankClips({ segments, minDuration: 20, maxDuration: 60, targetCount: 5, outputLanguage: 'ar', llmProvider } as never);
    expect(seen).toContain('…');
    expect(clips).toHaveLength(1);
    expect(clips[0].transcript).not.toContain('…');
    expect(clips[0].transcript.length).toBeGreaterThan(500);
  });
});
