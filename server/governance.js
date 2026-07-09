// 業務ルール評価エンジン + アクション実行(検証・効果・監査ログ)
import { db, getObjects } from './db.js'
import { emit } from './events.js'

export const OPS = {
  eq: (a, b) => String(a) === String(b),
  ne: (a, b) => String(a) !== String(b),
  gt: (a, b) => Number(a) > Number(b),
  lt: (a, b) => Number(a) < Number(b),
  gte: (a, b) => Number(a) >= Number(b),
  lte: (a, b) => Number(a) <= Number(b),
  contains: (a, b) => String(a ?? '').includes(String(b)),
}

const interpolate = (tpl, obj) =>
  String(tpl).replace(/\{(\w+)\}/g, (_, k) => {
    const v = obj[k]
    return typeof v === 'number' ? v.toLocaleString('ja-JP') : String(v ?? '')
  })

// 有効な全ルールを全オブジェクトに対して評価し、アラート一覧を返す
// typeFilters: 指定したオブジェクトタイプのみに絞り込む(イベント駆動評価用)
export function evaluateRules(ruleId = null, typeFilters = null) {
  let rules = db.prepare('SELECT * FROM rules WHERE enabled = 1').all()
  if (ruleId !== null) rules = rules.filter((r) => r.id === ruleId)
  if (typeFilters) {
    const filterSet = new Set(Array.isArray(typeFilters) ? typeFilters : [typeFilters])
    rules = rules.filter((r) => filterSet.has(r.object_type))
  }
  const alerts = []
  for (const rule of rules) {
    const op = OPS[rule.op]
    if (!op) continue
    // 推奨アクション(対象タイプが一致する場合のみ有効)
    let action = null
    if (rule.action_id) {
      const a = db.prepare('SELECT * FROM actions WHERE id=?').get(rule.action_id)
      if (a && a.object_type === rule.object_type)
        action = { id: a.id, name: a.name, params: JSON.parse(a.params) }
    }
    let objects = []
    try { objects = getObjects(rule.object_type) } catch { continue }
    for (const o of objects) {
      if (op(o[rule.key], rule.value)) {
        alerts.push({
          ruleId: rule.id, ruleName: rule.name, severity: rule.severity,
          typeId: rule.object_type, objectId: o.id,
          message: rule.message ? interpolate(rule.message, o) : `${rule.name}: ${o.id}`,
          action,
        })
      }
    }
  }
  return alerts
}

// ルールに該当する全オブジェクトへ紐付けアクションを一括実行(自動修復)
export function remediateRule(ruleId, params = {}) {
  const rule = db.prepare('SELECT * FROM rules WHERE id=?').get(ruleId)
  if (!rule) throw Object.assign(new Error('ルールが見つかりません'), { code: 404 })
  if (!rule.action_id) throw Object.assign(new Error('このルールにはアクションが紐付いていません'), { code: 400 })
  const alerts = evaluateRules(ruleId)
  const results = []
  for (const a of alerts) {
    try {
      const r = executeAction(rule.action_id, a.objectId, params)
      results.push({ objectId: a.objectId, ok: true, changes: r.changes })
    } catch (e) {
      results.push({ objectId: a.objectId, ok: false, error: e.message })
    }
  }
  return { total: alerts.length, succeeded: results.filter((r) => r.ok).length, results }
}

// アクション実行: 検証 → 効果適用 → 監査ログ
export function executeAction(actionId, objectId, params = {}) {
  const action = db.prepare('SELECT * FROM actions WHERE id=?').get(actionId)
  if (!action) throw Object.assign(new Error('アクションが見つかりません'), { code: 404 })
  const row = db.prepare('SELECT data FROM objects WHERE id=? AND type_id=?').get(objectId, action.object_type)
  if (!row) throw Object.assign(new Error(`オブジェクト ${objectId} が見つかりません`), { code: 404 })

  const obj = JSON.parse(row.data)
  const validations = JSON.parse(action.validations)
  const effects = JSON.parse(action.effects)
  const paramDefs = JSON.parse(action.params)

  const log = (status, detail) =>
    db.prepare('INSERT INTO action_logs (action_id,action_name,object_type,object_id,params,status,detail,executed_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(action.id, action.name, action.object_type, objectId, JSON.stringify(params), status, detail, new Date().toISOString())

  // パラメータ検証
  for (const p of paramDefs) {
    if (params[p.key] === undefined || params[p.key] === '') {
      log('rejected', `パラメータ「${p.label}」が未入力`)
      throw Object.assign(new Error(`パラメータ「${p.label}」を入力してください`), { code: 400 })
    }
    if (p.kind === 'number' && !Number.isFinite(Number(params[p.key]))) {
      log('rejected', `パラメータ「${p.label}」が数値でない`)
      throw Object.assign(new Error(`「${p.label}」は数値で入力してください`), { code: 400 })
    }
  }
  // 事前検証(業務ルール)
  for (const v of validations) {
    const op = OPS[v.op]
    if (op && !op(obj[v.key], v.value)) {
      log('rejected', v.message)
      throw Object.assign(new Error(v.message || '検証エラー'), { code: 422 })
    }
  }
  // 効果適用
  const updated = { ...obj }
  const changes = []
  for (const e of effects) {
    const raw = e.param !== undefined ? params[e.param] : e.value
    if (e.op === 'increment') {
      const next = (Number(updated[e.key]) || 0) + Number(raw || 0)
      changes.push(`${e.key}: ${updated[e.key]} → ${next}`)
      updated[e.key] = next
    } else {
      const val = paramDefs.find((p) => p.key === e.param)?.kind === 'number' ? Number(raw) : raw
      changes.push(`${e.key}: ${updated[e.key]} → ${val}`)
      updated[e.key] = val
    }
  }
  db.prepare('UPDATE objects SET data=? WHERE id=? AND type_id=?')
    .run(JSON.stringify(updated), objectId, action.object_type)
  log('success', changes.join(', '))
  emit('action:executed', { actionId: action.id, objectType: action.object_type, objectId })
  return { ok: true, object: updated, changes }
}

// ---- 承認キュー(proposal) ----
export function createProposal({ source, rule_id = null, action_id, object_id, params = {}, reason = '' }) {
  const action = db.prepare('SELECT * FROM actions WHERE id=?').get(Number(action_id))
  if (!action) throw Object.assign(new Error('アクションが見つかりません'), { code: 404 })
  const obj = db.prepare('SELECT id FROM objects WHERE id=? AND type_id=?').get(String(object_id), action.object_type)
  if (!obj) throw Object.assign(new Error(`オブジェクト ${object_id} (${action.object_type}) が見つかりません`), { code: 404 })
  const r = db.prepare(
    'INSERT INTO proposals (source,rule_id,action_id,object_type,object_id,params,reason,created_at) VALUES (?,?,?,?,?,?,?,?)'
  ).run(source, rule_id, action.id, action.object_type, String(object_id), JSON.stringify(params), reason, new Date().toISOString())
  const p = getProposal(Number(r.lastInsertRowid))
  emit('proposal:created', { proposalId: p.id, objectType: p.object_type, objectId: p.object_id, source })
  return p
}

export function getProposal(id) {
  const p = db.prepare('SELECT * FROM proposals WHERE id=?').get(id)
  if (!p) return null
  const action = db.prepare('SELECT * FROM actions WHERE id=?').get(p.action_id)
  return {
    ...p,
    params: JSON.parse(p.params),
    actionName: action?.name || `#${p.action_id}`,
    actionParams: action ? JSON.parse(action.params) : [],
  }
}

export function listProposals(status = null) {
  let rows = db.prepare('SELECT id FROM proposals ORDER BY id DESC LIMIT 100').all()
  const list = rows.map((r) => getProposal(r.id))
  return status ? list.filter((p) => p.status === status) : list
}

// 自動提案: auto_propose が有効なルールのアラートを承認キューに登録(重複はスキップ)
// maxItems: 1回の呼び出しで生成する最大提案数(セーフガード、0=無制限)
export function generateProposals(maxItems = 0) {
  const rules = db.prepare('SELECT * FROM rules WHERE enabled=1 AND auto_propose=1 AND action_id IS NOT NULL').all()
  let created = 0
  for (const rule of rules) {
    const alerts = evaluateRules(rule.id)
    let params = {}
    try { params = JSON.parse(rule.action_params || '{}') } catch { params = {} }
    for (const a of alerts) {
      if (maxItems > 0 && created >= maxItems) return created
      const dup = db.prepare(
        "SELECT id FROM proposals WHERE status='pending' AND rule_id=? AND object_id=?"
      ).get(rule.id, a.objectId)
      if (dup) continue
      try {
        createProposal({ source: 'rule', rule_id: rule.id, action_id: rule.action_id, object_id: a.objectId, params, reason: a.message })
        created++
      } catch { /* 対象消失など */ }
    }
  }
  return created
}

// 承認 / 却下(承認時のみ実行し、結果を記録)
export function decideProposal(id, approve, paramsOverride = null) {
  const p = getProposal(id)
  if (!p) throw Object.assign(new Error('提案が見つかりません'), { code: 404 })
  if (p.status !== 'pending') throw Object.assign(new Error('この提案は既に処理済みです'), { code: 409 })
  const now = new Date().toISOString()
  if (!approve) {
    db.prepare("UPDATE proposals SET status='rejected', decided_at=? WHERE id=?").run(now, id)
    return getProposal(id)
  }
  const params = paramsOverride && Object.keys(paramsOverride).length ? paramsOverride : p.params
  try {
    const r = executeAction(p.action_id, p.object_id, params)
    db.prepare("UPDATE proposals SET status='approved', detail=?, params=?, decided_at=? WHERE id=?")
      .run(r.changes.join(', '), JSON.stringify(params), now, id)
  } catch (e) {
    db.prepare("UPDATE proposals SET status='failed', detail=?, decided_at=? WHERE id=?").run(e.message, now, id)
  }
  return getProposal(id)
}
