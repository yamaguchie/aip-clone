import dotenv from 'dotenv'
import path from 'path'
import { fileURLToPath } from 'url'
// server/.env とプロジェクトルートの .env の両方を読む
dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '.env') })
dotenv.config()
import express from 'express'
import cors from 'cors'
import { db, getOntology, getObjects, getSetting, setSetting, getAgent, listProjectsMeta, createProjectMeta, deleteProjectMeta, cloneProjectMeta, exportProjectPath, runWithProject, currentProjectId, defaultProjectId } from './db.js'
import { runLogic } from './logic.js'
import { listSuites, runSuite } from './evals.js'
import { MODEL_CATALOG, hasKey, createLLMMessages } from './llm.js'
import { chat } from './ai.js'
import { getConnectorRows } from './connectors.js'
import { listCatalog, getTableRows, proposeOntology, applyProposal } from './catalog.js'
import { runPipeline, upsertObjects } from './pipeline.js'
import { evaluateRules, executeAction, remediateRule, createProposal, listProposals, decideProposal, generateProposals } from './governance.js'
import { dispatchInvestigations, investigate, listAgentRuns, getAgentRunByProposal } from './agent.js'
import { getDemoStatus, doTick, resetDemo } from './demo.js'
import { startScheduler, getSchedulerStatus, evaluateForType } from './scheduler.js'
import { listNotifications, getUnreadCount, markRead, markAllRead, getAutomationSettings, setAutomationSettings, createNotification } from './notifications.js'
import { on } from './events.js'

const app = express()
app.use(cors())
app.use(express.json())

// ---- マルチプロジェクト (spec-04): X-Project ヘッダーでプロジェクトを解決 ----
app.use((req, res, next) => {
  const pid = req.header('X-Project') || defaultProjectId()
  try {
    runWithProject(pid, () => next())
  } catch (e) {
    res.status(e.code || 400).json({ error: e.message })
  }
})

// ---- プロジェクト管理 ----
app.get('/api/projects', (req, res) => {
  res.json(listProjectsMeta().map((p) => ({ ...p, current: p.id === currentProjectId() })))
})

app.post('/api/projects', (req, res) => {
  try { res.json(createProjectMeta(req.body)) }
  catch (e) { res.status(e.code || 400).json({ error: e.message }) }
})

app.delete('/api/projects/:id', (req, res) => {
  try { deleteProjectMeta(req.params.id); res.json({ ok: true }) }
  catch (e) { res.status(e.code || 400).json({ error: e.message }) }
})

app.post('/api/projects/:id/clone', (req, res) => {
  try {
    const { newId, newName, includeData = false } = req.body
    if (!newId) return res.status(400).json({ error: 'newId は必須です' })
    res.json(cloneProjectMeta(req.params.id, newId, newName, includeData))
  } catch (e) { res.status(e.code || 400).json({ error: e.message }) }
})

app.get('/api/projects/:id/export', (req, res) => {
  try {
    const filePath = exportProjectPath(req.params.id)
    res.download(filePath, `${req.params.id}.db`)
  } catch (e) { res.status(e.code || 400).json({ error: e.message }) }
})

// ---- イベント駆動評価 (spec-02) ----
on('action:executed', ({ objectType }) => evaluateForType(objectType))
on('proposal:created', ({ objectType, source }) => {
  createNotification({ kind: 'proposal_new', title: `新しい提案`, body: `${source} からの提案が作成されました`, link: 'governance' })
})

// ---- オントロジー ----
app.get('/api/ontology', (req, res) => res.json(getOntology()))

app.post('/api/ontology/types', (req, res) => {
  const { id, name, icon, color, properties = [] } = req.body
  if (!id || !name) return res.status(400).json({ error: 'id と name は必須です' })
  if (!/^[a-z][a-z0-9_]*$/.test(id)) return res.status(400).json({ error: 'id は英小文字で始まる英数字にしてください' })
  try {
    db.exec('BEGIN')
    try {
      db.prepare('INSERT INTO object_types (id,name,icon,color) VALUES (?,?,?,?)')
        .run(id, name, icon || '📄', color || '#2d72d2')
      for (const p of properties)
        db.prepare('INSERT INTO properties (type_id,key,label,kind) VALUES (?,?,?,?)')
          .run(id, p.key, p.label, p.kind || 'string')
      db.exec('COMMIT')
    } catch (e) { db.exec('ROLLBACK'); throw e }
    res.json({ ok: true })
  } catch (e) { res.status(409).json({ error: '同じIDのタイプが既に存在します' }) }
})

app.put('/api/ontology/types/:id', (req, res) => {
  const { name, icon, color } = req.body
  db.prepare('UPDATE object_types SET name=?, icon=?, color=? WHERE id=?')
    .run(name, icon, color, req.params.id)
  res.json({ ok: true })
})

app.delete('/api/ontology/types/:id', (req, res) => {
  db.prepare('DELETE FROM object_types WHERE id=?').run(req.params.id)
  res.json({ ok: true })
})

app.post('/api/ontology/types/:id/properties', (req, res) => {
  const { key, label, kind } = req.body
  if (!key || !label) return res.status(400).json({ error: 'key と label は必須です' })
  try {
    db.prepare('INSERT INTO properties (type_id,key,label,kind) VALUES (?,?,?,?)')
      .run(req.params.id, key, label, kind || 'string')
    res.json({ ok: true })
  } catch (e) { res.status(409).json({ error: '同じキーのプロパティが既に存在します' }) }
})

app.delete('/api/ontology/properties/:propId', (req, res) => {
  db.prepare('DELETE FROM properties WHERE id=?').run(req.params.propId)
  res.json({ ok: true })
})

app.post('/api/ontology/links', (req, res) => {
  const { from_type, to_type, label } = req.body
  if (!from_type || !to_type || !label) return res.status(400).json({ error: 'from_type, to_type, label は必須です' })
  db.prepare('INSERT INTO link_types (from_type,to_type,label) VALUES (?,?,?)').run(from_type, to_type, label)
  res.json({ ok: true })
})

app.delete('/api/ontology/links/:id', (req, res) => {
  db.prepare('DELETE FROM link_types WHERE id=?').run(req.params.id)
  res.json({ ok: true })
})

// ---- オブジェクト(インスタンス) ----
app.get('/api/objects/:typeId', (req, res) => res.json(getObjects(req.params.typeId)))

app.post('/api/objects/:typeId', (req, res) => {
  const { id, ...data } = req.body
  if (!id) return res.status(400).json({ error: 'id は必須です' })
  try {
    db.prepare('INSERT INTO objects (id,type_id,data) VALUES (?,?,?)')
      .run(id, req.params.typeId, JSON.stringify({ id, ...data }))
    evaluateForType(req.params.typeId).catch(() => {})
    res.json({ ok: true })
  } catch (e) { res.status(409).json({ error: '同じIDのオブジェクトが既に存在します' }) }
})

app.put('/api/objects/:typeId/:id', (req, res) => {
  const data = { ...req.body, id: req.params.id }
  const r = db.prepare('UPDATE objects SET data=? WHERE id=? AND type_id=?')
    .run(JSON.stringify(data), req.params.id, req.params.typeId)
  if (r.changes === 0) return res.status(404).json({ error: 'オブジェクトが見つかりません' })
  evaluateForType(req.params.typeId).catch(() => {})
  res.json({ ok: true })
})

app.delete('/api/objects/:typeId/:id', (req, res) => {
  db.prepare('DELETE FROM objects WHERE id=? AND type_id=?').run(req.params.id, req.params.typeId)
  evaluateForType(req.params.typeId).catch(() => {})
  res.json({ ok: true })
})

// ---- ページビルダー (spec-03) ----
const VALID_WIDGETS = ['kpi','objectTable','chart','alertList','proposalList','actionButton','ontologyGraph','markdown']

function validateLayout(layout) {
  if (!Array.isArray(layout)) return false
  for (const row of layout) {
    if (!Array.isArray(row)) return false
    if (row.length < 1 || row.length > 3) return false
    for (const w of row) {
      if (!w || typeof w !== 'object') return false
      if (!VALID_WIDGETS.includes(w.widget)) return false
    }
  }
  return layout.length <= 12
}

app.get('/api/pages', (req, res) => {
  res.json(db.prepare('SELECT * FROM pages ORDER BY id').all().map((p) => ({
    ...p, layout: JSON.parse(p.layout)
  })))
})

app.get('/api/pages/:id', (req, res) => {
  const p = db.prepare('SELECT * FROM pages WHERE id=?').get(Number(req.params.id))
  if (!p) return res.status(404).json({ error: 'ページが見つかりません' })
  res.json({ ...p, layout: JSON.parse(p.layout) })
})

app.post('/api/pages', (req, res) => {
  const { name, icon = '📄', layout = [] } = req.body
  if (!name) return res.status(400).json({ error: 'name は必須です' })
  if (!validateLayout(layout)) return res.status(400).json({ error: 'レイアウトが不正です' })
  const now = new Date().toISOString()
  const r = db.prepare('INSERT INTO pages (name,icon,layout,created_at,updated_at) VALUES (?,?,?,?,?)')
    .run(name, icon, JSON.stringify(layout), now, now)
  res.json({ ok: true, id: Number(r.lastInsertRowid) })
})

app.put('/api/pages/:id', (req, res) => {
  const p = db.prepare('SELECT * FROM pages WHERE id=?').get(Number(req.params.id))
  if (!p) return res.status(404).json({ error: 'ページが見つかりません' })
  const { name, icon, layout } = req.body
  if (name !== undefined && !name) return res.status(400).json({ error: 'name は空にできません' })
  if (layout !== undefined && !validateLayout(layout)) return res.status(400).json({ error: 'レイアウトが不正です' })
  const m = { name: name ?? p.name, icon: icon ?? p.icon, layout: layout !== undefined ? JSON.stringify(layout) : p.layout }
  const now = new Date().toISOString()
  db.prepare('UPDATE pages SET name=?,icon=?,layout=?,updated_at=? WHERE id=?')
    .run(m.name, m.icon, m.layout, now, Number(req.params.id))
  res.json({ ok: true })
})

app.delete('/api/pages/:id', (req, res) => {
  db.prepare('DELETE FROM pages WHERE id=?').run(Number(req.params.id))
  res.json({ ok: true })
})

// ---- Object View (spec-03) ----
app.get('/api/object-views/:typeId', (req, res) => {
  const ov = db.prepare('SELECT * FROM object_views WHERE type_id=?').get(req.params.typeId)
  res.json(ov ? { typeId: ov.type_id, layout: JSON.parse(ov.layout) } : null)
})

app.put('/api/object-views/:typeId', (req, res) => {
  const { layout } = req.body
  if (!Array.isArray(layout)) return res.status(400).json({ error: 'layout は配列である必要があります' })
  const validKinds = ['properties','related','actions','alerts','markdown']
  for (const sec of layout) {
    if (!sec || !validKinds.includes(sec.kind)) return res.status(400).json({ error: `不正なセクション種別: ${sec?.kind}` })
  }
  db.prepare('INSERT INTO object_views (type_id,layout) VALUES (?,?) ON CONFLICT(type_id) DO UPDATE SET layout=excluded.layout')
    .run(req.params.typeId, JSON.stringify(layout))
  res.json({ ok: true })
})

// ---- AIチャット(SSE: ツール呼び出しをリアルタイム配信) ----
app.post('/api/chat/stream', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders?.()
  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`)
  try {
    const result = await chat(req.body.messages || [], send, req.body.agentId || null)
    send({ type: 'done', ...result })
  } catch (e) {
    send({ type: 'error', error: e.message })
  }
  res.end()
})

// ---- AIチャット ----
app.post('/api/chat', async (req, res) => {
  try {
    const result = await chat(req.body.messages || [], null, req.body.agentId || null)
    res.json(result)
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: 'AI応答の生成に失敗しました: ' + e.message })
  }
})

// ---- コネクタ ----
app.get('/api/connectors', (req, res) => {
  res.json(db.prepare('SELECT * FROM connectors').all().map((c) => ({ ...c, config: JSON.parse(c.config) })))
})

app.post('/api/connectors', (req, res) => {
  const { name, kind, config = {} } = req.body
  if (!name || !kind) return res.status(400).json({ error: 'name と kind は必須です' })
  if (!['csv', 'api', 'sqlite'].includes(kind)) return res.status(400).json({ error: '未対応の種別です' })
  const r = db.prepare('INSERT INTO connectors (name,kind,config) VALUES (?,?,?)')
    .run(name, kind, JSON.stringify(config))
  res.json({ ok: true, id: Number(r.lastInsertRowid) })
})

app.delete('/api/connectors/:id', (req, res) => {
  db.prepare('DELETE FROM connectors WHERE id=?').run(Number(req.params.id))
  res.json({ ok: true })
})

app.get('/api/connectors/:id/data', async (req, res) => {
  const conn = db.prepare('SELECT * FROM connectors WHERE id=?').get(Number(req.params.id))
  if (!conn) return res.status(404).json({ error: 'コネクタが見つかりません' })
  try {
    res.json(await getConnectorRows(conn, Number(req.query.limit) || 100))
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// コネクタのデータをオントロジーへ取り込み (typeId が未存在なら自動作成)
// mapping: [{from:"元列名", to:"プロパティkey", cast:"string|number|trim"}] / idSource: IDに使う元列名 or 'auto'
app.post('/api/connectors/:id/import', async (req, res) => {
  const conn = db.prepare('SELECT * FROM connectors WHERE id=?').get(Number(req.params.id))
  if (!conn) return res.status(404).json({ error: 'コネクタが見つかりません' })
  const { typeId, typeName, idKey, mapping = null, idSource = null, saveMapping = true } = req.body
  if (!typeId) return res.status(400).json({ error: 'typeId は必須です' })
  try {
    let rows = await getConnectorRows(conn)
    let effectiveIdKey = idKey || 'id'
    if (Array.isArray(mapping) && mapping.length) {
      rows = rows.map((r, i) => {
        const o = {}
        for (const m of mapping) {
          if (!m.to) continue
          let v = r[m.from]
          if (m.cast === 'number') v = Number(String(v ?? '').replace(/,/g, ''))
          else if (m.cast === 'trim') v = String(v ?? '').trim()
          o[m.to] = v
        }
        o.id = (idSource && idSource !== 'auto') ? String(r[idSource]) : `${typeId}-${i + 1}`
        return o
      })
      effectiveIdKey = 'id'
      if (saveMapping) {
        db.prepare('INSERT INTO import_mappings (name,connector_id,type_id,id_source,mapping,created_at) VALUES (?,?,?,?,?,?)')
          .run(`${conn.name} → ${typeId}`, conn.id, typeId, idSource || 'auto', JSON.stringify(mapping), new Date().toISOString())
      }
    }
    const count = upsertObjects(typeId, typeName, rows, effectiveIdKey)
    evaluateForType(typeId).catch(() => {})
    res.json({ ok: true, imported: count })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// 保存済みマッピングの取得
app.get('/api/connectors/:id/mappings', (req, res) => {
  res.json(db.prepare('SELECT * FROM import_mappings WHERE connector_id=? ORDER BY id DESC').all(Number(req.params.id))
    .map((m) => ({ ...m, mapping: JSON.parse(m.mapping) })))
})

// ---- AIオントロジー提案 (spec-04 4.5) ----
app.post('/api/ontology/propose', async (req, res) => {
  const { samples } = req.body
  if (!Array.isArray(samples) || !samples.length) return res.status(400).json({ error: 'samples (配列) は必須です' })
  const hasLLM = process.env.ANTHROPIC_API_KEY || process.env.GOOGLE_API_KEY
  if (!hasLLM) return res.json({
    types: samples.map((s, i) => ({
      id: `type_${i + 1}`,
      name: `タイプ${i + 1}`,
      icon: '📄',
      color: '#2d72d2',
      properties: Object.keys(s.rows?.[0] || {}).map((k) => ({ key: k, label: k, kind: typeof (s.rows?.[0]?.[k]) === 'number' ? 'number' : 'string' })),
      links: [],
      mapping: (s.rows?.[0] ? Object.keys(s.rows[0]).map((k) => ({ from: k, to: k, cast: 'string' })) : []),
    })),
    note: 'APIキー未設定のため機械的な提案です。キーを設定するとLLMが分析します。',
  })
  try {
    const samplesText = samples.map((s, i) =>
      `【ファイル${i + 1}: ${s.name || '無名'}】\nヘッダー: ${s.headers?.join(', ') || ''}\nサンプル行(先頭20):\n${(s.rows || []).slice(0, 20).map((r) => JSON.stringify(r)).join('\n')}`
    ).join('\n\n')
    const system = 'You are an ontology design assistant. Given sample data from CSV files, propose an ontology schema. Respond ONLY with valid JSON.'
    const prompt = `Given the following sample data files, propose an ontology schema. For each file:
- Suggest an object type (id, name, icon, color)
- For each column, suggest a property (key, label, kind: string|number)
- Detect foreign key-like columns and suggest link types between types
- Suggest an import mapping for each column (from source column, to property key, cast: string|number|trim)

Return JSON in this format:
{
  "types": [
    {
      "id": "type_id",
      "name": "表示名",
      "icon": "📄",
      "color": "#2d72d2",
      "properties": [{"key": "col_name", "label": "列名", "kind": "string|number"}],
      "links": [{"fromType": "other_type_id", "label": "relationship label"}],
      "mapping": [{"from": "source_col", "to": "prop_key", "cast": "string|number|trim"}]
    }
  ]
}

Data:\n${samplesText}`

    const started = new Date().toISOString()
    db.prepare("INSERT INTO agent_runs (trigger_type,status,summary,started_at) VALUES ('ontology_proposal','running','オントロジー提案生成中',?)").run(started)

    const result = await createLLMMessages({ system, messages: [{ role: 'user', content: prompt }], tools: [], maxTokens: 4000 })
    const text = result.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n')
    const jsonStart = text.indexOf('{')
    const jsonEnd = text.lastIndexOf('}')
    if (jsonStart < 0 || jsonEnd < 0) throw new Error('LLMの応答がJSON形式ではありません')
    const proposal = JSON.parse(text.slice(jsonStart, jsonEnd + 1))

    db.prepare("UPDATE agent_runs SET status='completed', summary=? WHERE trigger_type='ontology_proposal' AND status='running'")
      .run(`提案: ${proposal.types?.length || 0}タイプ`)

    res.json(proposal)
  } catch (e) {
    res.status(500).json({ error: `オントロジー提案の生成に失敗しました: ${e.message}` })
  }
})

app.post('/api/ontology/propose/apply', (req, res) => {
  const { types } = req.body
  if (!Array.isArray(types) || !types.length) return res.status(400).json({ error: 'types (配列) は必須です' })
  try {
    db.exec('BEGIN')
    for (const t of types) {
      const existing = db.prepare('SELECT id FROM object_types WHERE id=?').get(t.id)
      if (!existing) {
        db.prepare('INSERT INTO object_types (id,name,icon,color) VALUES (?,?,?,?)').run(t.id, t.name, t.icon || '📄', t.color || '#2d72d2')
      }
      for (const p of (t.properties || [])) {
        try {
          db.prepare('INSERT INTO properties (type_id,key,label,kind) VALUES (?,?,?,?)').run(t.id, p.key, p.label, p.kind || 'string')
        } catch { /* 重複はスキップ */ }
      }
      for (const l of (t.links || [])) {
        try {
          const fromType = l.fromType || t.id
          const toType = l.toType
          if (toType) db.prepare('INSERT INTO link_types (from_type,to_type,label) VALUES (?,?,?)').run(fromType, toType, l.label)
        } catch { /* 重複はスキップ */ }
      }
      if (t.mapping && t.mapping.length) {
        db.prepare("INSERT INTO import_mappings (name,connector_id,type_id,id_source,mapping,created_at) VALUES (?,0,?,?,?,?)")
          .run(`AI提案: ${t.name}`, t.id, 'auto', JSON.stringify(t.mapping), new Date().toISOString())
      }
    }
    db.exec('COMMIT')
    res.json({ ok: true, applied: types.length })
  } catch (e) {
    db.exec('ROLLBACK')
    res.status(500).json({ error: `適用に失敗しました: ${e.message}` })
  }
})

// ---- 自然言語→オントロジー生成 ----
app.post('/api/ontology/generate-from-text', async (req, res) => {
  const { text } = req.body
  if (!text || !text.trim()) return res.status(400).json({ error: 'text は必須です' })
  const hasLLM = process.env.ANTHROPIC_API_KEY || process.env.GOOGLE_API_KEY
  if (!hasLLM) {
    const lines = text.split('\n').filter(Boolean)
    const types = lines.map((line, i) => {
      const parts = line.split(',').map((s) => s.trim())
      const name = parts[0] || `Entity${i + 1}`
      const id = name.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 30) || `entity_${i + 1}`
      const props = parts.slice(1).map((p, j) => ({ key: `prop_${j + 1}`, label: p, kind: 'string' }))
      return { id, name, icon: '📄', color: '#2d72d2', properties: props, links: [], mapping: [] }
    })
    return res.json({ types, note: 'APIキー未設定のため簡易パースです。キーを設定するとLLMが分析します。' })
  }
  try {
    const system = 'You are an ontology design assistant. Given a natural language description, propose an ontology schema. Respond ONLY with valid JSON.'
    const prompt = `Given the following description, propose an ontology schema with object types, properties, and link types. 
For each entity type suggest: id (snake_case), name, icon, color, properties (key, label, kind: string|number), and links (fromType, label, toType).
Return JSON: {"types": [{"id":"","name":"","icon":"📄","color":"#2d72d2","properties":[{"key":"","label":"","kind":"string|number"}],"links":[{"fromType":"","label":"","toType":""}]}]}
Description:\n${text}`
    const result = await createLLMMessages({ system, messages: [{ role: 'user', content: prompt }], tools: [], maxTokens: 4000 })
    const content = result.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n')
    const jsonStart = content.indexOf('{')
    const jsonEnd = content.lastIndexOf('}')
    if (jsonStart < 0 || jsonEnd < 0) throw new Error('LLMの応答がJSON形式ではありません')
    res.json(JSON.parse(content.slice(jsonStart, jsonEnd + 1)))
  } catch (e) {
    res.status(500).json({ error: `オントロジー生成に失敗しました: ${e.message}` })
  }
})

// ---- データカタログからのオントロジー生成（spec-03改） ----
app.post('/api/ontology/generate-from-catalog', async (req, res) => {
  const { tableId, prompt } = req.body
  if (!tableId || !prompt || !prompt.trim()) return res.status(400).json({ error: 'tableId と prompt は必須です' })
  const table = db.prepare('SELECT * FROM catalog_tables WHERE id=?').get(Number(tableId))
  if (!table) return res.status(404).json({ error: 'テーブルが見つかりません' })
  const columns = db.prepare('SELECT * FROM catalog_columns WHERE table_id=? ORDER BY id').all(Number(tableId))
  const hasLLM = process.env.ANTHROPIC_API_KEY || process.env.GOOGLE_API_KEY
  if (!hasLLM) {
    return res.json({
      types: [{
        id: table.name.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 30) || 'generated_type',
        name: table.name,
        icon: '📄',
        color: '#2d72d2',
        properties: columns.map((c) => ({ key: c.name, label: c.name, kind: c.type === 'number' ? 'number' : 'string' })),
        links: [],
        mapping: columns.map((c) => ({ from: c.name, to: c.name, cast: 'string' })),
      }],
      note: 'APIキー未設定のため機械的な提案です。キーを設定するとLLMが分析します。',
    })
  }
  try {
    const colsDesc = columns.map((c) => `  - ${c.name} (${c.type || 'string'})`).join('\n')
    const system = 'You are an ontology design assistant. Given a data catalog table and a user request, propose an ontology schema. Respond ONLY with valid JSON.'
    const promptText = `以下のデータカタログテーブルとユーザー要求に基づいて、オントロジースキーマを提案してください。

【テーブル】${table.name}
【説明】${table.description || ''}
【カラム】
${colsDesc}

【ユーザー要求】
${prompt}

要件:
- ユーザー要求に合うように、テーブルから1つ以上のオブジェクトタイプを提案
- 各タイプに id(snake_case), name, icon, color, properties(key,label,kind) を設定
- テーブルカラムとプロパティのマッピング情報を含めること
- タイプ間のリンクも提案
- カラム名から適切な日本語ラベルを推測すること

JSON形式で返答:
{"types":[{"id":"","name":"","icon":"📄","color":"#2d72d2","properties":[{"key":"","label":"","kind":"string|number"}],"links":[{"fromType":"","label":"","toType":""}],"mapping":[{"from":"column_name","to":"prop_key","cast":"string|number|trim"}]}]}`

    const result = await createLLMMessages({ system, messages: [{ role: 'user', content: promptText }], tools: [], maxTokens: 4000 })
    const content = result.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n')
    const jsonStart = content.indexOf('{')
    const jsonEnd = content.lastIndexOf('}')
    if (jsonStart < 0 || jsonEnd < 0) throw new Error('LLMの応答がJSON形式ではありません')
    res.json(JSON.parse(content.slice(jsonStart, jsonEnd + 1)))
  } catch (e) {
    res.status(500).json({ error: `オントロジー生成に失敗しました: ${e.message}` })
  }
})

// ---- データカタログ ----
app.get('/api/data-catalog', (req, res) => {
  const tables = db.prepare('SELECT * FROM catalog_tables ORDER BY id').all().map((t) => ({
    ...t,
    columns: db.prepare('SELECT * FROM catalog_columns WHERE table_id=? ORDER BY id').all(t.id),
  }))
  res.json(tables)
})

app.post('/api/data-catalog', (req, res) => {
  const { name, description = '', columns = [] } = req.body
  if (!name) return res.status(400).json({ error: 'name は必須です' })
  const r = db.prepare('INSERT INTO catalog_tables (name,description,source,created_at) VALUES (?,?,?,?)')
    .run(name, description, 'manual', new Date().toISOString())
  const tableId = Number(r.lastInsertRowid)
  for (const col of columns) {
    db.prepare('INSERT INTO catalog_columns (table_id,name,type,sample_values,description) VALUES (?,?,?,?,?)')
      .run(tableId, col.name, col.type || 'string', JSON.stringify(col.sampleValues || []), col.description || '')
  }
  res.json({ ok: true, id: tableId })
})

app.put('/api/data-catalog/:id', (req, res) => {
  const { name, description } = req.body
  db.prepare('UPDATE catalog_tables SET name=?, description=? WHERE id=?')
    .run(name, description || '', Number(req.params.id))
  res.json({ ok: true })
})

app.put('/api/data-catalog/:id/columns/:colId', (req, res) => {
  const { name, type, description } = req.body
  db.prepare('UPDATE catalog_columns SET name=?, type=?, description=? WHERE id=? AND table_id=?')
    .run(name, type || 'string', description || '', Number(req.params.colId), Number(req.params.id))
  res.json({ ok: true })
})

app.delete('/api/data-catalog/:id', (req, res) => {
  db.prepare('DELETE FROM catalog_tables WHERE id=?').run(Number(req.params.id))
  res.json({ ok: true })
})

// ---- オントロジーマッピング ----
app.get('/api/ontology/mappings', (req, res) => {
  const mappings = db.prepare('SELECT * FROM ontology_mappings ORDER BY id DESC').all().map((m) => ({
    ...m,
    column_mapping: JSON.parse(m.column_mapping),
  }))
  const ontology = getOntology()
  res.json(mappings.map((m) => ({
    ...m,
    typeName: ontology.types.find((t) => t.id === m.type_id)?.name || m.type_id,
    tableName: db.prepare('SELECT name FROM catalog_tables WHERE id=?').get(m.table_id)?.name || `#${m.table_id}`,
  })))
})

app.post('/api/ontology/mappings', (req, res) => {
  const { type_id, table_id, column_mapping = [] } = req.body
  if (!type_id || !table_id) return res.status(400).json({ error: 'type_id と table_id は必須です' })
  const r = db.prepare('INSERT INTO ontology_mappings (type_id,table_id,column_mapping,created_at) VALUES (?,?,?,?)')
    .run(type_id, Number(table_id), JSON.stringify(column_mapping), new Date().toISOString())
  res.json({ ok: true, id: Number(r.lastInsertRowid) })
})

app.put('/api/ontology/mappings/:id', (req, res) => {
  const { column_mapping } = req.body
  db.prepare('UPDATE ontology_mappings SET column_mapping=? WHERE id=?')
    .run(JSON.stringify(column_mapping || []), Number(req.params.id))
  res.json({ ok: true })
})

app.delete('/api/ontology/mappings/:id', (req, res) => {
  db.prepare('DELETE FROM ontology_mappings WHERE id=?').run(Number(req.params.id))
  res.json({ ok: true })
})

// ---- データカタログ (SQLite) ----
app.get('/api/catalog', (req, res) => {
  try { res.json(listCatalog()) }
  catch (e) { res.status(500).json({ error: e.message }) }
})

const httpCode = (e) => (Number.isInteger(e.code) ? e.code : 500)

app.get('/api/catalog/:connectorId/tables/:table/sample', (req, res) => {
  try { res.json(getTableRows(Number(req.params.connectorId), req.params.table, Number(req.query.limit) || 20)) }
  catch (e) { res.status(httpCode(e)).json({ error: e.message }) }
})

// テーブル選択+プロンプト → オントロジー提案(LLM / キー未設定時はモック)
app.post('/api/catalog/propose', async (req, res) => {
  try { res.json(await proposeOntology(req.body)) }
  catch (e) { res.status(httpCode(e)).json({ error: e.message }) }
})

// 提案を確認後に適用(タイプ/リンク作成+データ取込)
app.post('/api/catalog/apply', (req, res) => {
  try {
    const result = applyProposal(req.body)
    for (const t of result.types) evaluateForType(t.typeId).catch(() => {})
    res.json(result)
  } catch (e) { res.status(httpCode(e)).json({ error: e.message }) }
})

// ---- パイプライン ----
app.get('/api/pipelines', (req, res) => {
  res.json(db.prepare('SELECT * FROM pipelines').all()
    .map((p) => ({ ...p, nodes: JSON.parse(p.nodes), edges: JSON.parse(p.edges) })))
})

app.post('/api/pipelines', (req, res) => {
  const { name, nodes = [], edges = [] } = req.body
  if (!name) return res.status(400).json({ error: 'name は必須です' })
  const r = db.prepare('INSERT INTO pipelines (name,nodes,edges) VALUES (?,?,?)')
    .run(name, JSON.stringify(nodes), JSON.stringify(edges))
  res.json({ ok: true, id: Number(r.lastInsertRowid) })
})

app.put('/api/pipelines/:id', (req, res) => {
  const { name, nodes, edges } = req.body
  db.prepare('UPDATE pipelines SET name=?, nodes=?, edges=? WHERE id=?')
    .run(name, JSON.stringify(nodes), JSON.stringify(edges), Number(req.params.id))
  res.json({ ok: true })
})

app.delete('/api/pipelines/:id', (req, res) => {
  db.prepare('DELETE FROM pipelines WHERE id=?').run(Number(req.params.id))
  res.json({ ok: true })
})

app.post('/api/pipelines/:id/run', async (req, res) => {
  const p = db.prepare('SELECT * FROM pipelines WHERE id=?').get(Number(req.params.id))
  if (!p) return res.status(404).json({ error: 'パイプラインが見つかりません' })
  try {
    const result = await runPipeline(p)
    // イベント駆動評価: 出力ノードの typeId 群を評価
    const nodes = JSON.parse(p.nodes)
    const outputTypes = nodes.filter((n) => n.kind === 'output').map((n) => n.config?.typeId).filter(Boolean)
    for (const t of outputTypes) evaluateForType(t).catch(() => {})
    res.json(result)
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.get('/api/pipelines/:id/runs', (req, res) => {
  res.json(db.prepare('SELECT * FROM pipeline_runs WHERE pipeline_id=? ORDER BY id DESC LIMIT 20')
    .all(Number(req.params.id))
    .map((r) => ({ ...r, logs: JSON.parse(r.logs) })))
})

// ---- 業務ルール / アラート ----
app.get('/api/rules', (req, res) => res.json(db.prepare('SELECT * FROM rules').all()))

app.post('/api/rules', (req, res) => {
  const { name, object_type, key, op, value, severity = 'warning', message = '', action_id = null, auto_propose = 0, action_params = '{}', agent_investigate = 0, agent_id = null } = req.body
  if (!name || !object_type || !key || !op || value === undefined)
    return res.status(400).json({ error: 'name, object_type, key, op, value は必須です' })
  const r = db.prepare('INSERT INTO rules (name,object_type,key,op,value,severity,message,action_id,auto_propose,action_params,agent_investigate,agent_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(name, object_type, key, op, String(value), severity, message, action_id ? Number(action_id) : null, auto_propose ? 1 : 0,
         typeof action_params === 'string' ? action_params : JSON.stringify(action_params), agent_investigate ? 1 : 0, agent_id ? Number(agent_id) : null)
  res.json({ ok: true, id: Number(r.lastInsertRowid) })
})

app.put('/api/rules/:id', (req, res) => {
  const cur = db.prepare('SELECT * FROM rules WHERE id=?').get(Number(req.params.id))
  if (!cur) return res.status(404).json({ error: 'ルールが見つかりません' })
  const m = { ...cur, ...req.body }
  db.prepare('UPDATE rules SET name=?,object_type=?,key=?,op=?,value=?,severity=?,message=?,enabled=?,action_id=?,auto_propose=?,action_params=?,agent_investigate=?,agent_id=? WHERE id=?')
    .run(m.name, m.object_type, m.key, m.op, String(m.value), m.severity, m.message, m.enabled ? 1 : 0, m.action_id ? Number(m.action_id) : null,
         m.auto_propose ? 1 : 0, typeof m.action_params === 'string' ? m.action_params : JSON.stringify(m.action_params || {}), m.agent_investigate ? 1 : 0,
         m.agent_id ? Number(m.agent_id) : null, cur.id)
  res.json({ ok: true })
})

app.delete('/api/rules/:id', (req, res) => {
  db.prepare('DELETE FROM rules WHERE id=?').run(Number(req.params.id))
  res.json({ ok: true })
})

app.get('/api/alerts', (req, res) => {
  generateProposals()
  const alerts = evaluateRules()
  dispatchInvestigations(alerts) // Agent調査を非同期起動(重複は自動スキップ)
  res.json(alerts)
})

// ---- エージェント ----
app.get('/api/agent/runs', (req, res) => res.json(listAgentRuns()))

app.post('/api/agent/investigate', async (req, res) => {
  const { ruleId, objectId } = req.body
  const rule = db.prepare('SELECT * FROM rules WHERE id=?').get(Number(ruleId))
  if (!rule) return res.status(404).json({ error: 'ルールが見つかりません' })
  const alert = evaluateRules(rule.id).find((a) => a.objectId === objectId)
  investigate({ trigger: 'manual', rule, objectId, alertMessage: alert?.message || `${rule.name}: ${objectId}` })
    .catch((e) => console.error('[agent]', e.message))
  res.json({ ok: true, note: '調査を開始しました。エージェント画面で進捗を確認できます。' })
})

// ---- 承認キュー ----
app.get('/api/proposals', (req, res) => res.json(listProposals(req.query.status || null)))

app.post('/api/proposals', (req, res) => {
  try { res.json(createProposal({ source: 'manual', ...req.body })) }
  catch (e) { res.status(e.code || 500).json({ error: e.message }) }
})

app.post('/api/proposals/:id/approve', (req, res) => {
  try { res.json(decideProposal(Number(req.params.id), true, req.body.params || null)) }
  catch (e) { res.status(e.code || 500).json({ error: e.message }) }
})

app.post('/api/proposals/:id/reject', (req, res) => {
  try { res.json(decideProposal(Number(req.params.id), false)) }
  catch (e) { res.status(e.code || 500).json({ error: e.message }) }
})

app.get('/api/proposals/:id/agent-run', (req, res) => {
  const run = getAgentRunByProposal(Number(req.params.id))
  res.json(run ? { id: run.id } : null)
})

app.post('/api/rules/:id/remediate', (req, res) => {
  try { res.json(remediateRule(Number(req.params.id), req.body.params || {})) }
  catch (e) { res.status(e.code || 500).json({ error: e.message }) }
})

// ---- アクション ----
app.get('/api/actions', (req, res) => {
  let rows = db.prepare('SELECT * FROM actions').all()
  if (req.query.typeId) rows = rows.filter((a) => a.object_type === req.query.typeId)
  res.json(rows.map((a) => ({ ...a, params: JSON.parse(a.params), validations: JSON.parse(a.validations), effects: JSON.parse(a.effects) })))
})

app.post('/api/actions', (req, res) => {
  const { name, object_type, params = [], validations = [], effects = [] } = req.body
  if (!name || !object_type) return res.status(400).json({ error: 'name と object_type は必須です' })
  const r = db.prepare('INSERT INTO actions (name,object_type,params,validations,effects) VALUES (?,?,?,?,?)')
    .run(name, object_type, JSON.stringify(params), JSON.stringify(validations), JSON.stringify(effects))
  res.json({ ok: true, id: Number(r.lastInsertRowid) })
})

app.delete('/api/actions/:id', (req, res) => {
  db.prepare('DELETE FROM actions WHERE id=?').run(Number(req.params.id))
  res.json({ ok: true })
})

app.post('/api/actions/:id/execute', (req, res) => {
  try {
    res.json(executeAction(Number(req.params.id), req.body.objectId, req.body.params || {}))
  } catch (e) { res.status(e.code || 500).json({ error: e.message }) }
})

app.get('/api/action-logs', (req, res) => {
  res.json(db.prepare('SELECT * FROM action_logs ORDER BY id DESC LIMIT 50').all()
    .map((l) => ({ ...l, params: JSON.parse(l.params) })))
})

// ---- 通知センター ----
app.get('/api/notifications', (req, res) => {
  res.json(listNotifications(Number(req.query.limit) || 50))
})

app.get('/api/notifications/unread-count', (req, res) => {
  res.json({ count: getUnreadCount() })
})

app.post('/api/notifications/:id/read', (req, res) => {
  markRead(Number(req.params.id))
  res.json({ ok: true })
})

app.post('/api/notifications/read-all', (req, res) => {
  markAllRead()
  res.json({ ok: true })
})

// ---- 自動化設定 ----
app.get('/api/automation/settings', (req, res) => {
  res.json(getAutomationSettings())
})

app.put('/api/automation/settings', (req, res) => {
  res.json(setAutomationSettings(req.body))
})

app.get('/api/automation/status', (req, res) => {
  res.json(getSchedulerStatus())
})

// ---- デモシミュレーション ----
app.get('/api/demo', (req, res) => res.json(getDemoStatus()))

app.post('/api/demo/tick', (req, res) => {
  const r = doTick()
  // Evaluate rules + dispatch agents on new data
  const alerts = evaluateRules()
  dispatchInvestigations(alerts)
  generateProposals()
  res.json(r)
})

app.post('/api/demo/reset', (req, res) => {
  res.json(resetDemo())
})

// ---- Agent Studio ----
app.get('/api/agents', (req, res) => {
  res.json(db.prepare('SELECT * FROM agents').all().map((a) => ({
    ...a,
    allowed_tools: JSON.parse(a.allowed_tools || '[]'),
    allowed_types: JSON.parse(a.allowed_types || '[]'),
    allowed_action_ids: JSON.parse(a.allowed_action_ids || '[]'),
  })))
})

app.post('/api/agents', (req, res) => {
  const { name, description = '', system_prompt, allowed_tools = [], allowed_types = [], allowed_action_ids = [], provider = '', model = '' } = req.body
  if (!name || !system_prompt) return res.status(400).json({ error: 'name と system_prompt は必須です' })
  const r = db.prepare('INSERT INTO agents (name,description,system_prompt,allowed_tools,allowed_types,allowed_action_ids,provider,model) VALUES (?,?,?,?,?,?,?,?)')
    .run(name, description, system_prompt, JSON.stringify(allowed_tools), JSON.stringify(allowed_types), JSON.stringify(allowed_action_ids), provider, model)
  res.json({ ok: true, id: Number(r.lastInsertRowid) })
})

app.put('/api/agents/:id', (req, res) => {
  const cur = getAgent(Number(req.params.id))
  if (!cur) return res.status(404).json({ error: 'エージェントが見つかりません' })
  const m = { ...cur, ...req.body }
  db.prepare('UPDATE agents SET name=?,description=?,system_prompt=?,allowed_tools=?,allowed_types=?,allowed_action_ids=?,provider=?,model=?,enabled=? WHERE id=?')
    .run(m.name, m.description, m.system_prompt, JSON.stringify(m.allowed_tools), JSON.stringify(m.allowed_types),
         JSON.stringify(m.allowed_action_ids), m.provider || '', m.model || '', m.enabled ? 1 : 0, cur.id)
  res.json({ ok: true })
})

app.delete('/api/agents/:id', (req, res) => {
  db.prepare('DELETE FROM agents WHERE id=?').run(Number(req.params.id))
  res.json({ ok: true })
})

// ---- Logic ----
app.get('/api/logic', (req, res) => {
  res.json(db.prepare('SELECT * FROM logic_functions').all().map((f) => ({ ...f, steps: JSON.parse(f.steps) })))
})

app.post('/api/logic', (req, res) => {
  const { name, description = '', steps = [] } = req.body
  if (!name) return res.status(400).json({ error: 'name は必須です' })
  const now = new Date().toISOString()
  const r = db.prepare('INSERT INTO logic_functions (name,description,steps,created_at,updated_at) VALUES (?,?,?,?,?)')
    .run(name, description, JSON.stringify(steps), now, now)
  res.json({ ok: true, id: Number(r.lastInsertRowid) })
})

app.put('/api/logic/:id', (req, res) => {
  const { name, description = '', steps = [] } = req.body
  db.prepare('UPDATE logic_functions SET name=?,description=?,steps=?,updated_at=? WHERE id=?')
    .run(name, description, JSON.stringify(steps), new Date().toISOString(), Number(req.params.id))
  res.json({ ok: true })
})

app.delete('/api/logic/:id', (req, res) => {
  db.prepare('DELETE FROM logic_functions WHERE id=?').run(Number(req.params.id))
  res.json({ ok: true })
})

app.post('/api/logic/:id/run', async (req, res) => {
  const fn = db.prepare('SELECT * FROM logic_functions WHERE id=?').get(Number(req.params.id))
  if (!fn) return res.status(404).json({ error: 'Logic関数が見つかりません' })
  try {
    res.json(await runLogic(fn, req.body.inputs || {}))
  } catch (e) { res.status(500).json({ error: e.message, log: e.log || [] }) }
})

// ---- Model Catalog ----
app.get('/api/models', (req, res) => {
  res.json({
    providers: Object.entries(MODEL_CATALOG).map(([id, p]) => ({ id, label: p.label, models: p.models, hasKey: hasKey(id) })),
    current: {
      provider: getSetting('ai.provider') || process.env.AI_PROVIDER || 'anthropic',
      model: getSetting('ai.model') || process.env.AI_MODEL || '',
    },
  })
})

app.put('/api/models/settings', (req, res) => {
  const { provider, model } = req.body
  if (!MODEL_CATALOG[provider]) return res.status(400).json({ error: '未対応のプロバイダです' })
  setSetting('ai.provider', provider)
  setSetting('ai.model', model || '')
  res.json({ ok: true })
})

app.post('/api/models/sandbox', async (req, res) => {
  const { prompt, targets = [] } = req.body
  if (!prompt || !targets.length) return res.status(400).json({ error: 'prompt と targets は必須です' })
  const outputs = []
  for (const t of targets.slice(0, 4)) {
    const t0 = Date.now()
    if (!hasKey(t.provider)) {
      outputs.push({ ...t, error: 'APIキー未設定' })
      continue
    }
    try {
      const r = await createLLMMessages({
        system: 'ユーザーの指示に日本語で簡潔に答えてください。',
        messages: [{ role: 'user', content: prompt }],
        tools: [], provider: t.provider, model: t.model,
      })
      outputs.push({ ...t, text: r.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n'), ms: Date.now() - t0 })
    } catch (e) { outputs.push({ ...t, error: e.message }) }
  }
  res.json({ outputs })
})

// ---- Evals ----
app.get('/api/evals', (req, res) => res.json(listSuites()))

app.post('/api/evals', (req, res) => {
  const { name, target_kind, target_id } = req.body
  if (!name || !target_kind || !target_id) return res.status(400).json({ error: 'name, target_kind, target_id は必須です' })
  const r = db.prepare('INSERT INTO eval_suites (name,target_kind,target_id) VALUES (?,?,?)').run(name, target_kind, Number(target_id))
  res.json({ ok: true, id: Number(r.lastInsertRowid) })
})

app.delete('/api/evals/:id', (req, res) => {
  db.prepare('DELETE FROM eval_suites WHERE id=?').run(Number(req.params.id))
  res.json({ ok: true })
})

app.get('/api/evals/:id/cases', (req, res) =>
  res.json(db.prepare('SELECT * FROM eval_cases WHERE suite_id=?').all(Number(req.params.id))))

app.post('/api/evals/:id/cases', (req, res) => {
  const { input, criteria } = req.body
  if (!input || !criteria) return res.status(400).json({ error: 'input と criteria は必須です' })
  db.prepare('INSERT INTO eval_cases (suite_id,input,criteria) VALUES (?,?,?)').run(Number(req.params.id), input, criteria)
  res.json({ ok: true })
})

app.delete('/api/evals/cases/:caseId', (req, res) => {
  db.prepare('DELETE FROM eval_cases WHERE id=?').run(Number(req.params.caseId))
  res.json({ ok: true })
})

app.post('/api/evals/:id/run', async (req, res) => {
  try {
    res.json(await runSuite(Number(req.params.id), req.body.provider || null, req.body.model || null))
  } catch (e) { res.status(e.code || 500).json({ error: e.message }) }
})

app.get('/api/evals/:id/runs', (req, res) =>
  res.json(db.prepare('SELECT * FROM eval_runs WHERE suite_id=? ORDER BY id DESC LIMIT 10').all(Number(req.params.id))
    .map((r) => ({ ...r, results: JSON.parse(r.results) }))))

const PORT = process.env.PORT || 4000
app.listen(PORT, () => {
  console.log(`[server] http://localhost:${PORT}`)
  const mode = process.env.AI_PROVIDER === 'gemini' ? 'Gemini' : process.env.ANTHROPIC_API_KEY ? 'Claude' : 'モック'
  console.log(`[ai] ${mode} モード${mode === 'モック' ? ' (ANTHROPIC_API_KEY / GOOGLE_API_KEY 未設定)' : ''}`)
  startScheduler()
})
