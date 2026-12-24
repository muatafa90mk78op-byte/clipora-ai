import fs from 'node:fs/promises';
import path from 'node:path';
import { extractAudioMp3 } from './mediaPipeline';
import type { TranscriptSegment } from './clipRanker';

export interface Transcription {
  language: string;
  segments: TranscriptSegment[];
}

export interface Transcriber {
  transcribe(audioPath: string): Promise<Transcription>;
}

/**
 * Speech-to-text through any server that implements the widely used
 * `POST /audio/transcriptions` (multipart, response_format=verbose_json) contract,
 * e.g. a self-hosted faster-whisper / whisper.cpp server or a hosted provider.
 */
export class HttpWhisperTranscriber implements Transcriber {
  constructor(
    private readonly opts: {
      baseUrl: string;
      apiKey?: string;
      model: string;
      /** Tried in turn when the main model is rate-limited (free tiers limit each model separately). */
      fallbackModels?: string[];
      timeoutMs?: number;
      retryDelayScale?: number;
    }
  ) {}

  async transcribe(audioPath: string): Promise<Transcription> {
    const bytes = await fs.readFile(audioPath);
    const models = [this.opts.model, ...(this.opts.fallbackModels ?? [])].filter((m, i, a) => m && a.indexOf(m) === i);
    const send = (model: string) => {
      const form = new FormData();
      form.append('file', new Blob([bytes], { type: 'audio/mpeg' }), path.basename(audioPath));
      form.append('model', model);
      form.append('response_format', 'verbose_json');
      form.append('timestamp_granularities[]', 'segment');
      form.append('timestamp_granularities[]', 'word');
      return fetch(`${this.opts.baseUrl.replace(/\/$/, '')}/audio/transcriptions`, {
        method: 'POST',
        headers: this.opts.apiKey ? { Authorization: `Bearer ${this.opts.apiKey}` } : undefined,
        body: form,
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 15 * 60_000),
      });
    };

    // Free tiers rate-limit audio per hour and per model: try the next model at once, and only
    // when every model is limited wait as told (capped) and go round again.
    let res: Response | undefined;
    outer: for (let round = 0; round < 8; round++) {
      let waitMs = 0;
      for (const model of models) {
        res = await send(model);
        if (res.status !== 429 && res.status !== 503) break outer;
        const retryAfter = Number(res.headers.get('retry-after'));
        const w = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 30_000;
        waitMs = waitMs ? Math.min(waitMs, w) : w;
      }
      await new Promise((r) => setTimeout(r, (this.opts.retryDelayScale ?? 1) * Math.min(waitMs, 180_000)));
    }
    if (!res!.ok) throw new Error(res!.status === 429 ? 'TRANSCRIPTION_RATE_LIMITED' : `TRANSCRIPTION_FAILED_${res!.status}`);
    const body = (await res!.json()) as {
      language?: string;
      segments?: { start: number; end: number; text: string }[];
      words?: { word: string; start: number; end: number }[];
    };
    return {
      language: body.language ?? 'unknown',
      segments: withWordTimes((body.segments ?? [])
        .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
        .map((s) => ({ start: s.start, end: s.end, text: String(s.text ?? '').trim() }))
        .filter((s) => s.text.length > 0), body.words ?? []),
    };
  }
}

/** Gives each line the time of its words, only when the words found in it are as many as the words written in it. */
export function withWordTimes(segments: TranscriptSegment[], words: { start: number; end: number }[]): TranscriptSegment[] {
  let i = 0;
  return segments.map((seg) => {
    const middle = (w: { start: number; end: number }) => (w.start + w.end) / 2;
    while (i < words.length && middle(words[i]) < seg.start) i++;
    const inside: { start: number; end: number }[] = [];
    while (i < words.length && middle(words[i]) <= seg.end) inside.push(words[i++]);
    if (!inside.length || inside.length !== seg.text.split(/\s+/).length || !inside.every((w) => Number.isFinite(w.start) && w.end >= w.start)) return seg;
    return { ...seg, times: inside.flatMap((w) => [round2(w.start), round2(w.end)]) };
  });
}
const round2 = (n: number) => Math.round(n * 100) / 100;

const CHUNK_SECONDS = 20 * 60; // ~4.8 MB per chunk at 32 kbps, well under common 25 MB limits

/** Transcribes long media in fixed chunks and stitches timestamps back together. */
export async function transcribeMedia(params: {
  transcriber: Transcriber;
  inputPath: string;
  durationSeconds: number;
  workDir: string;
  onProgress?: (fraction: number) => Promise<void> | void;
  /** Finished chunks are saved so a retried job does not transcribe (and spend quota on) them again. */
  cache?: {
    get(index: number): Promise<Transcription | null>;
    set(index: number, part: Transcription): Promise<void>;
  };
}): Promise<Transcription> {
  const segments: TranscriptSegment[] = [];
  const languages: Record<string, number> = {};
  const chunkCount = Math.max(1, Math.ceil(params.durationSeconds / CHUNK_SECONDS));

  for (let i = 0; i < chunkCount; i++) {
    const offset = i * CHUNK_SECONDS;
    let part = (await params.cache?.get(i).catch(() => null)) ?? null;
    if (!part) {
      const chunkPath = path.join(params.workDir, `audio-${i}.mp3`);
      await extractAudioMp3({
        inputPath: params.inputPath,
        outputPath: chunkPath,
        startSeconds: offset,
        durationSeconds: Math.min(CHUNK_SECONDS, params.durationSeconds - offset),
      });
      part = await params.transcriber.transcribe(chunkPath);
      await fs.rm(chunkPath, { force: true });
      await params.cache?.set(i, part).catch(() => undefined);
    }
    languages[part.language] = (languages[part.language] ?? 0) + 1;
    for (const s of part.segments) segments.push({ ...s, start: s.start + offset, end: s.end + offset, ...(s.times ? { times: s.times.map((t) => round2(t + offset)) } : {}) });
    await params.onProgress?.((i + 1) / chunkCount);
  }

  const language = Object.entries(languages).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'unknown';
  return { language, segments };
}
