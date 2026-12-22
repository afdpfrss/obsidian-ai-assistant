import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SRC_VAULT = new URL('../sample-vault', import.meta.url).pathname;
const SERVER = new URL('../dist/mcp-server.mjs', import.meta.url).pathname;

let tmp: string;
let vault: string;
let client: Client;

async function call(name: string, args: Record<string, unknown>) {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as { type: string; text: string }[]).map((c) => c.text).join('');
  return { text, isError: Boolean(r.isError) };
}

beforeAll(async () => {
  tmp = mkdtempSync(path.join(tmpdir(), 'vault-'));
  vault = path.join(tmp, 'vault');
  cpSync(SRC_VAULT, vault, { recursive: true });
  const transport = new StdioClientTransport({ command: process.execPath, args: [SERVER], env: { VAULT_PATH: vault, VAULT_WRITE_FOLDER: 'AI-Inbox', PATH: process.env['PATH'] ?? '' } });
  client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(transport);
});
afterAll(async () => {
  await client.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe('MCP サーバー(stdio、SDK のクライアントで呼ぶ)', () => {
  it('ツールが5つ公開されている', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['create_note', 'get_backlinks', 'list_notes', 'read_note', 'search_notes']);
  });
  it('search_notes: 日本語で検索できる', async () => {
    const r = await call('search_notes', { query: '受注一覧が開かない原因', limit: 3 });
    expect(r.text).toContain('Reports/障害2026-12-16 受注一覧が開かない.md');
    expect((await call('search_notes', { query: 'zzzzqqq' })).text).toContain('該当するノートはありません');
  });
  it('read_note / list_notes / get_backlinks', async () => {
    expect((await call('read_note', { path: 'Knowledge/見積もりの考え方.md' })).text).toContain('予備を30%');
    expect((await call('list_notes', { folder: 'Meetings' })).text.split('\n')).toHaveLength(4);
    expect((await call('list_notes', { tag: '生成AI' })).text).toContain('Knowledge/生成AI活用ガイドライン.md');
    expect((await call('get_backlinks', { note: 'Knowledge/見積もりの考え方.md' })).text).toContain('Projects/在庫アラート.md');
  });
  it('create_note: 指定フォルダの中だけに作れ、上書きはしない', async () => {
    const ok = await call('create_note', { path: 'AI-Inbox/まとめ.md', content: '# まとめ\n[[見積もりの考え方]]' });
    expect(ok.isError).toBe(false);
    expect(readFileSync(path.join(vault, 'AI-Inbox/まとめ.md'), 'utf8')).toContain('# まとめ');
    const dup = await call('create_note', { path: 'AI-Inbox/まとめ.md', content: 'x' });
    expect(dup.isError).toBe(true);
    expect(readFileSync(path.join(vault, 'AI-Inbox/まとめ.md'), 'utf8')).toContain('# まとめ');
  });
  it('create_note: 許可フォルダの外・保管庫の外・隠しフォルダ・リンク経由は拒否する', async () => {
    for (const p of ['Knowledge/用語集.md', '../evil.md', 'AI-Inbox/../Knowledge/x.md', '/etc/evil.md', '.obsidian/x.md', 'AI-Inbox/.hidden/x.md']) {
      const r = await call('create_note', { path: p, content: 'x' });
      expect(r.isError, p).toBe(true);
    }
    expect(existsSync(path.join(tmp, 'evil.md'))).toBe(false);
    expect(readFileSync(path.join(vault, 'Knowledge/用語集.md'), 'utf8')).toContain('用語集');
    // AI-Inbox の中に外へのシンボリックリンクがあっても出られない
    symlinkSync(tmp, path.join(vault, 'AI-Inbox/link'));
    const viaLink = await call('create_note', { path: 'AI-Inbox/link/escaped.md', content: 'x' });
    expect(viaLink.isError).toBe(true);
    expect(existsSync(path.join(tmp, 'escaped.md'))).toBe(false);
  });
  it('read_note: 保管庫の外は読めない', async () => {
    writeFileSync(path.join(tmp, 'secret.md'), 'SECRET');
    const r = await call('read_note', { path: '../secret.md' });
    expect(r.isError).toBe(true);
    expect(r.text).not.toContain('SECRET');
    symlinkSync(path.join(tmp, 'secret.md'), path.join(vault, 'Knowledge/leak.md'));
    const viaLink = await call('read_note', { path: 'Knowledge/leak.md' });
    expect(viaLink.isError).toBe(true);
    expect(viaLink.text).not.toContain('SECRET');
  });
});
