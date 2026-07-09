# 仕様書 01: AI開発ツール群

対象バージョン: v1.0(予定) / 前提: spec-04(マルチプロジェクト基盤)適用後のコードベース

## 1. 目的

現状のAI機能は「万能Agent 1体・プロンプト固定・品質測定なし」である。本機能群により、
業務担当者が自分でAI処理を定義し(Logic)、用途別のエージェントを複数運用し(Agent Studio)、
その品質を継続的に測定できる(Evals)状態にする。モデルの管理はModel Catalogに集約する。

## 2. スコープ

- 2.1 Logicビルダー(LLM関数のノーコード定義・実行)
- 2.2 Agent Studio(複数エージェントの定義・権限設定)
- 2.3 Evals(評価スイートの作成・実行・モデル比較)
- 2.4 Model Catalog(モデル一覧・サンドボックス)

対象外: モデルのファインチューニング、外部へのエージェント公開API、課金管理。

### 2.5 マルチプロジェクト対応(spec-04 前提)

- agents / logic_functions / eval_suites / eval_cases / eval_runs の各テーブルは
  **プロジェクトDB内**に作成する。エージェント・Logic関数・評価スイートはPJ間で共有されない
- 本仕様の全APIは X-Project ヘッダーでプロジェクトを解決し、getDb(projectId) 経由でアクセスする
- Model Catalog のみ扱いが異なる: プロバイダとAPIキーは**サーバー全体**(env)、
  既定プロバイダ/モデルの選択は**プロジェクト設定**(プロジェクトDB内の settings)とする
- テンプレート連携: manufacturing-demo テンプレートにサンプルエージェント2体
  (在庫管理/遅延対応)とサンプル評価スイート1件を含める。blank テンプレートは空とする

## 3. 機能要件

### 3.1 Logicビルダー

LLM処理を「ステップの列」として定義し、名前を付けて保存・実行できる。

ステップ種別:

| 種別 | 説明 | 設定項目 |
|---|---|---|
| input | 実行時に受け取る入力の宣言 | 変数名、型(string/number/objectId) |
| tool | 既存ツールの実行 | ツール名(query_objects等)、引数(変数参照可) |
| llm | LLM呼び出し | プロンプトテンプレート({{変数}}展開)、出力変数名 |
| condition | 分岐 | 変数、演算子、値、真/偽時のジャンプ先 |
| output | 結果の返却 | 返す変数 |

- 実行エンジンはステップを順に評価。tool は `runTool()`、llm は `createLLMMessages()` を再利用する
- 実行履歴は agent_runs に trigger_type='logic' で記録する
- ルールの推奨アクションの代わりに「Logic関数」を紐付けられるようにする(検知→Logic実行)

DB:

```sql
CREATE TABLE logic_functions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  steps TEXT NOT NULL DEFAULT '[]',   -- ステップ定義のJSON配列
  created_at TEXT, updated_at TEXT
);
```

API:

| メソッド/パス | 内容 |
|---|---|
| GET/POST/PUT/DELETE /api/logic[/:id] | CRUD |
| POST /api/logic/:id/run | 実行 {inputs} → {output, steps} |

画面: 「Logic」(サイドバー: AI開発)。左=関数一覧、中央=ステップエディタ(縦に並ぶカード、
追加/削除/並べ替え)、右=テスト実行パネル(入力フォーム+実行結果+ステップログ)。

### 3.2 Agent Studio

エージェントを複数定義し、それぞれに人格(プロンプト)・権限(使えるツール/提案できる
アクション/見えるオブジェクトタイプ)・使用モデルを設定する。

DB:

```sql
CREATE TABLE agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  system_prompt TEXT NOT NULL,
  allowed_tools TEXT DEFAULT '[]',        -- 空=全ツール
  allowed_types TEXT DEFAULT '[]',        -- 空=全タイプ。query_objects をこの範囲に制限
  allowed_action_ids TEXT DEFAULT '[]',   -- propose_action をこの範囲に制限
  provider TEXT DEFAULT '',               -- 空=既定(env)。anthropic / gemini
  model TEXT DEFAULT '',
  enabled INTEGER DEFAULT 1
);
```

挙動:

- `/api/chat` 系に `agentId` を追加。チャット画面にエージェント切替セレクタを設置
- ルールの「Agent調査」も担当エージェントを指定可能にする(rules.agent_id 列を追加)
- 権限の強制はサーバー側で行う: allowed_types 外の query_objects、allowed_action_ids 外の
  propose_action はツールエラーを返す(プロンプト頼みにしない)
- 初期シード例: 「在庫管理エージェント」(product/part/supplier のみ、緊急発注のみ提案可)、
  「遅延対応エージェント」(order/shipment/customer、再手配と優先対応のみ提案可)

画面: 「Agent Studio」。一覧+編集フォーム(プロンプト、ツール/タイプ/アクションの
チェックボックス、モデル選択)、テストチャットペイン。

### 3.3 Evals

エージェント/Logic関数の品質をテストケースで測定する。

DB:

```sql
CREATE TABLE eval_suites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  target_kind TEXT NOT NULL,   -- 'agent' | 'logic'
  target_id INTEGER NOT NULL
);
CREATE TABLE eval_cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  suite_id INTEGER REFERENCES eval_suites(id) ON DELETE CASCADE,
  input TEXT NOT NULL,          -- 質問文 or Logic入力JSON
  criteria TEXT NOT NULL        -- 合格基準(自然言語)。例:「PT-101とSUP-02に言及していること」
);
CREATE TABLE eval_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  suite_id INTEGER, provider TEXT, model TEXT,
  started_at TEXT, finished_at TEXT,
  results TEXT DEFAULT '[]'     -- [{caseId, output, pass, score, judgeComment}]
);
```

- 採点はLLM-as-judge方式: 採点用プロンプト(出力+基準を渡し pass/fail と理由を返させる)
- 同一スイートを複数モデルで実行し、合格率を並べて比較できる
- 実行はツール呼び出しを含む本物の経路で行う(モック不可の場合はスキップ表示)

画面: 「Evals」。スイート一覧 → ケース編集 → 実行(モデル選択)→ 結果マトリクス
(ケース×モデル、合格/不合格、judgeコメント展開)。

### 3.4 Model Catalog

- 設定可能なプロバイダ/モデルの一覧(anthropic / gemini、モデル名、キー設定状況)を表示
- サンドボックス: プロンプトを入力し、選択した複数モデルに同時送信して出力を並べて比較
- 既定モデルの切替(envではなくプロジェクトDB内の settings に保存し、llm.js が projectId 付きで参照)

## 4. 非機能・制約

- LLM呼び出しは llm.js の抽象化を必ず経由(プロバイダ追加は llm.js のみ変更)
- APIキー未設定時: Logic/Evals/サンドボックスは「モック不可」の明示メッセージを返す
- 全実行を**実行元プロジェクトの** agent_runs に記録(trigger_type: logic / eval / sandbox を追加)

## 5. 実装順序(推奨)

0. spec-04(マルチプロジェクト基盤)の適用が完了していること
1. agents テーブル+チャットのエージェント切替(効果が最も分かりやすい)
2. サーバー側ツール権限の強制
3. Logicビルダー(エンジン→UI)
4. Model Catalog(設定+サンドボックス)
5. Evals(Logicと独立して後付け可能)
