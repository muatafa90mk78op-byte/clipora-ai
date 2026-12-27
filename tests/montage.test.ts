import { describe, expect, it } from 'vitest';
import { iconFor, planMontage, pushFilter, signEvents, withSigns } from '../workers/media-worker/montage';
import { planCuts } from '../workers/media-worker/speechCleanup';
import { buildAssSubtitles, type CaptionCue } from '../workers/media-worker/captions';

const cue = (start: number, end: number, text: string) => ({ start, end, text }) as CaptionCue;

describe('montage', () => {
  it('shows a sign only for words that were said, at the moment they are said', () => {
    const cues = [cue(0, 2, 'أكبر غلطة عملتها'), cue(4, 6, 'دفعت 500 دولار'), cue(8, 10, 'وخلص الكلام')];
    const { signs } = planMontage(cues, 12, [
      { line: 1, words: '500 دولار', icon: 'money' }, { line: 0, words: 'ربحت مليون', icon: 'up' }, { line: 9, words: 'دفعت', icon: 'money' },
    ]);
    expect(signs.map((s) => s.text)).not.toContain('ربحت مليون');
    const money = signs.find((s) => s.icon === 'money')!;
    expect(money.text).toBe('500 دولار');
    expect(money.at).toBeGreaterThan(4);
    expect(money.at).toBeLessThan(6);
  });

  it('keeps air between signs and works without the AI', () => {
    const cues = Array.from({ length: 20 }, (_, i) => cue(i, i + 1, 'وقت فلوس فكرة'));
    const { signs, pushes } = planMontage(cues, 20);
    expect(signs.length).toBeGreaterThan(3);
    signs.slice(1).forEach((s, i) => expect(s.at - signs[i].at).toBeGreaterThanOrEqual(2.4));
    pushes.slice(1).forEach((p, i) => expect(p.from).toBeGreaterThanOrEqual(pushes[i].to));
    expect(iconFor('والفلوس')).toBe('money');
    expect(iconFor('طاولة')).toBeNull();
  });

  it('cuts shorter pauses than a normal reel does, and never the whole video', () => {
    const pauses = [{ from: 2, to: 2.5 }, { from: 5, to: 6.5 }];
    expect(planCuts(pauses, 10, 3)).toHaveLength(1);
    expect(planCuts(pauses, 10, 3, true)).toHaveLength(2);
    expect(planCuts([{ from: 0, to: 10 }], 10, 3, true)).toEqual([]);
  });

  it('cannot be used to write drawing commands into the picture', () => {
    const { events } = signEvents([{ at: 1, end: 2, icon: 'idea', text: '{\\p1}m 0 0\nDialogue: x' }], 1080, 1920);
    expect(events.join('\n')).not.toContain('{\\p1}');
    expect(events.every((e) => !e.includes('\n'))).toBe(true);
    const ass = withSigns(buildAssSubtitles([], 1080, 1920, {}), [{ at: 1, end: 2, icon: 'check', text: 'صح' }], 1080, 1920);
    expect(ass.indexOf('Style: SignWord')).toBeLessThan(ass.indexOf('[Events]'));
    expect(pushFilter([], 1080, 1920)).toBe('');
  });
});
