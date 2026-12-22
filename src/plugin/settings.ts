import { App, PluginSettingTab, Setting, Notice } from 'obsidian';
import { PROVIDER_DEFAULTS, createLlmClient, defaultSettings, type LlmSettings, type ProviderId } from '../core/llm';
import type AiKnowledgeAssistant from './main';
import { obsidianHttp } from './http';

export interface PluginSettings extends LlmSettings {
  /** 週次ふりかえりを作るフォルダ */
  weeklyFolder: string;
}

export const DEFAULT_SETTINGS: PluginSettings = { ...defaultSettings('ollama'), weeklyFolder: 'Weekly' };

export class AssistantSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: AiKnowledgeAssistant) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.config;

    new Setting(containerEl).setName('AI の接続先').setHeading();

    new Setting(containerEl)
      .setName('接続先')
      .setDesc('Ollama はお使いの PC の中だけで動き、ノートの内容が外部に送られません。他の接続先ではノートの内容がそのサービスに送信されます。')
      .addDropdown((d) => {
        for (const [id, v] of Object.entries(PROVIDER_DEFAULTS)) d.addOption(id, v.label);
        d.setValue(s.provider).onChange(async (v) => {
          const keep = s.apiKey;
          Object.assign(s, defaultSettings(v as ProviderId), { apiKey: keep });
          await this.plugin.saveSettings();
          this.display();
        });
      });

    new Setting(containerEl).setName('接続先の URL').addText((t) =>
      t.setPlaceholder(PROVIDER_DEFAULTS[s.provider].baseUrl).setValue(s.baseUrl).onChange(async (v) => {
        s.baseUrl = v.trim();
        await this.plugin.saveSettings();
      }));

    if (PROVIDER_DEFAULTS[s.provider].needsKey) {
      new Setting(containerEl)
        .setName('API キー')
        .setDesc('この PC の設定ファイル(data.json)に保存されます。同期・共有するフォルダに保管庫がある場合は注意してください。')
        .addText((t) => {
          t.inputEl.type = 'password';
          t.setValue(s.apiKey).onChange(async (v) => {
            s.apiKey = v.trim();
            await this.plugin.saveSettings();
          });
        });
    }

    new Setting(containerEl).setName('チャットのモデル名').addText((t) =>
      t.setValue(s.chatModel).onChange(async (v) => {
        s.chatModel = v.trim();
        await this.plugin.saveSettings();
      }));

    new Setting(containerEl)
      .setName('埋め込みモデル名')
      .setDesc('「保管庫に質問」の検索精度を上げます。空欄ならキーワード検索のみ(Claude には埋め込みがないため空欄)。')
      .addText((t) =>
        t.setValue(s.embedModel).onChange(async (v) => {
          s.embedModel = v.trim();
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName('接続テスト')
      .addButton((b) =>
        b.setButtonText('テスト').onClick(async () => {
          try {
            const llm = createLlmClient(s, obsidianHttp);
            const r = await llm.chat([{ role: 'user', content: '「接続できました」とだけ答えてください。' }]);
            new Notice(`成功: ${r.slice(0, 40)}`);
          } catch (e) {
            new Notice(`失敗: ${(e as Error).message}`, 8000);
          }
        }));

    new Setting(containerEl).setName('週次ふりかえり').setHeading();
    new Setting(containerEl)
      .setName('保存先フォルダ')
      .setDesc('デイリーノートは、ファイル名が YYYY-MM-DD のノートを保管庫全体から探します。')
      .addText((t) =>
        t.setValue(s.weeklyFolder).onChange(async (v) => {
          s.weeklyFolder = v.trim() || 'Weekly';
          await this.plugin.saveSettings();
        }));
  }
}
