import { cosine, type LlmClient } from './llm';
import { parseNote, stripCode, titleFromPath, truncate, type NoteSource } from './markdown';
import type { Source } from './prompts';

/** 日本語にも効くよう、英数字は単語、それ以外(かな・漢字)は2文字ずつ(bigram)に分ける。 */
export function tokenize(text: string): string[] {
  const t = text.toLowerCase();
  const out: string[] = [];
  for (const m of t.matchAll(/[a-z0-9_]+|[^\sa-z0-9_\p{P}\p{S}]+/gu)) {
    const w = m[0];
    if (/^[a-z0-9_]+$/.test(w)) { if (w.length > 1) out.push(w); continue; }
    if (w.length === 1) out.push(w);
    for (let i = 0; i < w.length - 1; i++) out.push(w.slice(i, i + 2));
  }
  return out;
}

export interface SearchHit { path: string; title: string; score: number; excerpt: string }

interface Doc { note: NoteSource; title: string; tokens: Map<string, number>; len: number; text: string }

export class NoteIndex {
  private docs: Doc[] = [];
  private df = new Map<string, number>();
  private avgLen = 1;

  constructor(notes: NoteSource[]) {
    for (const note of notes) {
      const p = parseNote(note);
      const text = stripCode(p.body);
      // タイトルは3回数えて重み付けする
      const toks = [...tokenize(p.title), ...tokenize(p.title), ...tokenize(p.title), ...tokenize(p.tags.join(' ')), ...tokenize(text)];
      const tf = new Map<string, number>();
      for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
      this.docs.push({ note, title: p.title, tokens: tf, len: toks.length, text: p.body });
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
    }
    this.avgLen = this.docs.reduce((s, d) => s + d.len, 0) / Math.max(1, this.docs.length);
  }

  get size(): number { return this.docs.length; }

  bodyOf(path: string): string { return this.docs.find((d) => d.note.path === path)?.text ?? ''; }

  /** BM25 によるキーワード検索。 */
  search(query: string, limit = 5): SearchHit[] {
    const qt = [...new Set(tokenize(query))];
    const N = this.docs.length;
    const k1 = 1.2, b = 0.75;
    const hits: SearchHit[] = [];
    for (const d of this.docs) {
      let score = 0;
      for (const t of qt) {
        const f = d.tokens.get(t);
        if (!f) continue;
        const idf = Math.log(1 + (N - (this.df.get(t) ?? 0) + 0.5) / ((this.df.get(t) ?? 0) + 0.5));
        score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / this.avgLen)));
      }
      if (score > 0) hits.push({ path: d.note.path, title: d.title, score, excerpt: makeExcerpt(d.text, qt) });
    }
    return hits.sort((a, c) => c.score - a.score).slice(0, limit);
  }
}

/** 検索語が最初に出てくる付近を抜き出す。 */
export function makeExcerpt(text: string, queryTokens: string[], width = 220): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  let pos = -1;
  for (const t of queryTokens) {
    const i = flat.toLowerCase().indexOf(t);
    if (i >= 0 && (pos < 0 || i < pos)) pos = i;
  }
  const start = Math.max(0, pos < 0 ? 0 : pos - 40);
  return (start > 0 ? '…' : '') + flat.slice(start, start + width) + (start + width < flat.length ? '…' : '');
}

/**
 * 質問に関連するノートを選ぶ。まずキーワードで候補を広めに取り、
 * 埋め込みが使えるなら意味の近さで並べ替えて上位だけを返す。
 */
export async function retrieve(index: NoteIndex, question: string, opts: { llm?: LlmClient; candidates?: number; top?: number } = {}): Promise<Source[]> {
  const top = opts.top ?? 4;
  const cands = index.search(question, opts.candidates ?? 10);
  let ordered = cands;
  if (opts.llm && cands.length > top) {
    try {
      const vecs = await opts.llm.embed([question, ...cands.map((c) => `${c.title}\n${c.excerpt}`)]);
      if (vecs && vecs.length === cands.length + 1) {
        const q = vecs[0]!;
        ordered = cands
          .map((c, i) => ({ c, s: cosine(q, vecs[i + 1]!) }))
          .sort((a, b) => b.s - a.s)
          .map((x) => x.c);
      }
    } catch { /* 埋め込みに失敗してもキーワード順で続ける */ }
  }
  return ordered.slice(0, top).map((h) => ({ path: h.path, title: titleFromPath(h.path), excerpt: truncate(index.bodyOf(h.path).trim(), 1500) }));
}

/** 回答の末尾に付ける、出典ノートへのリンク([[ノート名]])。 */
export function sourcesMarkdown(sources: Source[]): string {
  if (!sources.length) return '';
  return '\n\n**出典**\n' + sources.map((s, i) => `${i + 1}. [[${s.title}]]`).join('\n');
}
