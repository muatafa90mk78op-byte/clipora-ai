import { afterEach, describe, expect, it, vi } from 'vitest';
import { GroqAssistant } from '../apps/api/assistant';

const ctx = { userName: 'Sara', locale: 'ar', page: '#/', maxSourceMinutes: 300, maxUploadMb: 3072, projects: [{ title: 'p1', status: 'failed', progress: 20, errorCode: 'SOURCE_TOO_LONG', errorText: 'too long', updatedAt: '2026-01-01T00:00:00Z' }] };
const ok = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });

describe('GroqAssistant', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends project context and the screenshot, and parses the JSON reply', async () => {
    const fetchMock = vi.fn(async () => ok('<think>hmm</think>{"reply":"الفيديو طويل","report":true,"summary":"too long"}'));
    vi.stubGlobal('fetch', fetchMock);
    const a = new GroqAssistant({ model: 'vision', fallbackModel: 'text' });
    const out = await a.ask(ctx, [{ role: 'user', content: 'شو المشكلة؟' }], 'data:image/png;base64,AAAA');
    expect(out).toEqual({ reply: 'الفيديو طويل', report: true, summary: 'too long' });
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.model).toBe('vision');
    expect(body.messages[0].content).toContain('SOURCE_TOO_LONG');
    expect(body.messages[1].content[1].image_url.url).toBe('data:image/png;base64,AAAA');
  });

  it('falls back to the second model on 429 for text questions, and accepts plain-text replies', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{}', { status: 429 }))
      .mockResolvedValueOnce(ok('جواب عادي'));
    vi.stubGlobal('fetch', fetchMock);
    const out = await new GroqAssistant({ model: 'vision', fallbackModel: 'text' }).ask(ctx, [{ role: 'user', content: 'مرحبا' }]);
    expect(out).toEqual({ reply: 'جواب عادي', report: false, summary: null });
    expect(JSON.parse((fetchMock.mock.calls[1] as [string, RequestInit])[1].body as string).model).toBe('text');
  });

  it('reports rate limiting when every model is busy', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 429 })));
    await expect(new GroqAssistant({ model: 'a', fallbackModel: 'b' }).ask(ctx, [{ role: 'user', content: 'x' }])).rejects.toThrow('ASSISTANT_RATE_LIMITED');
  });
});
