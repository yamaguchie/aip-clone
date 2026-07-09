// データカタログ (SQLite前提):
// kind='sqlite' のコネクタをカタログソースとして扱い、DBファイル内の全テーブルを列挙する。
// 選択したテーブル群+ユーザープロンプトから、LLMがオントロジー(タイプ/プロパティ/リンク/マッピング)を提案し、
// 人間の確認後に適用(タイプ作成+データ取込)する。APIキー未設定時はヒューリスティックのモック提案。
import { DatabaseSync } from 'node:sqlite'
import { db } from './db.js'
import { createLLMMessages, resolveProvider, hasKey } from './llm.js'
import { upsertObjects } from './pipeline.js'
import { logAgentRun } from './ai.js'

const quoteIdent = (name) => '"' + String(name).replace(/"/g, '""') + '"'
const TYPE_ID_RE = /^[a-z][a-z0-9_]*$/

const coerce = (v) => {
  if (v === '' || v === null || v === undefined) return v
  const n = Number(v)
  return Number.isFinite(n) && String(v).trim() !== '' ? n : v
}

function openSource(connectorId) {
  const c = db.prepare("SELECT * FROM connectors WHERE id=? AND kind='sqlite'").get(Number(connectorId))
  if (!c) throw Object.assign(new Error('SQLiteソースが見つかりません'), { code: 404 })
  const config = JSON.parse(c.config)
  if (!config.path) throw Object.assign(new Error('DBファイルパスが設定されていません'), { code: 400 })
  return { connector: c, config, ext: new DatabaseSync(config.path, { readOnly: true }) }
}

// ---- カタログ: 全SQLiteソースのテーブル一覧(列・行数付き) ----
export function listCatalog() {
  const sources = db.prepare("SELECT * FROM connectors WHERE kind='sqlite'").all()
  return sources.map((c) => {
    const config = JSON.parse(c.config)
    let tables = []
    let error = null
    try {
      const ext = new DatabaseSync(config.path, { readOnly: true })
      try {
        // 説明文メタテーブル(_catalog_meta)があれば読み取る。column_name が NULL の行はテーブル説明
        const tableDesc = {}
        const colDesc = {}
        try {
          for (const r of ext.prepare('SELECT table_name, column_name, description FROM _catalog_meta').all()) {
            if (r.column_name) colDesc[`${r.table_name}.${r.column_name}`] = r.description
            else tableDesc[r.table_name] = r.description
          }
        } catch { /* メタテーブルなし */ }

        tables = ext.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != '_catalog_meta'").all()
          .map((t) => {
            const columns = ext.prepare(`PRAGMA table_info(${quoteIdent(t.name)})`).all()
              .map((col) => ({
                name: col.name, type: col.type || '', pk: !!col.pk,
                description: colDesc[`${t.name}.${col.name}`] || '',
              }))
            const rowCount = ext.prepare(`SELECT COUNT(*) AS c FROM ${quoteIdent(t.name)}`).get().c
            return { name: t.name, description: tableDesc[t.name] || '', columns, rowCount }
          })
      } finally { ext.close() }
    } catch (e) { error = e.message }
    return { connectorId: c.id, name: c.name, path: config.path, tables, error }
  })
}

// ---- テーブルのサンプル行 ----
export function getTableRows(connectorId, table, limit = 20) {
  const { ext } = openSource(connectorId)
  try {
    const exists = ext.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(String(table))
    if (!exists) throw Object.assign(new Error(`テーブル ${table} が見つかりません`), { code: 404 })
    return ext.prepare(`SELECT * FROM ${quoteIdent(table)} LIMIT ?`).all(Number(limit))
      .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, coerce(v)])))
  } finally { ext.close() }
}

// ---- オントロジー提案 ----
function gatherContext(connectorId, tables) {
  const catalog = listCatalog().find((s) => s.connectorId === Number(connectorId))
  if (!catalog) throw Object.assign(new Error('ソースが見つかりません'), { code: 404 })
  return tables.map((t) => {
    const info = catalog.tables.find((x) => x.name === t)
    if (!info) throw Object.assign(new Error(`テーブル ${t} が見つかりません`), { code: 404 })
    return { table: t, description: info.description || '', columns: info.columns, rowCount: info.rowCount, sample: getTableRows(connectorId, t, 5) }
  })
}

const sanitizeTypeId = (s) =>
  String(s).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').replace(/^([^a-z])/, 't$1') || 'type'

function validateProposal(p, tableNames) {
  if (!p || !Array.isArray(p.types) || !p.types.length) throw new Error('提案の解析に失敗しました(typesがありません)')
  const ids = new Set()
  for (const t of p.types) {
    t.id = sanitizeTypeId(t.id || t.sourceTable || 'type')
    if (!TYPE_ID_RE.test(t.id) || ids.has(t.id)) t.id = sanitizeTypeId(t.id + '_x')
    ids.add(t.id)
    t.name = t.name || t.id
    t.icon = t.icon || '📄'
    t.color = /^#[0-9a-fA-F]{6}$/.test(t.color || '') ? t.color : '#5c9eed'
    if (t.sourceTable && !tableNames.includes(t.sourceTable)) t.sourceTable = null
    t.properties = (t.properties || []).filter((pr) => pr.key && pr.key !== 'id')
      .map((pr) => ({ key: pr.key, label: pr.label || pr.key, kind: pr.kind === 'number' ? 'number' : 'string' }))
    t.mapping = (t.mapping || []).filter((m) => m.from && m.to)
      .map((m) => ({ from: m.from, to: m.to, cast: ['number', 'trim'].includes(m.cast) ? m.cast : 'string' }))
    t.idSource = t.idSource || 'auto'
  }
  p.links = (p.links || []).filter((l) => ids.has(l.from) && ids.has(l.to) && l.label)
  return p
}

// モック提案: テーブル → タイプ、列 → プロパティ、*_id / *Id 列 → リンク推定
function mockProposal(context, tables) {
  const tableToType = {}
  const types = context.map((c) => {
    const id = sanitizeTypeId(c.table)
    tableToType[c.table] = id
    const pk = c.columns.find((col) => col.pk)?.name
    const idSource = pk || (c.columns.some((col) => col.name === 'id') ? 'id' : 'auto')
    const props = c.columns.filter((col) => col.name !== idSource)
      .map((col) => ({
        key: col.name,
        // 説明文があれば冒頭部分をラベルに採用(「店舗コード(主キー)」→「店舗コード」)
        label: col.description ? String(col.description).split(/[。((]/)[0].slice(0, 20) : col.name,
        kind: /INT|REAL|NUM|DEC|DOUBLE|FLOAT/i.test(col.type) || typeof c.sample[0]?.[col.name] === 'number' ? 'number' : 'string',
      }))
    // テーブル説明の先頭句をタイプ名に採用(「店舗マスタ。実店舗と…」→「店舗マスタ」)
    const typeName = c.description ? String(c.description).split('。')[0].slice(0, 16) : c.table
    return {
      id, name: typeName, icon: '📄', color: '#5c9eed', sourceTable: c.table, idSource,
      properties: props,
      mapping: props.map((p) => ({ from: p.key, to: p.key, cast: p.kind === 'number' ? 'number' : 'string' })),
    }
  })
  const links = []
  const stemOf = (s) => sanitizeTypeId(s).replace(/^(m_|t_|tbl_)/, '').replace(/s$/, '')
  for (const c of context) {
    for (const col of c.columns) {
      const m = col.name.match(/^(.+?)(_id|Id|_cd|_code|_no)$/)
      if (!m) continue
      const stem = stemOf(m[1])
      const refTable = tables.find((t) => t !== c.table && (stemOf(t) === stem || stemOf(t).includes(stem) || stem.includes(stemOf(t))))
      if (refTable) {
        links.push({ from: tableToType[refTable], to: tableToType[c.table], label: '関連する' })
      }
    }
  }
  return { types, links }
}

export async function proposeOntology({ connectorId, tables, prompt = '' }) {
  if (!Array.isArray(tables) || !tables.length) throw Object.assign(new Error('テーブルを1つ以上選択してください'), { code: 400 })
  const context = gatherContext(connectorId, tables)
  const started = new Date().toISOString()

  if (!hasKey(resolveProvider())) {
    const proposal = validateProposal(mockProposal(context, tables), tables)
    return { proposal, mode: 'mock', note: 'APIキー未設定のためヒューリスティック提案です。キーを設定するとプロンプトを反映したLLM提案になります。' }
  }

  const system =
    'あなたはオントロジー設計の専門家です。SQLiteテーブルのスキーマとサンプルデータ、およびユーザーの指示から、' +
    'ビジネスオントロジーを設計し、次のJSONのみを出力してください(説明文は不要):\n' +
    '{"types":[{"id":"英小文字snake_case","name":"日本語表示名","icon":"絵文字1文字","color":"#16進6桁",' +
    '"sourceTable":"元テーブル名","idSource":"IDに使う列名または auto",' +
    '"properties":[{"key":"列に対応するキー","label":"日本語ラベル","kind":"string|number"}],' +
    '"mapping":[{"from":"元列名","to":"プロパティkey","cast":"string|number|trim"}]}],' +
    '"links":[{"from":"タイプid","to":"タイプid","label":"日本語の関係名"}]}\n' +
    'ルール: idはテーブルごとに一意。外部キーらしい列(*_id等)からlinksを推定する。' +
    'propertiesに id は含めない。mapping は取り込む価値のある列をすべて対応付ける。' +
    'テーブル・列に description(説明文)が付与されている場合は、タイプ名・プロパティラベル・リンクの推定に最優先で反映する。' +
    'ユーザーの指示があればテーブルの解釈・命名・粒度に反映する。'
  const user =
    `# ユーザーの指示\n${prompt || '(特になし。テーブル構造から自然なオントロジーを設計してください)'}\n\n` +
    `# 対象テーブル\n${JSON.stringify(context, null, 1).slice(0, 6000)}`

  const res = await createLLMMessages({ system, messages: [{ role: 'user', content: user }], tools: [] })
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('')
  const m = text.match(/\{[\s\S]*\}/)
  if (!m) throw new Error('LLMの応答からJSONを抽出できませんでした: ' + text.slice(0, 200))
  const proposal = validateProposal(JSON.parse(m[0]), tables)

  logAgentRun({
    trigger: 'ontology_proposal', status: 'completed', started,
    summary: `カタログから提案: ${tables.join(', ')} → ${proposal.types.map((t) => t.name).join(', ')}`,
    steps: [{ tool: `対象テーブル: ${tables.join(', ')}` }, { tool: `指示: ${prompt.slice(0, 80) || '(なし)'}` }],
  })
  return { proposal, mode: 'llm' }
}

// ---- 提案の適用: タイプ/プロパティ/リンク作成 + データ取込 ----
export function applyProposal({ connectorId, proposal }) {
  const p = validateProposal(proposal, listCatalog().find((s) => s.connectorId === Number(connectorId))?.tables.map((t) => t.name) || [])
  const summary = []

  for (const t of p.types) {
    // タイプ+プロパティ(冪等)
    if (!db.prepare('SELECT id FROM object_types WHERE id=?').get(t.id)) {
      db.prepare('INSERT INTO object_types (id,name,icon,color) VALUES (?,?,?,?)').run(t.id, t.name, t.icon, t.color)
    }
    for (const pr of t.properties) {
      try {
        db.prepare('INSERT INTO properties (type_id,key,label,kind) VALUES (?,?,?,?)').run(t.id, pr.key, pr.label, pr.kind)
      } catch { /* 既に存在 */ }
    }

    // データ取込(sourceTableがある場合)
    let imported = 0
    if (t.sourceTable) {
      const rows = getTableRows(connectorId, t.sourceTable, 10000).map((r, i) => {
        const o = {}
        for (const m of t.mapping) {
          let v = r[m.from]
          if (m.cast === 'number') v = Number(String(v ?? '').replace(/,/g, ''))
          else if (m.cast === 'trim') v = String(v ?? '').trim()
          o[m.to] = v
        }
        o.id = t.idSource !== 'auto' && r[t.idSource] !== undefined ? String(r[t.idSource]) : `${t.id}-${i + 1}`
        return o
      })
      imported = upsertObjects(t.id, t.name, rows, 'id')
      db.prepare('INSERT INTO import_mappings (name,connector_id,type_id,id_source,mapping,created_at) VALUES (?,?,?,?,?,?)')
        .run(`カタログ: ${t.sourceTable} → ${t.id}`, Number(connectorId), t.id, t.idSource, JSON.stringify(t.mapping), new Date().toISOString())
    }
    summary.push({ typeId: t.id, name: t.name, properties: t.properties.length, imported })
  }

  let linkCount = 0
  for (const l of p.links) {
    if (!db.prepare('SELECT id FROM link_types WHERE from_type=? AND to_type=? AND label=?').get(l.from, l.to, l.label)) {
      db.prepare('INSERT INTO link_types (from_type,to_type,label) VALUES (?,?,?)').run(l.from, l.to, l.label)
      linkCount++
    }
  }
  return { ok: true, types: summary, links: linkCount }
}
