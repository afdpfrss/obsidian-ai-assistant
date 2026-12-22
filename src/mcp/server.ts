#!/usr/bin/env node
/**
 * Obsidian 保管庫の MCP サーバー(stdio)。Claude Desktop / Claude Code から使う。
 * 環境変数: VAULT_PATH(必須)、VAULT_WRITE_FOLDER(既定 "AI-Inbox")
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { extractTags, parseNote, titleFromPath } from '../core/markdown';
import { NoteIndex } from '../core/search';
import { createNoteSafely, loadVault, readNoteSafely } from '../core/vaultfs';

const vaultPath = process.env['VAULT_PATH'];
if (!vaultPath) {
  console.error('VAULT_PATH(保管庫のフォルダ)を環境変数で指定してください。');
  process.exit(1);
}
const writeFolder = process.env['VAULT_WRITE_FOLDER'] ?? 'AI-Inbox';

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
const fail = (t: string) => ({ content: [{ type: 'text' as const, text: t }], isError: true });

const server = new McpServer({ name: 'obsidian-vault', version: '0.1.0' });

// ノートは毎回読み直す(Obsidian で編集した内容がすぐ反映される。個人の保管庫の規模なら十分速い)
async function notes() { return loadVault(vaultPath!); }

server.registerTool(
  'search_notes',
  { description: '保管庫のノートをキーワードで検索する(日本語可)。タイトル・タグ・本文を対象に、関連度の高い順に返す。', inputSchema: { query: z.string().min(1), limit: z.number().int().min(1).max(20).default(5) } },
  async ({ query, limit }) => {
    const hits = new NoteIndex(await notes()).search(query, limit);
    if (!hits.length) return text('該当するノートはありませんでした。');
    return text(hits.map((h, i) => `${i + 1}. ${h.path}(スコア ${h.score.toFixed(2)})\n   ${h.excerpt}`).join('\n'));
  },
);

server.registerTool(
  'read_note',
  { description: 'ノートを1件読む。path は search_notes / list_notes で得た相対パス。', inputSchema: { path: z.string().min(1) } },
  async ({ path: rel }) => {
    try {
      return text(await readNoteSafely(vaultPath!, rel));
    } catch (e) {
      return fail(`読めませんでした: ${(e as Error).message}`);
    }
  },
);

server.registerTool(
  'list_notes',
  { description: 'ノートの一覧(パスとタグ)。folder を指定するとそのフォルダ内だけ。', inputSchema: { folder: z.string().optional(), tag: z.string().optional() } },
  async ({ folder, tag }) => {
    let list = await notes();
    if (folder) list = list.filter((n) => n.path.startsWith(folder.replace(/\/+$/, '') + '/'));
    if (tag) list = list.filter((n) => extractTags(n.content).includes(tag.replace(/^#/, '')));
    return text(list.length ? list.map((n) => `${n.path}  [${extractTags(n.content).join(', ')}]`).join('\n') : 'ノートはありません。');
  },
);

server.registerTool(
  'get_backlinks',
  { description: '指定したノートへ [[リンク]] しているノートの一覧(バックリンク)。', inputSchema: { note: z.string().min(1) } },
  async ({ note }) => {
    const name = titleFromPath(note);
    const from = (await notes()).filter((n) => n.path !== note && parseNote(n).links.includes(name));
    return text(from.length ? from.map((n) => n.path).join('\n') : 'バックリンクはありません。');
  },
);

server.registerTool(
  'create_note',
  {
    description: `新しいノートを作る。書き込めるのは保管庫の「${writeFolder}/」フォルダの中だけで、既存ノートの上書き・編集はできない。path は「${writeFolder}/○○.md」の形で指定する。`,
    inputSchema: { path: z.string().min(1), content: z.string().min(1) },
  },
  async ({ path: rel, content }) => {
    try {
      const created = await createNoteSafely(vaultPath!, writeFolder, rel, content);
      return text(`作成しました: ${created}`);
    } catch (e) {
      return fail(`作成できませんでした: ${(e as Error).message}`);
    }
  },
);

await server.connect(new StdioServerTransport());
