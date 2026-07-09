# 仕様書 03: アプリケーションビルダー(業務画面のノーコード構築)

対象バージョン: v1.1(予定) / 前提: spec-04(マルチプロジェクト基盤)適用後のコードベース

## 1. 目的

現状の画面(ダッシュボード等)はコードで固定されており、現場の業務単位の画面
(例: 「遅延対応コックピット」「調達リスク監視」)を作るには開発者が必要になる。
本機能により、オントロジーの上に業務画面をウィジェットの組み合わせで構築・保存・共有
できるようにする。あわせて、オブジェクトタイプごとの詳細画面(Object View)を
カスタマイズ可能にする。

## 2. スコープ

- 2.1 ページビルダー(ウィジェットを配置した業務画面の作成・表示)
- 2.2 ウィジェットカタログ(8種)
- 2.3 Object View(タイプ別のカスタム詳細画面)
- 2.4 ナビゲーション統合(作成ページのサイドバー表示)

対象外: ドラッグ&ドロップの自由配置(MVPはグリッド行ベース)、ページの外部公開、
ユーザーごとの表示権限(認証実装後に対応)。

### 2.5 マルチプロジェクト対応(spec-04 前提)

- pages / object_views は**プロジェクトDB内**に作成し、ページ・Object View はPJごとに独立
- サイドバーの「アプリ」セクションはアクティブPJのページのみ表示し、PJ切替
  (key=projectId の再マウント)で再読込する
- ウィジェットのデータ取得は既存APIを使うため、X-Project ヘッダーにより自動的に
  PJスコープとなる(ウィジェット側の追加対応は不要)
- 初期シードページは manufacturing-demo テンプレートの一部として投入する。
  blank テンプレートにはページ・Object View を含めない

## 3. 機能要件

### 3.1 データモデル

```sql
CREATE TABLE pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  icon TEXT DEFAULT '📄',
  layout TEXT NOT NULL DEFAULT '[]',   -- 行の配列。行 = ウィジェット定義の配列(1〜3列)
  created_at TEXT, updated_at TEXT
);
CREATE TABLE object_views (
  type_id TEXT PRIMARY KEY REFERENCES object_types(id) ON DELETE CASCADE,
  layout TEXT NOT NULL DEFAULT '[]'    -- セクション定義の配列
);
```

layout の例:

```json
[
  [{ "widget": "kpi", "title": "遅延件数", "typeId": "order",
     "agg": "count", "filter": { "key": "status", "op": "eq", "value": "遅延" } }],
  [{ "widget": "objectTable", "typeId": "order",
     "filter": { "key": "status", "op": "eq", "value": "遅延" },
     "columns": ["id", "customerId", "amount", "status"] },
   { "widget": "alertList", "ruleIds": [2] }]
]
```

### 3.2 ウィジェットカタログ

| 種別 | 内容 | 主な設定 |
|---|---|---|
| kpi | 集計値カード | typeId, agg(count/sum/avg), property, filter |
| objectTable | オブジェクト一覧表 | typeId, filter, columns, 行クリックでObject Viewへ |
| chart | 棒/折れ線グラフ(SVG自前描画) | typeId, groupBy, agg, property |
| alertList | アラート一覧(ルール絞り込み可) | ruleIds(空=全て) |
| proposalList | 承認待ち提案(承認/却下ボタン付き) | sourceフィルタ |
| actionButton | 対象を選んでアクション実行 | actionId |
| ontologyGraph | リンクグラフ(既存コンポーネント再利用) | highlightTypes |
| markdown | 説明文・手順書 | text |

- 各ウィジェットは既存API(/api/objects, /api/alerts, /api/proposals 等)のみで動作させる
- filter は既存ルールと同じ {key, op, value} 形式で統一する

### 3.3 ページビルダーUI

- 「アプリ」画面(サイドバー: ワークスペース)にページ一覧+「+ 新規ページ」
- 編集モード: 行の追加/削除、行内のウィジェット追加(カタログから選択)→ 設定フォーム
  (ウィジェット種別ごとに必要項目を表示)→ プレビュー即時反映 → 保存
- 表示モード: 保存済みレイアウトを読み取り専用でレンダリング。データは表示時に取得
- 作成したページはサイドバーの「アプリ」セクションに名前+アイコンで並ぶ

### 3.4 Object View

- オントロジー画面の詳細パネルおよび objectTable の行クリック先として使用する
- セクション種別: プロパティ表(表示項目と順序を指定)、関連オブジェクト
  (リンク定義を辿った1ホップ先の一覧。例: 注文 → 配送)、実行可能アクション、
  関連アラート、フリーテキスト
- 未設定のタイプは現行どおりの自動生成ビュー(全プロパティ+アクション)を表示する

### 3.5 初期シード(manufacturing-demo テンプレート用)

- ページ「遅延対応コックピット」: KPI(遅延件数/遅延金額合計)、遅延注文テーブル、
  該当アラート、承認キュー(Agent提案のみ)
- ページ「調達リスク監視」: サプライヤー信頼度テーブル、部品在庫チャート、
  緊急発注アクションボタン
- Object View「注文」: 基本情報 / 関連配送 / 関連顧客 / アクション / 関連アラート

## 4. 非機能・制約

- ウィジェットは1画面あたり最大12個(表示性能の下限を保証)
- レイアウトJSONはサーバー側でスキーマ検証してから保存する(不正なwidget種別は拒否)
- 既存の固定画面(ダッシュボード等)は残す。ビルダー製ページはあくまで追加
- 認証実装後: pages に owner / 公開範囲列を追加できる構造にしておく

## 5. 実装順序(推奨)

0. spec-04(マルチプロジェクト基盤)の適用が完了していること
1. pages テーブル+表示モード(シードページをコードなしで描画できる状態)
2. ウィジェット4種(kpi / objectTable / alertList / markdown)+編集モード
3. 残りのウィジェット(chart / proposalList / actionButton / ontologyGraph)
4. Object View+オントロジー画面との接続
5. サイドバー統合+シードページ
