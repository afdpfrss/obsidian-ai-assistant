import { parseNote, titleFromPath, type NoteSource } from './markdown';

const DAY_MS = 86400000;

export interface DailyNote { date: string; path: string; body: string }

/** "YYYY-MM-DD" を UTC の日付として扱う(タイムゾーンに左右されない)。 */
function toDate(s: string): Date { return new Date(`${s}T00:00:00Z`); }
function fmt(d: Date): string { return d.toISOString().slice(0, 10); }

/** その日を含む週(月曜はじまり)の月曜〜日曜。 */
export function weekRange(day: string): { start: string; end: string } {
  const d = toDate(day);
  const dow = (d.getUTCDay() + 6) % 7; // 月=0
  const start = new Date(d.getTime() - dow * DAY_MS);
  return { start: fmt(start), end: fmt(new Date(start.getTime() + 6 * DAY_MS)) };
}

/** 前の週(直近の完了した週)ではなく「今日から数えて直近7日間」を使う場合の範囲。 */
export function last7Days(today: string): { start: string; end: string } {
  return { start: fmt(new Date(toDate(today).getTime() - 6 * DAY_MS)), end: today };
}

/** ISO 週番号(例: 2026-W51)。 */
export function isoWeekLabel(day: string): string {
  const d = toDate(day);
  const dow = (d.getUTCDay() + 6) % 7;
  const thursday = new Date(d.getTime() + (3 - dow) * DAY_MS);
  const year = thursday.getUTCFullYear();
  const jan1 = Date.UTC(year, 0, 1);
  const week = Math.floor((thursday.getTime() - jan1) / DAY_MS / 7) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** 範囲内のデイリーノート(ファイル名が YYYY-MM-DD)を日付順に集める。 */
export function pickDailyNotes(notes: NoteSource[], range: { start: string; end: string }): DailyNote[] {
  const out: DailyNote[] = [];
  for (const n of notes) {
    const name = titleFromPath(n.path);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(name)) continue;
    if (name < range.start || name > range.end) continue;
    out.push({ date: name, path: n.path, body: parseNote(n).body.trim() });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export function weeklyNotePath(folder: string, weekLabel: string): string {
  return `${folder.replace(/\/+$/, '')}/${weekLabel} 週次ふりかえり.md`;
}

/** 週次ふりかえりノート全体(frontmatter + LLM の本文 + 元のデイリーノートへのリンク)。 */
export function buildWeeklyNote(opts: { weekLabel: string; range: { start: string; end: string }; days: DailyNote[]; llmBody: string }): string {
  const links = opts.days.map((d) => `- [[${d.date}]]`).join('\n');
  return (
    `---\ntags: [weekly-review, ai-generated]\nperiod: ${opts.range.start} 〜 ${opts.range.end}\n---\n` +
    `# ${opts.weekLabel} 週次ふりかえり\n\n` +
    `> ${opts.range.start} 〜 ${opts.range.end} のデイリーノート ${opts.days.length} 件から AI が作成した下書きです。内容を確認して使ってください。\n\n` +
    `${opts.llmBody.trim()}\n\n## 元のデイリーノート\n${links}\n`
  );
}
