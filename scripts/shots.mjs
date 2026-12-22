// docs/generated/ の「生成結果」を HTML に描画し、Playwright(システムの Chrome)でスクリーンショットにする。
//   npm run demo && npm run shots
// Playwright は開発用の別の場所のものを使う(このリポジトリの依存には入れない)。環境変数 PLAYWRIGHT_DIR で変更できる。
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { marked } from 'marked';

const root = path.resolve(import.meta.dirname, '..');
const gen = (f) => readFileSync(path.join(root, 'docs/generated', f), 'utf8');
const pwDir = process.env.PLAYWRIGHT_DIR ?? 'node_modules';
const { chromium } = createRequire(path.join(pwDir, 'x.js'))('playwright');

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const md = (s) =>
  marked.parse(esc(s).replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, '<span class="wl">$1</span>'), { async: false })
    .replace(/&amp;lt;/g, '&lt;');
const stripFm = (s) => s.replace(/^---\n[\s\S]*?\n---\n/, '');

const sug = JSON.parse(gen('02-suggestions.json'));
const mcp = JSON.parse(gen('05-mcp.json'));
const applied = gen('02-suggestions-applied.md');

const note = 'ローカルの Ollama(qwen2.5:3b)で実際に生成した結果です。Obsidian アプリの画面そのものではありません。';
const card = (id, cmd, title, inner) => `
<section id="${id}"><div class="cmd">コマンド: <b>${cmd}</b></div><h2>${title}</h2><div class="body">${inner}</div><div class="foot">${note}</div></section>`;

const html = `<!doctype html><html lang="ja"><meta charset="utf-8"><style>
body{margin:0;background:#1e1e1e;color:#dadada;font:15px/1.7 -apple-system,"Hiragino Sans",sans-serif;padding:24px;width:760px}
section{background:#262626;border:1px solid #3a3a3a;border-radius:10px;margin-bottom:28px;overflow:hidden}
.cmd{background:#2f2a4a;color:#cfc8ff;padding:8px 18px;font-size:13px}
h2{margin:14px 18px 0;font-size:18px;color:#fff} .body{padding:6px 18px 12px}
.body h1,.body h2{font-size:17px;margin:14px 0 4px;color:#fff;border:0} .body ul{margin:4px 0;padding-left:22px} .body p{margin:6px 0}
.wl{color:#a99bff;text-decoration:underline} .body blockquote{border-left:3px solid #6c5ce7;margin:8px 0;padding:2px 12px;color:#aaa}
.foot{border-top:1px solid #3a3a3a;color:#8a8a8a;font-size:12px;padding:8px 18px}
.chip{display:inline-block;background:#3b3566;color:#d8d2ff;border-radius:12px;padding:1px 10px;margin:2px 4px 2px 0;font-size:13px}
.row{display:flex;gap:8px;align-items:baseline;margin:4px 0} .ck{color:#7bd88f}
pre{background:#1a1a1a;border:1px solid #333;border-radius:6px;padding:10px;font:12.5px/1.5 ui-monospace,Menlo,monospace;white-space:pre-wrap;word-break:break-all;margin:6px 0;color:#d6d6d6}
.err{color:#ff8a80} .tool{color:#8fd3ff;font-weight:bold} .btn{display:inline-block;background:#6c5ce7;color:#fff;border-radius:6px;padding:3px 14px;font-size:13px;margin-top:8px}
</style><body>
${card('summary', '今のノートを要約する', '要約: 2026-12-17 顧客ヒアリング', md(gen('01-summary.md')) + '<span class="btn">ノートの先頭に挿入</span>')}
${card('suggest', 'タグと関連ノートのリンクを提案する(承認してから書き込み)', '「2026-12-15 週次定例」への提案',
  '<p>書き込むものにチェックを入れて承認します。承認するまでノートは変更されません。</p><h1>タグ</h1><p>' + sug.suggestions.tags.map((t) => `<span class="ck">☑</span> <span class="chip">#${esc(t)}</span>`).join(' ') + '</p><h1>関連ノートへのリンク</h1>' +
  sug.suggestions.links.map((l) => `<div class="row"><span class="ck">☑</span> <span class="wl">[[${esc(l.note)}]]</span> <span style="color:#999">${esc(l.reason)}</span></div>`).join('') +
  '<span class="btn">承認して書き込む</span><h1>書き込み後の末尾</h1><pre>' + esc(applied.split('\n').slice(-6).join('\n')) + '</pre>')}
${card('weekly', '週次ふりかえりノートを作る(デイリーノート7日分)', 'Weekly/2026-W52 週次ふりかえり.md(作成されたノート)', md(stripFm(gen('03-weekly.md'))))}
${card('ask', '保管庫に質問する(出典ノートつき)', '保管庫への質問', md(gen('04-ask.md')))}
${card('mcp', 'MCP サーバー(Claude Desktop / Claude Code から)', 'MCP の呼び出し結果(stdio・SDK のクライアントで実行)',
  mcp.map((m) => `<div class="tool">${m.tool}</div><pre>入力: ${esc(JSON.stringify(m.args))}</pre><pre class="${m.isError ? 'err' : ''}">${m.isError ? '[エラー] ' : ''}${esc(m.result)}</pre>`).join(''))}
</body></html>`;

const server = http.createServer((_, res) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); });
await new Promise((r) => server.listen(4318, '127.0.0.1', r));
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 820, height: 900 }, deviceScaleFactor: 2 });
await page.goto('http://127.0.0.1:4318/');
mkdirSync(path.join(root, 'docs/images'), { recursive: true });
const names = { summary: '01-summary', suggest: '02-suggest', weekly: '03-weekly', ask: '04-ask', mcp: '05-mcp' };
for (const [id, name] of Object.entries(names)) {
  await page.locator('#' + id).screenshot({ path: path.join(root, 'docs/images', name + '.png') });
}
await browser.close();
server.close();
console.log('screenshots saved');
