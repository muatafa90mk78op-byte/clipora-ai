import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CAPTION_LANGUAGE_CODES, captionLanguage, wrapUnspaced } from '../packages/shared-types/captionLanguages';
import { buildAssSubtitles, buildCaptionCues, withText } from '../workers/media-worker/captions';
import { withWordTimes } from '../workers/media-worker/transcriber';
import { cutFilters, cutTotal, findPauses, parsePauses, planCuts, shiftCues, shiftTime } from '../workers/media-worker/speechCleanup';
import { probeMediaFile, renderClipMp4 } from '../workers/media-worker/mediaPipeline';
import { spokenLanguageCode } from '../workers/media-worker/processors';

describe('caption languages', () => {
  it('offers exactly the 40 languages the site promises', () => {
    expect(CAPTION_LANGUAGE_CODES).toHaveLength(40);
    expect(captionLanguage('constructor')).toBeUndefined();
  });
  it('recognises the spoken language by name or code', () => {
    expect([spokenLanguageCode('Arabic'), spokenLanguageCode('russian'), spokenLanguageCode('Portuguese'), spokenLanguageCode('chinese'), spokenLanguageCode('ar')]).toEqual(['ar', 'ru', 'pt', 'zh', 'ar']);
  });
  it('uses a font that has the script, and keeps the picked font for Arabic', () => {
    const cue = [{ start: 0, end: 1, text: 'x' }];
    expect(buildAssSubtitles(cue, 1080, 1920, { language: 'hi', font: 'ruqaa' })).toContain('Default,Noto Sans Devanagari');
    expect(buildAssSubtitles(cue, 1080, 1920, { language: 'ar', font: 'ruqaa' })).toContain('Default,Aref Ruqaa');
  });
  it('wraps languages written without spaces and loses no character', () => {
    const text = '今天我们来谈谈如何在社交媒体上获得更多的观看次数。';
    const lines = wrapUnspaced(text, 'zh', 10);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join('')).toBe(text);
    expect(wrapUnspaced('hello there', 'en', 3)).toEqual(['hello there']);
  });
});

describe('cutting long pauses', () => {
  it('reads the silence log and ignores a silence that never ends', () => {
    expect(parsePauses('silence_start: 2\nsilence_end: 4 | x\nsilence_start: 9')).toEqual([{ from: 2, to: 4 }]);
  });
  it('never makes the reel shorter than allowed', () => {
    const cuts = planCuts([{ from: 2, to: 5 }, { from: 7, to: 9 }], 12, 10);
    expect(12 - cutTotal(cuts)).toBeGreaterThanOrEqual(10);
    expect(cuts).toHaveLength(1);
  });
  it('moves the captions with the cut', () => {
    const cuts = [{ from: 2, to: 4 }];
    expect([shiftTime(1, cuts), shiftTime(3, cuts), shiftTime(6, cuts)]).toEqual([1, 2, 4]);
    expect(shiftCues([{ start: 2.5, end: 3.5, text: 'gone' }, { start: 5, end: 6, text: 'kept' }], cuts)).toEqual([{ start: 3, end: 4, text: 'kept' }]);
  });

  let dir: string;
  beforeAll(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cuts-')); });
  afterAll(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  it('renders a shorter reel with picture and sound still together', async () => {
    const src = path.join(dir, 'in.mp4'), out = path.join(dir, 'out.mp4');
    // Sound for 0-3 s and 5-10 s, silence between.
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=10', '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*440*t)*(lt(t,3)+gte(t,5))':d=10", '-shortest', '-pix_fmt', 'yuv420p', src]);
    const cuts = planCuts(await findPauses(src, 0, 10), 10, 5);
    expect(cuts).toHaveLength(1);
    await renderClipMp4({ workDir: dir, inputPath: src, outputPath: out, startSeconds: 0, endSeconds: 10, aspectRatio: '9:16', framing: 'fit', maxSide: 640, cuts: cutFilters(cuts) });
    expect(Math.abs((await probeMediaFile(out)).durationSeconds - (10 - cutTotal(cuts)))).toBeLessThan(0.25);
    expect(await findPauses(out, 0, 9)).toEqual([]);
    const d = (s: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-select_streams', s, '-show_entries', 'stream=duration', '-of', 'csv=p=0', out]).toString().trim().replace(',', ''));
    expect(Math.abs(d('v:0') - d('a:0'))).toBeLessThan(0.15);
  }, 60_000);
});

describe('word timing and caption motion', () => {
  const seg = { start: 10, end: 14, text: 'واحد اثنان ثلاثة أربعة خمسة' };
  const words = [10, 10.5, 11, 13, 13.4].map((start) => ({ start, end: start + 0.3 }));
  it('attaches word times only when every written word was heard', () => {
    expect(withWordTimes([seg], words)[0].times).toHaveLength(10);
    expect(withWordTimes([seg], words.slice(1))[0].times).toBeUndefined();
  });
  it('times each line by its own words and keeps the times after a spelling fix', () => {
    const cues = buildCaptionCues(withWordTimes([seg], words), 10, 14);
    expect(cues.map((c) => c.text)).toEqual(['واحد اثنان ثلاثة أربعة', 'خمسة']);
    expect(cues[1].start).toBeCloseTo(3.4);
    expect(withText(cues[0], 'واحد إثنان ثلاثه أربعة').words).toEqual(cues[0].words);
    expect(withText(cues[0], 'one two').words).toHaveLength(2);
  });
  it('lights one word at a time and covers the whole line without gaps', () => {
    const cue = buildCaptionCues(withWordTimes([seg], words), 10, 14).slice(0, 1);
    const events = buildAssSubtitles(cue, 1080, 1920, { style: 'highlight' }).split('\n').filter((l) => l.startsWith('Dialogue'));
    expect(events).toHaveLength(4);
    // Right-to-left mark, and a style whose direction follows the text: otherwise lit words swap places in Arabic.
    for (const e of events) { expect(e.match(/3FD2FF/g)).toHaveLength(1); expect(e).toContain(',,\u200f'); }
    expect(buildAssSubtitles(cue, 1080, 1920)).toMatch(/^Style: Default,.*,-1$/m);
    const t = events.map((e) => e.split(',').slice(1, 3));
    for (let i = 1; i < t.length; i++) expect(t[i][0]).toBe(t[i - 1][1]);
    expect(buildAssSubtitles(cue, 1080, 1920, { style: 'single' }).match(/Dialogue/g)).toHaveLength(4);
  });
});
