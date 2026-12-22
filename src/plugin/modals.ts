import { App, Component, MarkdownRenderer, Modal, Notice, Setting } from 'obsidian';
import type { LinkSuggestion, Suggestions } from '../core/suggest';

/** Markdown を表示するモーダル。[[リンク]] を押すとそのノートを開く。 */
export class MarkdownResultModal extends Modal {
  private comp = new Component();

  constructor(app: App, private heading: string, private markdown: string, private actions: { label: string; run: () => Promise<void> | void }[] = []) {
    super(app);
  }

  async onOpen() {
    this.comp.load();
    this.setTitle(this.heading);
    const el = this.contentEl.createDiv({ cls: 'aika-result' });
    await MarkdownRenderer.render(this.app, this.markdown, el, '', this.comp);
    el.querySelectorAll<HTMLAnchorElement>('a.internal-link').forEach((a) => {
      a.addEventListener('click', (ev) => {
        ev.preventDefault();
        void this.app.workspace.openLinkText(a.getAttribute('data-href') ?? a.getText(), '', false);
        this.close();
      });
    });
    const bar = new Setting(this.contentEl);
    bar.addButton((b) => b.setButtonText('コピー').onClick(async () => {
      await navigator.clipboard.writeText(this.markdown);
      new Notice('コピーしました');
    }));
    for (const a of this.actions) {
      bar.addButton((b) => b.setButtonText(a.label).setCta().onClick(async () => { await a.run(); this.close(); }));
    }
  }

  onClose() {
    this.comp.unload();
    this.contentEl.empty();
  }
}

/** 提案を一覧にして、チェックしたものだけを承認する。 */
export class SuggestionsModal extends Modal {
  constructor(app: App, private noteTitle: string, private sug: Suggestions, private onApprove: (approved: Suggestions) => Promise<void>) {
    super(app);
  }

  onOpen() {
    this.setTitle(`「${this.noteTitle}」への提案`);
    const tags = new Set(this.sug.tags);
    const links = new Map<string, LinkSuggestion>(this.sug.links.map((l) => [l.note, l]));

    this.contentEl.createEl('p', { text: '内容を確認して、書き込むものにチェックを入れてください。承認するまでノートは変更されません。', cls: 'setting-item-description' });
    new Setting(this.contentEl).setName('タグ').setHeading();
    if (!this.sug.tags.length) this.contentEl.createEl('p', { text: '提案はありません。' });
    for (const t of this.sug.tags) {
      new Setting(this.contentEl).setName(`#${t}`).addToggle((x) => x.setValue(true).onChange((v) => (v ? tags.add(t) : tags.delete(t))));
    }
    new Setting(this.contentEl).setName('関連ノートへのリンク').setHeading();
    if (!this.sug.links.length) this.contentEl.createEl('p', { text: '提案はありません。' });
    for (const l of this.sug.links) {
      new Setting(this.contentEl).setName(`[[${l.note}]]`).setDesc(l.reason).addToggle((x) => x.setValue(true).onChange((v) => (v ? links.set(l.note, l) : links.delete(l.note))));
    }
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText('キャンセル').onClick(() => this.close()))
      .addButton((b) => b.setButtonText('承認して書き込む').setCta().onClick(async () => {
        await this.onApprove({ tags: [...tags], links: [...links.values()] });
        this.close();
      }));
  }

  onClose() { this.contentEl.empty(); }
}

/** 1行〜複数行のテキストを入力するモーダル。 */
export class PromptModal extends Modal {
  constructor(app: App, private heading: string, private placeholder: string, private initial: string, private multiline: boolean, private onSubmit: (value: string) => void) {
    super(app);
  }

  onOpen() {
    this.setTitle(this.heading);
    let value = this.initial;
    const submit = () => { const v = value.trim(); if (v) { this.close(); this.onSubmit(v); } };
    const s = new Setting(this.contentEl);
    s.settingEl.addClass('aika-prompt');
    if (this.multiline) {
      s.addTextArea((t) => {
        t.setPlaceholder(this.placeholder).setValue(value).onChange((v) => (value = v));
        t.inputEl.rows = 4;
        t.inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); });
      });
    } else {
      s.addText((t) => {
        t.setPlaceholder(this.placeholder).setValue(value).onChange((v) => (value = v));
        t.inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
      });
    }
    new Setting(this.contentEl).addButton((b) => b.setButtonText('実行').setCta().onClick(submit));
  }

  onClose() { this.contentEl.empty(); }
}
