import { useState, useEffect, useCallback } from 'react'
import { api, fmtValue } from '../api.js'

// シンプルなCSVパーサー(ダブルクォート対応)
function parseCSV(text) {
  const rows = []
  let row = [], cell = '', inQ = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQ) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') inQ = false
      else cell += ch
    } else if (ch === '"') inQ = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell); cell = ''
      if (row.some((c) => c !== '')) rows.push(row)
      row = []
    } else cell += ch
  }
  row.push(cell)
  if (row.some((c) => c !== '')) rows.push(row)
  if (rows.length < 2) return []
  const header = rows[0].map((h) => h.trim())
  return rows.slice(1).map((r) => {
    const o = {}
    header.forEach((h, i) => {
      const v = r[i] ?? ''
      const n = Number(v)
      o[h] = v !== '' && Number.isFinite(n) ? n : v
    })
    return o
  })
}

const KIND_LABEL = { csv: 'CSV', api: 'REST API', sqlite: 'SQLite DB' }

export default function Connectors() {
  const [connectors, setConnectors] = useState(null)
  const [types, setTypes] = useState([])
  const [selected, setSelected] = useState(null)
  const [preview, setPreview] = useState(null)
  const [previewError, setPreviewError] = useState(null)
  const [showAdd, setShowAdd] = useState(false)
  const [addForm, setAddForm] = useState({ kind: 'csv', name: '' })
  const [csvRows, setCsvRows] = useState(null)
  const [addError, setAddError] = useState(null)
  const [importForm, setImportForm] = useState({ target: '__new__', typeId: '', typeName: '' })
  const [mapping, setMapping] = useState([])       // [{from, to, cast}] 列→プロパティ対応 (spec-04)
  const [idSource, setIdSource] = useState('auto')
  const [savedMappings, setSavedMappings] = useState([])
  const [importMsg, setImportMsg] = useState(null)
  const [loadError, setLoadError] = useState(null)

  // 列→プロパティの初期マッピング(同名は自動対応、型はサンプル値から推定)
  const initMapping = (rows, target, allTypes) => {
    if (!rows?.length) return []
    const colsAll = Object.keys(rows[0])
    const targetProps = target !== '__new__'
      ? (allTypes.find((t) => t.id === target)?.properties || []).map((p) => p.key)
      : null
    return colsAll.map((from) => ({
      from,
      to: targetProps ? (targetProps.includes(from) ? from : '') : from,
      cast: typeof rows[0][from] === 'number' ? 'number' : 'string',
    }))
  }

  const reload = useCallback(async () => {
    try {
      const [cs, o] = await Promise.all([api.getConnectors(), api.getOntology()])
      setConnectors(cs)
      setTypes(o.types)
    } catch (e) { setLoadError(e.message) }
  }, [])
  useEffect(() => { reload() }, [reload])

  const select = async (c) => {
    setSelected(c); setPreview(null); setPreviewError(null); setImportMsg(null)
    try {
      const rows = await api.previewConnector(c.id)
      setPreview(rows)
      setMapping(initMapping(rows, importForm.target, types))
      const idCol = rows.length && 'id' in rows[0] ? 'id' : 'auto'
      setIdSource(idCol)
      api.getImportMappings(c.id).then(setSavedMappings).catch(() => setSavedMappings([]))
    } catch (e) { setPreviewError(e.message) }
  }

  const changeTarget = (target) => {
    setImportForm({ ...importForm, target })
    setMapping(initMapping(preview, target, types))
  }

  const applySavedMapping = (m) => {
    setImportForm({ ...importForm, target: types.some((t) => t.id === m.type_id) ? m.type_id : '__new__', typeId: m.type_id })
    setIdSource(m.id_source)
    // 保存済みマッピングを現在の列に適用(存在しない列は無視)
    const colsNow = preview?.length ? Object.keys(preview[0]) : []
    setMapping(colsNow.map((from) => {
      const found = m.mapping.find((x) => x.from === from)
      return found ? { ...found } : { from, to: '', cast: 'string' }
    }))
    setImportMsg(`保存済みマッピング「${m.name}」を適用しました`)
  }

  const addConnector = async () => {
    setAddError(null)
    try {
      const { kind, name, url, path, table } = addForm
      if (!name) throw new Error('名称を入力してください')
      let config = {}
      if (kind === 'csv') {
        if (!csvRows?.length) throw new Error('CSVファイルを選択してください')
        config = { rows: csvRows }
      } else if (kind === 'api') {
        if (!url) throw new Error('URLを入力してください')
        config = { url }
      } else {
        if (!path || !table) throw new Error('DBファイルパスとテーブル名を入力してください')
        config = { path, table }
      }
      await api.createConnector({ name, kind, config })
      setShowAdd(false); setAddForm({ kind: 'csv', name: '' }); setCsvRows(null)
      reload()
    } catch (e) { setAddError(e.message) }
  }

  const doImport = async () => {
    setImportMsg(null)
    try {
      const isNew = importForm.target === '__new__'
      const typeId = isNew ? importForm.typeId : importForm.target
      if (!typeId) throw new Error('取り込み先タイプIDを入力してください')
      if (isNew && !/^[a-z][a-z0-9_]*$/.test(typeId)) throw new Error('タイプIDは英小文字で始まる英数字にしてください')
      const effective = mapping.filter((m) => m.to)
      if (!effective.length) throw new Error('少なくとも1列は取り込み先プロパティを指定してください')
      const r = await api.importConnector(selected.id, {
        typeId,
        typeName: isNew ? (importForm.typeName || typeId) : undefined,
        mapping: effective,
        idSource,
      })
      setImportMsg(`✔ ${r.imported} 件をオントロジー「${typeId}」に取り込みました(マッピング保存済み)`)
      api.getImportMappings(selected.id).then(setSavedMappings).catch(() => {})
      reload()
    } catch (e) { setImportMsg('✕ ' + e.message) }
  }

  if (loadError) return <div style={{ color: 'var(--red)' }}>APIに接続できません: {loadError}</div>
  if (!connectors) return <div style={{ color: 'var(--text-dim)' }}>読み込み中…</div>

  const cols = preview?.length ? Object.keys(preview[0]).slice(0, 8) : []

  return (
    <div>
      <h1>データコネクタ</h1>
      <div className="subtitle">CSV / REST API / 外部SQLite DB からデータを取り込み、オントロジーに同期します</div>

      <div style={{ display: 'grid', gridTemplateColumns: '300px 1fr', gap: 14 }}>
        {/* 左: コネクタ一覧 */}
        <div className="panel">
          <div className="panel-header">
            コネクタ
            <span style={{ flex: 1 }} />
            <button className="ghost" onClick={() => setShowAdd(true)}>+ 追加</button>
          </div>
          <div style={{ padding: 8 }}>
            {connectors.length === 0 && <div style={{ padding: 8, color: 'var(--text-dim)' }}>コネクタがありません</div>}
            {connectors.map((c) => (
              <div key={c.id} className={'objtype' + (selected?.id === c.id ? ' active' : '')} onClick={() => select(c)}>
                <div style={{ flex: 1 }}>
                  <div>{c.name}</div>
                  <div className="meta"><span className="tag blue">{KIND_LABEL[c.kind]}</span></div>
                </div>
                <button className="icon-btn" onClick={async (e) => {
                  e.stopPropagation()
                  if (!confirm(`「${c.name}」を削除しますか?`)) return
                  await api.deleteConnector(c.id)
                  if (selected?.id === c.id) { setSelected(null); setPreview(null) }
                  reload()
                }}>✕</button>
              </div>
            ))}
          </div>
        </div>

        {/* 右: プレビュー + インポート */}
        <div>
          {!selected && <div className="panel"><div className="panel-body" style={{ color: 'var(--text-dim)' }}>コネクタを選択するとデータをプレビューできます。</div></div>}
          {selected && (
            <>
              <div className="panel">
                <div className="panel-header">プレビュー: {selected.name}</div>
                <div className="panel-body" style={{ padding: 0, maxHeight: 300, overflow: 'auto' }}>
                  {previewError && <div style={{ padding: 14, color: 'var(--red)' }}>{previewError}</div>}
                  {!preview && !previewError && <div style={{ padding: 14, color: 'var(--text-dim)' }}>読み込み中…</div>}
                  {preview?.length === 0 && <div style={{ padding: 14, color: 'var(--text-dim)' }}>データがありません</div>}
                  {preview?.length > 0 && (
                    <table>
                      <thead><tr>{cols.map((k) => <th key={k}>{k}</th>)}</tr></thead>
                      <tbody>
                        {preview.slice(0, 20).map((r, i) => (
                          <tr key={i}>{cols.map((k) => <td key={k}>{fmtValue(k, r[k])}</td>)}</tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              {preview?.length > 0 && (
                <div className="panel">
                  <div className="panel-header">
                    オントロジーへ取り込み(データマッピング)
                    <span style={{ flex: 1 }} />
                    {savedMappings.length > 0 && (
                      <select value="" style={{ background: 'var(--bg-panel)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 5, padding: '4px 6px' }}
                        onChange={(e) => { const m = savedMappings.find((x) => x.id === Number(e.target.value)); if (m) applySavedMapping(m) }}>
                        <option value="" disabled>保存済みマッピングを適用…</option>
                        {savedMappings.map((m) => <option key={m.id} value={m.id}>{m.name}({new Date(m.created_at).toLocaleDateString('ja-JP')})</option>)}
                      </select>
                    )}
                  </div>
                  <div className="panel-body">
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 10 }}>
                      <div className="form-row">
                        <label>取り込み先</label>
                        <select value={importForm.target} onChange={(e) => changeTarget(e.target.value)}>
                          <option value="__new__">➕ 新規オブジェクトタイプ</option>
                          {types.map((t) => <option key={t.id} value={t.id}>{t.icon} {t.name} ({t.id})</option>)}
                        </select>
                      </div>
                      {importForm.target === '__new__' && (
                        <>
                          <div className="form-row">
                            <label>新タイプID (英小文字) *</label>
                            <input value={importForm.typeId} placeholder="erp_order" onChange={(e) => setImportForm({ ...importForm, typeId: e.target.value })} />
                          </div>
                          <div className="form-row">
                            <label>新タイプ表示名</label>
                            <input value={importForm.typeName} placeholder="ERP注文" onChange={(e) => setImportForm({ ...importForm, typeName: e.target.value })} />
                          </div>
                        </>
                      )}
                      <div className="form-row">
                        <label>IDに使う列</label>
                        <select value={idSource} onChange={(e) => setIdSource(e.target.value)}>
                          <option value="auto">自動採番</option>
                          {mapping.map((m) => <option key={m.from} value={m.from}>{m.from}</option>)}
                        </select>
                      </div>
                    </div>

                    {/* 列 → プロパティ対応表 */}
                    <table style={{ marginBottom: 10 }}>
                      <thead><tr><th>元データの列</th><th>サンプル値</th><th>取り込み先プロパティ</th><th>型変換</th></tr></thead>
                      <tbody>
                        {mapping.map((m, i) => {
                          const targetProps = importForm.target !== '__new__'
                            ? (types.find((t) => t.id === importForm.target)?.properties || [])
                            : null
                          return (
                            <tr key={m.from} style={{ opacity: m.to ? 1 : 0.45 }}>
                              <td style={{ fontFamily: 'var(--mono)' }}>{m.from}</td>
                              <td style={{ fontSize: 12, color: 'var(--text-dim)' }}>{String(preview[0]?.[m.from] ?? '')}</td>
                              <td>
                                {targetProps ? (
                                  <select value={m.to}
                                    style={{ width: '100%', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 5, padding: '4px 6px', color: 'var(--text)' }}
                                    onChange={(e) => setMapping(mapping.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))}>
                                    <option value="">(取り込まない)</option>
                                    {targetProps.map((p) => <option key={p.key} value={p.key}>{p.label} ({p.key})</option>)}
                                    {!targetProps.some((p) => p.key === m.from) && <option value={m.from}>➕ 新規プロパティ: {m.from}</option>}
                                  </select>
                                ) : (
                                  <input value={m.to} placeholder="(空欄=取り込まない)"
                                    style={{ width: '100%', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 5, padding: '4px 6px', color: 'var(--text)', fontFamily: 'var(--mono)' }}
                                    onChange={(e) => setMapping(mapping.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))} />
                                )}
                              </td>
                              <td>
                                <select value={m.cast}
                                  style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 5, padding: '4px 6px', color: 'var(--text)' }}
                                  onChange={(e) => setMapping(mapping.map((x, j) => (j === i ? { ...x, cast: e.target.value } : x)))}>
                                  <option value="string">そのまま</option>
                                  <option value="number">数値化</option>
                                  <option value="trim">トリム</option>
                                </select>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>

                    <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 6 }}>
                      <button className="primary" onClick={doImport}>取り込み実行</button>
                      <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                        {mapping.filter((m) => m.to).length} / {mapping.length} 列を取り込み。マッピングは保存され再取込時に再利用できます
                      </span>
                      {importMsg && <span style={{ color: importMsg.startsWith('✔') ? 'var(--green)' : 'var(--red)' }}>{importMsg}</span>}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* 追加モーダル */}
      {showAdd && (
        <div className="modal-backdrop" onClick={() => setShowAdd(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>コネクタを追加</h3>
            <div className="form-row">
              <label>種別</label>
              <select value={addForm.kind} onChange={(e) => setAddForm({ ...addForm, kind: e.target.value })}>
                <option value="csv">CSVファイル</option>
                <option value="api">REST API</option>
                <option value="sqlite">SQLite DB</option>
              </select>
            </div>
            <div className="form-row">
              <label>名称 *</label>
              <input value={addForm.name} placeholder="ERP 注文エクスポート" onChange={(e) => setAddForm({ ...addForm, name: e.target.value })} />
            </div>
            {addForm.kind === 'csv' && (
              <div className="form-row">
                <label>CSVファイル(1行目をヘッダーとして解釈)*</label>
                <input type="file" accept=".csv,text/csv" onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (!f) return
                  const reader = new FileReader()
                  reader.onload = () => setCsvRows(parseCSV(String(reader.result)))
                  reader.readAsText(f)
                }} />
                {csvRows && <div style={{ marginTop: 6, color: 'var(--green)', fontSize: 12 }}>✔ {csvRows.length} 行を読み込みました</div>}
              </div>
            )}
            {addForm.kind === 'api' && (
              <div className="form-row">
                <label>URL(JSON配列を返すエンドポイント)*</label>
                <input value={addForm.url ?? ''} placeholder="https://example.com/api/orders" onChange={(e) => setAddForm({ ...addForm, url: e.target.value })} />
              </div>
            )}
            {addForm.kind === 'sqlite' && (
              <>
                <div className="form-row">
                  <label>DBファイルパス(サーバーから見えるパス)*</label>
                  <input value={addForm.path ?? ''} placeholder="C:\data\erp.db" onChange={(e) => setAddForm({ ...addForm, path: e.target.value })} />
                </div>
                <div className="form-row">
                  <label>テーブル名 *</label>
                  <input value={addForm.table ?? ''} placeholder="orders" onChange={(e) => setAddForm({ ...addForm, table: e.target.value })} />
                </div>
              </>
            )}
            {addError && <div className="form-error">{addError}</div>}
            <div className="modal-actions">
              <button className="ghost" onClick={() => setShowAdd(false)}>キャンセル</button>
              <button className="primary" onClick={addConnector}>追加</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
