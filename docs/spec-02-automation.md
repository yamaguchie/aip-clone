# 仕様書 02: 自動化基盤(常駐監視・イベント駆動・通知)

対象バージョン: v0.9(予定) / 前提: spec-04(マルチプロジェクト基盤)適用後のコードベース

## 1. 目的

現状、ルール評価とAgent調査は「誰かが画面を開いたとき」(GET /api/alerts)にしか動かない。
本機能により、人間が不在でも検知・調査・提案が進み、結果が通知で人間に届く状態にする。
「検知の遅れの上限を保証する」ことが本質的なゴール。

## 2. スコープ

- 2.1 定期スケジューラ(ルール評価・パイプライン実行)
- 2.2 イベント駆動評価(データ変更をトリガーに即時評価)
- 2.3 通知センター(アプリ内通知+Webhook)
- 2.4 自動化のセーフガード(暴走防止)

対象外: メール送信(SMTP)、モバイルプッシュ、外部オンコールツール連携。

### 2.5 マルチプロジェクト対応(spec-04 前提)

- notifications テーブルと automation 設定(settings)は**プロジェクトDB内**に置く
- 常駐スケジューラはサーバーで1本のみ起動し、**全プロジェクトを順に巡回**して評価する
  (PJごとに getDb() で接続。1周の所要時間が周期を超えた場合は次周をスキップして警告ログ)
- 自動化のON/OFF・周期・クールダウンはPJごとの設定とする。加えてサーバー全体の
  緊急停止フラグを meta.db に持ち、こちらが常に優先される
- 通知はPJごとに分離。🔔はアクティブPJの通知を表示し、他PJに未読があれば
  プロジェクトスイッチャー側にバッジ表示する
- Webhook URL はPJごとに設定する(PJ名をペイロードに含める)

## 3. 機能要件

### 3.1 定期スケジューラ

- サーバー起動時に常駐ループを開始する(in-process、setInterval ベース)
- 既定周期60秒で全プロジェクトを巡回し、PJごとにルール評価一式を実行: generateProposals() → evaluateRules() →
  dispatchInvestigations()(全て既存関数の再利用)
- パイプラインにスケジュール(cron簡易形式: 毎時/毎日HH:MM/毎N分)を設定可能にする

DB:

```sql
CREATE TABLE settings (            -- 汎用設定(Model Catalogとも共用)
  key TEXT PRIMARY KEY, value TEXT
);
-- settings例: automation.enabled=1, automation.intervalSec=60
-- settings は各プロジェクトDB内。サーバー全体の緊急停止フラグは meta.db 側に保持
ALTER TABLE pipelines ADD COLUMN schedule TEXT DEFAULT '';   -- '' = 手動のみ
ALTER TABLE pipelines ADD COLUMN last_scheduled_at TEXT;
```

API:

| メソッド/パス | 内容 |
|---|---|
| GET/PUT /api/automation/settings | 稼働状態・周期の取得/変更 |
| GET /api/automation/status | 最終評価時刻、直近の生成提案数、次回実行予定 |

### 3.2 イベント駆動評価

以下のイベント直後に、影響を受けるオブジェクトタイプのルールだけを即時評価する:

| イベント | フック位置 | 評価対象タイプ |
|---|---|---|
| アクション実行成功 | executeAction() 成功時 | action.object_type |
| 提案の承認実行 | decideProposal() 承認時 | 同上 |
| パイプライン実行完了 | runPipeline() 完了時 | 出力ノードの typeId 群 |
| コネクタ取込完了 | /api/connectors/:id/import | 取込先 typeId |
| オブジェクトの手動編集 | objects の POST/PUT/DELETE | 該当 typeId |

- evaluateRules() にタイプ絞り込み引数を追加する(全件評価との共用)
- イベント評価もスケジューラと同じ重複防止(既存のpending提案/実行済み調査スキップ)を通る

### 3.3 通知センター

DB:

```sql
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,       -- alert_new / proposal_new / agent_failed / pipeline_failed / proposal_decided
  title TEXT NOT NULL,
  body TEXT DEFAULT '',
  link TEXT DEFAULT '',     -- 画面内ジャンプ先 (例: governance:proposal:4)
  read INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);
```

発火条件:

- 新しいアラートの発生(同一ルール×対象の再通知は1時間抑止)
- 新しい承認待ち提案の作成(ルール自動提案・Agent・チャット全て)
- Agent調査の失敗 / パイプライン(スケジュール実行)の失敗

UI:

- トップバーに🔔アイコン+未読バッジ。クリックでドロップダウン一覧
- 通知クリックで該当画面へ遷移し、該当行をハイライト(既存のフォーカス機構を再利用)
- Webhook: settings に URL を登録すると、通知作成時に JSON をPOSTする(Slack等の受け口を想定)

### 3.4 セーフガード

- クールダウン: 同一ルール×対象への提案生成・Agent調査は最短30分間隔(settingsで変更可)
- 上限: 1回の評価サイクルで生成する提案は最大20件、Agent調査は最大5件
- キルスイッチ: PJ設定 automation.enabled=0 で当該PJの自動化を停止。meta.db の全体フラグで全PJを緊急停止(いずれもUIにトグル表示)
- Agent調査の連続失敗が5回に達したら自動化を停止し、通知を発火する

## 4. 非機能・制約

- スケジューラはプロセス内実行のためサーバー再起動で状態を持たない(last_scheduled_at で補完)
- 多重起動(dev環境の二重プロセス等)を考慮し、評価サイクルの開始時に settings 上の
  ロック(タイムスタンプ)を確認する簡易排他を入れる
- 通知の既読管理はシングルユーザー前提(認証実装後に user_id 列を追加)。既読状態はPJごとに独立

## 5. 実装順序(推奨)

0. spec-04(マルチプロジェクト基盤)の適用が完了していること
1. settings テーブル+全PJ巡回の常駐スケジューラ+キルスイッチ(最小で価値が出る)
2. 通知センター(スケジューラの成果を人間に届ける)
3. イベント駆動評価(即時性の向上)
4. パイプラインスケジュール+Webhook
