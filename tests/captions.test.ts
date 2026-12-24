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

describe('caption look', () => {
  it('uses the chosen font and white or black text', () => {
    const style = (o: Parameters<typeof buildAssSubtitles>[3]) =>
      buildAssSubtitles([{ start: 0, end: 1, text: 'مرحبا' }], 1080, 1920, o).split('\n').find((l) => l.startsWith('Style: Default'))!;
    expect(style({})).toContain('Noto Sans Arabic,');
    expect(style({})).toContain('&H00FFFFFF,&H00FFFFFF,&H00000000');
    expect(style({ font: 'ruqaa' })).toContain('Aref Ruqaa,');
    expect(style({ font: 'amiri' })).toContain('Amiri,');
    expect(style({ font: 'bold' })).toContain('Lalezar,');
    expect(style({ font: 'kufi' })).toContain('Noto Kufi Arabic,');
    expect(style({ color: 'black' })).toContain('&H00141414,&H00141414,&H00FFFFFF');
    // An unknown font name falls back to the regular one.
    expect(style({ font: 'comic' as never })).toContain('Noto Sans Arabic,');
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
    expect(outputDimensions('9:16', 3840)).toEqual({ w: 2160, h: 3840 });
    expect(outputDimensions('1:1', 3840)).toEqual({ w: 2160, h: 2160 });
    const { qualitySide, parseLeadingSilence } = await import('../workers/media-worker/mediaPipeline');
    expect([qualitySide(undefined), qualitySide('720'), qualitySide('2160', 1920), qualitySide('2160', 3840), qualitySide('1080', 1280)]).toEqual([1920, 1280, 1920, 3840, 1280]);
    expect(parseLeadingSilence('silence_start: 0\n silence_end: 0.9 | silence_duration: 0.9')).toBeCloseTo(0.82);
    expect(parseLeadingSilence('silence_start: 1.2\n silence_end: 2 | silence_duration: 0.8')).toBe(0);
    expect(parseLeadingSilence('silence_start: 0\n')).toBe(0);
    expect(framingFilter('fill', 720, 1280)).toMatch(/^crop=.*ih\*720\/1280.*,scale=720:1280/); // cut first, resize after
    expect(framingFilter('fit', 720, 1280)).toContain('pad=720:1280');
    expect(framingFilter('blur', 720, 1280)).toMatch(/split=2.*boxblur.*overlay/);
  });
});

describe('speaker-following crop', () => {
  const W = 96, H = 54;
  /** Grey frames with a bright "person" wiggling around column cx; optional full-frame flash at frame `cut`. */
  function frames(cx: number, n = 20, cut = -1): Buffer {
    const buf = Buffer.alloc(W * H * n, 30);
    for (let k = 0; k < n; k++) {
      const shift = k % 2 ? 2 : -2;
      for (let y = 10; y < 50; y++) for (let x = cx - 6 + shift; x < cx + 6 + shift; x++) buf[k * W * H + y * W + x] = 200;
      if (k === cut) buf.fill(250, k * W * H, (k + 1) * W * H);
    }
    return buf;
  }
  it('centres on the moving speaker, ignores camera cuts and falls back to the middle', async () => {
    const { subjectCenterFromFrames, framingFilter } = await import('../workers/media-worker/mediaPipeline');
    expect(subjectCenterFromFrames(frames(20), W, H, 0.32)).toBeCloseTo(20 / W, 1);
    expect(subjectCenterFromFrames(frames(70, 20, 9), W, H, 0.32)).toBeCloseTo(70 / W, 1);
    expect(subjectCenterFromFrames(Buffer.alloc(W * H * 10, 30), W, H, 0.32)).toBe(0.5);
    expect(framingFilter('fill', 720, 1280, 0.7)).toContain("iw*0.7000-ow/2");
  });

  it('moves the crop to the person in each camera shot, switching right at the cut', async () => {
    const { cropTrackFromFrames, framingFilter } = await import('../workers/media-worker/mediaPipeline');
    // 3 s on a speaker at the left, a cut (new background), then 3 s on another person at the right. 10 samples/s.
    const shotA = frames(20, 30);
    const shotB = Buffer.from(frames(75, 30).map((v) => (v === 30 ? 90 : v)));
    const track = cropTrackFromFrames(Buffer.concat([shotA, shotB]), W, H, 10, 0.32);
    expect(track).toHaveLength(2);
    expect(track[0]).toMatchObject({ start: 0 });
    expect(track[0].focus).toBeCloseTo(20 / W, 1);
    expect(track[1].start).toBeCloseTo(2.95, 2);
    expect(track[1].focus).toBeCloseTo(75 / W, 1);
    // One shot only: a single position, as before.
    expect(cropTrackFromFrames(frames(40, 30), W, H, 10, 0.32)).toHaveLength(1);
    // A one-frame flash is not a shot of its own.
    expect(cropTrackFromFrames(frames(40, 30, 12), W, H, 10, 0.32)).toHaveLength(1);
    const vf = framingFilter('fill', 720, 1280, track);
    expect(vf).toContain(`if(lt(t,2.950),max(0,min(iw-ow,iw*${track[0].focus.toFixed(4)}-ow/2)),max(0,min(iw-ow,iw*${track[1].focus.toFixed(4)}-ow/2)))`);
  });

  it('keeps a whole person inside the crop instead of cutting through them', async () => {
    const { subjectCenterFromFrames } = await import('../workers/media-worker/mediaPipeline');
    // A wide person (columns 30..56) next to a small fidget at column 62: the strip must hold the whole person.
    const n = 20, buf = Buffer.alloc(W * H * n, 30);
    for (let k = 0; k < n; k++) {
      const shift = k % 2 ? 2 : -2;
      for (let y = 8; y < 52; y++) for (let x = 30 + shift; x < 56 + shift; x++) if ((x + k) % 3) buf[k * W * H + y * W + x] = 200;
      for (let y = 20; y < 30; y++) for (let x = 61 + shift; x < 64 + shift; x++) buf[k * W * H + y * W + x] = 200;
    }
    const win = Math.round(W * 0.32), c = subjectCenterFromFrames(buf, W, H, 0.32) * W;
    expect(c - win / 2).toBeLessThanOrEqual(28);
    expect(c + win / 2).toBeGreaterThanOrEqual(58);
  });
});
