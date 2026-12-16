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
    vi.stubGlobal('fetch', reply('{}', 429));
    await expect(new GroqCaptionTranslator().translate(['a'], 'ar')).rejects.toThrow('LLM_RATE_LIMITED');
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
