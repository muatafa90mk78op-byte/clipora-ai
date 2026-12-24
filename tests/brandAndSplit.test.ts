import { describe, expect, it } from 'vitest';
import { cropTrackFromFrames, framingFilter, logoFilter, pairOf } from '../workers/media-worker/mediaPipeline';
import { readLogoPng } from '../apps/api/routes/logo';

const W = 192, H = 108;
/** Grey frames with textured people, whose faces move a little, centred at the given shares of the width. */
const scene = (people: number[], frames = 6) => {
  const raw = Buffer.alloc(W * H * frames, 60);
  for (let f = 0; f < frames; f++) for (const p of people) for (let y = 30; y < H; y++) for (let x = Math.round(p * W) - 16; x < p * W + 16; x++) raw[f * W * H + y * W + x] = ((x * 7 + y * 3 + (y < 38 ? f * 11 : 0)) % 5) * 45;
  return raw;
};

describe('two people, one above the other', () => {
  it('finds both people and never splits one person', () => {
    const { pair } = pairOf(scene([0.25, 0.75]), W, H);
    expect(pair![0]).toBeCloseTo(0.25, 1);
    expect(pair![1]).toBeCloseTo(0.75, 1);
    expect(pairOf(scene([0.5]), W, H).pair).toBeUndefined();
    expect(pairOf(scene([0.2]), W, H).pair).toBeUndefined();
    expect(pairOf(Buffer.alloc(W * H * 3, 90), W, H).pair).toBeUndefined();
  });
  it('sees a cut between two shots of the same studio, and not a still object as a person', () => {
    const track = cropTrackFromFrames(Buffer.concat([scene([0.25, 0.75], 15), scene([0.5], 15)]), W, H, 10, 0.32, true);
    expect(track).toHaveLength(2);
    expect(track[0].pair).toBeDefined();
    expect(track[1].pair).toBeUndefined();
    expect(track[1].focus).toBeCloseTo(0.5, 1);
    const one = scene([0.25], 6), plant = scene([0.75], 1);
    for (let f = 0; f < 6; f++) for (let y = 0; y < H; y++) for (let x = W / 2; x < W; x++) one[f * W * H + y * W + x] = plant[y * W + x];
    expect(pairOf(one, W, H).pair).toBeUndefined();
  });
  it('fills the frame when nobody shares the shot, and lays the pair only over its own shots', () => {
    expect(framingFilter('split', 1080, 1920, [{ start: 0, focus: 0.4 }])).toBe(framingFilter('fill', 1080, 1920, [{ start: 0, focus: 0.4 }]));
    expect(framingFilter('split', 1080, 1920, [{ start: 0, focus: 0.4 }, { start: 3, focus: 0.5, pair: [0.25, 0.75] }])).toContain("enable='gte(t,3.000)*lt(t,1000000.000)'");
  });
});

describe('the user\'s own logo', () => {
  const png = (w: number, h: number) => { const b = Buffer.alloc(80); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b.toString('base64'); };
  it('accepts only a small PNG', () => {
    expect(readLogoPng(png(300, 100))).toHaveLength(80);
    expect(() => readLogoPng(png(9000, 9000))).toThrow('LOGO_INVALID');
    expect(() => readLogoPng(Buffer.from('<svg onload=x>'.repeat(10)).toString('base64'))).toThrow('LOGO_INVALID');
  });
  it('sits in the chosen corner and refuses an odd path', () => {
    expect(logoFilter({ path: '/tmp/a/logo.png', corner: 'tl' }, 1080, 1920)).toContain('overlay=54:154');
    expect(() => logoFilter({ path: "/tmp/a';x", corner: 'tr' }, 1080, 1920)).toThrow();
  });
});
