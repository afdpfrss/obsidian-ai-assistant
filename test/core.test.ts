import { describe, expect, it } from 'vitest';
import { loadVault } from '../src/core/vaultfs';
import { extractLinks, extractTags, parseFrontmatter, parseNote } from '../src/core/markdown';
import { askPrompt, suggestPrompt, summarizePrompt, weeklyPrompt } from '../src/core/prompts';
import { applySuggestions, addTagsToFrontmatter, collectTags, linkCandidates, parseSuggestions } from '../src/core/suggest';
import { buildWeeklyNote, isoWeekLabel, last7Days, pickDailyNotes, weekRange, weeklyNotePath } from '../src/core/weekly';
import { NoteIndex, retrieve, sourcesMarkdown, tokenize } from '../src/core/search';

const VAULT = new URL('../sample-vault', import.meta.url).pathname;

describe('markdown', () => {
  it('frontmatter・タグ・リンクを読む', () => {
    const c = '---\ntags: [a, "b"]\ndate: 2026-12-01\n---\n本文 #c と [[X|表示]] と [[Y#見出し]]\n```\n#no [[Z]]\n```\n';
    expect(parseFrontmatter(c).data).toEqual({ tags: ['a', 'b'], date: '2026-12-01' });
    expect(extractTags(c).sort()).toEqual(['a', 'b', 'c']);
    expect(extractLinks(c).sort()).toEqual(['X', 'Y']); // コードブロック内は無視
  });
  it('YAML のリスト形式のタグも読む', () => {
    expect(extractTags('---\ntags:\n  - one\n  - two\n---\nx')).toEqual(['one', 'two']);
  });
  it('サンプル保管庫を読める', async () => {
    const notes = await loadVault(VAULT);
    expect(notes.length).toBeGreaterThanOrEqual(20);
    expect(notes.length).toBeLessThanOrEqual(30);
    const dead = notes.flatMap((n) => parseNote(n).links).filter((l) => !notes.some((n) => parseNote(n).title === l));
    expect(dead).toEqual([]); // 壊れた [[リンク]] がない
  });
});

describe('プロンプト(要約・提案・週次・質問)', () => {
  it('要約: 日本語・本文を含み、長い本文は切る', () => {
    const m = summarizePrompt('T', 'あ'.repeat(10000));
    expect(m[0]!.role).toBe('system');
    expect(m[1]!.content).toContain('ノート「T」を要約');
    expect(m[1]!.content).toContain('以下省略');
  });
  it('提案: 候補以外を選ばせない指示を含む', () => {
    const m = suggestPrompt('T', 'x', { existingTags: ['a'], linkCandidates: ['N1', 'N2'] });
    expect(m[1]!.content).toContain('N1 / N2');
    expect(m[1]!.content).toContain('候補にないノート名は書かない');
  });
  it('週次: 4つの見出しと日付ごとの本文', () => {
    const m = weeklyPrompt('12/15〜12/21', [{ date: '2026-12-15', body: 'やった' }]);
    for (const h of ['今週やったこと', 'うまくいったこと', '課題・気になること', '来週やること']) expect(m[1]!.content).toContain(h);
    expect(m[1]!.content).toContain('## 2026-12-15');
  });
  it('質問: 資料に番号を付け、根拠がなければ「分かりませんでした」と答えさせる', () => {
    const m = askPrompt('Q?', [{ path: 'a.md', title: 'A', excerpt: '内容' }]);
    expect(m[1]!.content).toContain('[1] ノート「A」');
    expect(m[1]!.content).toContain('分かりませんでした');
  });
});

describe('タグ・リンクの提案', () => {
  it('候補: 本文に名前が出るノート・タグを共有するノートを優先し、リンク済み・自分自身・デイリーは除く', async () => {
    const notes = await loadVault(VAULT);
    const target = notes.find((n) => n.path === 'Knowledge/顧客対応FAQ.md')!;
    const c = linkCandidates(target, notes);
    expect(c).not.toContain('顧客対応FAQ');
    expect(c).not.toContain('見積もりの考え方'); // 既にリンク済み
    expect(c.some((x) => /^\d{4}-/.test(x) && x.length === 10)).toBe(false);
    expect(c.length).toBeGreaterThan(0);
  });
  it('LLM の返事を安全に読む(存在しないノート・壊れた JSON を捨てる)', () => {
    const raw = '説明です {"tags":["#a","a","b b"],"links":[{"note":"N1","reason":"r"},{"note":"ない","reason":"x"},"N2"]} 以上';
    expect(parseSuggestions(raw, ['N1', 'N2'])).toEqual({ tags: ['a', 'b-b'], links: [{ note: 'N1', reason: 'r' }, { note: 'N2', reason: '' }] });
    expect(parseSuggestions('壊れている{', ['N1'])).toEqual({ tags: [], links: [] });
  });
  it('承認された提案だけを書き込む(タグは frontmatter、リンクは末尾)', () => {
    const src = '---\ntags: [a]\n---\n# T\n本文\n';
    const out = applySuggestions(src, { tags: ['a', 'b'], links: [{ note: 'N1', reason: '関連' }] });
    expect(out).toContain('tags: [a, b]');
    expect(out).toContain('## 関連ノート\n- [[N1]] — 関連');
    expect(applySuggestions(src, { tags: [], links: [] })).toBe(src); // 何も承認しなければ変更なし
  });
  it('frontmatter がないノートにも、タグ行を足す / 既存のリンクは重複させない', () => {
    expect(addTagsToFrontmatter('# T\n', ['x'])).toBe('---\ntags: [x]\n---\n# T\n');
    const out = applySuggestions('# T\n[[N1]]\n', { tags: [], links: [{ note: 'N1', reason: '' }] });
    expect(out).toBe('# T\n[[N1]]\n');
  });
  it('保管庫のタグを使用回数順に集める', async () => {
    const tags = collectTags(await loadVault(VAULT));
    expect(tags[0]).toBe('daily');
  });
});

describe('週次ふりかえり', () => {
  it('週の範囲と ISO 週番号', () => {
    expect(weekRange('2026-12-16')).toEqual({ start: '2026-12-14', end: '2026-12-20' });
    expect(last7Days('2026-12-21')).toEqual({ start: '2026-12-15', end: '2026-12-21' });
    expect(isoWeekLabel('2026-12-21')).toBe('2026-W52');
    expect(isoWeekLabel('2027-01-01')).toBe('2026-W53');
  });
  it('デイリーノートを日付順に7日分だけ集める', async () => {
    const days = pickDailyNotes(await loadVault(VAULT), last7Days('2026-12-21'));
    expect(days.map((d) => d.date)).toEqual(['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21']);
    expect(days[1]!.body).toContain('索引のない列');
  });
  it('ノートの組み立て: 元のデイリーノートへのリンクつき', () => {
    const md = buildWeeklyNote({ weekLabel: '2026-W52', range: { start: '2026-12-15', end: '2026-12-21' }, days: [{ date: '2026-12-15', path: 'Daily/2026-12-15.md', body: '' }], llmBody: '## 今週やったこと\n- a' });
    expect(md).toContain('tags: [weekly-review, ai-generated]');
    expect(md).toContain('- [[2026-12-15]]');
    expect(weeklyNotePath('Weekly/', '2026-W52')).toBe('Weekly/2026-W52 週次ふりかえり.md');
  });
});

describe('検索と質問の出典', () => {
  it('日本語を2文字ずつに分けて検索できる', () => {
    expect(tokenize('受注一覧 API')).toEqual(['受注', '注一', '一覧', 'api']);
  });
  it('質問に合うノートが上位に来る', async () => {
    const index = new NoteIndex(await loadVault(VAULT));
    expect(index.search('受注一覧が開かない原因は', 3).map((h) => h.title)).toContain('障害2026-12-16 受注一覧が開かない');
    expect(index.search('見積もりの予備は何パーセント', 1)[0]!.title).toBe('見積もりの考え方');
    expect(index.search('社外のAIサービスに顧客情報を入れてよい?', 2).map((h) => h.title)).toContain('生成AI活用ガイドライン');
    expect(index.search('zzzzqqq', 3)).toEqual([]);
  });
  it('埋め込みがあれば並べ替える(失敗してもキーワード順で続ける)', async () => {
    const index = new NoteIndex(await loadVault(VAULT));
    const ok = await retrieve(index, '障害の再発防止', { top: 2, llm: { chat: async () => '', embed: async (t) => t.map((_, i) => [i === 0 ? 1 : 0, i]) } });
    expect(ok).toHaveLength(2);
    const ng = await retrieve(index, '障害の再発防止', { top: 2, llm: { chat: async () => '', embed: async () => { throw new Error('down'); } } });
    expect(ng).toHaveLength(2);
    expect(sourcesMarkdown(ng)).toMatch(/\*\*出典\*\*\n1\. \[\[.+\]\]\n2\. \[\[.+\]\]/);
  });
});
