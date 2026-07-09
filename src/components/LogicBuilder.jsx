import { useState, useEffect, useCallback } from 'react'
import { api } from '../api.js'

const KIND_LABEL = { input: '入力', tool: 'ツール', llm: 'LLM', condition: '分岐', output: '出力' }
const TOOL_NAMES = ['query_objects', 'get_ontology_schema', 'list_actions', 'propose_action']
const OPS = ['eq', 'ne', 'gt', 'lt', 'gte', 'lte']

const inputStyle = { width: '100%', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 5, padding: '6px 8px', color: 'var(--text)', fontFamily: 'var(--mono)', fontSize: 12 }

export default function LogicBuilder() {
  const [fns, setFns] = useState(null)
  const [fn, setFn] = useState(null)          // 編集中 {id?, name, description, steps}
  const [dirty, setDirty] = useState(false)
  const [runInputs, setRunInputs] = useState({})
  const [runResult, setRunResult] = useState(null)
  const [running, setRunning] = useState(false)
  const [msg, setMsg] = useState(null)
  const [loadError, setLoadError] = useState(null)

  const reload = useCallback(() => api.getLogic().then(setFns).catch((e) => setLoadError(e.message)), [])
  useEffect(() => { reload() }, [reload])

  if (loadError) return <div style={{ color: 'var(--red)' }}>APIに接続できません: {loadError}</div>
  if (!fns) return <div style={{ color: 'var(--text-dim)' }}>読み込み中…</div>

  const update = (i, patch) => {
    const steps = fn.steps.map((s, j) => (j === i ? { ...s, ...patch } : s))
    setFn({ ...fn, steps }); setDirty(true)
  }
  const move = (i, d) => {
    const steps = [...fn.steps]
    const j = i + d
    if (j < 0 || j >= steps.length) return
    ;[steps[i], steps[j]] = [steps[j], steps[i]]
    setFn({ ...fn, steps }); setDirty(true)
  }
  const addStep = (kind) => {
    const st = { input: { kind, name: 'x', type: 'string' },
      tool: { kind, tool: 'query_objects', args: { typeId: 'order' }, as: 'rows' },
      llm: { kind, prompt: '{{rows}} を要約してください', as: 'summary' },
      condition: { kind, var: 'rows.length', op: 'gt', value: '0', thenGoto: 0, elseGoto: 0 },
      output: { kind, var: '' } }[kind]
    setFn({ ...fn, steps: [...fn.steps, st] }); setDirty(true)
  }

  const save = async () => {
    setMsg(null)
    try {
      if (!fn.name) throw new Error('名前は必須です')
      if (fn.id) await api.updateLogic(fn.id, fn)
      else {
        const r = await api.createLogic(fn)
        setFn({ ...fn, id: r.id })
      }
      setDirty(false); setMsg('✔ 保存しました'); reload()
      setTimeout(() => setMsg(null), 2000)
    } catch (e) { setMsg('✕ ' + e.message) }
  }

  const run = async () => {
    if (!fn.id || dirty) { setMsg('✕ 実行前に保存してください'); return }
    setRunning(true); setRunResult(null); setMsg(null)
    try { setRunResult(await api.runLogic(fn.id, runInputs)) }
    catch (e) { setRunResult({ error: e.message }) }
    finally { setRunning(false) }
  }

  const inputSteps = fn?.steps.filter((s) => s.kind === 'input') || []

  return (
    <div>
      <h1>Logic</h1>
      <div className="subtitle">LLM処理をステップの列として定義・保存・実行します(AIP Logic相当)</div>

      <div style={{ display: 'grid', gridTemplateColumns: '260px 1fr 320px', gap: 14 }}>
        {/* 一覧 */}
        <div className="panel">
          <div className="panel-header">Logic関数
            <span style={{ flex: 1 }} />
            <button className="ghost" onClick={() => { setFn({ name: '新しい関数', description: '', steps: [] }); setDirty(true); setRunResult(null) }}>+ 追加</button>
          </div>
          <div style={{ padding: 8 }}>
            {fns.map((f) => (
              <div key={f.id} className={'objtype' + (fn?.id === f.id ? ' active' : '')}
                onClick={() => { setFn(structuredClone(f)); setDirty(false); setRunResult(null); setRunInputs({}) }}>
                <div style={{ flex: 1 }}>
                  <div>ƒ {f.name}</div>
                  <div className="meta">{f.steps.length} ステップ</div>
                </div>
                <button className="icon-btn" onClick={async (e) => {
                  e.stopPropagation()
                  if (!confirm(`「${f.name}」を削除しますか?`)) return
                  await api.deleteLogic(f.id)
                  if (fn?.id === f.id) setFn(null)
                  reload()
                }}>✕</button>
              </div>
            ))}
          </div>
        </div>

        {/* ステップエディタ */}
        <div className="panel" style={{ maxHeight: 'calc(100vh - 180px)', overflow: 'auto' }}>
          <div className="panel-header">
            ステップ定義
            <span style={{ flex: 1 }} />
            {fn && (
              <>
                <select style={{ background: 'var(--bg-panel)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 5, padding: '4px 6px', marginRight: 8 }}
                  value="" onChange={(e) => addStep(e.target.value)}>
                  <option value="" disabled>+ ステップ追加…</option>
                  {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <button className="primary" style={{ padding: '5px 12px', fontSize: 12 }} onClick={save}>{dirty ? '● 保存' : '保存済み'}</button>
              </>
            )}
          </div>
          <div className="panel-body">
            {!fn && <div style={{ color: 'var(--text-dim)' }}>左の一覧から選択するか「+ 追加」で新規作成してください。</div>}
            {fn && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10 }}>
                  <div className="form-row"><label>名前 *</label>
                    <input value={fn.name} onChange={(e) => { setFn({ ...fn, name: e.target.value }); setDirty(true) }} /></div>
                  <div className="form-row"><label>説明</label>
                    <input value={fn.description} onChange={(e) => { setFn({ ...fn, description: e.target.value }); setDirty(true) }} /></div>
                </div>
                {fn.steps.map((s, i) => (
                  <div key={i} style={{ border: '1px solid var(--border)', borderRadius: 6, padding: 10, marginBottom: 8, background: 'var(--bg-elevated)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                      <span className="tag blue">#{i}</span>
                      <strong>{KIND_LABEL[s.kind]}</strong>
                      <span style={{ flex: 1 }} />
                      <button className="icon-btn" onClick={() => move(i, -1)}>↑</button>
                      <button className="icon-btn" onClick={() => move(i, 1)}>↓</button>
                      <button className="icon-btn" onClick={() => { setFn({ ...fn, steps: fn.steps.filter((_, j) => j !== i) }); setDirty(true) }}>✕</button>
                    </div>
                    {s.kind === 'input' && (
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                        <input style={inputStyle} value={s.name} placeholder="変数名" onChange={(e) => update(i, { name: e.target.value })} />
                        <select style={inputStyle} value={s.type} onChange={(e) => update(i, { type: e.target.value })}>
                          <option value="string">文字列</option><option value="number">数値</option>
                        </select>
                      </div>
                    )}
                    {s.kind === 'tool' && (
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr 100px', gap: 8 }}>
                        <select style={inputStyle} value={s.tool} onChange={(e) => update(i, { tool: e.target.value })}>
                          {TOOL_NAMES.map((t) => <option key={t} value={t}>{t}</option>)}
                        </select>
                        <input style={inputStyle} value={JSON.stringify(s.args)} title="引数(JSON)。{{変数}} 展開可"
                          onChange={(e) => { try { update(i, { args: JSON.parse(e.target.value) }) } catch { /* 入力途中 */ } }} />
                        <input style={inputStyle} value={s.as || ''} placeholder="格納先" onChange={(e) => update(i, { as: e.target.value })} />
                      </div>
                    )}
                    {s.kind === 'llm' && (
                      <>
                        <textarea rows={3} style={{ ...inputStyle, fontFamily: 'inherit', width: '100%', marginBottom: 6 }}
                          value={s.prompt} placeholder="プロンプト。{{変数}} で参照" onChange={(e) => update(i, { prompt: e.target.value })} />
                        <input style={{ ...inputStyle, width: 160 }} value={s.as || ''} placeholder="格納先変数" onChange={(e) => update(i, { as: e.target.value })} />
                      </>
                    )}
                    {s.kind === 'condition' && (
                      <div style={{ display: 'grid', gridTemplateColumns: '2fr 80px 1fr 90px 90px', gap: 8 }}>
                        <input style={inputStyle} value={s.var} placeholder="変数 (例: rows.length)" onChange={(e) => update(i, { var: e.target.value })} />
                        <select style={inputStyle} value={s.op} onChange={(e) => update(i, { op: e.target.value })}>
                          {OPS.map((o) => <option key={o} value={o}>{o}</option>)}
                        </select>
                        <input style={inputStyle} value={s.value} placeholder="値" onChange={(e) => update(i, { value: e.target.value })} />
                        <input style={inputStyle} type="number" value={s.thenGoto} title="真の場合のジャンプ先ステップ#" onChange={(e) => update(i, { thenGoto: Number(e.target.value) })} />
                        <input style={inputStyle} type="number" value={s.elseGoto} title="偽の場合のジャンプ先ステップ#" onChange={(e) => update(i, { elseGoto: Number(e.target.value) })} />
                      </div>
                    )}
                    {s.kind === 'output' && (
                      <input style={{ ...inputStyle, width: 200 }} value={s.var} placeholder="返す変数(空=全変数)" onChange={(e) => update(i, { var: e.target.value })} />
                    )}
                  </div>
                ))}
                {msg && <div style={{ color: msg.startsWith('✔') ? 'var(--green)' : 'var(--red)', fontSize: 12 }}>{msg}</div>}
              </>
            )}
          </div>
        </div>

        {/* テスト実行 */}
        <div className="panel" style={{ maxHeight: 'calc(100vh - 180px)', overflow: 'auto' }}>
          <div className="panel-header">テスト実行</div>
          <div className="panel-body">
            {!fn && <div style={{ color: 'var(--text-dim)' }}>関数を選択してください。</div>}
            {fn && (
              <>
                {inputSteps.map((s) => (
                  <div className="form-row" key={s.name}>
                    <label>{s.name}{s.type === 'number' ? ' (数値)' : ''}</label>
                    <input value={runInputs[s.name] ?? ''} onChange={(e) => setRunInputs({ ...runInputs, [s.name]: e.target.value })} />
                  </div>
                ))}
                <button className="primary" onClick={run} disabled={running}>{running ? '実行中…' : '▶ 実行'}</button>
                {runResult && (
                  <div style={{ marginTop: 12 }}>
                    {runResult.error && <div style={{ color: 'var(--red)', fontSize: 12, marginBottom: 8 }}>✕ {runResult.error}</div>}
                    {runResult.output !== undefined && (
                      <div style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 6, padding: 10, fontSize: 12, whiteSpace: 'pre-wrap', marginBottom: 8, maxHeight: 200, overflow: 'auto' }}>
                        {typeof runResult.output === 'string' ? runResult.output : JSON.stringify(runResult.output, null, 2)}
                      </div>
                    )}
                    <div style={{ fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--text-dim)' }}>
                      {(runResult.log || []).map((l, i) => (
                        <div key={i} style={{ padding: '3px 0', borderBottom: '1px solid rgba(47,61,71,0.4)' }}>
                          <span style={{ color: 'var(--accent)' }}>#{l.i} {l.kind}</span> {l.detail}
                          {l.rows !== undefined && <span style={{ color: 'var(--green)' }}> ({l.rows} rows)</span>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
