import { extractLinks, extractTags, parseNote, titleFromPath, type NoteSource } from './markdown';

export interface LinkSuggestion { note: string; reason: string }
export interface Suggestions { tags: string[]; links: LinkSuggestion[] }

/** 保管庫にあるタグを使用回数順で返す。 */
export function collectTags(notes: NoteSource[]): string[] {
  const count = new Map<string, number>();
  for (const n of notes) for (const t of extractTags(n.content)) count.set(t, (count.get(t) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
}

/**
 * 機械的にリンク候補を絞る(LLM に全ノートを渡さないため)。
 * - 本文に他ノートの名前がそのまま出てくる
 * - タグを共有している
 * 既にリンク済みのもの・自分自身・デイリーノートは除く。
 */
export function linkCandidates(target: NoteSource, all: NoteSource[], limit = 8): string[] {
  const me = parseNote(target);
  const already = new Set(extractLinks(target.content));
  const myTags = new Set(me.tags);
  const scored: { title: string; score: number }[] = [];
  for (const n of all) {
    if (n.path === target.path) continue;
    if (/^\d{4}-\d{2}-\d{2}$/.test(titleFromPath(n.path))) continue;
    const title = titleFromPath(n.path);
    if (already.has(title)) continue;
    let score = 0;
    if (title.length >= 2 && me.body.includes(title)) score += 3;
    for (const t of extractTags(n.content)) if (myTags.has(t)) score += 1;
    if (score > 0) scored.push({ title, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, limit).map((s) => s.title);
}

/** LLM の返事(JSON)から提案を取り出す。壊れていても、候補にあるものだけを安全に返す。 */
export function parseSuggestions(raw: string, allowedNotes: string[], maxTags = 4): Suggestions {
  const m = /\{[\s\S]*\}/.exec(raw);
  let obj: any = {}; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (m) { try { obj = JSON.parse(m[0]); } catch { obj = {}; } }
  const tags = (Array.isArray(obj.tags) ? obj.tags : [])
    .map((t: unknown) => String(t).trim().replace(/^#/, '').replace(/\s+/g, '-'))
    .filter((t: string) => t.length > 0 && t.length <= 30);
  const seenT = new Set<string>();
  const uniqTags: string[] = [];
  for (const t of tags) if (!seenT.has(t)) { seenT.add(t); uniqTags.push(t); }

  const allowed = new Set(allowedNotes);
  const links: LinkSuggestion[] = [];
  for (const l of Array.isArray(obj.links) ? obj.links : []) {
    const note = String(typeof l === 'string' ? l : l?.note ?? '').replace(/^\[\[|\]\]$/g, '').trim();
    if (!allowed.has(note) || links.some((x) => x.note === note)) continue; // 存在しないノートへのリンクは捨てる
    links.push({ note, reason: String(typeof l === 'object' ? l?.reason ?? '' : '').trim() });
  }
  return { tags: uniqTags.slice(0, maxTags), links };
}

/** 承認された提案を適用した後のノート本文を返す(タグは frontmatter、リンクは末尾の「関連ノート」)。 */
export function applySuggestions(content: string, approved: Suggestions): string {
  let out = content;
  if (approved.tags.length) out = addTagsToFrontmatter(out, approved.tags);
  const fresh = approved.links.filter((l) => !extractLinks(out).includes(l.note));
  if (fresh.length) {
    const lines = fresh.map((l) => `- [[${l.note}]]${l.reason ? ` — ${l.reason}` : ''}`);
    const hasSection = /^## 関連ノート\s*$/m.test(out);
    out = out.replace(/\s*$/, '\n') + (hasSection ? '' : '\n## 関連ノート\n') + lines.join('\n') + '\n';
  }
  return out;
}

export function addTagsToFrontmatter(content: string, tags: string[]): string {
  const existing = new Set(extractTags(content));
  const add = tags.filter((t) => !existing.has(t));
  if (!add.length) return content;
  const m = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(content);
  if (!m) return `---\ntags: [${add.join(', ')}]\n---\n${content}`;
  const fm = m[1] ?? '';
  let newFm: string;
  const inline = /^tags:\s*\[(.*)\]\s*$/m.exec(fm);
  if (inline) {
    const cur = (inline[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    newFm = fm.replace(inline[0], `tags: [${[...cur, ...add].join(', ')}]`);
  } else if (/^tags:\s*$/m.test(fm)) {
    newFm = fm.replace(/^tags:\s*$/m, `tags:\n${add.map((t) => `  - ${t}`).join('\n')}`);
  } else {
    newFm = fm + `\ntags: [${add.join(', ')}]`;
  }
  return content.replace(m[0], `---\n${newFm}\n---${m[2] ?? '\n'}`);
}
