// マルチプロジェクト基盤 (spec-04)
// プロジェクト = 独立したSQLiteファイル (server/projects/<id>.db)。
// `db` はProxyで、リクエストコンテキスト(X-Projectヘッダー)のプロジェクト接続へ委譲する。
// これにより既存のサーバーコードは無変更でプロジェクト分離される。
import { DatabaseSync } from 'node:sqlite'
import { AsyncLocalStorage } from 'node:async_hooks'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECTS_DIR = path.join(__dirname, 'projects')
const TRASH_DIR = path.join(PROJECTS_DIR, '.trash')
fs.mkdirSync(PROJECTS_DIR, { recursive: true })

// ---- メタDB(プロジェクト台帳) ----
export const meta = new DatabaseSync(path.join(__dirname, 'meta.db'))
meta.exec('PRAGMA journal_mode = WAL')
meta.exec(`
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT DEFAULT '📁',
  description TEXT DEFAULT '',
  template TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
`)

// ---- 旧 data.db の自動移行(初回のみ) ----
{
  const legacy = path.join(__dirname, 'data.db')
  const registered = meta.prepare('SELECT id FROM projects WHERE id=?').get('manufacturing')
  if (fs.existsSync(legacy) && !registered) {
    for (const suf of ['', '-wal', '-shm']) {
      const src = legacy + suf
      if (fs.existsSync(src)) fs.renameSync(src, path.join(PROJECTS_DIR, 'manufacturing.db' + suf))
    }
    console.log('[db] 既存の data.db を projects/manufacturing.db へ移行しました')
  }
  if (!registered) {
    meta.prepare('INSERT OR IGNORE INTO projects (id,name,icon,description,template,created_at) VALUES (?,?,?,?,?,?)')
      .run('manufacturing', '製造業デモ', '🏭', 'サプライチェーン管理のデモプロジェクト', 'manufacturing-demo', new Date().toISOString())
  }
}

export function listProjectsMeta() {
  const projects = meta.prepare('SELECT * FROM projects ORDER BY created_at').all()
  return projects.map((p) => {
    try {
      const conn = getConn(p.id)
      const typeCount = conn.prepare('SELECT COUNT(*) AS c FROM object_types').get().c
      const objectCount = conn.prepare('SELECT COUNT(*) AS c FROM objects').get().c
      return { ...p, typeCount, objectCount }
    } catch {
      return { ...p, typeCount: 0, objectCount: 0 }
    }
  })
}
export function defaultProjectId() {
  return meta.prepare('SELECT id FROM projects ORDER BY created_at LIMIT 1').get()?.id || 'manufacturing'
}

// ---- 接続プール + リクエストコンテキスト ----
const als = new AsyncLocalStorage()
const conns = new Map()

export function getConn(projectId) {
  if (conns.has(projectId)) return conns.get(projectId)
  const p = meta.prepare('SELECT * FROM projects WHERE id=?').get(projectId)
  if (!p) throw Object.assign(new Error(`プロジェクト「${projectId}」が見つかりません`), { code: 404 })
  const conn = new DatabaseSync(path.join(PROJECTS_DIR, projectId + '.db'))
  conn.exec('PRAGMA journal_mode = WAL')
  initSchema(conn)
  if (p.template !== 'blank') initSeeds(conn)
  conns.set(projectId, conn)
  return conn
}

export function runWithProject(projectId, fn) {
  return als.run({ projectId, conn: getConn(projectId) }, fn)
}
export function currentProjectId() {
  return als.getStore()?.projectId || defaultProjectId()
}
function currentConn() {
  return als.getStore()?.conn || getConn(defaultProjectId())
}

// db Proxy: 現在のプロジェクト接続へ委譲(スケジューラ等のコンテキスト外は既定PJ)
export const db = new Proxy({}, {
  get(_, prop) {
    const c = currentConn()
    const v = c[prop]
    return typeof v === 'function' ? v.bind(c) : v
  },
})

// ---- プロジェクト操作 ----
const SLUG_RE = /^[a-z][a-z0-9-]{1,30}$/

export function createProjectMeta({ id, name, icon = '📁', description = '', template = 'blank' }) {
  if (!id || !name) throw Object.assign(new Error('id と name は必須です'), { code: 400 })
  if (!SLUG_RE.test(id)) throw Object.assign(new Error('id は英小文字で始まる英数字とハイフン(2〜31文字)にしてください'), { code: 400 })
  if (!['blank', 'manufacturing-demo'].includes(template)) throw Object.assign(new Error('未対応のテンプレートです'), { code: 400 })
  if (meta.prepare('SELECT id FROM projects WHERE id=?').get(id)) throw Object.assign(new Error('同じIDのプロジェクトが既に存在します'), { code: 409 })
  meta.prepare('INSERT INTO projects (id,name,icon,description,template,created_at) VALUES (?,?,?,?,?,?)')
    .run(id, name, icon, description, template, new Date().toISOString())
  getConn(id) // ファイル作成+スキーマ(+テンプレートシード)を即時初期化
  return meta.prepare('SELECT * FROM projects WHERE id=?').get(id)
}

export function deleteProjectMeta(id) {
  if (!meta.prepare('SELECT id FROM projects WHERE id=?').get(id)) throw Object.assign(new Error('プロジェクトが見つかりません'), { code: 404 })
  if (meta.prepare('SELECT COUNT(*) AS c FROM projects').get().c <= 1) throw Object.assign(new Error('最後のプロジェクトは削除できません'), { code: 400 })
  conns.get(id)?.close()
  conns.delete(id)
  fs.mkdirSync(TRASH_DIR, { recursive: true })
  const stamp = Date.now()
  for (const suf of ['', '-wal', '-shm']) {
    const src = path.join(PROJECTS_DIR, id + '.db' + suf)
    if (fs.existsSync(src)) fs.renameSync(src, path.join(TRASH_DIR, `${id}.${stamp}.db${suf}`))
  }
  meta.prepare('DELETE FROM projects WHERE id=?').run(id)
}

export function cloneProjectMeta(id, newId, newName, includeData = false) {
  if (!SLUG_RE.test(newId)) throw Object.assign(new Error('id は英小文字で始まる英数字とハイフン(2〜31文字)にしてください'), { code: 400 })
  if (meta.prepare('SELECT id FROM projects WHERE id=?').get(newId)) throw Object.assign(new Error('同じIDのプロジェクトが既に存在します'), { code: 409 })
  const src = meta.prepare('SELECT * FROM projects WHERE id=?').get(id)
  if (!src) throw Object.assign(new Error('複製元プロジェクトが見つかりません'), { code: 404 })
  meta.prepare('INSERT INTO projects (id,name,icon,description,template,created_at) VALUES (?,?,?,?,?,?)')
    .run(newId, newName || src.name + ' (複製)', src.icon, src.description, `clone:${id}`, new Date().toISOString())
  const dstConn = getConn(newId)
  if (includeData) {
    const srcConn = getConn(id)
    for (const tbl of ['objects', 'connectors', 'pipelines', 'rules', 'actions', 'action_logs', 'proposals', 'agent_runs', 'pages', 'object_views', 'agents', 'logic_functions', 'eval_suites', 'eval_cases', 'eval_runs', 'notifications', 'import_mappings']) {
      const rows = srcConn.prepare(`SELECT * FROM ${tbl}`).all()
      if (!rows.length) continue
      const cols = Object.keys(rows[0]).filter((c) => c !== 'id').join(',')
      const placeholders = cols.split(',').map(() => '?').join(',')
      const insertIds = tbl === 'objects' ? '' : 'id,'
      const selectCols = tbl === 'objects' ? cols : Object.keys(rows[0]).filter((c) => c !== 'id').join(',')
      if (tbl === 'objects') {
        for (const r of rows) {
          dstConn.prepare('INSERT INTO objects (id,type_id,data) VALUES (?,?,?)').run(r.id, r.type_id, r.data)
        }
      } else {
        const stmt = dstConn.prepare(`INSERT INTO ${tbl} (${cols}) VALUES (${placeholders})`)
        for (const r of rows) {
          const vals = Object.keys(r).filter((k) => k !== 'id').map((k) => r[k])
          stmt.run(...vals)
        }
      }
    }
    // スキーマをコピー (オブジェクトタイプ・プロパティ・リンクは data に含まれるが既存DBからの直接コピー)
    for (const tbl of ['object_types', 'properties', 'link_types']) {
      const rows = srcConn.prepare(`SELECT * FROM ${tbl}`).all()
      if (!rows.length) continue
      const cols = Object.keys(rows[0]).join(',')
      const placeholders = cols.split(',').map(() => '?').join(',')
      const stmt = dstConn.prepare(`INSERT OR IGNORE INTO ${tbl} (${cols}) VALUES (${placeholders})`)
      for (const r of rows) stmt.run(...Object.values(r))
    }
  }
  return meta.prepare('SELECT * FROM projects WHERE id=?').get(newId)
}

export function exportProjectPath(id) {
  if (!meta.prepare('SELECT id FROM projects WHERE id=?').get(id)) throw Object.assign(new Error('プロジェクトが見つかりません'), { code: 404 })
  return path.join(PROJECTS_DIR, id + '.db')
}

// ---- スキーマ(全プロジェクト共通・冪等) ----
function initSchema(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS object_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT DEFAULT '📄',
  color TEXT DEFAULT '#2d72d2'
);
CREATE TABLE IF NOT EXISTS properties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type_id TEXT NOT NULL REFERENCES object_types(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  kind TEXT DEFAULT 'string',
  UNIQUE(type_id, key)
);
CREATE TABLE IF NOT EXISTS link_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_type TEXT NOT NULL REFERENCES object_types(id) ON DELETE CASCADE,
  to_type TEXT NOT NULL REFERENCES object_types(id) ON DELETE CASCADE,
  label TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS objects (
  id TEXT NOT NULL,
  type_id TEXT NOT NULL REFERENCES object_types(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  PRIMARY KEY (id, type_id)
);
CREATE TABLE IF NOT EXISTS connectors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  config TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS pipelines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  nodes TEXT NOT NULL DEFAULT '[]',
  edges TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS pipeline_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pipeline_id INTEGER NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  status TEXT NOT NULL,
  logs TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  object_type TEXT NOT NULL,
  key TEXT NOT NULL,
  op TEXT NOT NULL,
  value TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning',
  message TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  action_id INTEGER,
  auto_propose INTEGER NOT NULL DEFAULT 0,
  action_params TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS proposals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  rule_id INTEGER,
  action_id INTEGER NOT NULL,
  object_type TEXT NOT NULL,
  object_id TEXT NOT NULL,
  params TEXT NOT NULL DEFAULT '{}',
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE TABLE IF NOT EXISTS agent_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trigger_type TEXT NOT NULL,
  rule_id INTEGER,
  object_id TEXT,
  status TEXT NOT NULL DEFAULT 'running',
  summary TEXT NOT NULL DEFAULT '',
  steps TEXT NOT NULL DEFAULT '[]',
  proposal_ids TEXT NOT NULL DEFAULT '[]',
  started_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE TABLE IF NOT EXISTS actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  object_type TEXT NOT NULL,
  params TEXT NOT NULL DEFAULT '[]',
  validations TEXT NOT NULL DEFAULT '[]',
  effects TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS action_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action_id INTEGER,
  action_name TEXT NOT NULL,
  object_type TEXT NOT NULL,
  object_id TEXT NOT NULL,
  params TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  executed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  icon TEXT DEFAULT '📄',
  layout TEXT NOT NULL DEFAULT '[]',
  created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS object_views (
  type_id TEXT PRIMARY KEY REFERENCES object_types(id) ON DELETE CASCADE,
  layout TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  system_prompt TEXT NOT NULL,
  allowed_tools TEXT DEFAULT '[]',
  allowed_types TEXT DEFAULT '[]',
  allowed_action_ids TEXT DEFAULT '[]',
  provider TEXT DEFAULT '',
  model TEXT DEFAULT '',
  enabled INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS logic_functions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  steps TEXT NOT NULL DEFAULT '[]',
  created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS eval_suites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  target_kind TEXT NOT NULL,
  target_id INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS eval_cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  suite_id INTEGER REFERENCES eval_suites(id) ON DELETE CASCADE,
  input TEXT NOT NULL,
  criteria TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS eval_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  suite_id INTEGER REFERENCES eval_suites(id) ON DELETE CASCADE,
  provider TEXT, model TEXT,
  started_at TEXT, finished_at TEXT,
  results TEXT DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT DEFAULT '',
  link TEXT DEFAULT '',
  read INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS demo_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS import_mappings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL DEFAULT '',
  connector_id INTEGER REFERENCES connectors(id) ON DELETE CASCADE,
  type_id TEXT NOT NULL,
  id_source TEXT NOT NULL DEFAULT 'auto',
  mapping TEXT NOT NULL DEFAULT '[]',
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS catalog_tables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  source TEXT DEFAULT 'manual',
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS catalog_columns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  table_id INTEGER REFERENCES catalog_tables(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT DEFAULT 'string',
  sample_values TEXT DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS ontology_mappings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type_id TEXT NOT NULL,
  table_id INTEGER REFERENCES catalog_tables(id) ON DELETE CASCADE,
  column_mapping TEXT NOT NULL DEFAULT '[]',
  created_at TEXT
);
`)
  // 既存DB向けマイグレーション
  try { db.exec('ALTER TABLE rules ADD COLUMN action_id INTEGER') } catch { /* 既に存在 */ }
  try { db.exec('ALTER TABLE rules ADD COLUMN auto_propose INTEGER NOT NULL DEFAULT 0') } catch { /* 既に存在 */ }
  try { db.exec("ALTER TABLE rules ADD COLUMN action_params TEXT NOT NULL DEFAULT '{}'") } catch { /* 既に存在 */ }
  try { db.exec('ALTER TABLE rules ADD COLUMN agent_investigate INTEGER NOT NULL DEFAULT 0') } catch { /* 既に存在 */ }
  try { db.exec('ALTER TABLE rules ADD COLUMN agent_id INTEGER') } catch { /* 既に存在 */ }
  try { db.exec('ALTER TABLE catalog_columns ADD COLUMN description TEXT DEFAULT ""') } catch { /* 既に存在 */ }
  try { db.exec('ALTER TABLE agent_runs ADD COLUMN agent_id INTEGER') } catch { /* 既に存在 */ }
  try { db.exec("ALTER TABLE pipelines ADD COLUMN schedule TEXT DEFAULT ''") } catch { /* 既に存在 */ }
  try { db.exec("ALTER TABLE pipelines ADD COLUMN last_scheduled_at TEXT") } catch { /* 既に存在 */ }
}

// ---- クエリヘルパー(現在のプロジェクトに対して動作) ----
export function getOntology() {
  const types = db.prepare('SELECT * FROM object_types').all().map((t) => ({
    ...t,
    properties: db.prepare('SELECT id,key,label,kind FROM properties WHERE type_id = ? ORDER BY id').all(t.id),
    objectCount: db.prepare('SELECT COUNT(*) AS c FROM objects WHERE type_id = ?').get(t.id).c,
  }))
  const links = db.prepare('SELECT * FROM link_types').all()
  return { types, links }
}

export function getObjects(typeId) {
  return db.prepare('SELECT id, data FROM objects WHERE type_id = ?').all(typeId)
    .map((r) => ({ id: r.id, ...JSON.parse(r.data) }))
}

export const getSetting = (k) =>
  db.prepare('SELECT value FROM settings WHERE key=?').get(k)?.value ?? null
export const setSetting = (k, v) =>
  db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v))

export function getAgent(id) {
  const a = db.prepare('SELECT * FROM agents WHERE id=?').get(Number(id))
  if (!a) return null
  return {
    ...a,
    allowed_tools: JSON.parse(a.allowed_tools || '[]'),
    allowed_types: JSON.parse(a.allowed_types || '[]'),
    allowed_action_ids: JSON.parse(a.allowed_action_ids || '[]'),
  }
}

// ---- テンプレートシード(manufacturing-demo)。引数の db は対象プロジェクトの接続 ----
function initSeeds(db) {
  const count = db.prepare('SELECT COUNT(*) AS c FROM object_types').get().c
  if (count === 0) {
    const types = [
      { id: 'plant',    name: '工場', icon: '🏭', color: '#2d72d2' },
      { id: 'product',  name: '製品', icon: '📦', color: '#29a634' },
      { id: 'order',    name: '注文', icon: '🧾', color: '#c87619' },
      { id: 'shipment', name: '配送', icon: '🚚', color: '#9179f2' },
      { id: 'customer', name: '顧客', icon: '🏢', color: '#cd4246' },
    ]
    const props = {
      plant:    [['name','名称'],['location','所在地'],['capacity','生産能力/月','number'],['utilization','稼働率','number'],['status','ステータス']],
      product:  [['name','名称'],['category','カテゴリ'],['unitPrice','単価','number'],['stock','在庫数','number'],['plantId','製造工場']],
      order:    [['customerId','顧客'],['productId','製品'],['qty','数量','number'],['amount','金額','number'],['date','受注日'],['status','ステータス']],
      shipment: [['orderId','注文'],['plantId','出荷元工場'],['carrier','配送業者'],['eta','到着予定'],['status','ステータス']],
      customer: [['name','名称'],['industry','業種'],['region','地域'],['revenue','取引額(累計)','number']],
    }
    const links = [
      ['plant','product','製造する'], ['customer','order','発注する'], ['order','product','含む'],
      ['order','shipment','出荷される'], ['shipment','plant','出荷元'],
    ]
    const objects = {
      plant: [
        { id:'PL-001', name:'横浜第一工場', location:'神奈川県横浜市', capacity:12000, utilization:0.87, status:'稼働中' },
        { id:'PL-002', name:'大阪工場', location:'大阪府堺市', capacity:9000, utilization:0.92, status:'稼働中' },
        { id:'PL-003', name:'福岡工場', location:'福岡県北九州市', capacity:6500, utilization:0.61, status:'一部停止' },
      ],
      product: [
        { id:'PR-100', name:'産業用センサー A1', category:'電子部品', unitPrice:12800, stock:4200, plantId:'PL-001' },
        { id:'PR-200', name:'制御モジュール X5', category:'電子部品', unitPrice:45000, stock:860, plantId:'PL-001' },
        { id:'PR-300', name:'油圧バルブ V2', category:'機械部品', unitPrice:23500, stock:1500, plantId:'PL-002' },
        { id:'PR-400', name:'サーボモーター M8', category:'機械部品', unitPrice:68000, stock:320, plantId:'PL-002' },
        { id:'PR-500', name:'樹脂ハウジング H3', category:'樹脂成形', unitPrice:3400, stock:9800, plantId:'PL-003' },
      ],
      order: [
        { id:'OR-2481', customerId:'CU-01', productId:'PR-200', qty:120, amount:5400000, date:'2026-06-28', status:'出荷済' },
        { id:'OR-2482', customerId:'CU-02', productId:'PR-100', qty:800, amount:10240000, date:'2026-06-30', status:'処理中' },
        { id:'OR-2483', customerId:'CU-03', productId:'PR-400', qty:40, amount:2720000, date:'2026-07-01', status:'処理中' },
        { id:'OR-2484', customerId:'CU-01', productId:'PR-300', qty:200, amount:4700000, date:'2026-07-02', status:'遅延' },
        { id:'OR-2485', customerId:'CU-04', productId:'PR-500', qty:3000, amount:10200000, date:'2026-07-03', status:'受付' },
        { id:'OR-2486', customerId:'CU-02', productId:'PR-200', qty:60, amount:2700000, date:'2026-07-05', status:'受付' },
      ],
      shipment: [
        { id:'SH-901', orderId:'OR-2481', plantId:'PL-001', carrier:'ヤマト運輸', eta:'2026-07-04', status:'配達完了' },
        { id:'SH-902', orderId:'OR-2482', plantId:'PL-001', carrier:'佐川急便', eta:'2026-07-08', status:'輸送中' },
        { id:'SH-903', orderId:'OR-2484', plantId:'PL-002', carrier:'日本通運', eta:'2026-07-06', status:'遅延' },
      ],
      customer: [
        { id:'CU-01', name:'東都メカトロニクス', industry:'産業機械', region:'関東', revenue:18500000 },
        { id:'CU-02', name:'関西オートメーション', industry:'FA', region:'関西', revenue:12940000 },
        { id:'CU-03', name:'中部ロボティクス', industry:'ロボット', region:'中部', revenue:2720000 },
        { id:'CU-04', name:'九州プラスチック', industry:'樹脂加工', region:'九州', revenue:10200000 },
      ],
    }

    const insType = db.prepare('INSERT INTO object_types (id,name,icon,color) VALUES (?,?,?,?)')
    const insProp = db.prepare('INSERT INTO properties (type_id,key,label,kind) VALUES (?,?,?,?)')
    const insLink = db.prepare('INSERT INTO link_types (from_type,to_type,label) VALUES (?,?,?)')
    const insObj  = db.prepare('INSERT INTO objects (id,type_id,data) VALUES (?,?,?)')

    db.exec('BEGIN')
    try {
      for (const t of types) insType.run(t.id, t.name, t.icon, t.color)
      for (const [tid, list] of Object.entries(props))
        for (const [key, label, kind] of list) insProp.run(tid, key, label, kind || 'string')
      for (const [f, t, l] of links) insLink.run(f, t, l)
      for (const [tid, list] of Object.entries(objects))
        for (const o of list) insObj.run(o.id, tid, JSON.stringify(o))
      db.exec('COMMIT')
    } catch (e) { db.exec('ROLLBACK'); throw e }
    console.log('[db] サンプルデータをシードしました')
  }

  // ---- コネクタ/パイプラインの初回シード ----
  if (db.prepare('SELECT COUNT(*) AS c FROM pipelines').get().c === 0) {
    const nodes = [
      { id: 'n1', kind: 'source', label: '注文 (オントロジー)', config: { sourceKind: 'ontology', ref: 'order' }, x: 40, y: 60 },
      { id: 'n2', kind: 'source', label: '配送 (オントロジー)', config: { sourceKind: 'ontology', ref: 'shipment' }, x: 40, y: 210 },
      { id: 'n3', kind: 'join', label: '結合 (注文×配送)', config: { leftKey: 'id', rightKey: 'orderId', prefix: 'ship_', mode: 'left' }, x: 290, y: 135 },
      { id: 'n4', kind: 'filter', label: '遅延のみ抽出', config: { key: 'status', op: 'eq', value: '遅延' }, x: 540, y: 135 },
      { id: 'n5', kind: 'output', label: '「遅延注文」へ出力', config: { typeId: 'delayed_order', typeName: '遅延注文', idKey: 'id' }, x: 780, y: 135 },
    ]
    const edges = [['n1', 'n3'], ['n2', 'n3'], ['n3', 'n4'], ['n4', 'n5']]
    db.prepare('INSERT INTO pipelines (name,nodes,edges) VALUES (?,?,?)')
      .run('delay-risk-detection', JSON.stringify(nodes), JSON.stringify(edges))
  }

  if (db.prepare('SELECT COUNT(*) AS c FROM connectors').get().c === 0) {
    const rows = [
      { id: 'OR-2487', customerId: 'CU-03', productId: 'PR-100', qty: 500, amount: 6400000, date: '2026-07-04', status: '受付' },
      { id: 'OR-2488', customerId: 'CU-01', productId: 'PR-500', qty: 1200, amount: 4080000, date: '2026-07-05', status: '受付' },
      { id: 'OR-2489', customerId: 'CU-04', productId: 'PR-300', qty: 80, amount: 1880000, date: '2026-07-06', status: '受付' },
    ]
    db.prepare('INSERT INTO connectors (name,kind,config) VALUES (?,?,?)')
      .run('ERP 7月注文エクスポート (サンプルCSV)', 'csv', JSON.stringify({ rows }))
  }

  // ---- ルール/アクションの初回シード ----
  if (db.prepare('SELECT COUNT(*) AS c FROM rules').get().c === 0) {
    const seedRules = [
      ['在庫僅少', 'product', 'stock', 'lt', '500', 'warning', '{name} の在庫が {stock} 個(安全在庫 500 未満)', 2, 1, '{"qty":1000}', 0],
      ['注文遅延', 'order', 'status', 'eq', '遅延', 'critical', '注文 {id}({qty} 個 / ¥{amount})が遅延しています', 4, 0, '{}', 1],
      ['工場稼働低下', 'plant', 'utilization', 'lt', '0.7', 'warning', '{name} の稼働率が低下しています({utilization})', null, 0, '{}', 0],
    ]
    for (const r of seedRules)
      db.prepare('INSERT INTO rules (name,object_type,key,op,value,severity,message,action_id,auto_propose,action_params,agent_investigate) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(...r)
  }

  {
    const seedActions = [
      {
        name: '注文をキャンセル', object_type: 'order',
        params: [],
        validations: [
          { key: 'status', op: 'ne', value: '出荷済', message: '出荷済の注文はキャンセルできません' },
          { key: 'status', op: 'ne', value: 'キャンセル', message: '既にキャンセル済みです' },
        ],
        effects: [{ op: 'set', key: 'status', value: 'キャンセル' }],
      },
      {
        name: '在庫を補充', object_type: 'product',
        params: [{ key: 'qty', label: '補充数量', kind: 'number' }],
        validations: [],
        effects: [{ op: 'increment', key: 'stock', param: 'qty' }],
      },
      {
        name: '配送を再手配', object_type: 'shipment',
        params: [{ key: 'carrier', label: '新しい配送業者', kind: 'string' }, { key: 'eta', label: '新しい到着予定 (YYYY-MM-DD)', kind: 'string' }],
        validations: [{ key: 'status', op: 'ne', value: '配達完了', message: '配達完了済みの配送は再手配できません' }],
        effects: [{ op: 'set', key: 'carrier', param: 'carrier' }, { op: 'set', key: 'eta', param: 'eta' }, { op: 'set', key: 'status', value: '輸送中' }],
      },
      {
        name: '注文を優先対応にする', object_type: 'order',
        params: [],
        validations: [{ key: 'status', op: 'eq', value: '遅延', message: '遅延中の注文のみ優先対応にできます' }],
        effects: [{ op: 'set', key: 'status', value: '優先対応' }],
      },
      {
        name: '工場を稼働再開する', object_type: 'plant',
        params: [{ key: 'utilization', label: '再開後の稼働率 (0〜1)', kind: 'number' }],
        validations: [{ key: 'status', op: 'ne', value: '稼働中', message: '既に稼働中です' }],
        effects: [{ op: 'set', key: 'status', value: '稼働中' }, { op: 'set', key: 'utilization', param: 'utilization' }],
      },
    ]
    // 冪等シード: 同名アクションがなければ追加(既存DBにも新アクションが入る)
    for (const a of seedActions) {
      if (db.prepare('SELECT id FROM actions WHERE name=?').get(a.name)) continue
      db.prepare('INSERT INTO actions (name,object_type,params,validations,effects) VALUES (?,?,?,?,?)')
        .run(a.name, a.object_type, JSON.stringify(a.params), JSON.stringify(a.validations), JSON.stringify(a.effects))
    }
  }

  // ---- オントロジー拡張 (v0.7): サプライヤー / 部品 / 設備 / 品質インシデント ----
  {
    const ensureType = (t, props, objects) => {
      if (!db.prepare('SELECT id FROM object_types WHERE id=?').get(t.id)) {
        db.prepare('INSERT INTO object_types (id,name,icon,color) VALUES (?,?,?,?)').run(t.id, t.name, t.icon, t.color)
        for (const [key, label, kind] of props)
          db.prepare('INSERT INTO properties (type_id,key,label,kind) VALUES (?,?,?,?)').run(t.id, key, label, kind || 'string')
        for (const o of objects)
          db.prepare('INSERT INTO objects (id,type_id,data) VALUES (?,?,?)').run(o.id, t.id, JSON.stringify(o))
      }
    }
    const ensureLink = (from, to, label) => {
      if (!db.prepare('SELECT id FROM link_types WHERE from_type=? AND to_type=? AND label=?').get(from, to, label))
        db.prepare('INSERT INTO link_types (from_type,to_type,label) VALUES (?,?,?)').run(from, to, label)
    }

    ensureType(
      { id: 'supplier', name: 'サプライヤー', icon: '🤝', color: '#d1980b' },
      [['name','名称'],['region','地域'],['reliability','納期遵守率','number'],['leadTimeDays','リードタイム(日)','number']],
      [
        { id: 'SUP-01', name: '東海精工',       region: '中部', reliability: 0.96, leadTimeDays: 7 },
        { id: 'SUP-02', name: '関西精密部品',   region: '関西', reliability: 0.72, leadTimeDays: 21 },
        { id: 'SUP-03', name: '北陸シール工業', region: '北陸', reliability: 0.88, leadTimeDays: 10 },
      ])

    ensureType(
      { id: 'part', name: '部品', icon: '🔩', color: '#00a396' },
      [['name','名称'],['supplierId','供給元'],['productId','使用先製品'],['stock','在庫数','number'],['unitCost','単価','number']],
      [
        { id: 'PT-101', name: '高精度ベアリング', supplierId: 'SUP-02', productId: 'PR-400', stock: 180,  unitCost: 4200 },
        { id: 'PT-102', name: 'モーターコイル',   supplierId: 'SUP-01', productId: 'PR-400', stock: 2400, unitCost: 1800 },
        { id: 'PT-105', name: '耐油シールリング', supplierId: 'SUP-03', productId: 'PR-300', stock: 900,  unitCost: 350 },
        { id: 'PT-110', name: '制御基板',         supplierId: 'SUP-01', productId: 'PR-200', stock: 1500, unitCost: 6500 },
        { id: 'PT-120', name: '樹脂ペレット原料', supplierId: 'SUP-02', productId: 'PR-500', stock: 5000, unitCost: 120 },
      ])

    ensureType(
      { id: 'equipment', name: '設備', icon: '⚙️', color: '#7961db' },
      [['name','名称'],['plantId','設置工場'],['status','ステータス'],['healthScore','ヘルススコア','number'],['lastMaintenance','最終保守日']],
      [
        { id: 'EQ-001', name: '射出成形機1号', plantId: 'PL-003', status: '故障',   healthScore: 0.31, lastMaintenance: '2026-03-15' },
        { id: 'EQ-002', name: '射出成形機2号', plantId: 'PL-003', status: '稼働',   healthScore: 0.74, lastMaintenance: '2026-05-20' },
        { id: 'EQ-003', name: 'CNC旋盤A',      plantId: 'PL-002', status: '稼働',   healthScore: 0.58, lastMaintenance: '2026-02-10' },
        { id: 'EQ-004', name: '組立ラインα',   plantId: 'PL-001', status: '稼働',   healthScore: 0.91, lastMaintenance: '2026-06-01' },
        { id: 'EQ-005', name: '検査装置X',     plantId: 'PL-002', status: '稼働',   healthScore: 0.66, lastMaintenance: '2026-04-18' },
      ])

    ensureType(
      { id: 'incident', name: '品質インシデント', icon: '🚨', color: '#db3737' },
      [['productId','対象製品'],['severity','深刻度'],['date','発生日'],['description','内容']],
      [
        { id: 'IN-01', productId: 'PR-300', severity: '中', date: '2026-06-20', description: '油圧バルブからの微小な油漏れ報告。シール部品の不良疑い' },
        { id: 'IN-02', productId: 'PR-300', severity: '中', date: '2026-07-01', description: '同型バルブで油漏れが再発。特定ロットの部品起因の可能性' },
        { id: 'IN-03', productId: 'PR-100', severity: '低', date: '2026-05-11', description: '出荷梱包の不備。製品品質への影響なし' },
      ])

    ensureLink('supplier', 'part', '供給する')
    ensureLink('part', 'product', '使用される')
    ensureLink('plant', 'equipment', '保有する')
    ensureLink('product', 'incident', '発生した')

    // 追加アクション(冪等)
    const ensureAction = (a) => {
      if (db.prepare('SELECT id FROM actions WHERE name=?').get(a.name)) return
      db.prepare('INSERT INTO actions (name,object_type,params,validations,effects) VALUES (?,?,?,?,?)')
        .run(a.name, a.object_type, JSON.stringify(a.params), JSON.stringify(a.validations), JSON.stringify(a.effects))
    }
    ensureAction({
      name: '部品を緊急発注', object_type: 'part',
      params: [{ key: 'qty', label: '発注数量', kind: 'number' }],
      validations: [],
      effects: [{ op: 'increment', key: 'stock', param: 'qty' }],
    })
    ensureAction({
      name: '設備を保守申請', object_type: 'equipment',
      params: [],
      validations: [{ key: 'status', op: 'ne', value: '保守中', message: '既に保守中です' }],
      effects: [{ op: 'set', key: 'status', value: '保守中' }],
    })

    // 追加ルール(冪等・Agent調査ON)
    const ensureRule = (name, cols) => {
      if (db.prepare('SELECT id FROM rules WHERE name=?').get(name)) return
      db.prepare('INSERT INTO rules (name,object_type,key,op,value,severity,message,action_id,auto_propose,action_params,agent_investigate) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .run(name, ...cols)
    }
    const partActionId = db.prepare('SELECT id FROM actions WHERE name=?').get('部品を緊急発注')?.id ?? null
    const eqActionId = db.prepare('SELECT id FROM actions WHERE name=?').get('設備を保守申請')?.id ?? null
    ensureRule('部品在庫僅少', ['part', 'stock', 'lt', '300', 'warning', '部品 {name}({id})の在庫が {stock} 個に低下', partActionId, 0, '{"qty":500}', 1])
    ensureRule('設備ヘルス低下', ['equipment', 'healthScore', 'lt', '0.6', 'warning', '設備 {name}({plantId})のヘルススコアが {healthScore} に低下', eqActionId, 0, '{}', 1])
    ensureRule('サプライヤー信頼度低下', ['supplier', 'reliability', 'lt', '0.8', 'warning', '{name} の納期遵守率が {reliability} に低下(リードタイム {leadTimeDays} 日)', null, 0, '{}', 1])
  }

  // ---- spec-03 シード(ページ / Object View) ----
  if (db.prepare('SELECT COUNT(*) AS c FROM pages').get().c === 0) {
    const now = new Date().toISOString()
    const delayCockpit = [
      [{ "widget": "kpi", "title": "遅延件数", "typeId": "order", "agg": "count", "filter": { "key": "status", "op": "eq", "value": "遅延" } }],
      [{ "widget": "kpi", "title": "遅延金額合計", "typeId": "order", "agg": "sum", "property": "amount", "filter": { "key": "status", "op": "eq", "value": "遅延" } }],
      [
        { "widget": "objectTable", "typeId": "order", "filter": { "key": "status", "op": "eq", "value": "遅延" }, "columns": ["id", "customerId", "amount", "date", "status"] },
        { "widget": "alertList", "ruleIds": [] }
      ],
      [{ "widget": "proposalList", "source": "Agent" }]
    ]
    const procurementRisk = [
      [{ "widget": "objectTable", "typeId": "supplier", "columns": ["name", "region", "reliability", "leadTimeDays"] }],
      [
        { "widget": "chart", "typeId": "part", "groupBy": "productId", "agg": "count" },
        { "widget": "kpi", "title": "部品在庫リスク数", "typeId": "part", "agg": "count", "filter": { "key": "stock", "op": "lt", "value": "300" } }
      ],
      [{ "widget": "actionButton", "actionName": "部品を緊急発注" }]
    ]

    const insPage = db.prepare('INSERT INTO pages (name,icon,layout,created_at,updated_at) VALUES (?,?,?,?,?)')
    insPage.run('遅延対応コックピット', '🛩️', JSON.stringify(delayCockpit), now, now)
    insPage.run('調達リスク監視', '🔍', JSON.stringify(procurementRisk), now, now)
  }

  if (db.prepare('SELECT COUNT(*) AS c FROM object_views').get().c === 0) {
    const orderView = [
      { "kind": "properties", "keys": ["id", "customerId", "productId", "qty", "amount", "date", "status"] },
      { "kind": "related", "linkType": "order", "direction": "from", "label": "関連配送" },
      { "kind": "related", "linkType": "customer", "direction": "to", "label": "関連顧客" },
      { "kind": "actions", "label": "アクション" },
      { "kind": "alerts", "label": "関連アラート" }
    ]
    db.prepare('INSERT INTO object_views (type_id,layout) VALUES (?,?)').run('order', JSON.stringify(orderView))
  }

  // ---- エージェントの冪等シード(名前で存在チェック) ----
  {
    const ensureAgent = (a) => {
      if (db.prepare('SELECT id FROM agents WHERE name=?').get(a.name)) return
      db.prepare('INSERT INTO agents (name,description,system_prompt,allowed_tools,allowed_types,allowed_action_ids,provider,model) VALUES (?,?,?,?,?,?,?,?)')
        .run(a.name, a.description, a.system_prompt, JSON.stringify(a.allowed_tools || []),
             JSON.stringify(a.allowed_types || []), JSON.stringify(a.allowed_action_ids || []), a.provider || '', a.model || '')
    }
    const actId = (name) => db.prepare('SELECT id FROM actions WHERE name=?').get(name)?.id
    ensureAgent({
      name: '在庫管理エージェント',
      description: '製品・部品の在庫とサプライヤーを担当。補充と緊急発注のみ提案できる。',
      system_prompt:
        'あなたは在庫管理の専門エージェントです。製品(product)・部品(part)・サプライヤー(supplier)のデータを分析し、' +
        '在庫リスクの検出と補充計画の提案を行ってください。補充量は在庫・需要・リードタイムから根拠を持って算出してください。' +
        '数値は必ずデータに基づき、日本語で簡潔に回答してください。',
      allowed_tools: [],
      allowed_types: ['product', 'part', 'supplier'],
      allowed_action_ids: [actId('在庫を補充'), actId('部品を緊急発注')].filter(Boolean),
    })
    ensureAgent({
      name: '遅延対応エージェント',
      description: '注文・配送・顧客を担当。再手配と優先対応のみ提案できる。',
      system_prompt:
        'あなたは受注・配送の遅延対応の専門エージェントです。注文(order)・配送(shipment)・顧客(customer)のデータから' +
        '遅延の影響と対応策を分析してください。顧客の重要度(累計取引額)を考慮して優先順位を付け、日本語で簡潔に回答してください。',
      allowed_tools: [],
      allowed_types: ['order', 'shipment', 'customer'],
      allowed_action_ids: [actId('配送を再手配'), actId('注文を優先対応にする')].filter(Boolean),
    })
  }

  // ---- サンプルLogic関数とEvalスイートの冪等シード ----
  if (db.prepare('SELECT COUNT(*) AS c FROM logic_functions').get().c === 0) {
    db.prepare('INSERT INTO logic_functions (name,description,steps,created_at,updated_at) VALUES (?,?,?,?,?)')
      .run('遅延注文サマリー', '遅延中の注文を取得し、LLMで対応方針の要約を生成する',
        JSON.stringify([
          { kind: 'tool', tool: 'query_objects', args: { typeId: 'order', filterKey: 'status', filterValue: '遅延' }, as: 'delayed' },
          { kind: 'condition', var: 'delayed.length', op: 'gt', value: '0', thenGoto: 2, elseGoto: 4 },
          { kind: 'llm', prompt: '次の遅延注文データを分析し、対応方針を3行で要約してください:\n{{delayed}}', as: 'summary' },
          { kind: 'output', var: 'summary' },
          { kind: 'output', var: 'delayed' },
        ]), new Date().toISOString(), new Date().toISOString())
  }
  if (db.prepare('SELECT COUNT(*) AS c FROM eval_suites').get().c === 0) {
    const agentId = db.prepare('SELECT id FROM agents WHERE name=?').get('遅延対応エージェント')?.id
    if (agentId) {
      const s = db.prepare('INSERT INTO eval_suites (name,target_kind,target_id) VALUES (?,?,?)')
        .run('遅延対応の基本評価', 'agent', agentId)
      const sid = Number(s.lastInsertRowid)
      const insCase = db.prepare('INSERT INTO eval_cases (suite_id,input,criteria) VALUES (?,?,?)')
      insCase.run(sid, '遅延している注文を教えて', '遅延中の注文ID(OR-2484)に言及していること')
      insCase.run(sid, '遅延注文の顧客への影響は?', '顧客名(東都メカトロニクス)と取引規模に言及していること')
    }
  }
}
