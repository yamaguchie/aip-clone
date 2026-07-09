import { useState, useEffect, useCallback, useRef } from 'react'
import { api, yen } from '../api.js'

const statusTag = (s) => {
  const map = { '出荷済': 'green', '配達完了': 'green', '稼働中': 'green', '処理中': 'blue', '輸送中': 'blue', '受付': 'violet', '遅延': 'red', '一部停止': 'orange', 'キャンセル': 'red', '優先対応': 'orange' }
  return <span className={'tag ' + (map[s] || 'blue')}>{s}</span>
}

function Bar({ value, max = 1, color = 'var(--accent)', label }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <span style={{ width: 100, fontSize: 11, color: 'var(--text-dim)', textAlign: 'right', flexShrink: 0 }}>{label}</span>
      <div style={{ flex: 1, height: 18, background: 'var(--bg)', borderRadius: 4, overflow: 'hidden', position: 'relative' }}>
        <div style={{ width: `${Math.min((value / max) * 100, 100)}%`, height: '100%', background: color, borderRadius: 4, transition: 'width 0.5s' }} />
      </div>
      <span style={{ width: 50, fontSize: 11, fontFamily: 'var(--mono)', textAlign: 'right' }}>{typeof value === 'number' ? (max <= 1 ? Math.round(value * 100) + '%' : value.toLocaleString()) : value}</span>
    </div>
  )
}

function Pie({ segments, total }) {
  const segs = segments.filter(s => s.value > 0)
  if (segs.length === 0) return <div style={{ textAlign: 'center', color: 'var(--text-dim)', padding: 10 }}>データなし</div>
  const conic = segs.map((s, i) => {
    const pct = (s.value / total) * 100
    const prev = segs.slice(0, i).reduce((a, s) => a + (s.value / total) * 100, 0)
    return `${s.color} ${prev}% ${prev + pct}%`
  }).join(', ')
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
      <div style={{ width: 80, height: 80, borderRadius: '50%', background: `conic-gradient(${conic})`, flexShrink: 0 }} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        {segments.map((s) => (
          <div key={s.label} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
            <span style={{ width: 8, height: 8, borderRadius: 2, background: s.color, display: 'inline-block' }} />
            <span style={{ color: 'var(--text-dim)' }}>{s.label}</span>
            <span style={{ fontFamily: 'var(--mono)' }}>{s.value}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function Dashboard({ onNavigate }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [actionModal, setActionModal] = useState(null)
  const [actionErr, setActionErr] = useState(null)
  const [demoStatus, setDemoStatus] = useState(null)
  const [autoRefresh, setAutoRefresh] = useState(false)
  const autoRef = useRef(null)

  const reload = useCallback(() => {
    Promise.all([
      api.getObjects('order'), api.getObjects('customer'), api.getObjects('product'),
      api.getObjects('plant'), api.getObjects('shipment'), api.getAlerts(), api.getProposals('pending'),
    ])
    .then(([orders, customers, products, plants, shipments, alerts, pending]) =>
      setData({ orders, customers, products, plants, shipments, alerts, pending }))
    .catch((e) => setError(e.message))
  }, [])
  useEffect(() => { reload() }, [reload])

  useEffect(() => { api.getDemoStatus().then(setDemoStatus).catch(() => {}) }, [])

  useEffect(() => {
    if (!autoRefresh) { autoRef.current = null; return }
    let running = true
    const tick = async () => {
      try { await reload() } catch { /* ignore */ }
      if (running) autoRef.current = setTimeout(tick, 4000)
    }
    tick()
    return () => { running = false; if (autoRef.current) clearTimeout(autoRef.current) }
  }, [autoRefresh])

  const runAlertAction = async (alert, params) => {
    setActionErr(null)
    try {
      await api.executeAction(alert.action.id, alert.objectId, params)
      setActionModal(null)
      reload()
    } catch (e) { setActionErr(e.message) }
  }

  if (error) return <div style={{ color: 'var(--red)' }}>APIに接続できません: {error}(`npm run dev` でサーバーも起動してください)</div>
  if (!data) return <div style={{ color: 'var(--text-dim)' }}>読み込み中…</div>

  const { orders, customers, products, plants, shipments, alerts, pending } = data
  const totalAmount = orders.reduce((a, o) => a + (o.amount || 0), 0)
  const delayed = orders.filter((o) => o.status === '遅延')
  const open = orders.filter((o) => o.status !== '出荷済')
  const avgUtil = plants.length ? plants.reduce((a, p) => a + (p.utilization || 0), 0) / plants.length : 0
  const lowStock = products.filter((p) => p.stock < 500)
  const criticalAlerts = alerts.filter((a) => a.severity === 'critical')
  const warnAlerts = alerts.filter((a) => a.severity === 'warning')
  const infoAlerts = alerts.filter((a) => a.severity === 'info')

  const orderStatusCounts = {}
  for (const o of orders) orderStatusCounts[o.status] = (orderStatusCounts[o.status] || 0) + 1
  const statusColors = { '受付': '#7c5cfc', '処理中': '#2563eb', '出荷済': '#16a34a', '遅延': '#dc2626', 'キャンセル': '#6b7280', '優先対応': '#d97706' }
  const pieSegments = Object.entries(orderStatusCounts).map(([k, v]) => ({ label: k, value: v, color: statusColors[k] || '#6b7280' }))

  const navCards = [
    { icon: '⚖', label: 'ルール/アクション', page: 'governance', desc: `${alerts.length} アラート / ${pending.length} 承認待ち` },
    { icon: '🤖', label: 'エージェント', page: 'agents', desc: 'Agent実行履歴と調査結果' },
    { icon: '◈', label: 'オントロジー', page: 'ontology', desc: 'データ構造とオブジェクト詳細' },
  ]

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 4 }}>
        <h1 style={{ margin: 0 }}>オペレーション ダッシュボード</h1>
        <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>サプライチェーン全体の状況</span>
      </div>

      {/* Demo control bar */}
      {demoStatus && (
        <div className="panel" style={{ marginBottom: 16, border: '1px solid var(--accent)', background: 'rgba(37,99,235,0.05)' }}>
          <div className="panel-body" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '8px 14px' }}>
            <span style={{ fontSize: 13, whiteSpace: 'nowrap' }}>🎬 デモ: {demoStatus.tick}/{demoStatus.total}</span>
            <div style={{ flex: 1, height: 6, background: 'var(--bg-elevated)', borderRadius: 3, minWidth: 60 }}>
              <div style={{ width: `${(demoStatus.tick / demoStatus.total) * 100}%`, height: '100%', background: 'var(--accent)', borderRadius: 3, transition: 'width 0.3s' }} />
            </div>
            <span style={{ fontSize: 11, color: 'var(--text-dim)', flex: 1 }}>
              {demoStatus.tick > 0 && demoStatus.ticks[demoStatus.tick - 1]
                ? `✓ ${demoStatus.ticks[demoStatus.tick - 1].label}: ${demoStatus.ticks[demoStatus.tick - 1].description}`
                : '「次のデータ」でシナリオ進行'}
            </span>
            <button className="primary" disabled={demoStatus.tick >= demoStatus.total}
              style={{ padding: '4px 14px', fontSize: 13, whiteSpace: 'nowrap' }}
              onClick={async () => {
                await api.demoTick()
                const s = await api.getDemoStatus()
                setDemoStatus(s)
                await reload()
              }}>▶ 次のデータ</button>
            <button className="ghost" style={{ padding: '4px 10px', fontSize: 12, whiteSpace: 'nowrap' }}
              onClick={async () => {
                setAutoRefresh(false)
                await api.demoReset()
                setDemoStatus(await api.getDemoStatus())
                await reload()
              }}>リセット</button>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap' }}>
              <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
              自動更新
            </label>
          </div>
        </div>
      )}

      {/* KPI Cards */}
      <div className="cards">
        <div className="card" style={{ borderLeft: `3px solid var(--accent)` }}>
          <div className="label">受注総額</div>
          <div className="value">{yen(totalAmount)}</div>
          <div className="delta">{orders.length} 件の注文</div>
        </div>
        <div className="card" style={{ borderLeft: `3px solid ${delayed.length ? 'var(--red)' : 'var(--green)'}` }}>
          <div className="label">未完了 / 遅延</div>
          <div className="value" style={{ color: delayed.length ? 'var(--red)' : 'var(--text)' }}>{open.length} / {delayed.length}</div>
          <div className="delta">{delayed.length ? `${delayed.length} 件遅延中` : '遅延なし'}</div>
        </div>
        <div className="card" style={{ borderLeft: `3px solid ${alerts.length ? 'var(--red)' : 'var(--green)'}` }}>
          <div className="label">アクティブアラート</div>
          <div className="value" style={{ color: criticalAlerts.length ? 'var(--red)' : alerts.length ? 'var(--orange)' : 'var(--green)' }}>{alerts.length}</div>
          <div className="delta">{criticalAlerts.length ? `${criticalAlerts.length} 件 重大` : warnAlerts.length ? `${warnAlerts.length} 件 警告` : '問題なし'}</div>
        </div>
        <div className="card" style={{ borderLeft: `3px solid ${pending.length ? 'var(--violet)' : 'var(--text-dim)'}` }}>
          <div className="label">承認待ち提案</div>
          <div className="value" style={{ color: pending.length ? 'var(--violet)' : 'var(--text-dim)' }}>{pending.length}</div>
          <div className="delta">{pending.length ? <button className="ghost" style={{ padding: '2px 8px', fontSize: 11 }} onClick={() => onNavigate('governance')}>承認キューを開く</button> : 'なし'}</div>
        </div>
        <div className="card" style={{ borderLeft: `3px solid ${avgUtil < 0.7 ? 'var(--orange)' : 'var(--green)'}` }}>
          <div className="label">平均工場稼働率</div>
          <div className="value" style={{ color: avgUtil < 0.7 ? 'var(--orange)' : 'var(--text)' }}>{Math.round(avgUtil * 100)}%</div>
          <div className="delta">{plants.length} 工場</div>
        </div>
      </div>

      {/* Alerts + Proposals summary */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 16 }}>
        <div className="panel">
          <div className="panel-header">
            ⚠ アラート状況
            <span style={{ flex: 1 }} />
            <button className="ghost" style={{ fontSize: 11, padding: '3px 8px' }} onClick={() => onNavigate('governance')}>詳細へ</button>
          </div>
          <div className="panel-body">
            {alerts.length === 0 && <div style={{ color: 'var(--text-dim)', textAlign: 'center', padding: 10 }}>アクティブアラートはありません</div>}
            {alerts.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {alerts.slice(0, 6).map((a, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', background: 'var(--bg)', borderRadius: 4 }}>
                    <span className={'tag ' + (a.severity === 'critical' ? 'red' : a.severity === 'warning' ? 'orange' : 'blue')} style={{ fontSize: 10, flexShrink: 0 }}>{a.ruleName}</span>
                    <span style={{ flex: 1, fontSize: 11, color: 'var(--text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.message}</span>
                    <span style={{ fontFamily: 'var(--mono)', fontSize: 11, flexShrink: 0 }}>{a.objectId}</span>
                    {a.action && (
                      <button className="ghost" style={{ padding: '2px 6px', fontSize: 10, flexShrink: 0 }}
                        onClick={() => a.action.params.length === 0 ? runAlertAction(a, {}) : setActionModal({ alert: a, form: {} })}>
                        ⚡ {a.action.name}
                      </button>
                    )}
                  </div>
                ))}
                {alerts.length > 6 && <div style={{ color: 'var(--text-dim)', fontSize: 11, textAlign: 'center' }}>他 {alerts.length - 6} 件</div>}
              </div>
            )}
          </div>
        </div>
        <div className="panel">
          <div className="panel-header">
            📊 注文ステータス
            <span style={{ flex: 1 }} />
            <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>{orders.length} 件</span>
          </div>
          <div className="panel-body" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 100 }}>
            <Pie segments={pieSegments} total={orders.length} />
          </div>
        </div>
      </div>

      {/* Plant utilization + Low stock */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 16 }}>
        <div className="panel">
          <div className="panel-header">🏭 工場稼働率</div>
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {plants.map((p) => (
              <Bar key={p.id} value={p.utilization} label={p.name} color={p.utilization < 0.7 ? 'var(--orange)' : p.utilization < 0.85 ? 'var(--accent)' : 'var(--green)'} />
            ))}
          </div>
        </div>
        <div className="panel">
          <div className="panel-header">📦 在庫状況</div>
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {products.slice().sort((a, b) => a.stock - b.stock).map((p) => (
              <Bar key={p.id} value={p.stock} max={Math.max(...products.map((x) => x.stock))} label={p.name}
                color={p.stock < 500 ? 'var(--red)' : p.stock < 1000 ? 'var(--orange)' : 'var(--green)'} />
            ))}
          </div>
        </div>
      </div>

      {/* Quick nav cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 16 }}>
        {navCards.map((c) => (
          <div key={c.page} className="card" style={{ cursor: 'pointer', textAlign: 'center', padding: 16 }}
            onClick={() => onNavigate(c.page)}>
            <div style={{ fontSize: 28, marginBottom: 6 }}>{c.icon}</div>
            <div style={{ fontWeight: 600, marginBottom: 2 }}>{c.label}</div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{c.desc}</div>
          </div>
        ))}
      </div>

      {/* Recent orders */}
      <div className="panel">
        <div className="panel-header">
          🧾 最近の注文
          <span style={{ flex: 1 }} />
          <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>{delayed.length} 件遅延</span>
        </div>
        <div className="panel-body" style={{ padding: 0 }}>
          <table>
            <thead><tr><th>注文ID</th><th>顧客</th><th>製品</th><th>数量</th><th>金額</th><th>日付</th><th>ステータス</th></tr></thead>
            <tbody>
              {orders.slice().reverse().map((o) => {
                const c = customers.find((c) => c.id === o.customerId)
                const p = products.find((p) => p.id === o.productId)
                return (
                  <tr key={o.id} style={o.status === '遅延' ? { background: 'rgba(220,38,38,0.05)' } : {}}>
                    <td style={{ fontFamily: 'var(--mono)' }}>{o.id}</td>
                    <td>{c?.name || o.customerId}</td>
                    <td>{p?.name || o.productId}</td>
                    <td>{o.qty?.toLocaleString()}</td>
                    <td>{yen(o.amount || 0)}</td>
                    <td style={{ fontSize: 11, color: 'var(--text-dim)' }}>{o.date}</td>
                    <td>{statusTag(o.status)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {actionModal && (
        <div className="modal-backdrop" onClick={() => setActionModal(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>⚡ {actionModal.alert.action.name} — {actionModal.alert.objectId}</h3>
            {actionModal.alert.action.params.map((p) => (
              <div className="form-row" key={p.key}>
                <label>{p.label}{p.kind === 'number' ? ' (数値)' : ''} *</label>
                <input value={actionModal.form[p.key] ?? ''}
                  onChange={(e) => setActionModal({ ...actionModal, form: { ...actionModal.form, [p.key]: e.target.value } })} />
              </div>
            ))}
            {actionErr && <div className="form-error">{actionErr}</div>}
            <div className="modal-actions">
              <button className="ghost" onClick={() => setActionModal(null)}>キャンセル</button>
              <button className="primary" onClick={() => runAlertAction(actionModal.alert, actionModal.form)}>実行</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}