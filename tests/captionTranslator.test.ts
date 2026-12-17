import { afterEach, describe, expect, it, vi } from 'vitest';
import { GroqCaptionTranslator } from '../workers/media-worker/captionTranslator';
import { spokenLanguageCode } from '../workers/media-worker/processors';

const reply = (content: string, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status }));

afterEach(() => vi.unstubAllGlobals());

describe('caption translation', () => {
  it('returns one line per input line', async () => {
    const fetchMock = reply(JSON.stringify({ lines: ['Hello', 'World'] }));
    vi.stubGlobal('fetch', fetchMock);
    const out = await new GroqCaptionTranslator({ apiKey: 'k' }).translate(['مرحبا', 'عالم'], 'en');
    expect(out).toEqual(['Hello', 'World']);
    const body = JSON.parse((fetchMock.mock.calls[0] as any)[1].body);
    expect(body.messages[0].content).toContain('English');
  });

  it('rejects a reply with a different number of lines', async () => {
    vi.stubGlobal('fetch', reply(JSON.stringify({ lines: ['only one'] })));
    await expect(new GroqCaptionTranslator().translate(['a', 'b'], 'en')).rejects.toThrow('CAPTION_TRANSLATION_MISMATCH');
  });

  it('rejects unsupported languages and maps rate limits', async () => {
    await expect(new GroqCaptionTranslator().translate(['a'], 'xx')).rejects.toThrow('UNSUPPORTED_CAPTION_LANGUAGE');
    const limited = vi.fn(async () => new Response('{}', { status: 429 }));
    vi.stubGlobal('fetch', limited);
    await expect(new GroqCaptionTranslator({ retryDelayScale: 0 }).translate(['a'], 'ar')).rejects.toThrow('LLM_RATE_LIMITED');
    expect(limited.mock.calls.length).toBeGreaterThan(1); // waited and retried before giving up
  });

  it('normalises Whisper language names', () => {
    expect(spokenLanguageCode('Arabic')).toBe('ar');
    expect(spokenLanguageCode('en')).toBe('en');
    expect(spokenLanguageCode('klingon')).toBeUndefined();
    expect(spokenLanguageCode(undefined)).toBeUndefined();
  });
});

describe('transcriber rate limits', () => {
  it('waits and retries on 429, then succeeds', async () => {
    const { HttpWhisperTranscriber } = await import('../workers/media-worker/transcriber');
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'tr-')), 'a.mp3');
    await fs.writeFile(file, 'x');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'retry-after': '2' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ language: 'arabic', segments: [{ start: 0, end: 1, text: 'مرحبا' }] })));
    vi.stubGlobal('fetch', fetchMock);
    const out = await new HttpWhisperTranscriber({ baseUrl: 'https://x', model: 'm', retryDelayScale: 0 }).transcribe(file);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(out.segments[0].text).toBe('مرحبا');
  });
});

describe('transcription resilience', () => {
  it('switches to the fallback model when the main one is rate-limited', async () => {
    const { HttpWhisperTranscriber } = await import('../workers/media-worker/transcriber');
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'tr-')), 'a.mp3');
    await fs.writeFile(file, 'x');
    const models: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
      const model = init.body.get('model');
      models.push(model);
      return model === 'main'
        ? new Response('{}', { status: 429 })
        : new Response(JSON.stringify({ language: 'en', segments: [{ start: 0, end: 1, text: 'hi' }] }));
    }));
    const out = await new HttpWhisperTranscriber({ baseUrl: 'https://x', model: 'main', fallbackModels: ['turbo'], retryDelayScale: 0 }).transcribe(file);
    expect(models).toEqual(['main', 'turbo']);
    expect(out.segments[0].text).toBe('hi');
  });

  it('reuses cached chunks instead of transcribing them again', async () => {
    const { transcribeMedia } = await import('../workers/media-worker/transcriber');
    const calls: number[] = [];
    const saved = new Map<number, any>([[0, { language: 'ar', segments: [{ start: 1, end: 2, text: 'cached' }] }]]);
    const out = await transcribeMedia({
      transcriber: { transcribe: async () => { calls.push(1); return { language: 'ar', segments: [{ start: 0, end: 1, text: 'fresh' }] }; } },
      inputPath: '/nonexistent',
      durationSeconds: 60, // a single chunk, served from the cache: ffmpeg never runs
      workDir: '/tmp',
      cache: { get: async (i) => saved.get(i) ?? null, set: async (i, p) => { saved.set(i, p); } },
    });
    expect(calls).toHaveLength(0);
    expect(out.segments[0].text).toBe('cached');
  });
});
