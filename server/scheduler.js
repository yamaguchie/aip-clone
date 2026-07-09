import { db, meta, getSetting, setSetting, runWithProject, currentProjectId } from './db.js'
import { evaluateRules, generateProposals, createProposal } from './governance.js'
import { dispatchInvestigations } from './agent.js'
import { runPipeline } from './pipeline.js'
import { createNotification, getAutomationSettings } from './notifications.js'

let intervalHandle = null
let lastCycleStart = 0
let lastProposalCount = 0
let nextRunTime = 0
let cycleCount = 0

export function getSchedulerStatus() {
  return {
    running: intervalHandle !== null,
    lastCycleStart: lastCycleStart ? new Date(lastCycleStart).toISOString() : null,
    lastProposalCount,
    nextRunTime: nextRunTime ? new Date(nextRunTime).toISOString() : null,
    cycleCount,
  }
}

export function startScheduler() {
  if (intervalHandle) return
  const settings = getAutomationSettings()
  if (!settings.enabled) return
  const intervalMs = Math.max(10000, settings.intervalSec * 1000)
  console.log(`[scheduler] 自動評価を開始 (周期: ${settings.intervalSec}秒)`)

  const tick = () => {
    const now = Date.now()
    if (now - lastCycleStart < intervalMs * 0.9) return
    if (lastCycleStart && now - lastCycleStart > intervalMs * 1.5) {
      console.warn('[scheduler] 前回の評価サイクルが周期を超過、今回スキップ')
      createNotification({ kind: 'alert', title: '自動評価スキップ', body: '前回の評価が周期を超過しました', link: '' })
      return
    }

    const lockKey = 'automation.lock'
    const lock = getSetting(lockKey)
    if (lock && (now - Number(lock)) < 30000) {
      console.log('[scheduler] 他プロセスが実行中のためスキップ')
      return
    }
    setSetting(lockKey, String(now))

    lastCycleStart = now
    nextRunTime = now + intervalMs

    try {
      visitAllProjects()
      checkPipelineSchedules()
    } catch (e) {
      console.error('[scheduler] エラー:', e.message)
    } finally {
      setSetting(lockKey, '0')
      cycleCount++
    }
  }

  intervalHandle = setInterval(tick, Math.min(intervalMs, 10000))
  setTimeout(tick, 5000)
}

export function stopScheduler() {
  if (intervalHandle) {
    clearInterval(intervalHandle)
    intervalHandle = null
    console.log('[scheduler] 停止')
  }
}

export function restartScheduler() {
  stopScheduler()
  startScheduler()
}

function visitAllProjects() {
  const settings = getAutomationSettings()
  if (!settings.enabled) return

  const projectIds = meta.prepare('SELECT id FROM projects').all().map((p) => p.id)
  for (const pid of projectIds) {
    try {
      runWithProject(pid, () => visitSingleProject(settings))
    } catch (e) {
      console.error(`[scheduler] プロジェクト ${pid} の評価中にエラー:`, e.message)
    }
  }
}

function visitSingleProject(settings) {
  const pCount = generateProposals()
  const alerts = evaluateRules()

  const cooldownMin = settings.cooldownMin
  let iCount = 0
  for (const a of alerts) {
    if (iCount >= settings.maxInvestigations) break
    const rule = db.prepare('SELECT * FROM rules WHERE id=? AND enabled=1 AND agent_investigate=1').get(a.ruleId)
    if (!rule) continue
    const recent = db.prepare(
      `SELECT id FROM agent_runs WHERE rule_id=? AND object_id=? AND status='completed' AND started_at > datetime('now', '-' || ? || ' minutes')`
    ).get(rule.id, a.objectId, cooldownMin)
    if (recent) continue
    const dup = db.prepare("SELECT id FROM proposals WHERE status='pending' AND rule_id=? AND object_id=?").get(rule.id, a.objectId)
    if (dup) continue
    iCount++
  }

  const agentFailures = db.prepare("SELECT COUNT(*) AS c FROM agent_runs WHERE status='failed' AND started_at > datetime('now', '-1 hour')").get().c
  if (agentFailures >= settings.maxAgentFailures) {
    const pid = currentProjectId()
    console.warn(`[scheduler] プロジェクト ${pid} Agent連続失敗により自動化をスキップ`)
    return
  }

  lastProposalCount = pCount
  const now = new Date().toISOString()
  for (const a of alerts) {
    const dup = db.prepare(
      "SELECT id FROM notifications WHERE kind='alert_new' AND body=? AND created_at > datetime('now', '-1 hour')"
    ).get(a.message)
    if (dup) continue
    createNotification({ kind: 'alert_new', title: a.severity === 'critical' ? `🔴 ${a.ruleName}` : `🟡 ${a.ruleName}`, body: a.message, link: `governance:${a.typeId}` })
  }
}

function checkPipelineSchedules() {
  const projectIds = meta.prepare('SELECT id FROM projects').all().map((p) => p.id)
  for (const pid of projectIds) {
    try {
      runWithProject(pid, () => {
        const pipelines = db.prepare("SELECT * FROM pipelines WHERE schedule != ''").all()
        for (const p of pipelines) {
          if (!shouldRunSchedule(p.schedule, p.last_scheduled_at)) continue
          db.prepare('UPDATE pipelines SET last_scheduled_at=? WHERE id=?').run(new Date().toISOString(), p.id)
          runPipeline(p).then((result) => {
            if (result.status === 'failed') {
              createNotification({ kind: 'pipeline_failed', title: `パイプライン失敗: ${p.name}`, body: result.logs.filter((l) => !l.ok).map((l) => l.error).join(', '), link: 'pipeline' })
            }
          }).catch((e) => {
            createNotification({ kind: 'pipeline_failed', title: `パイプラインエラー: ${p.name}`, body: e.message, link: 'pipeline' })
          })
        }
      })
    } catch (e) {
      console.error(`[scheduler] プロジェクト ${pid} のパイプライン評価中にエラー:`, e.message)
    }
  }
}

const SCHEDULE_PATTERNS = {
  hourly: /^@hourly$/,
  daily: /^@daily\s+(\d{2}:\d{2})$/,
  everyN: /^@every\s+(\d+)$/,
}

function shouldRunSchedule(schedule, lastScheduledAt) {
  const s = schedule.trim()
  if (SCHEDULE_PATTERNS.hourly.test(s)) {
    const now = new Date()
    return !lastScheduledAt || (now.getTime() - new Date(lastScheduledAt).getTime()) >= 3600000
  }
  const dailyMatch = s.match(SCHEDULE_PATTERNS.daily)
  if (dailyMatch) {
    const [h, m] = dailyMatch[1].split(':').map(Number)
    const now = new Date()
    const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0)
    if (now < target) return false
    return !lastScheduledAt || new Date(lastScheduledAt) < target
  }
  const everyMatch = s.match(SCHEDULE_PATTERNS.everyN)
  if (everyMatch) {
    const intervalMin = Number(everyMatch[1])
    return !lastScheduledAt || (Date.now() - new Date(lastScheduledAt).getTime()) >= intervalMin * 60000
  }
  return false
}

export async function evaluateForType(typeId) {
  const settings = getAutomationSettings()
  if (!settings.enabled) return []

  const rules = db.prepare('SELECT * FROM rules WHERE enabled=1 AND object_type=?').all()
  const alerts = []
  for (const rule of rules) {
    const opStr = rule.op
    const op = opStr === 'eq' ? (a, b) => String(a) === String(b)
      : opStr === 'ne' ? (a, b) => String(a) !== String(b)
      : opStr === 'gt' ? (a, b) => Number(a) > Number(b)
      : opStr === 'lt' ? (a, b) => Number(a) < Number(b)
      : opStr === 'gte' ? (a, b) => Number(a) >= Number(b)
      : opStr === 'lte' ? (a, b) => Number(a) <= Number(b)
      : opStr === 'contains' ? (a, b) => String(a ?? '').includes(String(b))
      : (a, b) => String(a) === String(b)

    let objects = []
    try { objects = db.prepare('SELECT id, data FROM objects WHERE type_id=?').all(typeId).map((r) => ({ id: r.id, ...JSON.parse(r.data) })) } catch { continue }
    for (const o of objects) {
      if (op(o[rule.key], rule.value)) {
        const action = rule.action_id ? db.prepare('SELECT * FROM actions WHERE id=?').get(rule.action_id) : null
        alerts.push({
          ruleId: rule.id, ruleName: rule.name, severity: rule.severity,
          typeId: rule.object_type, objectId: o.id,
          message: rule.message ? String(rule.message).replace(/\{(\w+)\}/g, (_, k) => String(o[k] ?? '')) : `${rule.name}: ${o.id}`,
          action: action && action.object_type === rule.object_type ? { id: action.id, name: action.name } : null,
        })
      }
    }
  }

  let proposalCount = 0
  for (const a of alerts) {
    const rule = db.prepare('SELECT * FROM rules WHERE id=? AND auto_propose=1 AND action_id IS NOT NULL').get(a.ruleId)
    if (!rule) continue
    const dup = db.prepare("SELECT id FROM proposals WHERE status='pending' AND rule_id=? AND object_id=?").get(rule.id, a.objectId)
    if (dup) continue
    try {
      createProposal({ source: 'event', rule_id: rule.id, action_id: rule.action_id, object_id: a.objectId, params: JSON.parse(rule.action_params || '{}'), reason: a.message })
      proposalCount++
    } catch {}
  }

  dispatchInvestigations(alerts)

  for (const a of alerts.slice(0, 3)) {
    createNotification({ kind: 'alert_new', title: `⚡ ${a.ruleName}`, body: a.message, link: `governance:${a.typeId}` })
  }

  return alerts
}