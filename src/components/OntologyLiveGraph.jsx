import { useState, useEffect, useRef } from 'react'
import { api } from '../api.js'

// AIのツール呼び出しに追従して、参照中のEntity/Relationをハイライトするグラフ
export default function OntologyLiveGraph({ activeTypes = [], allActive = false, liveTool = null, busy = false, toolLog = [] }) {
  const logRef = useRef(null)
  useEffect(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight }, [toolLog])
  const [ontology, setOntology] = useState(null)
  useEffect(() => { api.getOntology().then(setOntology).catch(() => {}) }, [])


  if (!ontology) {
    return (
      <div className="panel" style={{ height: '100%', marginBottom: 0 }}>
        <div className="panel-body" style={{ color: 'var(--text-dim)' }}>オントロジーを読み込み中…</div>
      </div>
    )
  }

  const { types, links } = ontology
  const pos = {}
  types.forEach((t, i) => {
    const a = (2 * Math.PI * i) / types.length - Math.PI / 2
    pos[t.id] = { x: 200 + 128 * Math.cos(a), y: 185 + 135 * Math.sin(a) }
  })
  const anyRef = allActive || activeTypes.length > 0
  const isOn = (id) => allActive || activeTypes.includes(id)

  return (
    <div className="panel" style={{ height: '100%', display: 'flex', flexDirection: 'column', marginBottom: 0 }}>
      <div className="panel-header">
        ◈ オントロジー参照モニター
        <span style={{ flex: 1 }} />
        {liveTool && <span className="tag blue">⚙ {liveTool}</span>}
        {!liveTool && busy && <span className="tag blue">思考中…</span>}
      </div>
      <svg viewBox="0 0 400 375" style={{ flex: 1, width: '100%', minHeight: 0 }}>
        {links.map((l) => {
          const a = pos[l.from_type], b = pos[l.to_type]
          if (!a || !b) return null
          const on = anyRef && isOn(l.from_type) && isOn(l.to_type)
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2
          return (
            <g key={l.id}>
              <line x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                stroke={on ? '#2d72d2' : '#3a4750'} strokeWidth={on ? 2.5 : 1}
                opacity={anyRef ? (on ? 1 : 0.35) : 0.7}
                style={{ transition: 'all 0.4s' }} />
              <rect x={mx - 30} y={my - 9} width="60" height="16" rx="8"
                fill="#182026" stroke={on ? '#2d72d2' : '#2f3d47'} opacity={anyRef ? (on ? 1 : 0.35) : 0.8} />
              <text x={mx} y={my + 3} textAnchor="middle" fontSize="9"
                fill={on ? '#5c9eed' : '#8a9ba8'} opacity={anyRef ? (on ? 1 : 0.4) : 0.9}>{l.label}</text>
            </g>
          )
        })}
        {types.map((t) => {
          const p = pos[t.id]
          const on = isOn(t.id)
          return (
            <g key={t.id} style={{ transition: 'all 0.4s' }}>
              <circle cx={p.x} cy={p.y} r={anyRef && on ? 34 : 28}
                fill={anyRef && !on ? '#3a4750' : t.color}
                opacity={anyRef ? (on ? 1 : 0.4) : 0.75}
                stroke={anyRef && on ? '#fff' : 'none'} strokeWidth="2"
                style={{ transition: 'all 0.4s' }} />
              <text x={p.x} y={p.y - 2} textAnchor="middle" fontSize="15"
                opacity={anyRef && !on ? 0.4 : 1}>{t.icon}</text>
              <text x={p.x} y={p.y + 15} textAnchor="middle" fontSize="10" fontWeight="600"
                fill="#fff" opacity={anyRef && !on ? 0.4 : 1}>{t.name}</text>
            </g>
          )
        })}
      </svg>
      <div style={{ padding: '6px 12px', borderTop: '1px solid var(--border)', fontSize: 11, color: 'var(--text-dim)', flexShrink: 0 }}>
        {anyRef
          ? <>参照中: <span style={{ color: 'var(--accent)' }}>{allActive ? '全タイプ(スキーマ取得)' : types.filter((t) => isOn(t.id)).map((t) => t.name).join('、')}</span></>
          : 'AIがツールで参照したEntityとRelationがここでハイライトされます'}
      </div>
      <div ref={logRef} className="tool-log">
        {toolLog.length === 0 && <div style={{ color: 'var(--text-dim)' }}>ツール実行ログ — Agentがツールを使うとここに入力と結果が表示されます</div>}
        {toolLog.map((t, i) => (
          <div key={i} style={{ padding: '4px 0', borderBottom: '1px solid rgba(47,61,71,0.4)' }}>
            <div>
              <span style={{ color: 'var(--accent)' }}>⚙ {t.tool}</span>
              {t.input && Object.keys(t.input).length > 0 && <span style={{ color: 'var(--text-dim)' }}> {JSON.stringify(t.input)}</span>}
              {t.running
                ? <span style={{ color: 'var(--orange)' }}> 実行中…</span>
                : t.ms !== undefined && <span style={{ color: 'var(--green)' }}> {t.ms}ms</span>}
            </div>
            {!t.running && t.result !== undefined && (
              <div style={{ color: 'var(--text-dim)', marginTop: 2, wordBreak: 'break-all' }}>→ {String(t.result)}</div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
