/**
 * ローカルの Ollama(qwen2.5:3b / nomic-embed-text)で、プラグインと同じ中心処理を実際に動かし、
 * 結果を docs/generated/ に保存する。README に載せる「生成結果」の元データ。
 *   npm run demo
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createLlmClient, defaultSettings } from '../src/core/llm';
import { parseFrontmatter } from '../src/core/markdown';
import { askPrompt, suggestPrompt, summarizePrompt, weeklyPrompt } from '../src/core/prompts';
import { NoteIndex, retrieve, sourcesMarkdown } from '../src/core/search';
import { applySuggestions, collectTags, linkCandidates, parseSuggestions } from '../src/core/suggest';
import { buildWeeklyNote, isoWeekLabel, last7Days, pickDailyNotes } from '../src/core/weekly';
import { loadVault } from '../src/core/vaultfs';

const root = path.resolve(import.meta.dirname, '..');
const vaultDir = path.join(root, 'sample-vault');
const out = path.join(root, 'docs', 'generated');
mkdirSync(out, { recursive: true });

const llm = createLlmClient(defaultSettings('ollama'));
const notes = await loadVault(vaultDir);
const time = async <T>(label: string, f: () => Promise<T>): Promise<T> => {
  const t = Date.now();
  const r = await f();
  console.log(`${label}: ${((Date.now() - t) / 1000).toFixed(1)}s`);
  return r;
};

// 1. 要約
const sumNote = notes.find((n) => n.path === 'Meetings/2026-12-17 顧客ヒアリング.md')!;
const summary = (await time('summarize', () => llm.chat(summarizePrompt('2026-12-17 顧客ヒアリング', parseFrontmatter(sumNote.content).body)))).trim();
writeFileSync(path.join(out, '01-summary.md'), summary + '\n');

// 2. タグ・リンクの提案
const target = notes.find((n) => n.path === 'Meetings/2026-12-15 週次定例.md')!;
const cands = linkCandidates(target, notes);
const raw = await time('suggest', () => llm.chat(suggestPrompt('2026-12-15 週次定例', parseFrontmatter(target.content).body, { existingTags: collectTags(notes).slice(0, 30), linkCandidates: cands }), { json: true }));
const sug = parseSuggestions(raw, cands);
writeFileSync(path.join(out, '02-suggestions.json'), JSON.stringify({ candidates: cands, suggestions: sug }, null, 2) + '\n');
writeFileSync(path.join(out, '02-suggestions-applied.md'), applySuggestions(target.content, sug));

// 3. 週次ふりかえり
const range = last7Days('2026-12-21');
const days = pickDailyNotes(notes, range);
const weeklyBody = await time('weekly', () => llm.chat(weeklyPrompt(`${range.start}〜${range.end}`, days.map((d) => ({ date: d.date, body: d.body })))));
writeFileSync(path.join(out, '03-weekly.md'), buildWeeklyNote({ weekLabel: isoWeekLabel('2026-12-21'), range, days, llmBody: weeklyBody }));

// 4. 保管庫への質問
const question = '受注一覧が開かなくなった原因と、再発防止のためにやることは?';
const index = new NoteIndex(notes);
const sources = await time('retrieve(埋め込みで並べ替え)', () => retrieve(index, question, { llm }));
const answer = await time('ask', () => llm.chat(askPrompt(question, sources)));
writeFileSync(path.join(out, '04-ask.md'), `**Q. ${question}**\n\n${answer.trim()}${sourcesMarkdown(sources)}\n`);

// 5. MCP サーバー(実際に stdio で起動して SDK のクライアントから呼ぶ)
const tmp = mkdtempSync(path.join(tmpdir(), 'demo-vault-'));
cpSync(vaultDir, path.join(tmp, 'vault'), { recursive: true });
const client = new Client({ name: 'demo', version: '0.0.0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'dist/mcp-server.mjs')], env: { VAULT_PATH: path.join(tmp, 'vault'), VAULT_WRITE_FOLDER: 'AI-Inbox', PATH: process.env['PATH'] ?? '' } }));
const call = async (name: string, args: Record<string, unknown>) => {
  const r = await client.callTool({ name, arguments: args });
  return { tool: name, args, isError: Boolean(r.isError), result: (r.content as { text: string }[]).map((c) => c.text).join('') };
};
const mcp = [
  await call('search_notes', { query: '見積もり 予備', limit: 3 }),
  await call('create_note', { path: 'AI-Inbox/週次まとめ-2026-W52.md', content: '# 週次まとめ\n- 障害の再発防止策を決めた([[2026-12-18 障害ふりかえり]])\n' }),
  await call('create_note', { path: 'Knowledge/用語集.md', content: '上書きを試す' }),
];
await client.close();
rmSync(tmp, { recursive: true, force: true });
writeFileSync(path.join(out, '05-mcp.json'), JSON.stringify(mcp, null, 2) + '\n');
console.log('done');
