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
    private readonly opts: { baseUrl: string; apiKey?: string; model: string; timeoutMs?: number; retryDelayScale?: number }
  ) {}

  async transcribe(audioPath: string): Promise<Transcription> {
    const bytes = await fs.readFile(audioPath);
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'audio/mpeg' }), path.basename(audioPath));
    form.append('model', this.opts.model);
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'segment');

    // Free tiers rate-limit audio per hour: on 429, wait as told (capped) and try again.
    let res: Response | undefined;
    for (let attempt = 0; attempt < 8; attempt++) {
      res = await fetch(`${this.opts.baseUrl.replace(/\/$/, '')}/audio/transcriptions`, {
        method: 'POST',
        headers: this.opts.apiKey ? { Authorization: `Bearer ${this.opts.apiKey}` } : undefined,
        body: form,
        signal: AbortSignal.timeout(this.opts.timeoutMs ?? 15 * 60_000),
      });
      if (res.status !== 429 && res.status !== 503) break;
      const retryAfter = Number(res.headers.get('retry-after'));
      const waitMs = Math.min(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 30_000, 180_000);
      await new Promise((r) => setTimeout(r, (this.opts.retryDelayScale ?? 1) * waitMs));
    }
    if (!res!.ok) throw new Error(res!.status === 429 ? 'TRANSCRIPTION_RATE_LIMITED' : `TRANSCRIPTION_FAILED_${res!.status}`);
    const body = (await res!.json()) as {
      language?: string;
      segments?: { start: number; end: number; text: string }[];
    };
    return {
      language: body.language ?? 'unknown',
      segments: (body.segments ?? [])
        .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
        .map((s) => ({ start: s.start, end: s.end, text: String(s.text ?? '').trim() }))
        .filter((s) => s.text.length > 0),
    };
  }
}

const CHUNK_SECONDS = 20 * 60; // ~4.8 MB per chunk at 32 kbps, well under common 25 MB limits

/** Transcribes long media in fixed chunks and stitches timestamps back together. */
export async function transcribeMedia(params: {
  transcriber: Transcriber;
  inputPath: string;
  durationSeconds: number;
  workDir: string;
  onProgress?: (fraction: number) => Promise<void> | void;
}): Promise<Transcription> {
  const segments: TranscriptSegment[] = [];
  const languages: Record<string, number> = {};
  const chunkCount = Math.max(1, Math.ceil(params.durationSeconds / CHUNK_SECONDS));

  for (let i = 0; i < chunkCount; i++) {
    const offset = i * CHUNK_SECONDS;
    const chunkPath = path.join(params.workDir, `audio-${i}.mp3`);
    await extractAudioMp3({
      inputPath: params.inputPath,
      outputPath: chunkPath,
      startSeconds: offset,
      durationSeconds: Math.min(CHUNK_SECONDS, params.durationSeconds - offset),
    });
    const part = await params.transcriber.transcribe(chunkPath);
    await fs.rm(chunkPath, { force: true });
    languages[part.language] = (languages[part.language] ?? 0) + 1;
    for (const s of part.segments) segments.push({ ...s, start: s.start + offset, end: s.end + offset });
    await params.onProgress?.((i + 1) / chunkCount);
  }

  const language = Object.entries(languages).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'unknown';
  return { language, segments };
}
