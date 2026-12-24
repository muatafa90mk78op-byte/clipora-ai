import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assembleNotes, slicesOf, writeNotes, writeTranslation, type NotesPart, type TranscriptWriter } from '../workers/media-worker/transcriptWriter';
import { clock, docxParts, paragraphs, subtitleLines } from '../packages/shared-types/transcriptFiles';
import { zipStream } from '../packages/server-common/zipStream';
import { probeMediaFile } from '../workers/media-worker/mediaPipeline';

const segments = Array.from({ length: 400 }, (_, i) => ({ start: i * 10, end: i * 10 + 9, text: `هاد السطر رقم ${i} من الحلقة وفيه كلام كفاية.` }));
const overall = { summary: 's', points: ['p'], titles: ['t'], post: 'x' };
const writer = (over: Partial<TranscriptWriter> = {}): TranscriptWriter => ({
  readPart: async (lines) => ({ gist: 'g', points: [], chapters: [{ line: lines[0].n, title: `فصل ${lines[0].n}` }], quotes: [{ from: lines[1].n, to: lines[2].n }] }),
  sumUp: async () => overall,
  translate: async (lines) => lines.map((l) => `EN ${l}`),
  ...over,
});

describe('transcript notes and translations', () => {
  it('covers every line once, in order', () => {
    const slices = slicesOf(segments, (s) => s.text.length, 500);
    expect(slices.flat()).toEqual(segments);
    expect(slices.every((s) => s.reduce((n, x) => n + x.text.length, 0) <= 500)).toBe(true);
  });

  it('takes times and quotes from the transcript, and drops lines the model made up', async () => {
    const notes = assembleNotes(segments, [{ gist: '', points: [], chapters: [{ line: 3, title: 'أول' }, { line: 5, title: 'قريب' }, { line: 9000, title: 'وهمي' }, { line: 50, title: 'ثاني' }],
      quotes: [{ from: 7, to: 8 }, { from: 9000, to: 9001 }, { from: 8, to: 7 }, { from: 0, to: 300 }] }], overall);
    expect(notes.chapters).toEqual([{ start: 0, title: 'أول' }, { start: 500, title: 'ثاني' }]);
    expect(notes.quotes).toEqual([{ from: 7, to: 8, start: 70, end: 89, text: `${segments[7].text} ${segments[8].text}` }]);
  });

  it('carries on after a failure instead of reading everything again', async () => {
    let kept: NotesPart[] = [], calls = 0;
    const flaky = writer({ readPart: async (lines, l) => { if (++calls === 2) throw new Error('LLM_RATE_LIMITED'); return writer().readPart(lines, l); } });
    await expect(writeNotes(flaky, segments, 'ar', [], async (p) => { kept = [...p]; })).rejects.toThrow('LLM_RATE_LIMITED');
    expect(kept.length).toBe(1);
    const notes = await writeNotes(flaky, segments, 'ar', kept, async () => {});
    expect(calls).toBe(1 + slicesOf(segments, (s) => s.text.length + 6, 8000).length);
    expect(notes.summary).toBe('s');
  });

  it('gives exactly one translated line per line, even when the model joins lines', async () => {
    const joins = writer({ translate: async (lines) => { if (lines.length > 3) throw new Error('CAPTION_TRANSLATION_MISMATCH'); return lines.map((l) => `EN ${l}`); } });
    const out = await writeTranslation(joins, segments.slice(0, 50), 'en', ['kept'], async () => {});
    expect(out.length).toBe(50);
    expect(out[0]).toBe('kept');
    expect(out[49]).toBe(`EN ${segments[49].text}`);
    await expect(writeTranslation(writer({ translate: async () => { throw new Error('LLM_RATE_LIMITED'); } }), segments, 'en', [], async () => {})).rejects.toThrow('LLM_RATE_LIMITED');
  });
});

describe('transcript files', () => {
  it('writes readable paragraphs, clocks and short subtitle lines that keep their time', () => {
    expect(paragraphs(segments).map((p) => p.text).join(' ')).toBe(segments.map((s) => s.text).join(' '));
    expect([clock(65), clock(3725)]).toEqual(['01:05', '1:02:05']);
    const long = subtitleLines([{ start: 0, end: 10, text: Array(40).fill('كلمة').join(' ') }]);
    expect(long.length).toBeGreaterThan(1);
    expect(long.every((l) => l.text.length <= 84)).toBe(true);
    expect(long[long.length - 1].end).toBeCloseTo(10);
  });

  it('makes a Word file that opens, right to left, with odd characters escaped', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'docx-'));
    const file = path.join(dir, 'a.docx');
    async function* parts() { yield* docxParts('عنوان <1> & "2"', [{ time: '00:01', text: 'مرحبا \u0001 & <b>' }], true); }
    const chunks: Buffer[] = [];
    for await (const c of zipStream(parts())) chunks.push(c as Buffer);
    await fs.writeFile(file, Buffer.concat(chunks));
    const { extractDocText } = await import('../apps/api/docText');
    const text = await extractDocText(await fs.readFile(file), 'a.docx');
    expect(text).toContain('مرحبا');
    expect(text).toContain('& <b>');
    expect(execFileSync('unzip', ['-p', file, 'word/document.xml']).toString()).toContain('<w:bidi/>');
    await fs.rm(dir, { recursive: true });
  });

  it('accepts a sound file only where the words are all that is wanted', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aud-'));
    const file = path.join(dir, 'a.mp3');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=2', file]);
    await expect(probeMediaFile(file)).rejects.toThrow('INVALID_OR_CORRUPT_VIDEO');
    expect(await probeMediaFile(file, true)).toMatchObject({ width: 0, hasAudio: true });
    await fs.rm(dir, { recursive: true });
  });
});
