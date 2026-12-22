import { requestUrl } from 'obsidian';
import type { HttpFn } from '../core/llm';

/** Obsidian の requestUrl を使う(ブラウザの CORS 制限を受けず、モバイルでも動く)。 */
export const obsidianHttp: HttpFn = async (req) => {
  const res = await requestUrl({ url: req.url, method: req.method, headers: req.headers, body: req.body, throw: false });
  let json: unknown = null;
  try { json = res.json; } catch { /* JSON でない応答 */ }
  return { status: res.status, json, text: res.text };
};
