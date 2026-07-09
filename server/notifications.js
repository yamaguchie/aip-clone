import { db, getSetting, setSetting, currentProjectId } from './db.js'

export function createNotification({ kind, title, body, link }) {
  const r = db.prepare('INSERT INTO notifications (kind,title,body,link,created_at) VALUES (?,?,?,?,?)')
    .run(kind, title, body || '', link || '', new Date().toISOString())
  const id = Number(r.lastInsertRowid)
  trySendWebhook({ id, kind, title, body, link })
  return { id, kind, title, body, link, read: 0 }
}

export function listNotifications(limit = 50) {
  return db.prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT ?').all(limit)
    .map((n) => ({ ...n }))
}

export function getUnreadCount() {
  return db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE read=0').get().c
}

export function markRead(id) {
  db.prepare('UPDATE notifications SET read=1 WHERE id=?').run(Number(id))
}

export function markAllRead() {
  db.prepare('UPDATE notifications SET read=1 WHERE read=0').run()
}

function trySendWebhook(notification) {
  const url = getSetting('webhook.url')
  if (!url) return
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...notification, project: currentProjectId() }),
  }).catch(() => {})
}

export function getAutomationSettings() {
  return {
    enabled: getSetting('automation.enabled') !== '0',
    intervalSec: Number(getSetting('automation.intervalSec') || '60'),
    cooldownMin: Number(getSetting('automation.cooldownMin') || '30'),
    maxProposals: Number(getSetting('automation.maxProposals') || '20'),
    maxInvestigations: Number(getSetting('automation.maxInvestigations') || '5'),
    maxAgentFailures: Number(getSetting('automation.maxAgentFailures') || '5'),
  }
}

export function setAutomationSettings(updates) {
  const allowed = ['enabled', 'intervalSec', 'cooldownMin', 'maxProposals', 'maxInvestigations', 'maxAgentFailures']
  for (const [k, v] of Object.entries(updates)) {
    if (allowed.includes(k)) setSetting(`automation.${k}`, String(v))
  }
  return getAutomationSettings()
}