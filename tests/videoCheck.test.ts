import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { checkVideo, VIDEO_NOTES } from '../workers/media-worker/videoCheck';
import { UI_DICTIONARY } from '../packages/i18n/locales';

let dir = '';
const file = (n: string) => path.join(dir, `${n}.mp4`);
const PIC = 'testsrc2=s=320x568:r=25', TONE = 'sine=f=300';
const make = (name: string, picture: string, sound: string | null, extra: string[] = []) =>
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-t', '8', '-i', picture, ...(sound ? ['-f', 'lavfi', '-t', '8', '-i', sound] : []),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', ...extra, file(name)]);
const check = (out: string, source = 'good') => checkVideo(file(out), 8, { path: file(source), start: 0, seconds: 8 });

describe('the look at a reel before it is handed over', () => {
  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'check-'));
    make('good', PIC, TONE);
    make('dark', 'color=black:s=320x568:r=25', TONE);
    make('mute', PIC, 'anullsrc');
    make('noTrack', PIC, null);
    make('still', 'color=red:s=320x568:r=25', TONE);
    make('flash', PIC, TONE, ['-vf', "drawbox=c=black:t=fill:enable='between(t,3,5)'"]);
    make('gap', PIC, TONE, ['-af', "volume=0:enable='between(t,2,6)'"]);
    make('low', PIC, TONE, ['-af', 'volume=-25dB']);
  });
  afterAll(() => fs.rm(dir, { recursive: true, force: true }));

  it('says nothing about a good reel', async () => expect(await check('good')).toEqual([]));
  it('refuses a reel that lost its picture or its sound', async () => {
    for (const bad of ['dark', 'mute', 'noTrack']) await expect(check(bad), bad).rejects.toThrow('RENDER_BROKEN');
  });
  it('hands over what the original was like, with a note', async () => {
    expect(await check('dark', 'dark')).toEqual(['black']);
    expect(await check('mute', 'mute')).toEqual(['silent']);
    expect(await check('noTrack', 'noTrack')).toEqual(['silent']);
  });
  it('points at a black part, a picture that stands still, a silence and a low voice', async () => {
    expect(await check('flash')).toEqual(['black']);
    expect(await check('still')).toEqual(['frozen']);
    expect(await check('gap')).toEqual(['silent']);
    expect(await check('low')).toEqual(['quiet']);
  });
  it('has words for every note in every language', () => {
    for (const words of Object.values(UI_DICTIONARY)) for (const n of VIDEO_NOTES) expect((words as Record<string, string>)[`note_${n}`]).toBeTruthy();
  });
});
