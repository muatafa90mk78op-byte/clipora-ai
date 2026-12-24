import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, describe, expect, it } from 'vitest';
import { looksLikeMedia, peek } from '../packages/server-common/mediaSignature';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sig-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const make = (name: string, args: string[]) => {
  const file = path.join(dir, name);
  execFileSync('ffmpeg', ['-y', '-v', 'error', ...args, file]);
  return fs.readFileSync(file).subarray(0, 16);
};
const picture = ['-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=25:duration=1'];
const sound = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1'];

describe('what a file really is', () => {
  it.each(['a.mp4', 'a.mov', 'a.webm', 'a.mkv', 'a.avi', 'a.mpg', 'a.ts'])('knows a real video: %s', (name) => {
    expect(looksLikeMedia(make(name, picture))).toBe(true);
  });
  it.each(['a.mp3', 'a.m4a', 'a.wav', 'a.ogg', 'a.flac', 'a.aac'])('knows a real sound file: %s', (name) => {
    expect(looksLikeMedia(make(name, name.endsWith('.ogg') ? [...sound, '-c:a', 'libvorbis'] : sound))).toBe(true);
  });
  it.each(['MZ\x90\0\x03\0\0\0\x04\0\0\0\0\0\0\0', '<!doctype html><html>', '#EXTM3U\n#EXTINF:', 'PK\x03\x04\x14\0\0\0\0\0\0\0\0\0', '%PDF-1.7 abcdefgh', '\x89PNG\r\n\x1a\n\0\0\0\rIHDR', 'short'])('refuses the rest: %j', (text) => {
    expect(looksLikeMedia(Buffer.from(text, 'latin1'))).toBe(false);
  });
  it('gives back every byte it looked at, however the file arrives', async () => {
    const all = Buffer.from(Array.from({ length: 300 }, (_, i) => i % 256));
    for (const size of [1, 7, 16, 300]) {
      const parts: Buffer[] = [];
      for (let i = 0; i < all.length; i += size) parts.push(all.subarray(i, i + size));
      const stream = Readable.from(parts, { objectMode: false });
      expect((await peek(stream)).equals(all.subarray(0, 16))).toBe(true);
      const got: Buffer[] = [];
      for await (const c of stream) got.push(c as Buffer);
      expect(Buffer.concat(got).equals(all)).toBe(true);
    }
  });
  it('fails instead of waiting for ever when the connection breaks', async () => {
    const stream = new Readable({ read() {} });
    setTimeout(() => stream.destroy(), 20);
    await expect(peek(stream)).rejects.toThrow('UPLOAD_BROKEN');
  });
});
