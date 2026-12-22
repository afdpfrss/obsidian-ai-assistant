import { Notice, Plugin, TFile, normalizePath } from 'obsidian';
import { createLlmClient, type LlmClient } from '../core/llm';
import { parseFrontmatter, type NoteSource } from '../core/markdown';
import { askPrompt, suggestPrompt, summarizePrompt, weeklyPrompt } from '../core/prompts';
import { NoteIndex, retrieve, sourcesMarkdown } from '../core/search';
import { applySuggestions, collectTags, linkCandidates, parseSuggestions } from '../core/suggest';
import { buildWeeklyNote, isoWeekLabel, last7Days, pickDailyNotes, weeklyNotePath } from '../core/weekly';
import { obsidianHttp } from './http';
import { MarkdownResultModal, PromptModal, SuggestionsModal } from './modals';
import { AssistantSettingTab, DEFAULT_SETTINGS, type PluginSettings } from './settings';

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default class AiKnowledgeAssistant extends Plugin {
  config!: PluginSettings;

  async onload() {
    await this.loadSettings();
    this.addSettingTab(new AssistantSettingTab(this.app, this));

    this.addCommand({
      id: 'summarize-note',
      name: '今のノートを要約する',
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile();
        if (!f || f.extension !== 'md') return false;
        if (!checking) void this.run(() => this.summarize(f));
        return true;
      },
    });
    this.addCommand({
      id: 'suggest-tags-links',
      name: 'タグと関連ノートのリンクを提案する(承認してから書き込み)',
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile();
        if (!f || f.extension !== 'md') return false;
        if (!checking) void this.run(() => this.suggest(f));
        return true;
      },
    });
    this.addCommand({
      id: 'weekly-review',
      name: '週次ふりかえりノートを作る(デイリーノート7日分)',
      callback: () => new PromptModal(this.app, '週次ふりかえり', 'YYYY-MM-DD', localToday(), false, (v) => void this.run(() => this.weekly(v))).open(),
    });
    this.addCommand({
      id: 'ask-vault',
      name: '保管庫に質問する(出典ノートつき)',
      callback: () => new PromptModal(this.app, '保管庫に質問', '例: 受注管理の障害の原因は?', '', true, (v) => void this.run(() => this.ask(v))).open(),
    });
  }

  async loadSettings() {
    this.config = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) as Partial<PluginSettings>);
  }

  async saveSettings() {
    await this.saveData(this.config);
  }

  private llm(): LlmClient {
    return createLlmClient(this.config, obsidianHttp);
  }

  /** 実行中の表示とエラー表示をまとめる。 */
  private async run(fn: () => Promise<void>) {
    const busy = new Notice('AI が処理しています…', 0);
    try {
      await fn();
    } catch (e) {
      new Notice(`エラー: ${(e as Error).message}`, 10000);
      console.error(e);
    } finally {
      busy.hide();
    }
  }

  private async readNotes(): Promise<NoteSource[]> {
    const files = this.app.vault.getMarkdownFiles();
    return Promise.all(files.map(async (f) => ({ path: f.path, content: await this.app.vault.cachedRead(f) })));
  }

  private async summarize(file: TFile) {
    const content = await this.app.vault.cachedRead(file);
    const body = parseFrontmatter(content).body;
    const result = await this.llm().chat(summarizePrompt(file.basename, body));
    const md = result.trim();
    new MarkdownResultModal(this.app, `要約: ${file.basename}`, md, [
      {
        label: 'ノートの先頭に挿入',
        run: async () => {
          const callout = `> [!summary] AI による要約\n${md.split('\n').map((l) => `> ${l}`).join('\n')}\n\n`;
          await this.app.vault.process(file, (c) => {
            const m = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(c);
            return m ? m[0] + callout + c.slice(m[0].length) : callout + c;
          });
        },
      },
    ]).open();
  }

  private async suggest(file: TFile) {
    const all = await this.readNotes();
    const content = await this.app.vault.cachedRead(file);
    const target: NoteSource = { path: file.path, content };
    const cands = linkCandidates(target, all);
    const raw = await this.llm().chat(
      suggestPrompt(file.basename, parseFrontmatter(content).body, { existingTags: collectTags(all).slice(0, 30), linkCandidates: cands }),
      { json: true },
    );
    const sug = parseSuggestions(raw, cands);
    new SuggestionsModal(this.app, file.basename, sug, async (approved) => {
      await this.app.vault.process(file, (c) => applySuggestions(c, approved));
      new Notice('書き込みました');
    }).open();
  }

  private async weekly(endDay: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endDay)) throw new Error('日付は YYYY-MM-DD で入力してください。');
    const range = last7Days(endDay);
    const days = pickDailyNotes(await this.readNotes(), range);
    if (!days.length) throw new Error(`${range.start}〜${range.end} のデイリーノート(ファイル名が YYYY-MM-DD)が見つかりません。`);
    const weekLabel = isoWeekLabel(endDay);
    const body = await this.llm().chat(weeklyPrompt(`${range.start}〜${range.end}`, days.map((d) => ({ date: d.date, body: d.body }))));
    const path = normalizePath(weeklyNotePath(this.config.weeklyFolder, weekLabel));
    if (this.app.vault.getAbstractFileByPath(path)) throw new Error(`「${path}」は既にあります。上書きしませんでした。`);
    if (!this.app.vault.getFolderByPath(this.config.weeklyFolder)) await this.app.vault.createFolder(this.config.weeklyFolder);
    const file = await this.app.vault.create(path, buildWeeklyNote({ weekLabel, range, days, llmBody: body }));
    await this.app.workspace.getLeaf(false).openFile(file);
    new Notice(`作成しました: ${path}`);
  }

  private async ask(question: string) {
    const llm = this.llm();
    const index = new NoteIndex(await this.readNotes());
    const sources = await retrieve(index, question, { llm });
    const answer = await llm.chat(askPrompt(question, sources));
    const md = `**Q. ${question}**\n\n${answer.trim()}${sourcesMarkdown(sources)}`;
    new MarkdownResultModal(this.app, '保管庫への質問', md).open();
  }
}

