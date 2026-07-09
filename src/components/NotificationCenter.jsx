import { useState, useEffect, useRef } from 'react'
import { api } from '../api.js'

export default function NotificationCenter() {
  const [open, setOpen] = useState(false)
  const [notifications, setNotifications] = useState([])
  const [unread, setUnread] = useState(0)
  const ref = useRef()

  useEffect(() => {
    const fetch = () => {
      api.getUnreadCount().then((r) => setUnread(r.count)).catch(() => {})
    }
    fetch()
    const iv = setInterval(fetch, 15000)
    return () => clearInterval(iv)
  }, [])

  useEffect(() => {
    if (!open) return
    api.getNotifications(30).then(setNotifications).catch(() => {})
    api.getUnreadCount().then((r) => setUnread(r.count)).catch(() => {})
  }, [open])

  useEffect(() => {
    const handleClick = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false)
    }
    if (open) document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [open])

  const handleMarkAllRead = async () => {
    await api.markAllRead()
    setUnread(0)
    setNotifications((prev) => prev.map((n) => ({ ...n, read: 1 })))
  }

  const handleClick = async (n) => {
    if (!n.read) {
      await api.markRead(n.id)
      setUnread((u) => Math.max(0, u - 1))
      setNotifications((prev) => prev.map((x) => x.id === n.id ? { ...x, read: 1 } : x))
    }
    if (n.link) {
      // Dispatch custom event for navigation
      window.dispatchEvent(new CustomEvent('navigate', { detail: n.link }))
    }
    setOpen(false)
  }

  const kindIcon = {
    alert_new: '🟡',
    proposal_new: '📋',
    agent_failed: '🔴',
    pipeline_failed: '🔴',
    proposal_decided: '✅',
  }

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="notif-btn" onClick={() => setOpen(!open)}>
        🔔
        {unread > 0 && <span className="notif-badge">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="notif-dropdown">
          <div className="notif-header">
            <span>通知</span>
            {unread > 0 && <button className="notif-mark-read" onClick={handleMarkAllRead}>すべて既読</button>}
          </div>
          <div className="notif-list">
            {notifications.length === 0 && <div className="notif-empty">通知はありません</div>}
            {notifications.map((n) => (
              <div
                key={n.id}
                className={'notif-item' + (n.read ? '' : ' unread')}
                onClick={() => handleClick(n)}
              >
                <span className="notif-icon">{kindIcon[n.kind] || '📌'}</span>
                <div className="notif-body">
                  <div className="notif-title">{n.title}</div>
                  {n.body && <div className="notif-text">{n.body}</div>}
                  <div className="notif-time">{new Date(n.created_at).toLocaleString('ja-JP')}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}