# Obsidian × 生成AI ナレッジ管理アシスタント(プラグイン + Claude 連携 MCP サーバー)

Obsidian のノートを**生成AI**で活用するための見本です。Obsidian プラグイン(要約・タグ/リンク提案・週次ふりかえり・保管庫への質問)と、Claude Desktop / Claude Code から保管庫を使える **MCP** サーバーを、1つのリポジトリにまとめました。AI の接続先は Ollama(ローカル・無料)・OpenAI・Claude・Gemini から選べます。

> 個人制作(作者: Suno12)。設計・実装に Claude Code(AI)を活用しています。サンプルの保管庫・人物・会社・数値はすべて**架空のサンプルデータ**です。

## 画面(生成結果)

ローカルの Ollama(`qwen2.5:3b` / `nomic-embed-text`)で実際に動かして生成した結果です。**Obsidian アプリの画面そのものではなく**、同じ処理の出力を HTML に描画したものです(生成の元データは [docs/generated/](docs/generated/))。

| 要約 | タグ・リンクの提案(承認してから書き込み) |
|---|---|
| ![要約](docs/images/01-summary.png) | ![提案](docs/images/02-suggest.png) |
| **週次ふりかえりノート** | **保管庫への質問(出典のノートつき)** |
| ![週次](docs/images/03-weekly.png) | ![質問](docs/images/04-ask.png) |

MCP サーバーの呼び出し結果(検索・ノート作成・許可フォルダ外への書き込み拒否):

![MCP](docs/images/05-mcp.png)

小さいモデル(3B)なので、要約や週次ふりかえりには言い回しの粗さや取り違えが出ます(例: 週次の「課題」欄は、デイリーノートの書きぶりを少し取り違えています)。だから「AI の下書きを見て、人が承認してから書き込む」作りにしています。モデル名を差し替えるだけで、OpenAI・Claude・Gemini の精度で動かせます。

## こんな業務・ご依頼に

- **「社内の議事録・日報・ナレッジを AI で引けるようにしたい」** — 保管庫に質問すると、出典のノートへのリンクつきで答えます(RAG の小さな形)。
- **「Claude から自分たちのノートを読み書きさせたい」** — MCP サーバーで Claude Desktop / Claude Code と保管庫をつなぎます。書き込みは指定したフォルダだけに制限できます。
- **「社外に情報を出したくない」** — Ollama を選べば、ノートの内容は PC の外に出ません。必要なら OpenAI / Claude / Gemini にも切り替えられます。

Obsidian 以外にも、「社内の文書を AI で活用する仕組み」「Claude などの AI ツールに自社データをつなぐ MCP サーバー」の開発のご相談に応用できます。

## アピールする技術

| 技術 | この作品での使いどころ |
|---|---|
| **TypeScript** | プラグイン・MCP サーバー・中心処理のすべて(`strict`、型チェックを通してビルド) |
| **Obsidian プラグイン開発** | 公式サンプルプラグインの構成。コマンドパレット、設定画面、モーダル、`vault.process` による安全な書き換え、`requestUrl` による通信 |
| **生成AI(LLM)の接続先の差し替え** | Ollama / OpenAI / Claude / Gemini を同じ `LlmClient` で扱う薄い層(`src/core/llm.ts`) |
| **MCP(Model Context Protocol)** | 公式 SDK でローカル(stdio)のサーバーを実装。Claude Desktop / Claude Code から呼べる |
| **RAG・検索** | 日本語に効く BM25(2文字ずつの分割)で候補を絞り、埋め込み(`nomic-embed-text`)で並べ替え、出典つきで回答 |
| **安全設計** | 提案は承認してから書き込み。MCP の書き込みは指定フォルダだけ・上書き禁止・パストラバーサル/シンボリックリンク対策 |
| **テスト(Vitest)** | 中心処理を Obsidian から切り離してテスト。MCP は SDK のクライアントで実際に呼んで確認 |
| **モノレポ構成** | 中心処理(`src/core`)をプラグインと MCP サーバーで共有 |

## 機能一覧

### Obsidian プラグイン(コマンドパレットから)

| コマンド | 内容 |
|---|---|
| 今のノートを要約する | 要点・箇条書き・決定事項。「ノートの先頭に挿入」(callout)も選べる |
| タグと関連ノートのリンクを提案する | 既存タグ・本文の言及・タグの共有から候補を絞り、LLM が選ぶ。一覧でチェックしたものだけ、承認後に書き込む(タグは frontmatter、リンクは末尾の「関連ノート」)。存在しないノートへのリンクは捨てる |
| 週次ふりかえりノートを作る | ファイル名が `YYYY-MM-DD` のデイリーノート直近7日分から、「今週やったこと / うまくいったこと / 課題 / 来週やること」を作成。`Weekly/` に保存(既存ノートは上書きしない) |
| 保管庫に質問する | キーワード検索 → 埋め込みで並べ替え → 回答。出典のノートへのリンク(クリックで開く)つき。資料にないことは「分かりませんでした」と答えさせる |

設定画面: AI の接続先(Ollama 既定・OpenAI・Claude・Gemini)、URL、API キー、チャット/埋め込みのモデル名、接続テスト、週次ふりかえりの保存先。

### MCP サーバー(Claude Desktop / Claude Code から)

| ツール | 内容 |
|---|---|
| `search_notes` | 日本語対応のキーワード検索(関連度順・抜粋つき) |
| `read_note` | ノートを読む(保管庫の外は不可) |
| `list_notes` | 一覧(フォルダ・タグで絞り込み) |
| `get_backlinks` | あるノートにリンクしているノート |
| `create_note` | 新しいノートを作る。**書き込めるのは `VAULT_WRITE_FOLDER`(既定 `AI-Inbox`)の中だけ。既存ノートの上書き・編集はできない** |

## 使い方

### 1. ビルド

```bash
npm install
npm run build        # main.js(プラグイン)と dist/mcp-server.mjs(MCP サーバー)ができる
```

### 2. プラグインのインストール

**手動**: 保管庫の `.obsidian/plugins/ai-knowledge-assistant/` を作り、`main.js`、`manifest.json`、`styles.css` をコピー → Obsidian の設定「コミュニティプラグイン」で有効化。

**BRAT**(ベータ版プラグインの導入用プラグイン): BRAT を入れ、「Add Beta plugin」にこのリポジトリ(`afdpfrss/obsidian-ai-assistant`)を指定。BRAT は GitHub の Release に添付した `main.js` / `manifest.json` / `styles.css` を取得します。

設定画面で接続先を選びます。既定の Ollama なら、[Ollama](https://ollama.com) を入れて `ollama pull qwen2.5:3b` と `ollama pull nomic-embed-text` を済ませるだけで動きます(API キーは不要)。Obsidian のデスクトップ版から `http://127.0.0.1:11434` に接続します。

### 3. MCP サーバーの接続

環境変数 `VAULT_PATH`(保管庫のフォルダ)を渡して起動します。確認用のサンプル保管庫は `sample-vault/` です。

**Claude Desktop**(`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "obsidian-vault": {
      "command": "node",
      "args": ["/絶対パス/obsidian-ai-assistant/dist/mcp-server.mjs"],
      "env": {
        "VAULT_PATH": "/絶対パス/obsidian-ai-assistant/sample-vault",
        "VAULT_WRITE_FOLDER": "AI-Inbox"
      }
    }
  }
}
```

**Claude Code**:

```bash
claude mcp add obsidian-vault \
  -e VAULT_PATH=/絶対パス/obsidian-ai-assistant/sample-vault \
  -e VAULT_WRITE_FOLDER=AI-Inbox \
  -- node /絶対パス/obsidian-ai-assistant/dist/mcp-server.mjs
```

接続したら「保管庫で、見積もりの予備は何パーセントか調べて」「今週の障害の対応をまとめて AI-Inbox に保存して」のように頼めます。

## 構成

```
src/core/      Obsidian に依存しない中心処理(プラグインと MCP で共有)
  markdown.ts  frontmatter・タグ・[[リンク]] の解析
  prompts.ts   要約・提案・週次・質問の指示文
  suggest.ts   リンク候補の絞り込み、LLM 出力の安全な読み取り、承認後の書き込み
  weekly.ts    週の範囲・ISO 週番号・デイリーノートの収集・週次ノートの組み立て
  search.ts    BM25 + 埋め込みの並べ替え、出典つきの回答
  llm.ts       Ollama / OpenAI / Claude / Gemini を同じ形で呼ぶ層
  vaultfs.ts   Node 用: 保管庫の読み込みと、許可フォルダだけへの安全な書き込み
src/plugin/    Obsidian プラグイン(main / settings / modals / http)
src/mcp/       MCP サーバー(stdio)
sample-vault/  架空の会社のサンプル保管庫(29ノート)
test/          Vitest
scripts/       demo.ts(Ollama で実際に生成)、shots.mjs(生成結果の画像化)
```

設計の要点:
- **中心処理を分ける**: 指示文・リンク提案・週次まとめ・検索は Obsidian の API を使わない関数にして、テストしやすく、MCP サーバーとも共有しています。HTTP は差し替え可能(プラグインは `requestUrl`、Node は `fetch`)。
- **LLM を信用しすぎない**: JSON の返事が壊れていても動き、候補にないノート名へのリンクは捨てます。ノートの書き換えは常にユーザーの承認の後です。
- **MCP は最小の権限**: 読むのは保管庫の中だけ(隠しフォルダ・シンボリックリンク経由の外部参照も拒否)、書くのは指定フォルダへの新規作成だけです。

## テスト

```bash
npm test          # MCP サーバーをビルドして Vitest(30 件)
npm run build     # 型チェック + プラグイン/MCP のビルド
npm run demo      # ローカルの Ollama で実際に生成(docs/generated/ に保存)
npm run shots     # 生成結果を画像にする(Playwright + Chrome が必要)
```

確かめたこと:
- 中心処理(指示文・リンク提案・週次・検索・4種類の LLM 接続のリクエスト形式)を Vitest でテスト。サンプル保管庫の `[[リンク]]` に切れがないことも確認。
- MCP サーバーは SDK のクライアントから stdio で実際に起動して呼び、ツール一覧・検索・読み取り・作成、許可フォルダ外・`../`・絶対パス・隠しフォルダ・シンボリックリンク経由の書き込み/読み取りの拒否、上書き拒否を確認。
- プラグインは `npm run build` で型チェックを通して `main.js` を生成。
- Ollama(`qwen2.5:3b`)での実行結果を上の画像と `docs/generated/` に保存。

**確かめていないこと**: Obsidian アプリ上でのプラグインの実機操作(画面のスクリーンショットも Obsidian のものではありません)。OpenAI・Claude・Gemini への実際の接続(API キーがないため。リクエストの形をモックでテストしています)。

## 制作について

個人制作です。設計・実装に Claude Code(AI)を活用しています。Obsidian・生成AI・MCP・Claude を使った業務の仕組みづくりのご依頼は、クラウドワークス / ランサーズ / ココナラの Suno12 までお願いします。

ライセンス: 閲覧のみ・無断利用禁止(`LICENSE` を参照)
