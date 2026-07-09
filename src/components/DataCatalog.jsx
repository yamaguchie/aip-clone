import { useState, useEffect, useCallback } from 'react'
import { api, fmtValue } from '../api.js'

export default function DataCatalog() {
  const [tab, setTab] = useState('sqlite')
  const [catalog, setCatalog] = useState([])
  const [ontology, setOntology] = useState({ types: [] })
  const [mappings, setMappings] = useState([])
  const [showNew, setShowNew] = useState(false)
  const [form, setForm] = useState({ name: '', description: '', columns: [{ name: '', type: 'string', description: '' }] })
  const [editTableId, setEditTableId] = useState(null)
  const [editTableDesc, setEditTableDesc] = useState('')
  const [err, setErr] = useState(null)
  const [editingColumn, setEditingColumn] = useState(null)
  const [colEditForm, setColEditForm] = useState({ name: '', type: 'string', description: '' })

  const load = async () => {
    try {
      const [c, o, m] = await Promise.all([
        api.getDataCatalog(), api.getOntology(), api.getOntologyMappings(),
      ])
      setCatalog(c)
      setOntology(o)
      setMappings(m)
    } catch (e) { setErr(e.message) }
  }

  useEffect(() => { load() }, [])

  const addColumn = () => setForm({ ...form, columns: [...form.columns, { name: '', type: 'string' }] })
  const removeColumn = (i) => setForm({ ...form, columns: form.columns.filter((_, j) => j !== i) })

  const createTable = async () => {
    setErr(null)
    if (!form.name) { setErr('テーブル名は必須です'); return }
    try {
      await api.createCatalogTable({ name: form.name, description: form.description, columns: form.columns.filter((c) => c.name) })
      setShowNew(false)
      setForm({ name: '', description: '', columns: [{ name: '', type: 'string' }] })
      load()
    } catch (e) { setErr(e.message) }
  }

  const deleteTable = async (id) => {
    if (!confirm('このカタログテーブルを削除しますか？')) return
    await api.deleteCatalogTable(id)
    load()
  }

  const saveTableDesc = async (id) => {
    const t = catalog.find((x) => x.id === id)
    if (!t) return
    await api.updateCatalogTable(id, { name: t.name, description: editTableDesc })
    setEditTableId(null)
    load()
  }

  const saveColumnEdit = async () => {
    if (!editingColumn) return
    await api.updateCatalogColumn(editingColumn.tableId, editingColumn.id, colEditForm)
    setEditingColumn(null)
    load()
  }

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
        <button className={tab === 'sqlite' ? 'primary' : 'ghost'} onClick={() => setTab('sqlite')}>🗄 SQLiteソース</button>
        <button className={tab === 'catalog' ? 'primary' : 'ghost'} onClick={() => setTab('catalog')}>📋 論理カタログ</button>
        <button className={tab === 'mapping' ? 'primary' : 'ghost'} onClick={() => setTab('mapping')}>🔗 マッピング設定</button>
      </div>

      {err && <div className="form-error">{err}</div>}

      {tab === 'sqlite' && <SqliteCatalogPanel />}

      {tab === 'catalog' && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div className="subtitle">データソースのテーブル一覧。各テーブルの列を定義し、オントロジータイプとのマッピングに使用します。</div>
            <button className="primary" onClick={() => setShowNew(true)}>+ テーブル追加</button>
          </div>

          {catalog.length === 0 && (
            <div className="panel"><div className="panel-body" style={{ textAlign: 'center', color: 'var(--text-dim)' }}>
              カタログにテーブルがありません。「テーブル追加」からデータソースのテーブルを定義してください。
            </div></div>
          )}

          {catalog.map((t) => (
            <div key={t.id} className="panel">
              <div className="panel-header">
                <span>{t.icon || '📋'} {t.name}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {editTableId === t.id ? (
                    <input style={{ width: 200, fontSize: 11, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 4, padding: '2px 6px' }}
                      value={editTableDesc} onChange={(e) => setEditTableDesc(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') saveTableDesc(t.id); if (e.key === 'Escape') setEditTableId(null) }}
                      autoFocus
                      placeholder="テーブルの説明" />
                  ) : (
                    <span style={{ fontSize: 11, color: 'var(--text-dim)', cursor: 'pointer', maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                      onClick={() => { setEditTableId(t.id); setEditTableDesc(t.description || '') }}
                      title={t.description || 'クリックして説明を編集'}>
                      {t.description || '説明未設定'}
                    </span>
                  )}
                </div>
                <span className="spacer" style={{ flex: 1 }} />
                <button className="icon-btn" onClick={() => deleteTable(t.id)} title="削除">🗑</button>
              </div>
              <div className="panel-body">
                <table>
                  <thead><tr><th>列名</th><th>型</th><th>説明</th><th>サンプル値</th><th /></tr></thead>
                  <tbody>
                    {(t.columns || []).map((c) => (
                      <tr key={c.id}>
                        <td><code>{c.name}</code></td>
                        <td><span className="tag blue">{c.type}</span></td>
                        <td style={{ fontSize: 11, color: 'var(--text-dim)', maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                          title={c.description || 'クリックして説明を編集'}>
                          {c.description || <span style={{ color: 'var(--border)' }}>—</span>}
                        </td>
                        <td style={{ fontSize: 11, color: 'var(--text-dim)' }}>{(JSON.parse(c.sample_values || '[]')).slice(0, 3).join(', ') || '—'}</td>
                        <td><button className="ghost" style={{ padding: '2px 6px', fontSize: 10 }} onClick={() => { setColEditForm({ name: c.name, type: c.type, description: c.description || '' }); setEditingColumn({ tableId: t.id, ...c }) }}>編集</button></td>
                      </tr>
                    ))}
                    {(!t.columns || t.columns.length === 0) && <tr><td colSpan={5} style={{ color: 'var(--text-dim)' }}>列未定義</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          ))}

          {showNew && (
            <div className="modal-backdrop" onClick={() => setShowNew(false)}>
              <div className="modal" onClick={(e) => e.stopPropagation()} style={{ width: 480 }}>
                <h3>カタログテーブル追加</h3>
                <div className="form-row"><label>テーブル名 *</label>
                  <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例: customers" /></div>
                <div className="form-row"><label>説明</label>
                  <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="顧客マスターテーブル" /></div>
                <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 6 }}>カラム:</div>
                {form.columns.map((col, i) => (
                  <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 4, alignItems: 'center' }}>
                    <input style={{ flex: 1 }} value={col.name} onChange={(e) => {
                      const cols = [...form.columns]; cols[i] = { ...cols[i], name: e.target.value }; setForm({ ...form, columns: cols })
                    }} placeholder="列名" />
                    <select value={col.type} onChange={(e) => {
                      const cols = [...form.columns]; cols[i] = { ...cols[i], type: e.target.value }; setForm({ ...form, columns: cols })
                    }} style={{ width: 80 }}>
                      <option value="string">string</option>
                      <option value="number">number</option>
                      <option value="date">date</option>
                    </select>
                    <input style={{ flex: 1 }} value={col.description || ''} onChange={(e) => {
                      const cols = [...form.columns]; cols[i] = { ...cols[i], description: e.target.value }; setForm({ ...form, columns: cols })
                    }} placeholder="説明（任意）" />
                    <button className="icon-btn" onClick={() => removeColumn(i)} style={{ color: 'var(--red)' }}>✕</button>
                  </div>
                ))}
                <button className="ghost" onClick={addColumn} style={{ fontSize: 11, marginTop: 4 }}>+ カラム追加</button>
                {err && <div className="form-error">{err}</div>}
                <div className="modal-actions">
                  <button className="ghost" onClick={() => setShowNew(false)}>キャンセル</button>
                  <button className="primary" onClick={createTable}>追加</button>
                </div>
              </div>
</div>
          )}
        </>
        )}

        // カラム編集モーダル
        {editingColumn && (
          <div className="modal-backdrop" onClick={() => setEditingColumn(null)}>
            <div className="modal" onClick={(e) => e.stopPropagation()} style={{ width: 420 }}>
              <h3>カラム編集: {editingColumn.name}</h3>
              <div className="form-row"><label>カラム名</label>
                <input value={colEditForm.name} onChange={(e) => setColEditForm({ ...colEditForm, name: e.target.value })} /></div>
              <div className="form-row"><label>型</label>
                <select value={colEditForm.type} onChange={(e) => setColEditForm({ ...colEditForm, type: e.target.value })}>
                  <option value="string">string</option>
                  <option value="number">number</option>
                  <option value="date">date</option>
                </select></div>
              <div className="form-row"><label>説明</label>
                <textarea rows={3} value={colEditForm.description} onChange={(e) => setColEditForm({ ...colEditForm, description: e.target.value })}
                  placeholder="このカラムの意味や内容を説明" style={{ width: '100%', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 4, padding: 6, fontFamily: 'inherit', fontSize: 12, resize: 'vertical' }} /></div>
              <div className="modal-actions">
                <button className="ghost" onClick={() => setEditingColumn(null)}>キャンセル</button>
                <button className="primary" onClick={saveColumnEdit}>保存</button>
              </div>
            </div>
          </div>
        )}

        {tab === 'mapping' && (
        <MappingPanel ontology={ontology} catalog={catalog} mappings={mappings} onUpdate={load} />
      )}
    </div>
  )
}

function MappingPanel({ ontology, catalog, mappings, onUpdate }) {
  const [showNew, setShowNew] = useState(false)
  const [form, setForm] = useState({ type_id: '', table_id: '', column_mapping: [] })

  const startNew = () => {
    setForm({ type_id: ontology.types[0]?.id || '', table_id: catalog[0]?.id || '', column_mapping: [] })
    setShowNew(true)
  }

  const table = catalog.find((t) => t.id === form.table_id)
  const typeProps = ontology.types.find((t) => t.id === form.type_id)?.properties || []

  useEffect(() => {
    if (!showNew) return
    const tbl = catalog.find((t) => t.id === form.table_id)
    const props = ontology.types.find((t) => t.id === form.type_id)?.properties || []
    if (!tbl || !props.length) return
    // Auto-suggest mappings by name similarity
    const autoMap = props.map((p) => {
      const match = (tbl.columns || []).find(
        (c) => c.name.toLowerCase() === p.key.toLowerCase() || c.name.toLowerCase() === p.label.toLowerCase()
      )
      return { propKey: p.key, propLabel: p.label, columnName: match?.name || '', cast: match?.type === 'number' ? 'number' : 'string' }
    })
    setForm({ ...form, column_mapping: autoMap })
  }, [form.table_id, form.type_id, showNew])

  const saveMapping = async () => {
    if (!form.type_id || !form.table_id) return
    try {
      await api.createMapping({
        type_id: form.type_id,
        table_id: Number(form.table_id),
        column_mapping: form.column_mapping.filter((m) => m.columnName).map((m) => ({ propKey: m.propKey, columnName: m.columnName, cast: m.cast || 'string' })),
      })
      setShowNew(false)
      onUpdate()
    } catch (e) { alert(e.message) }
  }

  const deleteMapping = async (id) => {
    if (!confirm('このマッピングを削除しますか？')) return
    await api.deleteMapping(id)
    onUpdate()
  }

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <div className="subtitle">オントロジーのEntityとデータカタログのテーブルとの対応付けを設定します。</div>
        <button className="primary" onClick={startNew} disabled={!ontology.types.length || !catalog.length}>+ マッピング追加</button>
      </div>

      {mappings.length === 0 && (
        <div className="panel"><div className="panel-body" style={{ textAlign: 'center', color: 'var(--text-dim)' }}>
          マッピングがありません。オントロジータイプとカタログテーブルを選択して対応付けてください。
        </div></div>
      )}

      {mappings.map((m) => {
        const t = catalog.find((t2) => t2.id === m.table_id)
        return (
          <div key={m.id} className="panel">
            <div className="panel-header">
              <span>{m.typeName || m.type_id}</span>
              <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>→</span>
              <span>{m.tableName || `#${m.table_id}`}</span>
              <span className="spacer" style={{ flex: 1 }} />
              <button className="icon-btn" onClick={() => deleteMapping(m.id)} title="削除">🗑</button>
            </div>
            <div className="panel-body">
              <table>
                <thead><tr><th>プロパティ</th><th>→</th><th>カラム</th><th>型変換</th></tr></thead>
                <tbody>
                  {(m.column_mapping || []).map((c, i) => (
                    <tr key={i}><td><code>{c.propKey}</code></td><td>→</td><td><code>{c.columnName}</code></td><td><span className="tag blue">{c.cast || 'string'}</span></td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      })}

      {showNew && (
        <div className="modal-backdrop" onClick={() => setShowNew(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ width: 520 }}>
            <h3>マッピング設定</h3>
            <div style={{ display: 'flex', gap: 10, marginBottom: 14 }}>
              <div className="form-row" style={{ flex: 1 }}>
                <label>オントロジータイプ</label>
                <select value={form.type_id} onChange={(e) => setForm({ ...form, type_id: e.target.value })}>
                  {ontology.types.map((t) => <option key={t.id} value={t.id}>{t.icon} {t.name} ({t.id})</option>)}
                </select>
              </div>
              <div className="form-row" style={{ flex: 1 }}>
                <label>カタログテーブル</label>
                <select value={form.table_id} onChange={(e) => setForm({ ...form, table_id: Number(e.target.value) })}>
                  {catalog.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </div>
            </div>

            {(table && typeProps.length > 0) && (
              <div style={{ fontSize: 12 }}>
                <div style={{ fontWeight: 600, marginBottom: 6 }}>カラム対応付け:</div>
                <table>
                  <thead><tr><th>プロパティ</th><th>カラム</th><th>型変換</th></tr></thead>
                  <tbody>
                    {form.column_mapping.map((m, i) => (
                      <tr key={i}>
                        <td><code>{m.propLabel || m.propKey}</code></td>
                        <td>
                          <select value={m.columnName} onChange={(e) => {
                            const cm = [...form.column_mapping]; cm[i] = { ...cm[i], columnName: e.target.value }; setForm({ ...form, column_mapping: cm })
                          }} style={{ width: 160 }}>
                            <option value="">— 未マッピング —</option>
                            {(table.columns || []).map((c) => <option key={c.id} value={c.name}>{c.name} ({c.type})</option>)}
                          </select>
                        </td>
                        <td>
                          <select value={m.cast} onChange={(e) => {
                            const cm = [...form.column_mapping]; cm[i] = { ...cm[i], cast: e.target.value }; setForm({ ...form, column_mapping: cm })
                          }} style={{ width: 90 }}>
                            <option value="string">string</option>
                            <option value="number">number</option>
                            <option value="trim">trim</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {(!table || !typeProps.length) && (
              <div style={{ color: 'var(--text-dim)', fontSize: 12, textAlign: 'center', padding: 12 }}>
                オントロジータイプまたはカタログテーブルにプロパティ/カラムがありません。
              </div>
            )}

            <div className="modal-actions">
              <button className="ghost" onClick={() => setShowNew(false)}>キャンセル</button>
              <button className="primary" onClick={saveMapping}>保存</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

// ---- SQLiteソースタブ: 物理テーブルの台帳 + テーブル選択×プロンプトでのAIオントロジー作成 ----
function SqliteCatalogPanel() {
  const [catalog, setCatalog] = useState(null)
  const [selSource, setSelSource] = useState(null)
  const [checked, setChecked] = useState([])
  const [sampleTable, setSampleTable] = useState(null)
  const [sample, setSample] = useState(null)
  const [showAdd, setShowAdd] = useState(false)
  const [addForm, setAddForm] = useState({ name: '', path: '' })
  const [addErr, setAddErr] = useState(null)
  const [prompt, setPrompt] = useState('')
  const [proposing, setProposing] = useState(false)
  const [proposal, setProposal] = useState(null)
  const [include, setInclude] = useState({})
  const [applying, setApplying] = useState(false)
  const [msg, setMsg] = useState(null)
  const [loadError, setLoadError] = useState(null)

  const reload = useCallback(() => api.getCatalog().then((c) => {
    setCatalog(c)
    setSelSource((cur) => cur ?? (c.length ? c[0].connectorId : null))
  }).catch((e) => setLoadError(e.message)), [])
  useEffect(() => { reload() }, [reload])

  if (loadError) return <div style={{ color: 'var(--red)' }}>APIに接続できません: {loadError}</div>
  if (!catalog) return <div style={{ color: 'var(--text-dim)' }}>読み込み中…</div>

  const source = catalog.find((s) => s.connectorId === selSource)

  const toggleTable = (name) => {
    setChecked((c) => (c.includes(name) ? c.filter((x) => x !== name) : [...c, name]))
    setProposal(null)
  }

  const openSample = async (name) => {
    setSampleTable(name); setSample(null)
    try { setSample(await api.getCatalogSample(selSource, name)) }
    catch (e) { setSample({ error: e.message }) }
  }

  const addSource = async () => {
    setAddErr(null)
    try {
      if (!addForm.name || !addForm.path) throw new Error('名称とDBファイルパスを入力してください')
      await api.createConnector({ name: addForm.name, kind: 'sqlite', config: { path: addForm.path, table: '' } })
      setShowAdd(false); setAddForm({ name: '', path: '' })
      reload()
    } catch (e) { setAddErr(e.message) }
  }

  const propose = async () => {
    if (!checked.length) { setMsg('✕ テーブルを1つ以上選択してください'); return }
    setProposing(true); setProposal(null); setMsg(null)
    try {
      const r = await api.proposeCatalogOntology(selSource, checked, prompt)
      setProposal(r)
      setInclude(Object.fromEntries(r.proposal.types.map((t) => [t.id, true])))
    } catch (e) { setMsg('✕ ' + e.message) }
    finally { setProposing(false) }
  }

  const apply = async () => {
    const types = proposal.proposal.types.filter((t) => include[t.id])
    if (!types.length) { setMsg('✕ 適用するタイプを選択してください'); return }
    const ids = new Set(types.map((t) => t.id))
    const links = proposal.proposal.links.filter((l) => ids.has(l.from) && ids.has(l.to))
    setApplying(true); setMsg(null)
    try {
      const r = await api.applyCatalogOntology(selSource, { types, links })
      setMsg(`✔ 適用完了: タイプ ${r.types.length} 件(取込 ${r.types.reduce((a, t) => a + t.imported, 0)} 行)/ リンク ${r.links} 件。オントロジー画面で確認できます`)
      setProposal(null); setChecked([])
    } catch (e) { setMsg('✕ ' + e.message) }
    finally { setApplying(false) }
  }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '250px 1fr 1fr', gap: 14 }}>
      {/* 左: ソース一覧 */}
      <div className="panel">
        <div className="panel-header">
          ソース(SQLite)
          <span style={{ flex: 1 }} />
          <button className="ghost" onClick={() => setShowAdd(true)}>+ 登録</button>
        </div>
        <div style={{ padding: 8 }}>
          {catalog.length === 0 && <div style={{ padding: 8, color: 'var(--text-dim)', fontSize: 12 }}>SQLite DBファイルを登録するとテーブルが台帳化されます。</div>}
          {catalog.map((s) => (
            <div key={s.connectorId} className={'objtype' + (selSource === s.connectorId ? ' active' : '')}
              onClick={() => { setSelSource(s.connectorId); setChecked([]); setSampleTable(null); setProposal(null) }}>
              <div style={{ flex: 1 }}>
                <div>🗄 {s.name}</div>
                <div className="meta" style={{ wordBreak: 'break-all' }}>{s.path}</div>
                <div className="meta">{s.error ? <span style={{ color: 'var(--red)' }}>接続エラー</span> : `${s.tables.length} テーブル`}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 中央: テーブル一覧+サンプル */}
      <div>
        <div className="panel">
          <div className="panel-header">テーブル {source && <span style={{ color: 'var(--text-dim)', fontWeight: 400 }}>({source.name})</span>}</div>
          <div className="panel-body" style={{ padding: 0, maxHeight: 320, overflow: 'auto' }}>
            {!source && <div style={{ padding: 14, color: 'var(--text-dim)' }}>ソースを選択してください</div>}
            {source?.error && <div style={{ padding: 14, color: 'var(--red)' }}>{source.error}</div>}
            {source && !source.error && (
              <table>
                <thead><tr><th style={{ width: 30 }} /><th>テーブル / 説明</th><th>行数</th><th>列</th><th>説明</th><th /></tr></thead>
                <tbody>
                  {source.tables.map((t) => (
                    <tr key={t.name}>
                      <td><input type="checkbox" checked={checked.includes(t.name)} onChange={() => toggleTable(t.name)} /></td>
                      <td>
                        <span style={{ fontFamily: 'var(--mono)' }}>{t.name}</span>
                        {t.description && (
                          <div style={{ fontSize: 10, color: 'var(--text-dim)', marginTop: 2, maxWidth: 260 }}>{t.description}</div>
                        )}
                      </td>
                      <td>{t.rowCount.toLocaleString()}</td>
                      <td style={{ fontSize: 11, color: 'var(--text-dim)', maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {t.columns.map((c) => c.name).join(', ')}
                      </td>
                      <td style={{ fontSize: 10, maxWidth: 200 }}>
                        {t.columns.map((c, ci) => (
                          <div key={ci} style={{ marginBottom: 1 }}>
                            <code style={{ fontSize: 10 }}>{c.name}</code>
                            {c.pk ? <span className="tag blue" style={{ fontSize: 8, marginLeft: 2 }}>PK</span> : ''}
                            {c.description ? <span style={{ color: 'var(--text-dim)', marginLeft: 4 }}>{c.description}</span> : ''}
                          </div>
                        ))}
                      </td>
                      <td><button className="ghost" style={{ padding: '2px 8px', fontSize: 11 }} onClick={() => openSample(t.name)}>サンプル</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {sampleTable && (
          <div className="panel">
            <div className="panel-header">サンプル: {sampleTable}
              <span style={{ flex: 1 }} />
              <button className="icon-btn" onClick={() => setSampleTable(null)}>✕</button>
            </div>
            <div className="panel-body" style={{ padding: 0, maxHeight: 220, overflow: 'auto' }}>
              {!sample && <div style={{ padding: 14, color: 'var(--text-dim)' }}>読み込み中…</div>}
              {sample?.error && <div style={{ padding: 14, color: 'var(--red)' }}>{sample.error}</div>}
              {Array.isArray(sample) && sample.length > 0 && (
                <table>
                  <thead><tr>{Object.keys(sample[0]).map((k) => <th key={k}>{k}</th>)}</tr></thead>
                  <tbody>
                    {sample.slice(0, 10).map((r, i) => (
                      <tr key={i}>{Object.keys(sample[0]).map((k) => <td key={k}>{fmtValue(k, r[k])}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 右: AIオントロジー作成 */}
      <div className="panel" style={{ alignSelf: 'start' }}>
        <div className="panel-header">🪄 AIでオントロジー作成</div>
        <div className="panel-body">
          <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 8 }}>
            選択中: {checked.length ? checked.map((t) => <span key={t} className="tag blue" style={{ marginRight: 4 }}>{t}</span>) : 'テーブル未選択'}
          </div>
          <div className="form-row">
            <label>指示プロンプト(テーブルの解釈・命名・関係の意図)</label>
            <textarea rows={4} value={prompt} placeholder="例: 販売管理のオントロジーを作成して。t_uriage は「注文」、m_tokui は「顧客」として日本語名を付け、顧客→注文の関係を定義して"
              onChange={(e) => setPrompt(e.target.value)}
              style={{ width: '100%', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 6, padding: 10, color: 'var(--text)', fontFamily: 'inherit', fontSize: 13 }} />
          </div>
          <button className="primary" onClick={propose} disabled={proposing || !checked.length}>
            {proposing ? '提案を生成中…' : '▶ オントロジーを提案させる'}
          </button>
          {msg && <div style={{ marginTop: 8, fontSize: 12, color: msg.startsWith('✔') ? 'var(--green)' : 'var(--red)' }}>{msg}</div>}

          {proposal && (
            <div style={{ marginTop: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                <strong>提案内容の確認</strong>
                <span className={'tag ' + (proposal.mode === 'llm' ? 'violet' : 'orange')}>{proposal.mode === 'llm' ? 'AI提案' : 'モック提案'}</span>
              </div>
              {proposal.note && <div style={{ fontSize: 11, color: 'var(--orange)', marginBottom: 8 }}>{proposal.note}</div>}
              {proposal.proposal.types.map((t) => (
                <div key={t.id} style={{ border: '1px solid var(--border)', borderRadius: 6, padding: 10, marginBottom: 6, background: 'var(--bg-elevated)', opacity: include[t.id] ? 1 : 0.45 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input type="checkbox" checked={!!include[t.id]} onChange={() => setInclude({ ...include, [t.id]: !include[t.id] })} />
                    <span style={{ fontWeight: 600 }}>{t.icon} {t.name}</span>
                    <span style={{ fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--text-dim)' }}>{t.id}</span>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
                    元テーブル: {t.sourceTable || '—'} / プロパティ {t.properties.length} / マッピング {t.mapping.length} 列 / ID: {t.idSource}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
                    {t.properties.map((p) => `${p.label}(${p.key})`).join('、')}
                  </div>
                </div>
              ))}
              {proposal.proposal.links.length > 0 && (
                <div style={{ fontSize: 12, margin: '8px 0' }}>
                  リンク: {proposal.proposal.links.map((l, i) => (
                    <span key={i} className="tag blue" style={{ marginRight: 4 }}>{l.from} →({l.label}) {l.to}</span>
                  ))}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="primary" onClick={apply} disabled={applying}>
                  {applying ? '適用中…' : '✔ 承認して適用(タイプ作成+データ取込)'}
                </button>
                <button className="ghost" onClick={() => setProposal(null)}>破棄</button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ソース登録モーダル */}
      {showAdd && (
        <div className="modal-backdrop" onClick={() => setShowAdd(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>SQLiteソースを登録</h3>
            <div className="form-row"><label>名称 *</label>
              <input value={addForm.name} placeholder="基幹システムDB" onChange={(e) => setAddForm({ ...addForm, name: e.target.value })} /></div>
            <div className="form-row"><label>DBファイルパス(サーバーから見えるパス)*</label>
              <input value={addForm.path} placeholder="C:\data\erp.db" onChange={(e) => setAddForm({ ...addForm, path: e.target.value })} /></div>
            {addErr && <div className="form-error">{addErr}</div>}
            <div className="modal-actions">
              <button className="ghost" onClick={() => setShowAdd(false)}>キャンセル</button>
              <button className="primary" onClick={addSource}>登録</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}