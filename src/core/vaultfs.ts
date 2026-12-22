/** Node 用: フォルダから .md を読む / 指定フォルダだけに安全に書く(Obsidian API には依存しない)。 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { NoteSource } from './markdown';

const SKIP_DIRS = new Set(['.obsidian', '.git', '.trash', 'node_modules']);

export async function loadVault(root: string): Promise<NoteSource[]> {
  const out: NoteSource[] = [];
  async function walk(dir: string): Promise<void> {
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) {
        out.push({ path: path.relative(root, full).split(path.sep).join('/'), content: await fs.readFile(full, 'utf8') });
      }
    }
  }
  await walk(root);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** 保管庫の外・隠しフォルダへ出るパスを拒否して、保管庫内の絶対パスを返す。 */
export function resolveInVault(root: string, rel: string): string {
  if (!rel || path.isAbsolute(rel) || rel.includes('\0')) throw new Error('保管庫内の相対パスを指定してください。');
  const full = path.resolve(root, rel);
  const r = path.resolve(root);
  if (full !== r && !full.startsWith(r + path.sep)) throw new Error('保管庫の外は指定できません。');
  if (rel.split(/[\\/]/).some((seg) => seg.startsWith('.'))) throw new Error('隠しフォルダ・隠しファイルは指定できません。');
  return full;
}

/** 書き込み許可フォルダの中だけに新規ノートを作る。既存ノートは上書きしない。 */
export async function createNoteSafely(root: string, writeFolder: string, rel: string, content: string): Promise<string> {
  let p = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!p.toLowerCase().endsWith('.md')) p += '.md';
  const folder = writeFolder.replace(/^\/+|\/+$/g, '');
  if (!folder) throw new Error('書き込み先フォルダが設定されていません。');
  if (!p.startsWith(folder + '/')) throw new Error(`書き込みは「${folder}/」の中だけ許可されています。`);
  const full = resolveInVault(root, p);
  // realpath で、シンボリックリンク経由の脱出も防ぐ
  await fs.mkdir(path.dirname(full), { recursive: true });
  const realDir = await fs.realpath(path.dirname(full));
  const realAllowed = await fs.realpath(path.resolve(root, folder));
  if (realDir !== realAllowed && !realDir.startsWith(realAllowed + path.sep)) throw new Error('書き込み許可フォルダの外です。');
  try {
    await fs.writeFile(full, content, { encoding: 'utf8', flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('同じ名前のノートが既にあります(上書きはしません)。');
    throw e;
  }
  return p;
}

/** 保管庫の中のノートを読む(シンボリックリンクで保管庫の外を読むことも防ぐ)。 */
export async function readNoteSafely(root: string, rel: string): Promise<string> {
  const full = resolveInVault(root, rel.toLowerCase().endsWith('.md') ? rel : rel + '.md');
  const real = await fs.realpath(full);
  const realRoot = await fs.realpath(path.resolve(root));
  if (!real.startsWith(realRoot + path.sep)) throw new Error('保管庫の外は指定できません。');
  return fs.readFile(real, 'utf8');
}
