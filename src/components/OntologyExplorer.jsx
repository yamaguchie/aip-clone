import { useState, useEffect, useCallback, useRef } from 'react'
import { api, fmtValue } from '../api.js'

// ---- 汎用モーダルフォーム ----
function Modal({ title, fields, initial = {}, onSave, onClose, error }) {
  const [form, setForm] = useState(initial)
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        {fields.map((f) => (
          <div className="form-row" key={f.key}>
            <label>{f.label}{f.required && ' *'}</label>
            {f.options ? (
              <select value={form[f.key] ?? ''} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}>
                {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : (
              <input
                value={form[f.key] ?? ''}
                placeholder={f.placeholder}
                disabled={f.disabled}
                onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
              />
            )}
          </div>
        ))}
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button className="ghost" onClick={onClose}>キャンセル</button>
          <button className="primary" onClick={() => onSave(form)}>保存</button>
        </div>
      </div>
    </div>
  )
}

export default function OntologyExplorer({ focus }) {
  const [ontology, setOntology] = useState(null)
  const [selectedType, setSelectedType] = useState(focus?.typeId || 'order')
  const [pendingObjId, setPendingObjId] = useState(focus?.objectId || null)
  const [rows, setRows] = useState([])
  const [selectedObj, setSelectedObj] = useState(null)
  const [modal, setModal] = useState(null) // {kind, ...}
  const [modalError, setModalError] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [actions, setActions] = useState([])
  const [actionMsg, setActionMsg] = useState(null)
  const [objectView, setObjectView] = useState(null)
  const [showAIProposal, setShowAIProposal] = useState(false)
  const [proposalFiles, setProposalFiles] = useState([])
  const [proposal, setProposal] = useState(null)
  const [proposalLoading, setProposalLoading] = useState(false)
  const [importResult, setImportResult] = useState(null)

  const reload = useCallback(async () => {
    try {
      const o = await api.getOntology()
      setOntology(o)
      if (!o.types.find((t) => t.id === selectedType) && o.types.length) {
        setSelectedType(o.types[0].id)
      }
    } catch (e) { setLoadError(e.message) }
  }, [selectedType])

  useEffect(() => { reload() }, [reload])
  // 遷移元(ダッシュボード等)からのフォーカス指定に追従
  useEffect(() => {
    if (focus?.typeId) {
      setSelectedType(focus.typeId)
      setPendingObjId(focus.objectId || null)
    }
  }, [focus])
  useEffect(() => {
    if (!selectedType) return
    api.getObjects(selectedType).then((rs) => {
      setRows(rs)
      if (pendingObjId) {
        const hit = rs.find((r) => r.id === pendingObjId)
        if (hit) setSelectedObj(hit)
        setPendingObjId(null)
      } else {
        setSelectedObj(null)
      }
    }).catch(() => setRows([]))
    api.getActions(selectedType).then(setActions).catch(() => setActions([]))
    api.getObjectView(selectedType).then(setObjectView).catch(() => setObjectView(null))
    setActionMsg(null)
  }, [selectedType, ontology])

  if (loadError) return <div style={{ color: 'var(--red)' }}>APIに接続できません: {loadError}(`npm run dev` でサーバーも起動してください)</div>
  if (!ontology) return <div style={{ color: 'var(--text-dim)' }}>読み込み中…</div>

  const { types, links } = ontology
  const type = types.find((t) => t.id === selectedType)
  const props = type?.properties || []
  const colKeys = ['id', ...props.map((p) => p.key)].slice(0, 6)

  // 円形レイアウトでグラフ座標を動的計算
  const pos = {}
  types.forEach((t, i) => {
    const a = (2 * Math.PI * i) / types.length - Math.PI / 2
    pos[t.id] = { x: 380 + 240 * Math.cos(a), y: 160 + 105 * Math.sin(a) }
  })

  const save = async (fn) => {
    setModalError(null)
    try { await fn(); setModal(null); await reload() }
    catch (e) { setModalError(e.message) }
  }

  const removeType = async (id) => {
    if (!confirm(`オブジェクトタイプ「${id}」と全インスタンスを削除しますか?`)) return
    await api.deleteType(id); await reload()
  }
  const removeObj = async (id) => {
    if (!confirm(`${id} を削除しますか?`)) return
    await api.deleteObject(selectedType, id)
    setRows(await api.getObjects(selectedType)); setSelectedObj(null); reload()
  }

  return (
    <div style={{ height: '100%' }}>
      <h1>オントロジー</h1>
      <div className="subtitle">オブジェクトタイプ・プロパティ・リンク・インスタンスを編集できます</div>

      <div className="ontology-layout">
        {/* 左: タイプ一覧 */}
        <div className="panel objtype-list">
          <div className="panel-header">
            オブジェクトタイプ
            <span style={{ flex: 1 }} />
            <button className="ghost" title="SQLite DBのテーブルからAIでオントロジーを作成"
              onClick={() => window.dispatchEvent(new CustomEvent('navigate', { detail: 'catalog' }))}>🗄 DBから作成</button>
            <button className="ghost" onClick={() => setShowAIProposal(true)}>✨ AI提案</button>
            <button className="ghost" onClick={() => setModal({ kind: 'newType' })}>+ 追加</button>
          </div>
          <div style={{ padding: 8 }}>
            {types.map((t) => (
              <div key={t.id}
                className={'objtype' + (t.id === selectedType ? ' active' : '')}
                onClick={() => setSelectedType(t.id)}>
                <div className="dot" style={{ background: t.color }} />
                <div style={{ flex: 1 }}>
                  <div>{t.icon} {t.name}</div>
                  <div className="meta">{t.objectCount} オブジェクト / {t.properties.length} プロパティ</div>
                </div>
                <button className="icon-btn" title="削除" onClick={(e) => { e.stopPropagation(); removeType(t.id) }}>✕</button>
              </div>
            ))}
          </div>
        </div>

        {/* 中央: グラフ + インスタンス */}
        <div className="graph-panel">
          <div className="panel" style={{ height: 300, display: 'flex', flexDirection: 'column' }}>
            <div className="panel-header">
              リンクグラフ
              <span style={{ flex: 1 }} />
              <button className="ghost" onClick={() => setModal({ kind: 'newLink' })}>+ リンク追加</button>
            </div>
            <svg viewBox="0 0 760 320">
              {links.map((l) => {
                const a = pos[l.from_type], b = pos[l.to_type]
                if (!a || !b) return null
                const active = l.from_type === selectedType || l.to_type === selectedType
                const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2
                return (
                  <g key={l.id} opacity={active ? 1 : 0.3}>
                    <line x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                      stroke={active ? '#2d72d2' : '#2f3d47'} strokeWidth="1.5" />
                    <rect x={mx - 38} y={my - 10} width="76" height="18" rx="9" fill="#182026" stroke="#2f3d47" />
                    <text x={mx} y={my + 3} textAnchor="middle" fontSize="10" fill="#8a9ba8">{l.label}</text>
                  </g>
                )
              })}
              {types.map((t) => {
                const p = pos[t.id]
                const active = t.id === selectedType
                return (
                  <g key={t.id} style={{ cursor: 'pointer' }} onClick={() => setSelectedType(t.id)}>
                    <circle cx={p.x} cy={p.y} r={active ? 32 : 26}
                      fill={t.color} opacity={active ? 1 : 0.55}
                      stroke={active ? '#fff' : 'none'} strokeWidth="1.5" />
                    <text x={p.x} y={p.y - 2} textAnchor="middle" fontSize="15">{t.icon}</text>
                    <text x={p.x} y={p.y + 15} textAnchor="middle" fontSize="10" fill="#fff" fontWeight="600">{t.name}</text>
                  </g>
                )
              })}
            </svg>
          </div>

          <div className="panel" style={{ flex: 1, overflow: 'auto' }}>
            <div className="panel-header">
              {type?.icon} {type?.name} <span style={{ color: 'var(--text-dim)', fontWeight: 400 }}>({rows.length})</span>
              <span style={{ flex: 1 }} />
              <button className="ghost" onClick={() => setModal({ kind: 'newObj' })}>+ オブジェクト追加</button>
            </div>
            <div className="panel-body" style={{ padding: 0 }}>
              {rows.length === 0 && <div style={{ padding: 14, color: 'var(--text-dim)' }}>オブジェクトがありません。「+ オブジェクト追加」から作成してください。</div>}
              {rows.length > 0 && (
                <table>
                  <thead>
                    <tr>
                      {colKeys.map((k) => <th key={k}>{k === 'id' ? 'ID' : (props.find((p) => p.key === k)?.label || k)}</th>)}
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id} onClick={() => setSelectedObj(r)} style={{ cursor: 'pointer' }}>
                        {colKeys.map((k) => (
                          <td key={k} style={{ fontFamily: k === 'id' ? 'var(--mono)' : undefined }}>{fmtValue(k, r[k])}</td>
                        ))}
                        <td style={{ textAlign: 'right' }}>
                          <button className="icon-btn" onClick={(e) => { e.stopPropagation(); removeObj(r.id) }}>✕</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>

        {/* 右: スキーマ / オブジェクト詳細 */}
        <div className="panel detail-panel">
          <div className="panel-header">
            {selectedObj ? 'オブジェクト詳細' : 'スキーマ'}
            <span style={{ flex: 1 }} />
            {selectedObj
              ? <button className="ghost" onClick={() => setModal({ kind: 'editObj', obj: selectedObj })}>編集</button>
              : <button className="ghost" onClick={() => setModal({ kind: 'newProp' })}>+ プロパティ</button>}
            {selectedObj && objectView && <button className="ghost" style={{ marginLeft: 4 }} onClick={() => setObjectView(null)}>標準表示</button>}
          </div>
          <div className="panel-body">
            {selectedObj ? (
              objectView ? (
                <ObjectViewCustomSection typeId={selectedType} obj={selectedObj} layout={objectView.layout} props={props} actions={actions} links={links} types={types} setActionMsg={setActionMsg} onBack={() => setSelectedObj(null)} />
              ) : (
              <>
                <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 10 }}>
                  {type?.icon} {selectedObj.name || selectedObj.id}
                </div>
                {['id', ...props.map((p) => p.key)].map((k) => (
                  <div className="prop-row" key={k}>
                    <span className="k">{k === 'id' ? 'ID' : props.find((p) => p.key === k)?.label}</span>
                    <span className="v">{fmtValue(k, selectedObj[k])}</span>
                  </div>
                ))}
                {actions.length > 0 && (
                  <>
                    <div style={{ margin: '14px 0 6px', fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--text-dim)' }}>アクション</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {actions.map((a) => (
                        <button key={a.id} className="ghost" style={{ textAlign: 'left' }}
                          onClick={() => { setActionMsg(null); setModal({ kind: 'runAction', action: a, obj: selectedObj }) }}>
                          ⚡ {a.name}
                        </button>
                      ))}
                    </div>
                    {actionMsg && (
                      <div style={{ marginTop: 8, fontSize: 12, color: actionMsg.startsWith('✔') ? 'var(--green)' : 'var(--red)' }}>{actionMsg}</div>
                    )}
                  </>
                )}
                <div style={{ marginTop: 10 }}>
                  <button className="ghost" onClick={() => setSelectedObj(null)}>スキーマ表示に戻る</button>
                </div>
              </>
            )) : (
              <>
                <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--text-dim)', marginBottom: 6 }}>プロパティ定義</div>
                {props.map((p) => (
                  <div className="prop-row" key={p.id}>
                    <span className="k">{p.label} <span style={{ fontFamily: 'var(--mono)', fontSize: 11 }}>({p.key}: {p.kind})</span></span>
                    <span className="actions"><button className="icon-btn" onClick={async () => { await api.deleteProperty(p.id); reload() }}>✕</button></span>
                  </div>
                ))}
                <div style={{ margin: '14px 0 6px', fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--text-dim)' }}>リンクタイプ</div>
                {links.filter((l) => l.from_type === selectedType || l.to_type === selectedType).map((l) => (
                  <div className="prop-row" key={l.id}>
                    <span className="k">{types.find((t) => t.id === l.from_type)?.name} → {types.find((t) => t.id === l.to_type)?.name}: {l.label}</span>
                    <span className="actions"><button className="icon-btn" onClick={async () => { await api.deleteLink(l.id); reload() }}>✕</button></span>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      </div>

      {/* ---- モーダル ---- */}
      {modal?.kind === 'newType' && (
        <Modal title="オブジェクトタイプを追加" error={modalError} onClose={() => { setModal(null); setModalError(null) }}
          fields={[
            { key: 'id', label: 'ID (英小文字)', required: true, placeholder: 'supplier' },
            { key: 'name', label: '表示名', required: true, placeholder: 'サプライヤー' },
            { key: 'icon', label: 'アイコン (絵文字)', placeholder: '🤝' },
            { key: 'color', label: '色 (HEX)', placeholder: '#2d72d2' },
          ]}
          onSave={(f) => save(() => api.createType(f))} />
      )}
      {modal?.kind === 'newProp' && (
        <Modal title={`${type?.name} にプロパティを追加`} error={modalError} onClose={() => { setModal(null); setModalError(null) }}
          fields={[
            { key: 'key', label: 'キー (英数字)', required: true, placeholder: 'address' },
            { key: 'label', label: '表示名', required: true, placeholder: '住所' },
            { key: 'kind', label: '型', options: [{ value: 'string', label: '文字列' }, { value: 'number', label: '数値' }] },
          ]}
          onSave={(f) => save(() => api.addProperty(selectedType, { kind: 'string', ...f }))} />
      )}
      {modal?.kind === 'newLink' && (
        <Modal title="リンクタイプを追加" error={modalError} onClose={() => { setModal(null); setModalError(null) }}
          initial={{ from_type: types[0]?.id, to_type: types[0]?.id }}
          fields={[
            { key: 'from_type', label: 'From', options: types.map((t) => ({ value: t.id, label: t.name })) },
            { key: 'to_type', label: 'To', options: types.map((t) => ({ value: t.id, label: t.name })) },
            { key: 'label', label: 'ラベル', required: true, placeholder: '供給する' },
          ]}
          onSave={(f) => save(() => api.addLink(f))} />
      )}
      {(modal?.kind === 'newObj' || modal?.kind === 'editObj') && (
        <Modal
          title={modal.kind === 'newObj' ? `${type?.name} を追加` : `${modal.obj.id} を編集`}
          error={modalError}
          initial={modal.kind === 'editObj' ? modal.obj : {}}
          onClose={() => { setModal(null); setModalError(null) }}
          fields={[
            { key: 'id', label: 'ID', required: true, placeholder: 'XX-001', disabled: modal.kind === 'editObj' },
            ...props.map((p) => ({ key: p.key, label: p.label + (p.kind === 'number' ? ' (数値)' : '') })),
          ]}
          onSave={(f) => save(async () => {
            const data = { ...f }
            for (const p of props) if (p.kind === 'number' && data[p.key] !== '' && data[p.key] !== undefined) data[p.key] = Number(data[p.key])
            if (modal.kind === 'newObj') await api.createObject(selectedType, data)
            else await api.updateObject(selectedType, modal.obj.id, data)
            setRows(await api.getObjects(selectedType))
            setSelectedObj(null)
          })} />
      )}
      {modal?.kind === 'runAction' && (
        <Modal
          title={`⚡ ${modal.action.name} — ${modal.obj.name || modal.obj.id}`}
          error={modalError}
          fields={modal.action.params.length
            ? modal.action.params.map((p) => ({ key: p.key, label: p.label + (p.kind === 'number' ? ' (数値)' : ''), required: true }))
            : [{ key: '__confirm', label: 'パラメータはありません。「保存」で実行します', disabled: true }]}
          onClose={() => { setModal(null); setModalError(null) }}
          onSave={(f) => save(async () => {
            const r = await api.executeAction(modal.action.id, modal.obj.id, f)
            setActionMsg(`✔ 実行しました: ${r.changes.join(', ')}`)
            const updated = await api.getObjects(selectedType)
            setRows(updated)
            setSelectedObj(updated.find((x) => x.id === modal.obj.id) || null)
          })} />
      )}
      <AIProposalModal show={showAIProposal} onClose={() => setShowAIProposal(false)} />
    </div>
  )
}

// ---- AIオントロジー提案モーダル（データカタログ＋プロンプト） ----
function AIProposalModal({ show, onClose }) {
  if (!show) return null
  const [catalog, setCatalog] = useState([])
  const [selectedTableId, setSelectedTableId] = useState('')
  const [prompt, setPrompt] = useState('')
  const [proposal, setProposal] = useState(null)
  const [loading, setLoading] = useState(false)
  const [msg, setMsg] = useState(null)

  useEffect(() => {
    api.getDataCatalog().then((tables) => {
      setCatalog(tables)
      if (tables.length > 0) setSelectedTableId(String(tables[0].id))
    }).catch(() => {})
  }, [])

  const generate = async () => {
    if (!selectedTableId || !prompt.trim()) return
    setLoading(true)
    setMsg(null)
    setProposal(null)
    try {
      const res = await api.generateOntologyFromCatalog(Number(selectedTableId), prompt)
      setProposal(res)
      if (res.note) setMsg(res.note)
    } catch (e) { setMsg(`✕ ${e.message}`) }
    setLoading(false)
  }

  const apply = async () => {
    if (!proposal?.types?.length) return
    try {
      const r = await api.applyOntologyProposal(proposal.types)
      setMsg(`✔ ${r.applied} タイプを適用しました`)
    } catch (e) { setMsg(`✕ ${e.message}`) }
  }

  const selectedTable = catalog.find((t) => t.id === Number(selectedTableId))

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ width: 560 }}>
        <h3>✨ AIオントロジー提案</h3>
        <p style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 10 }}>
          データカタログから対象テーブルを選び、作成したいオントロジーを日本語で説明すると、AIがオブジェクトタイプ・プロパティ・リンクを提案します。
        </p>

        <div className="form-row">
          <label>対象テーブル</label>
          {catalog.length === 0 ? (
            <div style={{ fontSize: 11, color: 'var(--orange)' }}>データカタログにテーブルがありません。「データカタログ」画面でテーブルを追加してください。</div>
          ) : (
            <select value={selectedTableId} onChange={(e) => setSelectedTableId(e.target.value)}>
              {catalog.map((t) => <option key={t.id} value={t.id}>{t.icon || '📋'} {t.name}</option>)}
            </select>
          )}
        </div>

        {selectedTable && (
          <div style={{ marginBottom: 10, padding: 8, background: 'var(--bg)', borderRadius: 5, fontSize: 11 }}>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>カラム一覧:</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {selectedTable.columns.map((c) => (
                <span key={c.id} className="tag blue">{c.name} ({c.type})</span>
              ))}
            </div>
          </div>
        )}

        <div className="form-row">
          <label>作成したいオントロジーの説明（日本語）</label>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="例: このテーブルを元に、顧客管理用のオントロジーを作成してください。顧客はID・名前・地域・取引額を持ちます。注文は顧客に紐づき、注文日・金額・ステータスを持ちます。"
            style={{ width: '100%', minHeight: 100, background: 'var(--bg-panel)', border: '1px solid var(--border)', borderRadius: 4, padding: 8, fontSize: 12, fontFamily: 'inherit', resize: 'vertical' }}
          />
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
          <button className="primary" disabled={loading || !selectedTableId || !prompt.trim()} onClick={generate}>
            AIで生成
          </button>
          {loading && <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>生成中…</span>}
        </div>

        {msg && <div style={{ fontSize: 11, color: msg.startsWith('✔') ? 'var(--green)' : 'var(--orange)', marginBottom: 6 }}>{msg}</div>}

        {proposal?.types && !loading && (
          <div style={{ fontSize: 12, borderTop: '1px solid var(--border)', paddingTop: 10 }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>提案:</div>
            {proposal.types.map((t, i) => (
              <div key={i} style={{ marginBottom: 8, padding: 8, border: '1px solid var(--border)', borderRadius: 5 }}>
                <div>{t.icon || '📄'} <strong>{t.name}</strong> <code style={{ fontSize: 10 }}>({t.id})</code>
                  <span style={{ color: t.color, marginLeft: 4 }}>⬤</span>
                </div>
                <div style={{ fontSize: 10, color: 'var(--text-dim)', marginTop: 2 }}>
                  プロパティ: {(t.properties || []).map((p) => `${p.label} (${p.key}:${p.kind})`).join(', ') || '(なし)'}
                </div>
                {(t.links || []).length > 0 && (
                  <div style={{ fontSize: 10, color: 'var(--violet)', marginTop: 2 }}>
                    リンク: {t.links.map((l) => `${l.label} → ${l.toType || ''}`).join(', ')}
                  </div>
                )}
                {(t.mapping || []).length > 0 && (
                  <div style={{ fontSize: 10, color: 'var(--accent)', marginTop: 2 }}>
                    マッピング: {t.mapping.map((m) => `${m.from} → ${m.to}`).join(', ')}
                  </div>
                )}
              </div>
            ))}
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              {!msg?.startsWith('✔') && <button className="primary" onClick={apply}>提案を適用</button>}
            </div>
          </div>
        )}

        <div className="modal-actions">
          <button className="ghost" onClick={onClose}>閉じる</button>
        </div>
      </div>
    </div>
  )
}
