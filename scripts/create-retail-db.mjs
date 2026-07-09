// リテール向け業務DB(SQLite)を生成するスクリプト
// 使い方: node scripts/create-retail-db.mjs [出力パス]
//   既定の出力先: server/retail-sample.db
// 生成後、データカタログ画面の「+ 登録」でこのファイルのパスを登録してください。
import { DatabaseSync } from 'node:sqlite'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const out = process.argv[2] || path.join(__dirname, '..', 'server', 'retail-sample.db')

for (const suf of ['', '-wal', '-shm']) {
  if (fs.existsSync(out + suf)) fs.unlinkSync(out + suf)
}

const db = new DatabaseSync(out)

db.exec(`
CREATE TABLE m_store (
  store_cd   TEXT PRIMARY KEY,
  store_name TEXT NOT NULL,
  area       TEXT,
  store_type TEXT,
  open_date  TEXT
);
CREATE TABLE m_supplier (
  supplier_cd    TEXT PRIMARY KEY,
  supplier_name  TEXT NOT NULL,
  region         TEXT,
  lead_time_days INTEGER
);
CREATE TABLE m_product (
  product_cd   TEXT PRIMARY KEY,
  product_name TEXT NOT NULL,
  category     TEXT,
  price        INTEGER,
  cost         INTEGER,
  supplier_cd  TEXT
);
CREATE TABLE m_member (
  member_cd   TEXT PRIMARY KEY,
  member_name TEXT NOT NULL,
  rank        TEXT,
  joined_date TEXT,
  points      INTEGER
);
CREATE TABLE t_sales (
  sales_no   TEXT PRIMARY KEY,
  store_cd   TEXT,
  product_cd TEXT,
  member_cd  TEXT,
  qty        INTEGER,
  amount     INTEGER,
  sales_date TEXT
);
CREATE TABLE t_stock (
  stock_id     TEXT PRIMARY KEY,
  store_cd     TEXT,
  product_cd   TEXT,
  stock_qty    INTEGER,
  safety_stock INTEGER,
  updated_at   TEXT
);
-- カタログ用メタデータ: テーブル/カラムの説明文(column_name が NULL の行はテーブル説明)
CREATE TABLE _catalog_meta (
  table_name  TEXT NOT NULL,
  column_name TEXT,
  description TEXT NOT NULL
);
`)

// ---- テーブル・カラムの説明文(データカタログが自動で読み取る) ----
const meta = [
  ['m_store', null, '店舗マスタ。実店舗とECサイトの基本情報を管理する'],
  ['m_store', 'store_cd', '店舗コード(主キー)'],
  ['m_store', 'store_name', '店舗名'],
  ['m_store', 'area', '出店エリア(関東/関西/中部/全国)'],
  ['m_store', 'store_type', '店舗形態(路面店/モール/EC)'],
  ['m_store', 'open_date', '開店日'],

  ['m_supplier', null, '仕入先マスタ。商品の調達元と納品リードタイムを管理する'],
  ['m_supplier', 'supplier_cd', '仕入先コード(主キー)'],
  ['m_supplier', 'supplier_name', '仕入先名'],
  ['m_supplier', 'region', '仕入先の拠点地域'],
  ['m_supplier', 'lead_time_days', '発注から納品までのリードタイム(日数)'],

  ['m_product', null, '商品マスタ。販売商品の価格・原価・仕入先を管理する'],
  ['m_product', 'product_cd', '商品コード(主キー)'],
  ['m_product', 'product_name', '商品名'],
  ['m_product', 'category', '商品カテゴリ(飲料/菓子/食品/日用品)'],
  ['m_product', 'price', '販売価格(税抜・円)'],
  ['m_product', 'cost', '仕入原価(円)'],
  ['m_product', 'supplier_cd', '仕入先コード(m_supplier を参照)'],

  ['m_member', null, '会員マスタ。ポイント会員の属性とランクを管理する'],
  ['m_member', 'member_cd', '会員コード(主キー)'],
  ['m_member', 'member_name', '会員氏名'],
  ['m_member', 'rank', '会員ランク(ゴールド/シルバー/ブロンズ)'],
  ['m_member', 'joined_date', '入会日'],
  ['m_member', 'points', '保有ポイント数'],

  ['t_sales', null, '売上明細トランザクション。1行=1商品の販売実績'],
  ['t_sales', 'sales_no', '売上伝票番号(主キー)'],
  ['t_sales', 'store_cd', '販売店舗コード(m_store を参照)'],
  ['t_sales', 'product_cd', '商品コード(m_product を参照)'],
  ['t_sales', 'member_cd', '会員コード(m_member を参照。非会員購買は NULL)'],
  ['t_sales', 'qty', '販売数量'],
  ['t_sales', 'amount', '販売金額合計(円)'],
  ['t_sales', 'sales_date', '販売日'],

  ['t_stock', null, '店舗在庫。店舗×商品ごとの現在庫数と安全在庫を管理する'],
  ['t_stock', 'stock_id', '在庫レコードID(主キー)'],
  ['t_stock', 'store_cd', '店舗コード(m_store を参照)'],
  ['t_stock', 'product_cd', '商品コード(m_product を参照)'],
  ['t_stock', 'stock_qty', '現在庫数'],
  ['t_stock', 'safety_stock', '安全在庫数(現在庫がこれを下回ると要補充)'],
  ['t_stock', 'updated_at', '在庫更新日'],
]

const stores = [
  ['ST-01', '新宿本店',       '関東', '路面店', '2018-03-01'],
  ['ST-02', '梅田店',         '関西', 'モール', '2019-09-15'],
  ['ST-03', '名古屋栄店',     '中部', 'モール', '2021-04-10'],
  ['ST-04', 'オンラインストア', '全国', 'EC',    '2020-06-01'],
]

const suppliers = [
  ['SP-01', '北関東食品',       '関東', 3],
  ['SP-02', '西日本ドリンク',   '関西', 5],
  ['SP-03', '中央雑貨商会',     '関東', 10],
]

const products = [
  ['PD-101', 'プレミアム緑茶 500ml',     '飲料',   160,  90,  'SP-02'],
  ['PD-102', '炭酸水レモン 500ml',       '飲料',   110,  60,  'SP-02'],
  ['PD-201', 'チョコビスケット12枚入',   '菓子',   240, 140,  'SP-01'],
  ['PD-202', 'ポテトチップスうす塩',     '菓子',   180, 100,  'SP-01'],
  ['PD-203', 'グミアソート',             '菓子',   150,  80,  'SP-01'],
  ['PD-301', 'カップ麺しょうゆ',         '食品',   220, 130,  'SP-01'],
  ['PD-302', 'レトルトカレー中辛',       '食品',   350, 210,  'SP-01'],
  ['PD-401', 'ボックスティッシュ5個組',  '日用品', 480, 300,  'SP-03'],
  ['PD-402', 'キッチンスポンジ3個',      '日用品', 260, 130,  'SP-03'],
  ['PD-403', 'アルカリ乾電池 単3 4本',   '日用品', 520, 280,  'SP-03'],
]

const members = [
  ['MB-001', '佐藤 花子', 'ゴールド', '2019-05-20', 12400],
  ['MB-002', '鈴木 一郎', 'シルバー', '2021-11-02',  4300],
  ['MB-003', '高橋 美咲', 'ゴールド', '2020-02-14',  9800],
  ['MB-004', '田中 健太', 'ブロンズ', '2024-08-30',   600],
  ['MB-005', '伊藤 直樹', 'シルバー', '2022-07-07',  3100],
]

const sales = [
  // 7月第1週: 新宿本店は飲料が好調、EC は日用品のまとめ買いが伸びている
  ['SL-0001', 'ST-01', 'PD-101', 'MB-001', 3,   480, '2026-07-01'],
  ['SL-0002', 'ST-01', 'PD-201', 'MB-002', 2,   480, '2026-07-01'],
  ['SL-0003', 'ST-02', 'PD-302', null,     1,   350, '2026-07-01'],
  ['SL-0004', 'ST-04', 'PD-401', 'MB-003', 4,  1920, '2026-07-02'],
  ['SL-0005', 'ST-01', 'PD-102', null,     2,   220, '2026-07-02'],
  ['SL-0006', 'ST-03', 'PD-202', 'MB-004', 3,   540, '2026-07-02'],
  ['SL-0007', 'ST-02', 'PD-101', 'MB-005', 2,   320, '2026-07-03'],
  ['SL-0008', 'ST-04', 'PD-403', 'MB-001', 6,  3120, '2026-07-03'],
  ['SL-0009', 'ST-01', 'PD-301', null,     1,   220, '2026-07-03'],
  ['SL-0010', 'ST-03', 'PD-203', 'MB-002', 4,   600, '2026-07-04'],
  ['SL-0011', 'ST-01', 'PD-101', 'MB-003', 5,   800, '2026-07-04'],
  ['SL-0012', 'ST-02', 'PD-402', null,     2,   520, '2026-07-04'],
  ['SL-0013', 'ST-04', 'PD-302', 'MB-005', 3,  1050, '2026-07-05'],
  ['SL-0014', 'ST-01', 'PD-202', 'MB-001', 2,   360, '2026-07-05'],
  ['SL-0015', 'ST-03', 'PD-101', null,     1,   160, '2026-07-05'],
  ['SL-0016', 'ST-04', 'PD-401', 'MB-003', 8,  3840, '2026-07-06'],
  ['SL-0017', 'ST-02', 'PD-201', 'MB-004', 1,   240, '2026-07-06'],
  ['SL-0018', 'ST-01', 'PD-102', 'MB-002', 6,   660, '2026-07-06'],
  ['SL-0019', 'ST-01', 'PD-403', null,     1,   520, '2026-07-07'],
  ['SL-0020', 'ST-04', 'PD-101', 'MB-001', 12, 1920, '2026-07-07'],
]

// 在庫: 新宿の緑茶とECのティッシュを安全在庫割れにしてある(アラート/AI調査のデモ用)
const stocks = [
  ['SK-0101', 'ST-01', 'PD-101',  8, 30, '2026-07-07'],
  ['SK-0102', 'ST-01', 'PD-102', 45, 30, '2026-07-07'],
  ['SK-0103', 'ST-01', 'PD-201', 60, 20, '2026-07-07'],
  ['SK-0104', 'ST-01', 'PD-301', 25, 15, '2026-07-07'],
  ['SK-0105', 'ST-01', 'PD-403', 18, 10, '2026-07-07'],
  ['SK-0201', 'ST-02', 'PD-101', 40, 25, '2026-07-07'],
  ['SK-0202', 'ST-02', 'PD-302', 30, 15, '2026-07-07'],
  ['SK-0203', 'ST-02', 'PD-402', 22, 10, '2026-07-07'],
  ['SK-0301', 'ST-03', 'PD-202', 35, 20, '2026-07-07'],
  ['SK-0302', 'ST-03', 'PD-203', 12, 20, '2026-07-07'],
  ['SK-0401', 'ST-04', 'PD-401',  6, 40, '2026-07-07'],
  ['SK-0402', 'ST-04', 'PD-403', 55, 30, '2026-07-07'],
]

db.exec('BEGIN')
try {
  const s1 = db.prepare('INSERT INTO m_store VALUES (?,?,?,?,?)')
  for (const r of stores) s1.run(...r)
  const s2 = db.prepare('INSERT INTO m_supplier VALUES (?,?,?,?)')
  for (const r of suppliers) s2.run(...r)
  const s3 = db.prepare('INSERT INTO m_product VALUES (?,?,?,?,?,?)')
  for (const r of products) s3.run(...r)
  const s4 = db.prepare('INSERT INTO m_member VALUES (?,?,?,?,?)')
  for (const r of members) s4.run(...r)
  const s5 = db.prepare('INSERT INTO t_sales VALUES (?,?,?,?,?,?,?)')
  for (const r of sales) s5.run(...r)
  const s6 = db.prepare('INSERT INTO t_stock VALUES (?,?,?,?,?,?)')
  for (const r of stocks) s6.run(...r)
  const s7 = db.prepare('INSERT INTO _catalog_meta VALUES (?,?,?)')
  for (const r of meta) s7.run(...r)
  db.exec('COMMIT')
} catch (e) {
  db.exec('ROLLBACK')
  throw e
}

const counts = {}
for (const t of ['m_store', 'm_supplier', 'm_product', 'm_member', 't_sales', 't_stock']) {
  counts[t] = db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get().c
}
console.log('リテール業務DBを作成しました:', out)
console.table(counts)
console.log('データカタログ画面の「+ 登録」で上記パスを登録してください。')
