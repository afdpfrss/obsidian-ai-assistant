/** LLM の接続先を差し替えられるようにするための薄い層。fetch の代わりに HttpFn を渡せる(Obsidian は requestUrl)。 */

export type ProviderId = 'ollama' | 'openai' | 'claude' | 'gemini';

export interface LlmSettings {
  provider: ProviderId;
  /** 例: http://127.0.0.1:11434(空なら既定値) */
  baseUrl: string;
  apiKey: string;
  chatModel: string;
  /** 空なら埋め込み検索を使わない(キーワード検索のみ) */
  embedModel: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface HttpRequest {
  url: string;
  method: 'POST' | 'GET';
  headers: Record<string, string>;
  body?: string;
}
export interface HttpResponse {
  status: number;
  json: unknown;
  text: string;
}
export type HttpFn = (req: HttpRequest) => Promise<HttpResponse>;

export interface LlmClient {
  chat(messages: ChatMessage[], opts?: { json?: boolean; temperature?: number }): Promise<string>;
  /** 埋め込みに対応していない接続先・モデル未設定のときは null を返す */
  embed(texts: string[]): Promise<number[][] | null>;
}

export const PROVIDER_DEFAULTS: Record<ProviderId, { label: string; baseUrl: string; chatModel: string; embedModel: string; needsKey: boolean }> = {
  ollama: { label: 'Ollama(ローカル・無料)', baseUrl: 'http://127.0.0.1:11434', chatModel: 'qwen2.5:3b', embedModel: 'nomic-embed-text', needsKey: false },
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com', chatModel: 'gpt-4o-mini', embedModel: 'text-embedding-3-small', needsKey: true },
  claude: { label: 'Claude(Anthropic)', baseUrl: 'https://api.anthropic.com', chatModel: 'claude-haiku-4-5', embedModel: '', needsKey: true },
  gemini: { label: 'Gemini(Google)', baseUrl: 'https://generativelanguage.googleapis.com', chatModel: 'gemini-2.5-flash', embedModel: 'text-embedding-004', needsKey: true },
};

export function defaultSettings(provider: ProviderId = 'ollama'): LlmSettings {
  const d = PROVIDER_DEFAULTS[provider];
  return { provider, baseUrl: d.baseUrl, apiKey: '', chatModel: d.chatModel, embedModel: d.embedModel };
}

/** Node 用の既定の HTTP 関数(fetch)。 */
export const fetchHttp: HttpFn = async (req) => {
  const res = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body });
  const text = await res.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { /* JSON でない応答 */ }
  return { status: res.status, json, text };
};

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function trimSlash(u: string): string {
  return u.replace(/\/+$/, '');
}

async function postJson(http: HttpFn, url: string, headers: Record<string, string>, payload: unknown, label: string): Promise<Json> {
  const res = await http({ url, method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(payload) });
  if (res.status < 200 || res.status >= 300) {
    // API キーが含まれないよう、応答の先頭だけをエラーに載せる
    throw new Error(`${label} の呼び出しに失敗しました(HTTP ${res.status}): ${res.text.slice(0, 200)}`);
  }
  return (res.json ?? {}) as Json;
}

export function createLlmClient(s: LlmSettings, http: HttpFn = fetchHttp): LlmClient {
  const d = PROVIDER_DEFAULTS[s.provider];
  const base = trimSlash(s.baseUrl || d.baseUrl);
  const chatModel = s.chatModel || d.chatModel;
  const embedModel = s.embedModel;
  if (d.needsKey && !s.apiKey) {
    throw new Error(`${d.label} を使うには API キーを設定してください。`);
  }

  switch (s.provider) {
    case 'ollama':
      return {
        async chat(messages, opts) {
          const j = await postJson(http, `${base}/api/chat`, {}, {
            model: chatModel, messages, stream: false,
            ...(opts?.json ? { format: 'json' } : {}),
            options: { temperature: opts?.temperature ?? 0.2 },
          }, 'Ollama');
          return String(j['message']?.content ?? '');
        },
        async embed(texts) {
          if (!embedModel) return null;
          const j = await postJson(http, `${base}/api/embed`, {}, { model: embedModel, input: texts }, 'Ollama(埋め込み)');
          return (j['embeddings'] ?? null) as number[][] | null;
        },
      };
    case 'openai':
      return {
        async chat(messages, opts) {
          const j = await postJson(http, `${base}/v1/chat/completions`, { Authorization: `Bearer ${s.apiKey}` }, {
            model: chatModel, messages, temperature: opts?.temperature ?? 0.2,
            ...(opts?.json ? { response_format: { type: 'json_object' } } : {}),
          }, 'OpenAI');
          return String(j['choices']?.[0]?.message?.content ?? '');
        },
        async embed(texts) {
          if (!embedModel) return null;
          const j = await postJson(http, `${base}/v1/embeddings`, { Authorization: `Bearer ${s.apiKey}` }, { model: embedModel, input: texts }, 'OpenAI(埋め込み)');
          return ((j['data'] ?? []) as Json[]).map((x) => x['embedding'] as number[]);
        },
      };
    case 'claude':
      return {
        async chat(messages, opts) {
          const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
          const rest = messages.filter((m) => m.role !== 'system');
          const j = await postJson(http, `${base}/v1/messages`, { 'x-api-key': s.apiKey, 'anthropic-version': '2023-06-01' }, {
            model: chatModel, max_tokens: 2048, temperature: opts?.temperature ?? 0.2,
            ...(system ? { system } : {}), messages: rest,
          }, 'Claude');
          return ((j['content'] ?? []) as Json[]).filter((b) => b['type'] === 'text').map((b) => String(b['text'])).join('');
        },
        // Claude の API には埋め込みがないため、検索はキーワード検索になる
        async embed() { return null; },
      };
    case 'gemini': {
      const key = { 'x-goog-api-key': s.apiKey };
      return {
        async chat(messages, opts) {
          const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
          const contents = messages.filter((m) => m.role !== 'system').map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }],
          }));
          const j = await postJson(http, `${base}/v1beta/models/${chatModel}:generateContent`, key, {
            contents,
            ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
            generationConfig: { temperature: opts?.temperature ?? 0.2, ...(opts?.json ? { responseMimeType: 'application/json' } : {}) },
          }, 'Gemini');
          return ((j['candidates']?.[0]?.content?.parts ?? []) as Json[]).map((p) => String(p['text'] ?? '')).join('');
        },
        async embed(texts) {
          if (!embedModel) return null;
          const j = await postJson(http, `${base}/v1beta/models/${embedModel}:batchEmbedContents`, key, {
            requests: texts.map((t) => ({ model: `models/${embedModel}`, content: { parts: [{ text: t }] } })),
          }, 'Gemini(埋め込み)');
          return ((j['embeddings'] ?? []) as Json[]).map((x) => x['values'] as number[]);
        },
      };
    }
  }
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i]! * (b[i] ?? 0); na += a[i]! ** 2; nb += (b[i] ?? 0) ** 2; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
