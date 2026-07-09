import { useState, useEffect, useRef, useCallback } from 'react'
import { api } from '../api.js'

const COLORS = { source: '#29a634', filter: '#2d72d2', join: '#2d72d2', aggregate: '#2d72d2', rename: '#2d72d2', output: '#9179f2' }
const KIND_LABEL = { source: 'ソース', filter: 'フィルタ', join: '結合', aggregate: '集計', rename: '列名変更', output: '出力' }
// ノード種別ごとの設定フィールド定義
const CONFIG_FIELDS = {
  source: [
    { key: 'sourceKind', label: '取得元', options: [{ value: 'ontology', label: 'オントロジー' }, { value: 'connector', label: 'コネクタ' }] },
    { key: 'ref', label: 'タイプID / コネクタID', placeholder: 'order または 1' },
  ],
  filter: [
    { key: 'key', label: 'プロパティ', placeholder: 'status' },
    { key: 'op', label: '演算子', options: ['eq','ne','gt','lt','gte','lte','contains'].map((v) => ({ value: v, label: v })) },
    { key: 'value', label: '値', placeholder: '遅延' },
  ],
  join: [
    { key: 'leftKey', label: '左キー', placeholder: 'id' },
    { key: 'rightKey', label: '右キー', placeholder: 'orderId' },
    { key: 'prefix', label: '右列の接頭辞', placeholder: 'r_' },
    { key: 'mode', label: '結合方式', options: [{ value: 'left', label: 'LEFT JOIN' }, { value: 'inner', label: 'INNER JOIN' }] },
  ],
  aggregate: [
    { key: 'groupBy', label: 'グループ化キー', placeholder: 'customerId' },
    { key: 'op', label: '集計', options: ['sum','count','avg'].map((v) => ({ value: v, label: v })) },
    { key: 'property', label: '対象プロパティ', placeholder: 'amount' },
    { key: 'as', label: '出力列名', placeholder: 'total' },
  ],
  rename: [{ key: 'mapping', label: 'マッピング (old:new, …)', placeholder: 'ship_status:配送状況' }],
  output: [
    { key: 'typeId', label: '出力先タイプID', placeholder: 'delayed_order' },
    { key: 'typeName', label: '新規作成時の表示名', placeholder: '遅延注文' },
    { key: 'idKey', label: 'IDに使う列', placeholder: 'id' },
  ],
}
const W = 190, H = 64

export default function PipelineBuilder() {
  const [pipelines, setPipelines] = useState(null)
  const [pl, setPl] = useState(null) // {id, name, nodes, edges}
  const [selectedNode, setSelectedNode] = useState(null)
  const [runs, setRuns] = useState([])
  const [running, setRunning] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [msg, setMsg] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const drag = useRef(null)
  const svgRef = useRef(null)

  const loadRuns = useCallback((id) => api.getRuns(id).then(setRuns).catch(() => setRuns([])), [])

  useEffect(() => {
    api.getPipelines().then((ps) => {
      setPipelines(ps)
      if (ps.length) { setPl(ps[0]); loadRuns(ps[0].id) }
    }).catch((e) => setLoadError(e.message))
  }, [loadRuns])

  if (loadError) return <div style={{ color: 'var(--red)' }}>APIに接続できません: {loadError}</div>
  if (!pipelines) return <div style={{ color: 'var(--text-dim)' }}>読み込み中…</div>
  if (!pl) return <div style={{ color: 'var(--text-dim)' }}>パイプラインがありません</div>

  const { nodes, edges } = pl
  const node = nodes.find((n) => n.id === selectedNode)

  const update = (fn) => { setPl((p) => fn(structuredClone(p))); setDirty(true) }

  const toSvg = (e) => {
    const pt = svgRef.current.createSVGPoint()
    pt.x = e.clientX; pt.y = e.clientY
    return pt.matrixTransform(svgRef.current.getScreenCTM().inverse())
  }
  const onDown = (e, id) => {
    const p = toSvg(e)
    const n = nodes.find((n) => n.id === id)
    drag.current = { id, dx: p.x - n.x, dy: p.y - n.y, moved: false }
  }
  const onMove = (e) => {
    if (!drag.current) return
    const p = toSvg(e)
    const { id, dx, dy } = drag.current
    drag.current.moved = true
    update((pl) => {
      const n = pl.nodes.find((n) => n.id === id)
      n.x = p.x - dx; n.y = p.y - dy
      return pl
    })
  }
  const onUp = () => { drag.current = null }

  const save = async () => {
    await api.savePipeline(pl.id, pl)
    setDirty(false); setMsg('✔ 保存しました'); setTimeout(() => setMsg(null), 2000)
  }

  const run = async () => {
    if (running) return
    setRunning(true); setMsg(null)
    try {
      if (dirty) await save()
      const r = await api.runPipeline(pl.id)
      setMsg(r.status === 'success' ? '✔ 実行成功' : '✕ 実行失敗(ログ参照)')
      loadRuns(pl.id)
    } catch (e) { setMsg('✕ ' + e.message) }
    finally { setRunning(false) }
  }

  const addNode = (kind) => {
    const id = 'n' + (Math.max(0, ...nodes.map((n) => Number(n.id.slice(1)) || 0)) + 1)
    update((pl) => {
      pl.nodes.push({ id, kind, label: KIND_LABEL[kind], config: {}, x: 60 + Math.random() * 200, y: 40 + Math.random() * 180 })
      return pl
    })
    setSelectedNode(id)
  }
  const deleteNode = (id) => {
    update((pl) => {
      pl.nodes = pl.nodes.filter((n) => n.id !== id)
      pl.edges = pl.edges.filter(([a, b]) => a !== id && b !== id)
      return pl
    })
    setSelectedNode(null)
  }
  const addEdge = (from, to) => {
    if (!from || !to || from === to) return
    if (edges.some(([a, b]) => a === from && b === to)) return
    update((pl) => { pl.edges.push([from, to]); return pl })
  }

  const latestRun = runs[0]

  return (
    <div style={{ height: '100%' }}>
      <h1>パイプラインビルダー</h1>
      <div className="subtitle">{pl.name} — ノードを編集・接続し、実際にデータを変換してオントロジーへ出力します</div>

      <div className="pipeline-layout">
        <div className="pipeline-toolbar">
          <button className="primary" onClick={run} disabled={running}>{running ? '実行中…' : '▶ 実行'}</button>
          <button className="ghost" onClick={save} disabled={!dirty}>{dirty ? '● 保存' : '保存済み'}</button>
          <select style={{ background: 'var(--bg-panel)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 5, padding: '6px 8px' }}
            onChange={(e) => addNode(e.target.value)} value="">
            <option value="" disabled>+ ノード追加…</option>
            {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          {msg && <span style={{ color: msg.startsWith('✔') ? 'var(--green)' : 'var(--red)' }}>{msg}</span>}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 280px', gap: 12, flex: 1, minHeight: 0 }}>
          <div className="pipeline-canvas">
            <svg ref={svgRef} viewBox="0 0 1000 330" onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onUp}>
              <defs>
                <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="#5c7080" />
                </marker>
              </defs>
              {edges.map(([a, b], i) => {
                const na = nodes.find((n) => n.id === a)
                const nb = nodes.find((n) => n.id === b)
                if (!na || !nb) return null
                const x1 = na.x + W, y1 = na.y + H / 2, x2 = nb.x, y2 = nb.y + H / 2
                const mx = (x1 + x2) / 2
                return (
                  <path key={i} d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                    fill="none" stroke="#5c7080" strokeWidth="1.5" markerEnd="url(#arrow)" />
                )
              })}
              {nodes.map((n) => (
                <g key={n.id} className="node-rect" transform={`translate(${n.x},${n.y})`}
                  onMouseDown={(e) => onDown(e, n.id)}
                  onClick={() => { if (!drag.current?.moved) setSelectedNode(n.id) }}>
                  <rect width={W} height={H} rx="8" fill="#202b33"
                    stroke={selectedNode === n.id ? '#fff' : COLORS[n.kind]}
                    strokeWidth={selectedNode === n.id ? 2.5 : 1.5} />
                  <rect width={W} height="20" rx="8" fill={COLORS[n.kind]} opacity="0.25" />
                  <text x="10" y="14" fontSize="10" fill={COLORS[n.kind]} fontWeight="700">{KIND_LABEL[n.kind]}</text>
                  <text x="10" y="42" fontSize="13" fill="#e8edf1" fontWeight="600">{n.label}</text>
                </g>
              ))}
            </svg>
          </div>

          {/* インスペクタ */}
          <div className="panel" style={{ overflow: 'auto', marginBottom: 0 }}>
            <div className="panel-header">{node ? 'ノード設定' : 'エッジ'}</div>
            <div className="panel-body">
              {node ? (
                <>
                  <div className="form-row">
                    <label>ラベル</label>
                    <input value={node.label} onChange={(e) => update((pl) => {
                      pl.nodes.find((n) => n.id === node.id).label = e.target.value; return pl
                    })} />
                  </div>
                  {(CONFIG_FIELDS[node.kind] || []).map((f) => (
                    <div className="form-row" key={f.key}>
                      <label>{f.label}</label>
                      {f.options ? (
                        <select value={node.config?.[f.key] ?? f.options[0].value}
                          onChange={(e) => update((pl) => {
                            const n = pl.nodes.find((n) => n.id === node.id)
                            n.config = { ...n.config, [f.key]: e.target.value }; return pl
                          })}>
                          {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                      ) : (
                        <input value={node.config?.[f.key] ?? ''} placeholder={f.placeholder}
                          onChange={(e) => update((pl) => {
                            const n = pl.nodes.find((n) => n.id === node.id)
                            n.config = { ...n.config, [f.key]: e.target.value }; return pl
                          })} />
                      )}
                    </div>
                  ))}
                  <div className="form-row">
                    <label>このノードへ接続 (入力元を追加)</label>
                    <select value="" onChange={(e) => addEdge(e.target.value, node.id)}>
                      <option value="">選択…</option>
                      {nodes.filter((n) => n.id !== node.id).map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
                    </select>
                  </div>
                  <div className="modal-actions" style={{ justifyContent: 'space-between' }}>
                    <button className="ghost" style={{ color: 'var(--red)' }} onClick={() => deleteNode(node.id)}>ノード削除</button>
                    <button className="ghost" onClick={() => setSelectedNode(null)}>閉じる</button>
                  </div>
                </>
              ) : (
                <>
                  {edges.length === 0 && <div style={{ color: 'var(--text-dim)' }}>エッジがありません。ノードをクリックして入力元を接続してください。</div>}
                  {edges.map(([a, b], i) => (
                    <div className="prop-row" key={i}>
                      <span className="k">{nodes.find((n) => n.id === a)?.label} → {nodes.find((n) => n.id === b)?.label}</span>
                      <span className="actions">
                        <button className="icon-btn" onClick={() => update((pl) => { pl.edges.splice(i, 1); return pl })}>✕</button>
                      </span>
                    </div>
                  ))}
                </>
              )}
            </div>
          </div>
        </div>

        <div className="log-panel">
          {!latestRun && <div>実行履歴はまだありません。「▶ 実行」でパイプラインを実行してください。</div>}
          {runs.map((r) => (
            <div key={r.id} style={{ marginBottom: 6 }}>
              <div className={r.status === 'success' ? 'run' : ''} style={r.status !== 'success' ? { color: 'var(--red)' } : {}}>
                [{new Date(r.started_at).toLocaleString('ja-JP')}] Run #{r.id} — {r.status === 'success' ? '成功' : '失敗'}
              </div>
              {r.id === latestRun.id && r.logs.map((l, i) => (
                <div key={i} className={l.ok ? 'ok' : ''} style={!l.ok ? { color: 'var(--red)' } : {}}>
                  {'  '}{l.ok ? '✔' : '✕'} {l.node} — {l.ok ? `${l.rows} rows / ${l.ms}ms` : l.error}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
