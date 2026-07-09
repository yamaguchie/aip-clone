# AIP Clone — AI Platform Demo (v0.2)

Palantir AIP にインスパイアされたデモアプリ(非公式・学習用)。
v0.2 でバックエンド(Express + SQLite)、Claude API 連携、オントロジー編集機能を追加しました。

## 機能

- **ダッシュボード** — DBのライブデータからKPI・アラートを表示
- **AIアシスタント** — Claude API + ツール呼び出しでオントロジーを検索して回答
  (APIキー未設定時はモック応答)
- **オントロジー** — オブジェクトタイプ / プロパティ / リンク / インスタンスのCRUD編集
- **コネクタ** — CSVアップロード / REST API / 外部SQLite DB からデータを取り込み、
  プレビューしてオントロジーへインポート(新規タイプ自動作成対応)
- **パイプライン** — ノード(ソース/フィルタ/結合/集計/列名変更/出力)をGUIで編集し、
  実データを変換してオントロジーへ出力。実行履歴をDBに記録
- **業務ルール** — 条件ベースのアラートルールをGUIで管理。ダッシュボードのアラートは
  ルールエンジンが自動検出
- **アクション** — 検証(バリデーション)付きの構造化書き込み操作。オントロジー画面の
  オブジェクト詳細から実行でき、全実行が監査ログに記録される
- **承認キュー** — ルール検知(自動提案)やAIアシスタントの提案は直接実行されず、
  承認キューに登録される。人間が承認して初めて実行され、却下・失敗も含め履歴が残る
- **AIによるアクション提案** — チャットで「PR-400を1000個補充して」のように依頼すると、
  AIが propose_action ツールで提案を作成し、チャット内の承認ボタンから実行できる

**必要環境: Node.js 22.13 以上**(内蔵SQLiteを使用するため)

## セットアップ

```bash
npm install
cp server/.env.example server/.env   # ANTHROPIC_API_KEY を設定(任意)
npm run dev                          # APIサーバー(:4000)とWeb(:3000)を同時起動
```

http://localhost:3000 を開いてください。

## 構成

| パス | 内容 |
|---|---|
| `server/index.js` | REST API (Express) |
| `server/db.js` | SQLite スキーマ+シード (Node内蔵 `node:sqlite`, `server/data.db` に自動作成) |
| `server/ai.js` | Claude API 連携 (ツール呼び出しループ) / モックフォールバック |
| `server/connectors.js` | コネクタ (CSV / REST API / SQLite) のデータ取得 |
| `server/pipeline.js` | パイプライン実行エンジン (トポロジカル実行・upsert出力) |
| `server/governance.js` | ルール評価エンジン + アクション実行 (検証・効果・監査ログ) |
| `src/api.js` | フロント用 API クライアント |
| `src/components/` | 各画面 (React) |

## API

- `GET /api/ontology` — スキーマ取得
- `POST/PUT/DELETE /api/ontology/types[/:id]` — オブジェクトタイプ
- `POST /api/ontology/types/:id/properties`, `DELETE /api/ontology/properties/:id`
- `POST /api/ontology/links`, `DELETE /api/ontology/links/:id`
- `GET/POST /api/objects/:typeId`, `PUT/DELETE /api/objects/:typeId/:id`
- `POST /api/chat` — AIアシスタント
- `GET/POST/DELETE /api/connectors[/:id]`, `GET /:id/data`, `POST /:id/import` — コネクタ
- `GET/POST/PUT/DELETE /api/pipelines[/:id]`, `POST /:id/run`, `GET /:id/runs` — パイプライン
- `GET/POST/PUT/DELETE /api/rules[/:id]`, `GET /api/alerts` — 業務ルール
- `GET/POST/DELETE /api/actions[/:id]`, `POST /:id/execute`, `GET /api/action-logs` — アクション
- `GET/POST /api/proposals`, `POST /:id/approve`, `POST /:id/reject` — 承認キュー

## 注意

- データを初期状態に戻すには `server/data.db*` を削除して再起動してください。
- 認証・認可は未実装です。公開環境にそのままデプロイしないでください。
