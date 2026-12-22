/** Obsidian API に依存しない、Markdown ノートの解析。 */

export interface NoteSource {
  /** 保管庫のルートからの相対パス(例: "Knowledge/デプロイ手順.md") */
  path: string;
  content: string;
}

export interface ParsedNote {
  path: string;
  title: string;
  tags: string[];
  links: string[];
  body: string;
  frontmatter: Record<string, string | string[]>;
}

const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

export function titleFromPath(path: string): string {
  const base = path.split('/').pop() ?? path;
  return base.replace(/\.md$/i, '');
}

/** 簡易 YAML(key: value / key: [a, b] / "- item" の並び)だけを読む。 */
export function parseFrontmatter(content: string): { data: Record<string, string | string[]>; body: string } {
  const m = FM_RE.exec(content);
  if (!m) return { data: {}, body: content };
  const data: Record<string, string | string[]> = {};
  let currentKey: string | null = null;
  for (const line of (m[1] ?? '').split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && currentKey) {
      const cur = data[currentKey];
      const arr = Array.isArray(cur) ? cur : [];
      arr.push(unquote(item[1] ?? ''));
      data[currentKey] = arr;
      continue;
    }
    const kv = /^([^:#\s][^:]*):\s*(.*)$/.exec(line);
    if (!kv) continue;
    currentKey = (kv[1] ?? '').trim();
    const v = (kv[2] ?? '').trim();
    if (v.startsWith('[') && v.endsWith(']')) {
      data[currentKey] = v.slice(1, -1).split(',').map((s) => unquote(s.trim())).filter(Boolean);
    } else if (v === '') {
      data[currentKey] = [];
    } else {
      data[currentKey] = unquote(v);
    }
  }
  return { data, body: content.slice(m[0].length) };
}

function unquote(s: string): string {
  return s.replace(/^["']|["']$/g, '');
}

/** コードブロックを除いた本文。 */
export function stripCode(text: string): string {
  return text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
}

export function extractTags(content: string): string[] {
  const { data, body } = parseFrontmatter(content);
  const set = new Set<string>();
  const fmTags = data['tags'];
  for (const t of Array.isArray(fmTags) ? fmTags : typeof fmTags === 'string' ? fmTags.split(/[,\s]+/) : []) {
    if (t) set.add(t.replace(/^#/, ''));
  }
  const text = stripCode(body);
  const re = /(?:^|[\s(])#([\p{L}\p{N}_\-/]+)/gu;
  for (const m of text.matchAll(re)) {
    const tag = m[1] ?? '';
    if (/^\d+$/.test(tag)) continue;
    set.add(tag);
  }
  return [...set];
}

/** [[リンク先]] / [[リンク先|表示名]] / [[リンク先#見出し]] からリンク先名を取り出す。 */
export function extractLinks(content: string): string[] {
  const set = new Set<string>();
  for (const m of stripCode(content).matchAll(/\[\[([^\]\n]+?)\]\]/g)) {
    const target = (m[1] ?? '').split('|')[0]!.split('#')[0]!.trim();
    if (target) set.add(target.split('/').pop()!);
  }
  return [...set];
}

export function parseNote(src: NoteSource): ParsedNote {
  const { data, body } = parseFrontmatter(src.content);
  return {
    path: src.path,
    title: titleFromPath(src.path),
    tags: extractTags(src.content),
    links: extractLinks(body),
    body,
    frontmatter: data,
  };
}

/** 長い本文を LLM に渡せる長さに切る。 */
export function truncate(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max) + '\n…(以下省略)';
}
