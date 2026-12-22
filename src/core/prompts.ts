import type { ChatMessage } from './llm';
import { truncate } from './markdown';

const SYSTEM_JA = 'あなたは Obsidian の保管庫を整理する丁寧なアシスタントです。必ず日本語で、ノートに書かれていることだけを根拠に答え、書かれていないことは推測で補いません。';

const MAX_NOTE_CHARS = 6000;

export function summarizePrompt(title: string, body: string): ChatMessage[] {
  return [
    { role: 'system', content: SYSTEM_JA },
    {
      role: 'user',
      content:
        `次のノート「${title}」を要約してください。\n` +
        '出力の形式:\n- 1行の要点\n- 箇条書きで重要事項(最大5つ)\n- 決まったことや期限があれば「決定事項」として書く(なければ省略)\n\n' +
        `--- ノート本文 ---\n${truncate(body, MAX_NOTE_CHARS)}`,
    },
  ];
}

export interface SuggestCandidates {
  /** 既に保管庫にあるタグ */
  existingTags: string[];
  /** リンク候補のノート名(機械的に絞ったもの) */
  linkCandidates: string[];
}

export function suggestPrompt(title: string, body: string, c: SuggestCandidates): ChatMessage[] {
  return [
    { role: 'system', content: SYSTEM_JA + ' 出力は JSON だけです。' },
    {
      role: 'user',
      content:
        `ノート「${title}」に付けるタグと、リンクすべき関連ノートを提案してください。\n` +
        `- タグは、既存タグ(${c.existingTags.join(', ') || 'なし'})から選ぶのを優先し、必要なら新しいタグを最大1つまで。最大4つ。\n` +
        `- 関連ノートは、次の候補の中からだけ選ぶ(候補にないノート名は書かない): ${c.linkCandidates.join(' / ') || 'なし'}\n` +
        '- 関連ノートごとに、なぜ関連するかを15字程度で。\n\n' +
        '出力: {"tags": ["タグ"], "links": [{"note": "ノート名", "reason": "理由"}]}\n\n' +
        `--- ノート本文 ---\n${truncate(body, MAX_NOTE_CHARS)}`,
    },
  ];
}

export function weeklyPrompt(weekLabel: string, days: { date: string; body: string }[]): ChatMessage[] {
  const joined = days.map((d) => `## ${d.date}\n${truncate(d.body, 1500)}`).join('\n\n');
  return [
    { role: 'system', content: SYSTEM_JA },
    {
      role: 'user',
      content:
        `次は ${weekLabel} のデイリーノートです。週次ふりかえりを書いてください。\n` +
        '見出しは次の4つだけ(Markdown の ## で):\n## 今週やったこと\n## うまくいったこと\n## 課題・気になること\n## 来週やること\n' +
        '各見出しの下は箇条書き。日付が分かるものは(12/15)のように添える。デイリーノートに書かれていないことは書かない。\n\n' +
        joined,
    },
  ];
}

export interface Source {
  path: string;
  title: string;
  excerpt: string;
}

export function askPrompt(question: string, sources: Source[]): ChatMessage[] {
  const ctx = sources.map((s, i) => `[${i + 1}] ノート「${s.title}」\n${s.excerpt}`).join('\n\n');
  return [
    { role: 'system', content: SYSTEM_JA },
    {
      role: 'user',
      content:
        `次の資料だけを根拠に質問に答えてください。資料に答えがなければ「保管庫のノートからは分かりませんでした」と答えます。\n` +
        '答えの中で根拠にした資料は、文末に [1] のように番号で示します。\n\n' +
        `--- 資料 ---\n${ctx || '(該当なし)'}\n\n--- 質問 ---\n${question}`,
    },
  ];
}
