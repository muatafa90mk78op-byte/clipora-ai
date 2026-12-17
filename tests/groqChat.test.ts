import { describe, it, expect, vi, afterEach } from 'vitest';
import { groqJsonChat, extractJsonObject } from '../workers/media-worker/groqChat';

const ok = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 100 } }));
const base = { model: 'openai/gpt-oss-120b', system: 's', user: 'u', temperature: 0, retryDelayScale: 0 };

describe('groqJsonChat', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('retries a json_validate_failed rejection once without strict JSON mode', async () => {
    const bodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => {
      bodies.push(JSON.parse(init.body));
      return bodies.length === 1
        ? new Response(JSON.stringify({ error: { code: 'json_validate_failed' } }), { status: 400 })
        : ok('Here it is:\n```json\n{"clips":[]}\n```');
    }));
    expect(await groqJsonChat(base)).toEqual({ clips: [] });
    expect(bodies[0].response_format).toEqual({ type: 'json_object' });
    expect(bodies[1].response_format).toBeUndefined();
  });

  it('moves to the smaller free model when the daily quota is used up', async () => {
    const models: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => {
      const { model } = JSON.parse(init.body);
      models.push(model);
      return model === 'openai/gpt-oss-120b'
        ? new Response('{"error":{"message":"Rate limit reached on tokens per day (TPD)"}}', { status: 429, headers: { 'retry-after': '3600' } })
        : ok('{"lines":["x"]}');
    }));
    expect(await groqJsonChat(base)).toEqual({ lines: ['x'] });
    expect(models).toEqual(['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
  });

  it('does not send reasoning_effort to models that reject it, and reports other errors', async () => {
    let body: any;
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => { body = JSON.parse(init.body); return new Response('bad', { status: 500 }); }));
    await expect(groqJsonChat({ ...base, model: 'allam-2-7b', reasoningEffort: 'high' })).rejects.toThrow('LLM_HTTP_500');
    expect(body.reasoning_effort).toBeUndefined();
  });

  it('reads a JSON object out of a reply with prose around it', () => {
    expect(extractJsonObject('sure: {"a":1} done')).toEqual({ a: 1 });
    expect(extractJsonObject('no json here')).toBeUndefined();
  });
});
