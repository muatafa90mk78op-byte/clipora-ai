import { describe, expect, it } from 'vitest';
import { buildAssSubtitles, buildCaptionCues } from '../workers/media-worker/captions';
import { sanitizeBreakdown } from '../workers/media-worker/clipRanker';

describe('captions', () => {
  it('cuts cues to the clip window, relative to the clip start, in short chunks', () => {
    const cues = buildCaptionCues(
      [
        { start: 0, end: 5, text: 'before the clip' },
        { start: 10, end: 16, text: 'one two three four five six seven eight nine ten eleven twelve' },
        { start: 30, end: 35, text: 'after' },
      ],
      10,
      20
    );
    expect(cues).toHaveLength(3);
    expect(cues[0]).toMatchObject({ start: 0, end: 2, text: 'one two three four' });
    expect(cues[2].end).toBeCloseTo(6);
    expect(cues.every((c) => c.start >= 0 && c.end <= 10)).toBe(true);
  });

  it('neutralises ASS override tags and newlines in transcript text', () => {
    const ass = buildAssSubtitles([{ start: 0, end: 1, text: 'hi {\\pos(1,1)} there\nnext' }], 1080, 1920);
    const line = ass.split('\n').find((l) => l.startsWith('Dialogue:'))!;
    expect(line).not.toContain('{');
    expect(line).not.toContain('\\');
    expect(line).toContain('hi (');
    expect(ass).toContain('PlayResY: 1920');
  });

  it('formats times as h:mm:ss.cc', () => {
    const ass = buildAssSubtitles([{ start: 61.234, end: 3725.5, text: 'x' }], 1920, 1080);
    expect(ass).toContain('Dialogue: 0,0:01:01.23,1:02:05.50,');
  });
});

describe('score breakdown', () => {
  it('clamps and rounds valid breakdowns and drops incomplete ones', () => {
    expect(sanitizeBreakdown({ hook: 120, completeness: -5, clarity: 70.6, standalone: 50 })).toEqual({
      hook: 100, completeness: 0, clarity: 71, standalone: 50,
    });
    expect(sanitizeBreakdown({ hook: 10 } as never)).toBeUndefined();
    expect(sanitizeBreakdown(undefined)).toBeUndefined();
  });

  it('adds the hook headline as a top box for the whole clip', () => {
    const ass = buildAssSubtitles([{ start: 0, end: 2, text: 'hello' }], 720, 1280, { hook: 'The {secret} hook', durationSeconds: 30 });
    expect(ass).toContain('Style: Hook,');
    expect(ass).toMatch(/Dialogue: 1,0:00:00\.00,0:00:30\.00,Hook,,0,0,0,,The \(secret\) hook/);
  });
});

describe('reel framing', () => {
  it('sizes outputs and builds filters for each framing mode', async () => {
    const { outputDimensions, framingFilter } = await import('../workers/media-worker/mediaPipeline');
    expect(outputDimensions('9:16', 1280)).toEqual({ w: 720, h: 1280 });
    expect(outputDimensions('16:9')).toEqual({ w: 1920, h: 1080 });
    expect(framingFilter('fill', 720, 1280)).toContain('crop=720:1280');
    expect(framingFilter('fit', 720, 1280)).toContain('pad=720:1280');
    expect(framingFilter('blur', 720, 1280)).toMatch(/split=2.*boxblur.*overlay/);
  });
});
