// パイプライン実行エンジン
import { db, getObjects } from './db.js'
import { getConnectorRows } from './connectors.js'

function ensureType(typeId, typeName, sampleRow) {
  const exists = db.prepare('SELECT id FROM object_types WHERE id=?').get(typeId)
  if (exists) return
  db.prepare('INSERT INTO object_types (id,name,icon,color) VALUES (?,?,?,?)')
    .run(typeId, typeName || typeId, '📄', '#5c9eed')
  for (const [key, v] of Object.entries(sampleRow || {})) {
    if (key === 'id') continue
    db.prepare('INSERT INTO properties (type_id,key,label,kind) VALUES (?,?,?,?)')
      .run(typeId, key, key, typeof v === 'number' ? 'number' : 'string')
  }
}

export function upsertObjects(typeId, typeName, rows, idKey) {
  if (rows.length) ensureType(typeId, typeName, rows[0])
  const stmt = db.prepare('INSERT OR REPLACE INTO objects (id,type_id,data) VALUES (?,?,?)')
  let n = 0
  db.exec('BEGIN')
  try {
    rows.forEach((r, i) => {
      const id = String(idKey && r[idKey] !== undefined ? r[idKey] : `${typeId}-${i + 1}`)
      stmt.run(id, typeId, JSON.stringify({ ...r, id }))
      n++
    })
    db.exec('COMMIT')
  } catch (e) { db.exec('ROLLBACK'); throw e }
  return n
}

const FILTER_OPS = {
  eq: (a, b) => String(a) === String(b),
  ne: (a, b) => String(a) !== String(b),
  gt: (a, b) => Number(a) > Number(b),
  lt: (a, b) => Number(a) < Number(b),
  gte: (a, b) => Number(a) >= Number(b),
  lte: (a, b) => Number(a) <= Number(b),
  contains: (a, b) => String(a ?? '').includes(String(b)),
}

async function execNode(node, inputs) {
  const c = node.config || {}
  switch (node.kind) {
    case 'source': {
      if (c.sourceKind === 'connector') {
        const conn = db.prepare('SELECT * FROM connectors WHERE id=?').get(Number(c.ref))
        if (!conn) throw new Error(`コネクタ #${c.ref} が見つかりません`)
        return await getConnectorRows(conn)
      }
      return getObjects(c.ref)
    }
    case 'filter': {
      const op = FILTER_OPS[c.op || 'eq']
      if (!op) throw new Error(`未対応の演算子: ${c.op}`)
      return (inputs[0] || []).filter((r) => op(r[c.key], c.value))
    }
    case 'join': {
      const [left = [], right = []] = inputs
      const prefix = c.prefix ?? 'r_'
      const index = new Map()
      for (const r of right) {
        const k = String(r[c.rightKey])
        if (!index.has(k)) index.set(k, [])
        index.get(k).push(r)
      }
      const out = []
      for (const l of left) {
        const matches = index.get(String(l[c.leftKey])) || []
        if (matches.length === 0) {
          if ((c.mode || 'left') === 'left') out.push({ ...l })
          continue
        }
        for (const m of matches) {
          const merged = { ...l }
          for (const [k, v] of Object.entries(m)) merged[prefix + k] = v
          out.push(merged)
        }
      }
      return out
    }
    case 'aggregate': {
      const groups = new Map()
      for (const r of inputs[0] || []) {
        const g = String(r[c.groupBy])
        if (!groups.has(g)) groups.set(g, [])
        groups.get(g).push(r)
      }
      const as = c.as || `${c.op}_${c.property || 'rows'}`
      return [...groups.entries()].map(([g, rows]) => {
        let v
        if (c.op === 'count') v = rows.length
        else {
          const nums = rows.map((r) => Number(r[c.property]) || 0)
          const sum = nums.reduce((a, b) => a + b, 0)
          v = c.op === 'avg' ? Math.round(sum / (nums.length || 1)) : sum
        }
        return { [c.groupBy]: g, [as]: v }
      })
    }
    case 'rename': {
      // mapping: "old:new, old2:new2"
      const pairs = String(c.mapping || '').split(',').map((s) => s.trim().split(':')).filter((p) => p.length === 2)
      return (inputs[0] || []).map((r) => {
        const o = { ...r }
        for (const [from, to] of pairs) { if (from in o) { o[to.trim()] = o[from]; delete o[from] } }
        return o
      })
    }
    case 'output': {
      const rows = inputs[0] || []
      const n = upsertObjects(c.typeId, c.typeName, rows, c.idKey)
      return rows.map(() => ({})) && rows // 行数はそのまま伝播
    }
    default:
      throw new Error(`未対応のノード種別: ${node.kind}`)
  }
}

export async function runPipeline(pipeline) {
  const nodes = JSON.parse(pipeline.nodes)
  const edges = JSON.parse(pipeline.edges)
  const logs = []
  const results = {}

  // トポロジカルソート
  const indeg = Object.fromEntries(nodes.map((n) => [n.id, 0]))
  for (const [, to] of edges) indeg[to] = (indeg[to] || 0) + 1
  const queue = nodes.filter((n) => indeg[n.id] === 0).map((n) => n.id)
  const sorted = []
  while (queue.length) {
    const id = queue.shift()
    sorted.push(id)
    for (const [from, to] of edges) {
      if (from !== id) continue
      if (--indeg[to] === 0) queue.push(to)
    }
  }
  if (sorted.length !== nodes.length) throw new Error('グラフに循環があります。エッジを確認してください。')

  let status = 'success'
  for (const id of sorted) {
    const node = nodes.find((n) => n.id === id)
    const inputs = edges.filter(([, to]) => to === id).map(([from]) => results[from])
    const t0 = Date.now()
    try {
      results[id] = await execNode(node, inputs)
      logs.push({ node: node.label, kind: node.kind, rows: results[id].length, ms: Date.now() - t0, ok: true })
    } catch (e) {
      logs.push({ node: node.label, kind: node.kind, error: e.message, ms: Date.now() - t0, ok: false })
      status = 'failed'
      break
    }
  }

  const run = db.prepare('INSERT INTO pipeline_runs (pipeline_id,started_at,status,logs) VALUES (?,?,?,?)')
    .run(pipeline.id, new Date().toISOString(), status, JSON.stringify(logs))
  return { runId: Number(run.lastInsertRowid), status, logs }
}
