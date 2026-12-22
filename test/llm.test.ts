import { describe, expect, it } from 'vitest';
import { cosine, createLlmClient, defaultSettings, type HttpFn, type HttpRequest } from '../src/core/llm';

function mock(json: unknown, status = 200) {
  const calls: HttpRequest[] = [];
  const http: HttpFn = async (r) => { calls.push(r); return { status, json, text: JSON.stringify(json) }; };
  return { http, calls };
}
const msgs = [{ role: 'system' as const, content: 'S' }, { role: 'user' as const, content: 'U' }];

describe('LLM の接続先を差し替えられる', () => {
  it('Ollama: /api/chat と /api/embed', async () => {
    const m = mock({ message: { content: 'こんにちは' }, embeddings: [[1, 0]] });
    const c = createLlmClient(defaultSettings('ollama'), m.http);
    expect(await c.chat(msgs, { json: true })).toBe('こんにちは');
    expect(await c.embed(['a'])).toEqual([[1, 0]]);
    expect(m.calls[0]!.url).toBe('http://127.0.0.1:11434/api/chat');
    expect(JSON.parse(m.calls[0]!.body!).format).toBe('json');
    expect(m.calls[1]!.url).toBe('http://127.0.0.1:11434/api/embed');
  });
  it('OpenAI: Bearer 認証', async () => {
    const m = mock({ choices: [{ message: { content: 'ok' } }], data: [{ embedding: [1] }] });
    const c = createLlmClient({ ...defaultSettings('openai'), apiKey: 'sk-test' }, m.http);
    expect(await c.chat(msgs)).toBe('ok');
    expect(await c.embed(['a'])).toEqual([[1]]);
    expect(m.calls[0]!.headers['Authorization']).toBe('Bearer sk-test');
  });
  it('Claude: system を分けて送り、埋め込みは使わない', async () => {
    const m = mock({ content: [{ type: 'text', text: 'ok' }] });
    const c = createLlmClient({ ...defaultSettings('claude'), apiKey: 'k' }, m.http);
    expect(await c.chat(msgs)).toBe('ok');
    const body = JSON.parse(m.calls[0]!.body!);
    expect(body.system).toBe('S');
    expect(body.messages).toEqual([{ role: 'user', content: 'U' }]);
    expect(m.calls[0]!.headers['x-api-key']).toBe('k');
    expect(await c.embed(['a'])).toBeNull();
  });
  it('Gemini: generateContent / batchEmbedContents', async () => {
    const m = mock({ candidates: [{ content: { parts: [{ text: 'ok' }] } }], embeddings: [{ values: [2] }] });
    const c = createLlmClient({ ...defaultSettings('gemini'), apiKey: 'g' }, m.http);
    expect(await c.chat(msgs, { json: true })).toBe('ok');
    expect(await c.embed(['a'])).toEqual([[2]]);
    expect(m.calls[0]!.url).toContain(':generateContent');
    expect(JSON.parse(m.calls[0]!.body!).systemInstruction.parts[0].text).toBe('S');
  });
  it('API キーがないとき・HTTP エラーのときは分かりやすいエラー(キーは含めない)', async () => {
    expect(() => createLlmClient(defaultSettings('openai'))).toThrow('API キー');
    const m = mock({ error: 'bad' }, 401);
    const c = createLlmClient({ ...defaultSettings('openai'), apiKey: 'sk-secret' }, m.http);
    await expect(c.chat(msgs)).rejects.toThrow(/HTTP 401/);
    await expect(c.chat(msgs)).rejects.not.toThrow(/sk-secret/);
  });
  it('コサイン類似度', () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
  });
});
