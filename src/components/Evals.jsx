import { useState, useEffect, useCallback } from 'react'
import { api } from '../api.js'

export default function Evals() {
  const [suites, setSuites] = useState(null)
  const [agents, setAgents] = useState([])
  const [logic, setLogic] = useState([])
  const [models, setModels] = useState(null)
  const [selected, setSelected] = useState(null)
  const [cases, setCases] = useState([])
  const [runs, setRuns] = useState([])
  const [newSuite, setNewSuite] = useState(null)
  const [newCase, setNewCase] = useState({ input: '', criteria: '' })
  const [runCfg, setRunCfg] = useState({ provider: '', model: '' })
  const [running, setRunning] = useState(false)
  const [msg, setMsg] = useState(null)
  const [loadError, setLoadError] = useState(null)

  const reload = useCallback(async () => {
    try {
      const [s, a, l, m] = await Promise.all([api.getEvalSuites(), api.getAgents(), api.getLogic(), api.getModels()])
      setSuites(s); setAgents(a); setLogic(l); setModels(m)
    } catch (e) { setLoadError(e.message) }
  }, [])
  useEffect(() => { reload() }, [reload])

  const select = async (s) => {
    setSelected(s); setMsg(null)
    const [c, r] = await Promise.all([api.getEvalCases(s.id), api.getEvalRuns(s.id)])
    setCases(c); setRuns(r)
  }

  if (loadError) return <div style={{ color: 'var(--red)' }}>APIに接続できません: {loadError}</div>
  if (!suites) return <div style={{ color: 'var(--text-dim)' }}>読み込み中…</div>

  const latest = runs[0]

  const run = async () => {
    setRunning(true); setMsg(null)
    try {
      const r = await api.runEvalSuite(selected.id, runCfg.provider || null, runCfg.model || null)
      setMsg(`✔ 完了: ${r.passed}/${r.total} 合格 (${r.provider} ${r.model})`)
      setRuns(await api.getEvalRuns(selected.id)); reload()
    } catch (e) { setMsg('✕ ' + e.message) }
    finally { setRunning(false) }
  }

  return (
    <div>
      <h1>Evals</h1>
      <div className="subtitle">エージェント/Logic関数の出力品質をテストケースで測定します(LLM-as-judge)</div>

      <div style={{ display: 'grid', gridTemplateColumns: '320px 1fr', gap: 14 }}>
        <div className="panel">
          <div className="panel-header">スイート
            <span style={{ flex: 1 }} />
            <button className="ghost" onClick={() => setNewSuite({ name: '', target_kind: 'agent', target_id: agents[0]?.id })}>+ 追加</button>
          </div>
          <div style={{ padding: 8 }}>
            {suites.map((s) => {
              const lastResults = s.lastRun ? JSON.parse(s.lastRun.results) : null
              return (
                <div key={s.id} className={'objtype' + (selected?.id === s.id ? ' active' : '')} onClick={() => select(s)}>
                  <div style={{ flex: 1 }}>
                    <div>✓ {s.name}</div>
                    <div className="meta">{s.target_kind === 'agent' ? '🎭' : 'ƒ'} {s.targetName || '?'} / {s.caseCount} ケース</div>
                    {lastResults && (
                      <div className="meta">直近: {lastResults.filter((r) => r.pass).length}/{lastResults.length} 合格</div>
                    )}
                  </div>
                  <button className="icon-btn" onClick={async (e) => {
                    e.stopPropagation()
                    if (!confirm(`「${s.name}」を削除しますか?`)) return
                    await api.deleteEvalSuite(s.id)
                    if (selected?.id === s.id) setSelected(null)
                    reload()
                  }}>✕</button>
                </div>
              )
            })}
          </div>
        </div>

        <div>
          {!selected && <div className="panel"><div className="panel-body" style={{ color: 'var(--text-dim)' }}>スイートを選択してください。評価の実行にはAPIキーが必要です。</div></div>}
          {selected && (
            <>
              <div className="panel">
                <div className="panel-header">テストケース
                  <span style={{ flex: 1 }} />
                  <select style={{ background: 'var(--bg-panel)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 5, padding: '4px 6px', marginRight: 6 }}
                    value={runCfg.provider} onChange={(e) => setRunCfg({ provider: e.target.value, model: '' })}>
                    <option value="">既定モデル</option>
                    {models?.providers.filter((p) => p.hasKey).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select>
                  {runCfg.provider && (
                    <select style={{ background: 'var(--bg-panel)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 5, padding: '4px 6px', marginRight: 6 }}
                      value={runCfg.model} onChange={(e) => setRunCfg({ ...runCfg, model: e.target.value })}>
                      <option value="">(既定)</option>
                      {(models?.providers.find((p) => p.id === runCfg.provider)?.models || []).map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                  )}
                  <button className="primary" style={{ padding: '5px 12px', fontSize: 12 }} onClick={run} disabled={running || !cases.length}>
                    {running ? '評価中…' : '▶ 評価実行'}
                  </button>
                </div>
                <div className="panel-body" style={{ padding: 0 }}>
                  <table>
                    <thead><tr><th>入力</th><th>合格基準</th><th /></tr></thead>
                    <tbody>
                      {cases.map((c) => (
                        <tr key={c.id}>
                          <td>{c.input}</td>
                          <td style={{ color: 'var(--text-dim)' }}>{c.criteria}</td>
                          <td style={{ textAlign: 'right' }}>
                            <button className="icon-btn" onClick={async () => { await api.deleteEvalCase(c.id); select(selected) }}>✕</button>
                          </td>
                        </tr>
                      ))}
                      <tr>
                        <td><input style={{ width: '100%', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 5, padding: '6px 8px', color: 'var(--text)' }}
                          placeholder="入力(質問文 / LogicはJSON)" value={newCase.input} onChange={(e) => setNewCase({ ...newCase, input: e.target.value })} /></td>
                        <td><input style={{ width: '100%', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 5, padding: '6px 8px', color: 'var(--text)' }}
                          placeholder="合格基準(自然言語)" value={newCase.criteria} onChange={(e) => setNewCase({ ...newCase, criteria: e.target.value })} /></td>
                        <td><button className="ghost" onClick={async () => {
                          if (!newCase.input || !newCase.criteria) return
                          await api.addEvalCase(selected.id, newCase)
                          setNewCase({ input: '', criteria: '' }); select(selected); reload()
                        }}>追加</button></td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {msg && <div style={{ margin: '0 0 10px', color: msg.startsWith('✔') ? 'var(--green)' : 'var(--red)' }}>{msg}</div>}

              <div className="panel">
                <div className="panel-header">実行結果({runs.length ? `${runs.length} 回分` : 'なし'})</div>
                <div className="panel-body" style={{ padding: 0, maxHeight: 340, overflow: 'auto' }}>
                  {!latest && <div style={{ padding: 14, color: 'var(--text-dim)' }}>まだ実行されていません。</div>}
                  {runs.map((r) => (
                    <div key={r.id}>
                      <div style={{ padding: '8px 14px', background: 'var(--bg-elevated)', fontSize: 12 }}>
                        Run #{r.id} — {new Date(r.finished_at).toLocaleString('ja-JP')} / {r.provider} {r.model || '(既定)'} /
                        <strong style={{ marginLeft: 6 }}>{r.results.filter((x) => x.pass).length}/{r.results.length} 合格</strong>
                      </div>
                      {r.id === latest.id && (
                        <table>
                          <thead><tr><th>入力</th><th>判定</th><th>スコア</th><th>judgeコメント</th></tr></thead>
                          <tbody>
                            {r.results.map((x, i) => (
                              <tr key={i} title={x.output}>
                                <td>{x.input}</td>
                                <td><span className={'tag ' + (x.pass ? 'green' : 'red')}>{x.pass ? '合格' : '不合格'}</span></td>
                                <td>{x.score}</td>
                                <td style={{ fontSize: 12, color: 'var(--text-dim)' }}>{x.comment}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {newSuite && (
        <div className="modal-backdrop" onClick={() => setNewSuite(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>評価スイートを追加</h3>
            <div className="form-row"><label>名前 *</label>
              <input value={newSuite.name} onChange={(e) => setNewSuite({ ...newSuite, name: e.target.value })} /></div>
            <div className="form-row"><label>評価対象</label>
              <select value={newSuite.target_kind} onChange={(e) => setNewSuite({ ...newSuite, target_kind: e.target.value, target_id: (e.target.value === 'agent' ? agents[0]?.id : logic[0]?.id) })}>
                <option value="agent">エージェント</option><option value="logic">Logic関数</option>
              </select></div>
            <div className="form-row"><label>対象を選択</label>
              <select value={newSuite.target_id ?? ''} onChange={(e) => setNewSuite({ ...newSuite, target_id: Number(e.target.value) })}>
                {(newSuite.target_kind === 'agent' ? agents : logic).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select></div>
            <div className="modal-actions">
              <button className="ghost" onClick={() => setNewSuite(null)}>キャンセル</button>
              <button className="primary" onClick={async () => {
                if (!newSuite.name || !newSuite.target_id) return
                await api.createEvalSuite(newSuite); setNewSuite(null); reload()
              }}>作成</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
