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
