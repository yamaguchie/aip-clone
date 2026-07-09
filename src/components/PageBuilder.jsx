import { useState, useEffect, useCallback } from 'react'
import { api, yen, fmtValue } from '../api.js'

const WIDGET_CATALOG = [
  { id: 'kpi', icon: '📊', label: 'KPI カード', desc: '集計値カード' },
  { id: 'objectTable', icon: '📋', label: 'オブジェクト一覧', desc: 'オブジェクトの一覧表' },
  { id: 'chart', icon: '📈', label: 'チャート', desc: '棒/折れ線グラフ' },
  { id: 'alertList', icon: '⚠️', label: 'アラート一覧', desc: 'ルールアラート' },
  { id: 'proposalList', icon: '📨', label: '承認キュー', desc: '承認待ち提案' },
  { id: 'actionButton', icon: '⚡', label: 'アクションボタン', desc: 'アクション実行' },
  { id: 'ontologyGraph', icon: '◈', label: 'オントロジーグラフ', desc: 'リンクグラフ' },
  { id: 'markdown', icon: '📝', label: 'Markdown', desc: '説明文' },
]

const AGG_OPS = ['count','sum','avg']
const COMP_OPS = ['eq','ne','gt','gte','lt','lte']
const SECTION_KINDS = ['properties','related','actions','alerts','markdown']

function FilterForm({ filter, onChange }) {
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      <input style={{ width: 90 }} placeholder="key" value={filter?.key || ''} onChange={(e) => onChange({ ...filter, key: e.target.value })} />
      <select style={{ width: 70 }} value={filter?.op || 'eq'} onChange={(e) => onChange({ ...filter, op: e.target.value })}>
        {COMP_OPS.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
      <input style={{ width: 90 }} placeholder="value" value={filter?.value || ''} onChange={(e) => onChange({ ...filter, value: e.target.value })} />
    </div>
  )
}

function WidgetConfig({ widget, onChange, ontology }) {
  const w = widget || {}
  const types = ontology?.types || []

  if (w.widget === 'kpi') {
    return (
      <>
        <div className="form-row"><label>タイトル</label><input value={w.title || ''} onChange={(e) => onChange({ ...w, title: e.target.value })} /></div>
        <div className="form-row">
          <label>オブジェクト種別</label>
          <select value={w.typeId || ''} onChange={(e) => onChange({ ...w, typeId: e.target.value })}>
            <option value="">選択</option>
            {types.map((t) => <option key={t.id} value={t.id}>{t.icon} {t.name}</option>)}
          </select>
        </div>
        <div className="form-row">
          <label>集計</label>
          <select value={w.agg || 'count'} onChange={(e) => onChange({ ...w, agg: e.target.value })}>
            {AGG_OPS.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
        {w.agg !== 'count' && <div className="form-row"><label>プロパティ</label><input value={w.property || ''} onChange={(e) => onChange({ ...w, property: e.target.value })} /></div>}
        <div className="form-row"><label>フィルター</label><FilterForm filter={w.filter} onChange={(f) => onChange({ ...w, filter: f })} /></div>
      </>
    )
  }
  if (w.widget === 'objectTable') {
    return (
      <>
        <div className="form-row">
          <label>オブジェクト種別</label>
          <select value={w.typeId || ''} onChange={(e) => onChange({ ...w, typeId: e.target.value })}>
            <option value="">選択</option>
            {types.map((t) => <option key={t.id} value={t.id}>{t.icon} {t.name}</option>)}
          </select>
        </div>
        <div className="form-row"><label>フィルター</label><FilterForm filter={w.filter} onChange={(f) => onChange({ ...w, filter: f })} /></div>
        <div className="form-row"><label>カラム (カンマ区切り)</label><input value={(w.columns || []).join(',')} onChange={(e) => onChange({ ...w, columns: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} /></div>
      </>
    )
  }
  if (w.widget === 'chart') {
    return (
      <>
        <div className="form-row">
          <label>オブジェクト種別</label>
          <select value={w.typeId || ''} onChange={(e) => onChange({ ...w, typeId: e.target.value })}>
            <option value="">選択</option>
            {types.map((t) => <option key={t.id} value={t.id}>{t.icon} {t.name}</option>)}
          </select>
        </div>
        <div className="form-row"><label>グループ化プロパティ</label><input value={w.groupBy || ''} onChange={(e) => onChange({ ...w, groupBy: e.target.value })} /></div>
        <div className="form-row"><label>集計</label><select value={w.agg || 'count'} onChange={(e) => onChange({ ...w, agg: e.target.value })}>{AGG_OPS.map((a) => <option key={a} value={a}>{a}</option>)}</select></div>
        {w.agg !== 'count' && <div className="form-row"><label>集計プロパティ</label><input value={w.property || ''} onChange={(e) => onChange({ ...w, property: e.target.value })} /></div>}
      </>
    )
  }
  if (w.widget === 'alertList') {
    return (
      <div className="form-row"><label>ルールID (カンマ区切り、空=全て)</label><input value={(w.ruleIds || []).join(',')} onChange={(e) => onChange({ ...w, ruleIds: e.target.value.split(',').map(Number).filter(Boolean) })} /></div>
    )
  }
  if (w.widget === 'proposalList') {
    return (
      <div className="form-row"><label>ソースフィルター</label><input value={w.source || ''} onChange={(e) => onChange({ ...w, source: e.target.value })} placeholder="空=全て" /></div>
    )
  }
  if (w.widget === 'actionButton') {
    return (
      <div className="form-row"><label>アクション名 (部分一致)</label><input value={w.actionName || ''} onChange={(e) => onChange({ ...w, actionName: e.target.value })} /></div>
    )
  }
  if (w.widget === 'ontologyGraph') {
    return (
      <div className="form-row"><label>ハイライト種別 (カンマ区切り)</label><input value={(w.highlightTypes || []).join(',')} onChange={(e) => onChange({ ...w, highlightTypes: e.target.value.split(',').filter(Boolean) })} /></div>
    )
  }
  if (w.widget === 'markdown') {
    return (
      <div className="form-row"><label>テキスト (Markdown)</label><textarea rows={4} style={{ width: '100%', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 5, padding: '8px 10px', color: 'var(--text)', fontSize: 13, fontFamily: 'inherit', resize: 'vertical' }} value={w.text || ''} onChange={(e) => onChange({ ...w, text: e.target.value })} /></div>
    )
  }
  return null
}

function WidgetRenderer({ widget, data, onNavigate, onOpenObjectView }) {
  const w = widget

  if (w.widget === 'kpi') return <KpiWidget widget={w} />
  if (w.widget === 'objectTable') return <ObjectTableWidget widget={w} data={data} onNavigate={onNavigate} onOpenObjectView={onOpenObjectView} />
  if (w.widget === 'chart') return <ChartWidget widget={w} data={data} />
  if (w.widget === 'alertList') return <AlertListWidget widget={w} data={data} onNavigate={onNavigate} />
  if (w.widget === 'proposalList') return <ProposalListWidget widget={w} data={data} onNavigate={onNavigate} />
  if (w.widget === 'actionButton') return <ActionButtonWidget widget={w} data={data} />
  if (w.widget === 'ontologyGraph') return <OntologyGraphWidget widget={w} data={data} />
  if (w.widget === 'markdown') return <MarkdownWidget widget={w} />
  return <div style={{ color: 'var(--text-dim)', padding: 20, textAlign: 'center' }}>未対応のウィジェット: {w.widget}</div>
}

// ---- Widget implementations ----

function KpiWidget({ widget }) {
  const [value, setValue] = useState(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    if (!widget.typeId) { setLoading(false); return }
    api.getObjects(widget.typeId).then((objs) => {
      let filtered = objs
      if (widget.filter?.key) {
        const f = widget.filter
        filtered = objs.filter((o) => {
          const v = o[f.key]
          if (f.op === 'eq') return String(v) === String(f.value)
          if (f.op === 'ne') return String(v) !== String(f.value)
          if (f.op === 'gt') return Number(v) > Number(f.value)
          if (f.op === 'gte') return Number(v) >= Number(f.value)
          if (f.op === 'lt') return Number(v) < Number(f.value)
          if (f.op === 'lte') return Number(v) <= Number(f.value)
          return true
        })
      }
      let v
      if (widget.agg === 'count') v = filtered.length
      else if (widget.agg === 'sum') v = filtered.reduce((a, o) => a + Number(o[widget.property] || 0), 0)
      else if (widget.agg === 'avg') {
        const nums = filtered.map((o) => Number(o[widget.property] || 0))
        v = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0
      }
      setValue(v)
      setLoading(false)
    }).catch(() => setLoading(false))
  }, [widget.typeId, widget.agg, widget.property, widget.filter?.key, widget.filter?.op, widget.filter?.value])
  if (loading) return <div className="widget-loading" />
  const formatted = widget.agg === 'count' ? (value ?? 0) : fmtValue(widget.property || 'amount', value ?? 0)
  return (
    <div className="card" style={{ borderLeft: `3px solid var(--accent)` }}>
      <div className="label">{widget.title || widget.agg}</div>
      <div className="value">{formatted}</div>
    </div>
  )
}

function ObjectTableWidget({ widget, data, onNavigate, onOpenObjectView }) {
  const [rows, setRows] = useState([])
  const [ontology, setOntology] = useState(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    if (!widget.typeId) { setLoading(false); return }
    Promise.all([api.getObjects(widget.typeId), api.getOntology()]).then(([objs, onto]) => {
      let filtered = objs
      if (widget.filter?.key) {
        const f = widget.filter
        filtered = objs.filter((o) => {
          const v = o[f.key]
          if (f.op === 'eq') return String(v) === String(f.value)
          if (f.op === 'ne') return String(v) !== String(f.value)
          if (f.op === 'gt') return Number(v) > Number(f.value)
          if (f.op === 'gte') return Number(v) >= Number(f.value)
          if (f.op === 'lt') return Number(v) < Number(f.value)
          if (f.op === 'lte') return Number(v) <= Number(f.value)
          return true
        })
      }
      setRows(filtered)
      setOntology(onto)
      setLoading(false)
    }).catch(() => setLoading(false))
  }, [widget.typeId, widget.filter?.key, widget.filter?.op, widget.filter?.value])
  const cols = widget.columns || ['id', ...(ontology?.types?.find((t) => t.id === widget.typeId)?.properties?.map((p) => p.key) || [])].slice(0, 6)
  const type = ontology?.types?.find((t) => t.id === widget.typeId)
  if (loading) return <div className="widget-loading" />
  return (
    <div className="panel" style={{ margin: 0 }}>
      <div className="panel-header">{type?.icon || '📋'} {type?.name || widget.typeId}</div>
      <div className="panel-body" style={{ padding: 0, maxHeight: 300, overflow: 'auto' }}>
        <table><thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead><tbody>
          {rows.length === 0 && <tr><td colSpan={cols.length} style={{ textAlign: 'center', color: 'var(--text-dim)' }}>データなし</td></tr>}
          {rows.map((o) => (
            <tr key={o.id} style={{ cursor: 'pointer' }} onClick={() => onOpenObjectView?.(widget.typeId, o.id)}>
              {cols.map((c) => <td key={c} style={{ fontFamily: c === 'id' ? 'var(--mono)' : 'inherit', fontSize: 12 }}>{fmtValue(c, o[c])}</td>)}
            </tr>
          ))}
        </tbody></table>
      </div>
    </div>
  )
}

function ChartWidget({ widget }) {
  const [groups, setGroups] = useState([])
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    if (!widget.typeId || !widget.groupBy) { setLoading(false); return }
    api.getObjects(widget.typeId).then((objs) => {
      const map = {}
      for (const o of objs) {
        const g = String(o[widget.groupBy] || 'unknown')
        if (!map[g]) map[g] = []
        map[g].push(o)
      }
      const entries = Object.entries(map)
      const groupValues = entries.map(([key, items]) => {
        let v
        if (widget.agg === 'count') v = items.length
        else if (widget.agg === 'sum') v = items.reduce((a, o) => a + Number(o[widget.property] || 0), 0)
        else if (widget.agg === 'avg') {
          const nums = items.map((o) => Number(o[widget.property] || 0))
          v = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0
        }
        return { label: key, value: v || 0 }
      })
      groupValues.sort((a, b) => b.value - a.value)
      setGroups(groupValues.slice(0, 10))
      setLoading(false)
    }).catch(() => setLoading(false))
  }, [widget.typeId, widget.groupBy, widget.agg, widget.property])
  if (loading) return <div className="widget-loading" />
  if (groups.length === 0) return <div style={{ color: 'var(--text-dim)', textAlign: 'center', padding: 20 }}>データなし</div>
  const maxVal = Math.max(...groups.map((g) => g.value), 1)
  const barColors = [ '#2563eb', '#16a34a', '#d97706', '#7c5cfc', '#dc2626', '#0891b2', '#db2777', '#65a30d', '#ca8a04', '#4f46e5' ]
  return (
    <div className="panel" style={{ margin: 0 }}>
      <div className="panel-header">📈 {widget.groupBy} 別 {widget.agg}</div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '10px 14px' }}>
        {groups.map((g, i) => (
          <div key={g.label} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ width: 80, fontSize: 11, color: 'var(--text-dim)', textAlign: 'right', flexShrink: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.label}</span>
            <div style={{ flex: 1, height: 20, background: 'var(--bg)', borderRadius: 4, overflow: 'hidden', position: 'relative' }}>
              <div style={{ width: `${(g.value / maxVal) * 100}%`, height: '100%', background: barColors[i % barColors.length], borderRadius: 4, transition: 'width 0.4s', minWidth: g.value > 0 ? 4 : 0 }} />
            </div>
            <span style={{ width: 60, fontSize: 11, fontFamily: 'var(--mono)', textAlign: 'right' }}>{g.value.toLocaleString()}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function AlertListWidget({ widget, data, onNavigate }) {
  const [alerts, setAlerts] = useState([])
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    api.getAlerts().then((alerts) => {
      const filtered = widget.ruleIds?.length ? alerts.filter((a) => widget.ruleIds.includes(a.ruleId)) : alerts
      setAlerts(filtered.slice(0, 10))
      setLoading(false)
    }).catch(() => setLoading(false))
  }, [])
  if (loading) return <div className="widget-loading" />
  return (
    <div className="panel" style={{ margin: 0 }}>
      <div className="panel-header">⚠️ アラート一覧</div>
      <div className="panel-body" style={{ padding: 0 }}>
        {alerts.length === 0 && <div style={{ color: 'var(--text-dim)', textAlign: 'center', padding: 14 }}>アクティブアラートなし</div>}
        {alerts.map((a, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderBottom: '1px solid var(--border)' }}>
            <span className={'tag ' + (a.severity === 'critical' ? 'red' : a.severity === 'warning' ? 'orange' : 'blue')} style={{ fontSize: 10, flexShrink: 0 }}>{a.ruleName}</span>
            <span style={{ flex: 1, fontSize: 11, color: 'var(--text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.message}</span>
            <span style={{ fontFamily: 'var(--mono)', fontSize: 11, flexShrink: 0 }}>{a.objectId}</span>
            <button className="ghost" style={{ padding: '2px 6px', fontSize: 10, flexShrink: 0 }} onClick={() => onNavigate?.('governance')}>詳細</button>
          </div>
        ))}
      </div>
    </div>
  )
}

function ProposalListWidget({ widget, data, onNavigate }) {
  const [proposals, setProposals] = useState([])
  const [loading, setLoading] = useState(true)
  const reload = useCallback(() => {
    api.getProposals('pending').then((ps) => {
      const filtered = widget.source ? ps.filter((p) => p.source === widget.source) : ps
      setProposals(filtered.slice(0, 10))
      setLoading(false)
    }).catch(() => setLoading(false))
  }, [widget.source])
  useEffect(() => { reload() }, [reload])
  const handleDecide = async (id, approve) => {
    try {
      if (approve) await api.approveProposal(id, {})
      else await api.rejectProposal(id)
      reload()
    } catch (e) { alert(e.message) }
  }
  if (loading) return <div className="widget-loading" />
  return (
    <div className="panel" style={{ margin: 0 }}>
      <div className="panel-header">📨 承認待ち提案</div>
      <div className="panel-body" style={{ padding: 0 }}>
        {proposals.length === 0 && <div style={{ color: 'var(--text-dim)', textAlign: 'center', padding: 14 }}>承認待ちなし</div>}
        {proposals.map((p) => (
          <div key={p.id} style={{ padding: '8px 12px', borderBottom: '1px solid var(--border)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <span className="tag violet" style={{ fontSize: 10 }}>{p.source}</span>
              <span style={{ flex: 1, fontSize: 12 }}>{p.reason}</span>
              <span style={{ fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--text-dim)' }}>{p.objectId}</span>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="primary" style={{ padding: '3px 10px', fontSize: 11 }} onClick={() => handleDecide(p.id, true)}>承認</button>
              <button className="ghost" style={{ padding: '3px 10px', fontSize: 11 }} onClick={() => handleDecide(p.id, false)}>却下</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function ActionButtonWidget({ widget, data }) {
  const [actions, setActions] = useState([])
  const [msg, setMsg] = useState(null)
  const [selectedId, setSelectedId] = useState('')
  const [targetId, setTargetId] = useState('')
  useEffect(() => {
    api.getActions().then((acts) => {
      const filtered = widget.actionName ? acts.filter((a) => a.name.includes(widget.actionName)) : acts
      setActions(filtered)
      if (filtered.length) setSelectedId(String(filtered[0].id))
    }).catch(() => {})
  }, [widget.actionName])
  const handleExecute = async () => {
    if (!selectedId || !targetId) { setMsg('アクションと対象IDを選択してください'); return }
    setMsg(null)
    try {
      const result = await api.executeAction(Number(selectedId), targetId, {})
      setMsg(`✅ 実行完了: ${result.detail || ''}`)
    } catch (e) { setMsg(`❌ ${e.message}`) }
  }
  return (
    <div className="panel" style={{ margin: 0 }}>
      <div className="panel-header">⚡ アクション実行</div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', gap: 8 }}>
          <select style={{ flex: 1, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 5, padding: '6px 10px', color: 'var(--text)', fontFamily: 'inherit' }}
            value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
            {actions.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.object_type})</option>)}
          </select>
          <input style={{ width: 140, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 5, padding: '6px 10px', color: 'var(--text)', fontFamily: 'inherit' }}
            placeholder="対象ID" value={targetId} onChange={(e) => setTargetId(e.target.value)} />
          <button className="primary" style={{ padding: '6px 14px', whiteSpace: 'nowrap' }} onClick={handleExecute}>実行</button>
        </div>
        {msg && <div style={{ fontSize: 12 }}>{msg}</div>}
      </div>
    </div>
  )
}

function OntologyGraphWidget({ widget, data }) {
  const [ontology, setOntology] = useState(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    api.getOntology().then((o) => { setOntology(o); setLoading(false) }).catch(() => setLoading(false))
  }, [])
  if (loading) return <div className="widget-loading" />
  if (!ontology) return <div style={{ color: 'var(--text-dim)', textAlign: 'center', padding: 20 }}>データなし</div>
  const { types, links } = ontology
  const highlighted = widget.highlightTypes || []
  const pos = {}
  types.forEach((t, i) => {
    const a = (2 * Math.PI * i) / types.length - Math.PI / 2
    pos[t.id] = { x: 200 + 120 * Math.cos(a), y: 100 + 70 * Math.sin(a) }
  })
  return (
    <div className="panel" style={{ margin: 0 }}>
      <div className="panel-header">◈ オントロジーグラフ</div>
      <div className="panel-body" style={{ padding: 0, textAlign: 'center' }}>
        <svg viewBox="0 0 400 200" style={{ width: '100%', height: 200, maxWidth: 400 }}>
          {links.map((l, i) => {
            const f = pos[l.from_type], t = pos[l.to_type]
            return <line key={i} x1={f.x} y1={f.y} x2={t.x} y2={t.y} stroke="var(--border)" strokeWidth={1.5} />
          })}
          {types.map((t) => {
            const hl = highlighted.length === 0 || highlighted.includes(t.id)
            const r = hl ? 22 : 16
            return (
              <g key={t.id}>
                <circle cx={pos[t.id].x} cy={pos[t.id].y} r={r} fill={hl ? t.color : '#eef0f3'} stroke={hl ? t.color : 'var(--border)'} strokeWidth={1.5} />
                <text x={pos[t.id].x} y={pos[t.id].y + 4} textAnchor="middle" fill="#fff" fontSize={r > 18 ? 16 : 11}>{t.icon}</text>
                <text x={pos[t.id].x} y={pos[t.id].y + r + 14} textAnchor="middle" fill="var(--text-dim)" fontSize={10}>{t.name}</text>
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}

function MarkdownWidget({ widget }) {
  const text = widget.text || ''
  const lines = text.split('\n').filter(Boolean)
  return (
    <div className="panel" style={{ margin: 0 }}>
      <div className="panel-body" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.7, fontSize: 12, color: 'var(--text-dim)' }}>
        {lines.map((line, i) => {
          if (line.startsWith('## ')) return <div key={i} style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)', marginTop: 8, marginBottom: 4 }}>{line.slice(3)}</div>
          if (line.startsWith('# ')) return <div key={i} style={{ fontSize: 16, fontWeight: 700, color: 'var(--text)', marginTop: 8, marginBottom: 4 }}>{line.slice(2)}</div>
          if (line.startsWith('- ')) return <div key={i} style={{ paddingLeft: 12 }}>• {line.slice(2)}</div>
          if (/^\d+\.\s/.test(line)) return <div key={i} style={{ paddingLeft: 12 }}>{line}</div>
          return <div key={i}>{line}</div>
        })}
      </div>
    </div>
  )
}

// ---- Object View Detail ----

function ObjectViewDetail({ typeId, objectId, onClose, onNavigate }) {
  const [obj, setObj] = useState(null)
  const [view, setView] = useState(null)
  const [ontology, setOntology] = useState(null)
  const [actions, setActions] = useState([])
  const [alerts, setAlerts] = useState([])
  const [actionMsg, setActionMsg] = useState(null)
  const [objTypes, setObjTypes] = useState({})

  useEffect(() => {
    Promise.all([
      api.getObjects(typeId),
      api.getObjectView(typeId),
      api.getOntology(),
      api.getActions(typeId),
      api.getAlerts(),
    ]).then(([objs, ov, onto, acts, alts]) => {
      const found = objs.find((o) => o.id === objectId)
      setObj(found)
      setView(ov)
      setOntology(onto)
      setActions(acts)
      setAlerts(alts.filter((a) => a.objectType === typeId && a.objectId === objectId))
      const typeMap = {}
      for (const t of onto.types) typeMap[t.id] = t
      setObjTypes(typeMap)
    }).catch(() => {})
  }, [typeId, objectId])

  const handleExecute = async (action) => {
    setActionMsg(null)
    try {
      const result = await api.executeAction(action.id, objectId, {})
      setActionMsg(`✅ 実行完了`)
      const updated = await api.getObjects(typeId)
      setObj(updated.find((o) => o.id === objectId))
    } catch (e) { setActionMsg(`❌ ${e.message}`) }
  }

  if (!obj) return <div style={{ color: 'var(--text-dim)', textAlign: 'center', padding: 20 }}>読み込み中...</div>
  const layout = view?.layout || [{ kind: 'properties', keys: Object.keys(obj).filter((k) => k !== 'id') }]
  const props = ontology?.types?.find((t) => t.id === typeId)?.properties || []
  const links = ontology?.links || []

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ width: 520, maxHeight: '90vh' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
          <h3 style={{ margin: 0 }}>{objTypes[typeId]?.icon || '📄'} {typeId}: {objectId}</h3>
          <span style={{ flex: 1 }} />
          <button className="ghost" style={{ padding: '3px 8px', fontSize: 11 }} onClick={onClose}>閉じる</button>
        </div>

        {layout.map((sec, si) => {
          if (sec.kind === 'properties' || !sec.kind) {
            const keys = sec.keys || Object.keys(obj).filter((k) => k !== 'id')
            return (
              <div key={si} className="panel" style={{ marginBottom: 10 }}>
                <div className="panel-header">{sec.label || 'プロパティ'}</div>
                <div className="panel-body" style={{ padding: '8px 14px' }}>
                  {keys.map((k) => (
                    <div key={k} className="prop-row">
                      <span className="k">{props.find((p) => p.key === k)?.label || k}</span>
                      <span className="v">{fmtValue(k, obj[k])}</span>
                    </div>
                  ))}
                </div>
              </div>
            )
          }
          if (sec.kind === 'related') {
            const relatedLinks = links.filter((l) => {
              if (sec.direction === 'from') return l.from_type === typeId
              if (sec.direction === 'to') return l.to_type === typeId
              return l.from_type === typeId || l.to_type === typeId
            })
            return (
              <div key={si} className="panel" style={{ marginBottom: 10 }}>
                <div className="panel-header">{sec.label || '関連オブジェクト'}</div>
                <div className="panel-body" style={{ padding: '8px 14px' }}>
                  {relatedLinks.map((l, li) => {
                    const relType = sec.direction === 'from' ? l.to_type : l.from_type
                    return <RelatedSection key={li} link={l} direction={sec.direction} obj={obj} typeId={typeId} objTypes={objTypes} />
                  })}
                  {relatedLinks.length === 0 && <div style={{ color: 'var(--text-dim)', fontSize: 12 }}>関連なし</div>}
                </div>
              </div>
            )
          }
          if (sec.kind === 'actions') {
            return (
              <div key={si} className="panel" style={{ marginBottom: 10 }}>
                <div className="panel-header">{sec.label || 'アクション'}</div>
                <div className="panel-body" style={{ padding: '8px 14px' }}>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {actions.map((a) => (
                      <button key={a.id} className={a.params.length ? 'ghost' : 'primary'} style={{ padding: '4px 12px', fontSize: 12 }}
                        onClick={() => handleExecute(a)}>⚡ {a.name}</button>
                    ))}
                    {actions.length === 0 && <div style={{ color: 'var(--text-dim)', fontSize: 12 }}>利用可能なアクションなし</div>}
                  </div>
                  {actionMsg && <div style={{ fontSize: 12, marginTop: 6 }}>{actionMsg}</div>}
                </div>
              </div>
            )
          }
          if (sec.kind === 'alerts') {
            return (
              <div key={si} className="panel" style={{ marginBottom: 10 }}>
                <div className="panel-header">{sec.label || '関連アラート'}</div>
                <div className="panel-body" style={{ padding: '8px 14px' }}>
                  {alerts.length === 0 && <div style={{ color: 'var(--text-dim)', fontSize: 12 }}>なし</div>}
                  {alerts.map((a, i) => (
                    <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', borderBottom: '1px solid var(--border)' }}>
                      <span className={'tag ' + (a.severity === 'critical' ? 'red' : a.severity === 'warning' ? 'orange' : 'blue')} style={{ fontSize: 10 }}>{a.ruleName}</span>
                      <span style={{ fontSize: 11, color: 'var(--text-dim)', flex: 1 }}>{a.message}</span>
                    </div>
                  ))}
                </div>
              </div>
            )
          }
          if (sec.kind === 'markdown') {
            return (
              <div key={si} className="panel" style={{ marginBottom: 10 }}>
                <div className="panel-body" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.7, fontSize: 12, color: 'var(--text-dim)' }}>{sec.text || ''}</div>
              </div>
            )
          }
          return null
        })}
      </div>
    </div>
  )
}

function RelatedSection({ link, direction, obj, typeId, objTypes }) {
  const [related, setRelated] = useState([])
  const relType = direction === 'from' ? link.to_type : link.from_type
  const lookupKey = direction === 'from' ? 'id' : null

  useEffect(() => {
    api.getObjects(relType).then((objs) => {
      if (direction === 'from') {
        setRelated(objs.filter((o) => o[link.label === '発注する' ? 'customerId' : ''] === obj.id || o.orderId === obj.id || o.productId === obj.id || o.plantId === obj.id))
      } else {
        const fieldMap = { '発注する': 'customerId', '含む': 'productId', '出荷される': 'orderId', '出荷元': 'plantId', '製造する': 'plantId', '供給する': 'supplierId', '使用される': 'productId', '保有する': 'plantId', '発生した': 'productId' }
        const matchField = fieldMap[link.label]
        setRelated(matchField ? objs.filter((o) => o.id === obj[matchField]) : [])
      }
    }).catch(() => {})
  }, [link, direction, obj, relType])

  return (
    <div style={{ marginBottom: 6 }}>
      <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-dim)', marginBottom: 4 }}>{objTypes[relType]?.icon || '📄'} {link.label} ({relType})</div>
      {related.map((r) => (
        <div key={r.id} style={{ fontFamily: 'var(--mono)', fontSize: 11, padding: '2px 0' }}>{r.id} — {r.name || Object.values(r).find((v) => typeof v === 'string' && v.length > 2 && v !== r.id) || ''}</div>
      ))}
      {related.length === 0 && <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>関連データなし</div>}
    </div>
  )
}

// ---- Main PageBuilder ----

export default function PageBuilder({ onNavigate }) {
  const [pages, setPages] = useState([])
  const [currentPage, setCurrentPage] = useState(null) // {id, name, icon, layout}
  const [editMode, setEditMode] = useState(false)
  const [widgetPicker, setWidgetPicker] = useState(null) // {rowIndex}
  const [editingWidget, setEditingWidget] = useState(null) // {rowIndex, colIndex, widget}
  const [objectView, setObjectView] = useState(null)
  const [error, setError] = useState(null)
  const [ontology, setOntology] = useState(null)
  const [pageName, setPageName] = useState('')
  const [pageIcon, setPageIcon] = useState('📄')

  const loadPages = useCallback(async () => {
    try {
      const ps = await api.getPages()
      setPages(ps)
      const onto = await api.getOntology()
      setOntology(onto)
    } catch (e) { setError(e.message) }
  }, [])

  useEffect(() => { loadPages() }, [loadPages])

  const openPage = (page) => {
    setCurrentPage(page)
    setEditMode(false)
    setObjectView(null)
  }

  const saveLayout = async (layout) => {
    if (!currentPage) return
    try {
      const updated = await api.updatePage(currentPage.id, { layout })
      setCurrentPage({ ...currentPage, layout: [...layout] })
      loadPages()
    } catch (e) { setError(e.message) }
  }

  const addRow = () => {
    const layout = [...(currentPage?.layout || [])]
    if (layout.length >= 12) return
    layout.push([])
    setCurrentPage({ ...currentPage, layout })
    setWidgetPicker({ rowIndex: layout.length - 1 })
  }

  const removeRow = (rowIndex) => {
    const layout = currentPage.layout.filter((_, i) => i !== rowIndex)
    setCurrentPage({ ...currentPage, layout })
    saveLayout(layout)
  }

  const addWidgetToRow = (rowIndex, widgetType) => {
    const layout = currentPage.layout.map((r, i) => i === rowIndex ? [...r] : r)
    const row = layout[rowIndex]
    if (row.length >= 3) return
    const defaults = {
      kpi: { widget: 'kpi', title: '', typeId: '', agg: 'count' },
      objectTable: { widget: 'objectTable', typeId: '', columns: [], filter: null },
      chart: { widget: 'chart', typeId: '', groupBy: '', agg: 'count' },
      alertList: { widget: 'alertList', ruleIds: [] },
      proposalList: { widget: 'proposalList', source: '' },
      actionButton: { widget: 'actionButton', actionName: '' },
      ontologyGraph: { widget: 'ontologyGraph', highlightTypes: [] },
      markdown: { widget: 'markdown', text: '' },
    }
    row.push(defaults[widgetType] || { widget: widgetType })
    layout[rowIndex] = row
    setCurrentPage({ ...currentPage, layout })
    setWidgetPicker(null)
    setEditingWidget({ rowIndex, colIndex: row.length - 1, widget: row[row.length - 1] })
  }

  const updateWidget = (rowIndex, colIndex, widget) => {
    const layout = currentPage.layout.map((r, i) => i === rowIndex ? [...r] : r)
    layout[rowIndex][colIndex] = widget
    setCurrentPage({ ...currentPage, layout })
    setEditingWidget(null)
    saveLayout(layout)
  }

  const removeWidget = (rowIndex, colIndex) => {
    const layout = currentPage.layout.map((r, i) => i === rowIndex ? [...r] : r)
    layout[rowIndex] = layout[rowIndex].filter((_, ci) => ci !== colIndex)
    if (layout[rowIndex].length === 0) layout.splice(rowIndex, 1)
    setCurrentPage({ ...currentPage, layout })
    setEditingWidget(null)
    saveLayout(layout)
  }

  const deletePage = async (id) => {
    if (!confirm('このページを削除しますか？')) return
    try {
      await api.deletePage(id)
      if (currentPage?.id === id) setCurrentPage(null)
      loadPages()
    } catch (e) { setError(e.message) }
  }

  const createPage = async () => {
    if (!pageName.trim()) return
    try {
      const r = await api.createPage({ name: pageName.trim(), icon: pageIcon, layout: [] })
      setPageName('')
      const ps = await api.getPages()
      setPages(ps)
      const newPage = ps.find((p) => p.id === r.id)
      if (newPage) openPage(newPage)
    } catch (e) { setError(e.message) }
  }

  const handleOpenObjectView = (typeId, objectId) => {
    setObjectView({ typeId, objectId })
  }

  if (!currentPage) {
    return (
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
          <h1 style={{ margin: 0 }}>🧩 アプリ</h1>
          <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>業務画面をウィジェットの組み合わせで構築</span>
        </div>

        <div style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
          <input style={{ width: 200, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 5, padding: '8px 10px', color: 'var(--text)', fontFamily: 'inherit' }}
            placeholder="ページ名" value={pageName} onChange={(e) => setPageName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && createPage()} />
          <select style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 5, padding: '8px 10px', color: 'var(--text)', fontFamily: 'inherit' }}
            value={pageIcon} onChange={(e) => setPageIcon(e.target.value)}>
            {['📄','📊','🛩️','🔍','📦','🏭','⚙️','📋','📈','🧩','📝','🎯','🚀','🔄','💡','🔔'].map((ic) => <option key={ic} value={ic}>{ic}</option>)}
          </select>
          <button className="primary" style={{ whiteSpace: 'nowrap' }} onClick={createPage}>+ 新規ページ</button>
        </div>

        {error && <div style={{ color: 'var(--red)', marginBottom: 12 }}>{error}</div>}

        {pages.length === 0 && <div style={{ color: 'var(--text-dim)', textAlign: 'center', padding: 40 }}>ページがありません。「+ 新規ページ」から作成してください</div>}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {pages.map((p) => (
            <div key={p.id} className="panel" style={{ cursor: 'pointer', margin: 0 }}
              onClick={() => openPage(p)}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px' }}>
                <span style={{ fontSize: 24 }}>{p.icon}</span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 600 }}>{p.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{p.layout.length} 行 / {p.layout.reduce((a, r) => a + r.length, 0)} ウィジェット</div>
                </div>
                <button className="ghost" style={{ padding: '4px 8px', fontSize: 11 }}
                  onClick={(e) => { e.stopPropagation(); deletePage(p.id) }}>削除</button>
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  // ---- Page Display / Edit ----
  const layout = currentPage.layout || []

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <button className="ghost" style={{ padding: '4px 10px', fontSize: 12 }}
          onClick={() => { setCurrentPage(null); setObjectView(null) }}>← 一覧へ戻る</button>
        <span style={{ fontSize: 22 }}>{currentPage.icon}</span>
        <h1 style={{ margin: 0 }}>{currentPage.name}</h1>
        <span style={{ flex: 1 }} />
        {!editMode && <button className="primary" style={{ padding: '6px 14px' }} onClick={() => setEditMode(true)}>✏️ 編集</button>}
        {editMode && <button className="ghost" style={{ padding: '6px 14px' }} onClick={() => { setEditMode(false); setEditingWidget(null); setWidgetPicker(null); loadPages() }}>✓ 完了</button>}
      </div>

      {editMode && <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 12 }}>レイアウトを編集: 行を追加/削除、ウィジェットを設定</div>}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {layout.map((row, ri) => (
          <div key={ri} style={{ position: 'relative' }}>
            {editMode && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>行 {ri + 1} ({row.length}/3 列)</span>
                <button className="ghost" style={{ padding: '2px 6px', fontSize: 10 }} onClick={() => setWidgetPicker({ rowIndex: ri })}>+ ウィジェット追加</button>
                <button className="ghost" style={{ padding: '2px 6px', fontSize: 10, color: 'var(--red)' }} onClick={() => removeRow(ri)}>行を削除</button>
              </div>
            )}

            <div style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${Math.min(row.length, 3)}, 1fr)`,
              gap: 12,
              border: editMode ? '1px dashed var(--accent)' : 'none',
              borderRadius: 6,
              padding: editMode ? 8 : 0,
              minHeight: editMode ? 60 : 'auto',
            }}>
              {row.map((widget, ci) => (
                <div key={ci} style={{ position: 'relative', minWidth: 0 }}>
                  <WidgetRenderer widget={widget} onNavigate={onNavigate} onOpenObjectView={handleOpenObjectView} />
                  {editMode && (
                    <div style={{ position: 'absolute', top: 4, right: 4, display: 'flex', gap: 4 }}>
                      <button className="icon-btn" style={{ background: 'var(--bg-panel)', border: '1px solid var(--border)', borderRadius: 4, fontSize: 11, padding: '2px 6px' }}
                        onClick={() => setEditingWidget({ rowIndex: ri, colIndex: ci, widget: { ...widget } })}>⚙</button>
                      <button className="icon-btn" style={{ background: 'var(--bg-panel)', border: '1px solid var(--border)', borderRadius: 4, fontSize: 11, padding: '2px 6px', color: 'var(--red)' }}
                        onClick={() => removeWidget(ri, ci)}>✕</button>
                    </div>
                  )}
                </div>
              ))}
              {editMode && row.length === 0 && (
                <div style={{ textAlign: 'center', padding: 20, color: 'var(--text-dim)', fontSize: 12 }}>
                  空の行 — ウィジェットを追加してください
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {editMode && layout.length < 12 && (
        <div style={{ marginTop: 12 }}>
          <button className="ghost" onClick={addRow}>+ 行を追加</button>
        </div>
      )}

      {!editMode && layout.length === 0 && (
        <div style={{ color: 'var(--text-dim)', textAlign: 'center', padding: 40 }}>
          このページにはまだウィジェットがありません。「編集」からウィジェットを追加してください。
        </div>
      )}

      {/* widget picker modal */}
      {widgetPicker && (
        <div className="modal-backdrop" onClick={() => setWidgetPicker(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>ウィジェットを選択</h3>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {WIDGET_CATALOG.map((w) => (
                <div key={w.id} style={{ cursor: 'pointer', padding: 10, border: '1px solid var(--border)', borderRadius: 6, textAlign: 'center' }}
                  onClick={() => addWidgetToRow(widgetPicker.rowIndex, w.id)}>
                  <div style={{ fontSize: 24 }}>{w.icon}</div>
                  <div style={{ fontSize: 12, fontWeight: 600, marginTop: 4 }}>{w.label}</div>
                  <div style={{ fontSize: 10, color: 'var(--text-dim)' }}>{w.desc}</div>
                </div>
              ))}
            </div>
            <div className="modal-actions"><button className="ghost" onClick={() => setWidgetPicker(null)}>キャンセル</button></div>
          </div>
        </div>
      )}

      {/* widget config modal */}
      {editingWidget && (
        <div className="modal-backdrop" onClick={() => setEditingWidget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ width: 480 }}>
            <h3>⚙ {WIDGET_CATALOG.find((w) => w.id === editingWidget.widget.widget)?.label || 'ウィジェット設定'}</h3>
            <WidgetConfig widget={editingWidget.widget} ontology={ontology} onChange={(updated) => setEditingWidget({ ...editingWidget, widget: updated })} />
            <div className="modal-actions">
              <button className="ghost" onClick={() => setEditingWidget(null)}>閉じる</button>
              <button className="primary" onClick={() => updateWidget(editingWidget.rowIndex, editingWidget.colIndex, editingWidget.widget)}>保存</button>
            </div>
          </div>
        </div>
      )}

      {/* Object View modal */}
      {objectView && (
        <ObjectViewDetail
          typeId={objectView.typeId}
          objectId={objectView.objectId}
          onClose={() => setObjectView(null)}
          onNavigate={onNavigate}
        />
      )}
    </div>
  )
}