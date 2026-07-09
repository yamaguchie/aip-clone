import { db } from './db.js'
import { evaluateRules } from './governance.js'

function getTick() {
  const row = db.prepare("SELECT value FROM demo_state WHERE key='tick'").get()
  return row ? Number(row.value) : 0
}

function setTick(n) {
  db.prepare("INSERT OR REPLACE INTO demo_state (key,value) VALUES ('tick',?)").run(String(n))
}

function updateObject(typeId, id, patch) {
  const row = db.prepare('SELECT data FROM objects WHERE id=? AND type_id=?').get(id, typeId)
  if (!row) return false
  const obj = { ...JSON.parse(row.data), ...patch }
  db.prepare('UPDATE objects SET data=? WHERE id=? AND type_id=?').run(JSON.stringify(obj), id, typeId)
  return true
}

function insertObject(typeId, data) {
  db.prepare('INSERT OR IGNORE INTO objects (id,type_id,data) VALUES (?,?,?)')
    .run(data.id, typeId, JSON.stringify(data))
}

function demoReset() {
  const addedIds = ['PR-600', 'OR-2500', 'OR-2501', 'OR-2502', 'OR-2503', 'OR-2504', 'SH-910', 'SH-911', 'SH-912']
  for (const id of addedIds) {
    db.prepare('DELETE FROM objects WHERE id=?').run(id)
  }
  // Restore modified objects to original state
  updateObject('product', 'PR-200', { stock: 860 })
  updateObject('product', 'PR-400', { stock: 320 })
  updateObject('plant', 'PL-003', { utilization: 0.61, status: '一部停止' })
  setTick(0)
}

// Ensure the 工場稼働低下 rule has action_id for demo
function ensureRuleAction() {
  const rule = db.prepare("SELECT * FROM rules WHERE name='工場稼働低下'").get()
  if (rule && !rule.action_id) {
    const action = db.prepare("SELECT id FROM actions WHERE name='工場を稼働再開する'").get()
    if (action) {
      db.prepare('UPDATE rules SET action_id=?, auto_propose=1, agent_investigate=0 WHERE id=?')
        .run(action.id, rule.id)
    }
  }
}

const TICKS = [
  {
    id: 1,
    label: '在庫減少',
    description: 'PR-200 (制御モジュール X5) の在庫が 860→420 に減少 (安全在庫500未満)',
    run: () => {
      updateObject('product', 'PR-200', { stock: 420 })
    },
  },
  {
    id: 2,
    label: '新規注文(遅延)',
    description: '新規注文 OR-2500 が遅延ステータスで作成される → Agentが自動調査',
    run: () => {
      insertObject('order', { id:'OR-2500', customerId:'CU-02', productId:'PR-100', qty:500, amount:6400000, date:'2026-07-06', status:'遅延' })
      insertObject('shipment', { id:'SH-910', orderId:'OR-2500', plantId:'PL-001', carrier:'佐川急便', eta:'2026-07-10', status:'遅延' })
    },
  },
  {
    id: 3,
    label: '工場稼働率低下',
    description: '福岡工場(PL-003) の稼働率が 0.61→0.55 に低下 → 自動提案',
    run: () => {
      updateObject('plant', 'PL-003', { utilization: 0.55, status: '一部停止' })
    },
  },
  {
    id: 4,
    label: '在庫減少(2)',
    description: 'PR-400 (サーボモーター M8) の在庫が 320→150 に減少 (安全在庫500未満)',
    run: () => {
      updateObject('product', 'PR-400', { stock: 150 })
    },
  },
  {
    id: 5,
    label: '新規注文(遅延) ×2',
    description: '2件の注文が遅延で追加 → Agentがそれぞれ自動調査',
    run: () => {
      insertObject('order', { id:'OR-2501', customerId:'CU-03', productId:'PR-400', qty:40, amount:2720000, date:'2026-07-06', status:'遅延' })
      insertObject('order', { id:'OR-2502', customerId:'CU-01', productId:'PR-300', qty:150, amount:3525000, date:'2026-07-06', status:'遅延' })
      insertObject('shipment', { id:'SH-911', orderId:'OR-2501', plantId:'PL-002', carrier:'日本通運', eta:'2026-07-11', status:'遅延' })
      insertObject('shipment', { id:'SH-912', orderId:'OR-2502', plantId:'PL-002', carrier:'ヤマト運輸', eta:'2026-07-12', status:'遅延' })
    },
  },
  {
    id: 6,
    label: '大量受注',
    description: '大口注文 OR-2503 が入荷 (高額、在庫への影響大)',
    run: () => {
      insertObject('order', { id:'OR-2503', customerId:'CU-04', productId:'PR-100', qty:2000, amount:25600000, date:'2026-07-06', status:'受付' })
    },
  },
  {
    id: 7,
    label: 'PR-200 在庫枯渇',
    description: 'PR-200 の在庫が 420→50 に(危機的在庫水準)',
    run: () => {
      updateObject('product', 'PR-200', { stock: 50 })
    },
  },
  {
    id: 8,
    label: '横浜工場 稼働率低下',
    description: '横浜第一工場(PL-001) の稼働率が 0.87→0.65 に低下',
    run: () => {
      updateObject('plant', 'PL-001', { utilization: 0.65 })
    },
  },
  {
    id: 9,
    label: '注文キャンセル発生',
    description: 'OR-2503 が大量注文後にキャンセル',
    run: () => {
      updateObject('order', 'OR-2503', { status: 'キャンセル' })
    },
  },
  {
    id: 10,
    label: '最終段階: 複合障害',
    description: '大阪工場も稼働率低下、複数ルールが同時発火',
    run: () => {
      updateObject('plant', 'PL-002', { utilization: 0.68 })
      updateObject('product', 'PR-300', { stock: 80 })
      insertObject('order', { id:'OR-2504', customerId:'CU-01', productId:'PR-200', qty:300, amount:13500000, date:'2026-07-07', status:'遅延' })
    },
  },
]

export function getDemoStatus() {
  ensureRuleAction()
  return { tick: getTick(), total: TICKS.length, ticks: TICKS.map(t => ({ id: t.id, label: t.label, description: t.description })) }
}

export function doTick() {
  ensureRuleAction()
  let current = getTick()
  if (current >= TICKS.length) return { done: true, tick: current, total: TICKS.length }
  const tick = TICKS[current]
  tick.run()
  current++
  setTick(current)
  return { done: current >= TICKS.length, tick: current, total: TICKS.length, currentLabel: tick.label }
}

export function resetDemo() {
  demoReset()
  ensureRuleAction()
  return { tick: 0, total: TICKS.length }
}