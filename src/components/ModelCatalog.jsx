import { useState, useEffect, useCallback } from 'react'
import { api } from '../api.js'

export default function ModelCatalog() {
  const [data, setData] = useState(null)
  const [sel, setSel] = useState({ provider: '', model: '' })
  const [prompt, setPrompt] = useState('遅延した注文への標準的な対応手順を3行で説明してください')
  const [targets, setTargets] = useState([])
  const [outputs, setOutputs] = useState(null)
  const [running, setRunning] = useState(false)
  const [msg, setMsg] = useState(null)
  const [loadError, setLoadError] = useState(null)

  const reload = useCallback(() => api.getModels().then((d) => {
    setData(d)
    setSel({ provider: d.current.provider, model: d.current.model })
  }).catch((e) => setLoadError(e.message)), [])
  useEffect(() => { reload() }, [reload])

  if (loadError) return <div style={{ color: 'var(--red)' }}>APIに接続できません: {loadError}</div>
  if (!data) return <div style={{ color: 'var(--text-dim)' }}>読み込み中…</div>

  const toggleTarget = (provider, model) => {
    const key = provider + ':' + model
    setTargets((t) => t.some((x) => x.provider + ':' + x.model === key)
      ? t.filter((x) => x.provider + ':' + x.model !== key)
      : [...t, { provider, model }])
  }

  const runSandbox = async () => {
    if (!prompt.trim() || !targets.length) { setMsg('✕ プロンプトとモデルを選択してください'); return }
    setRunning(true); setOutputs(null); setMsg(null)
    try { setOutputs((await api.sandbox(prompt, targets)).outputs) }
    catch (e) { setMsg('✕ ' + e.message) }
    finally { setRunning(false) }
  }

  return (
    <div>
      <h1>Model Catalog</h1>
      <div className="subtitle">利用可能なLLMの管理と、プロンプトのサンドボックス比較</div>

      <div className="cards">
        {data.providers.map((p) => (
          <div className="card" key={p.id}>
            <div className="label">{p.label}</div>
            <div className="value" style={{ fontSize: 16, color: p.hasKey ? 'var(--green)' : 'var(--red)' }}>
              {p.hasKey ? '✔ キー設定済み' : '✕ キー未設定'}
            </div>
            <div className="delta">{p.models.join(' / ')}</div>
          </div>
        ))}
      </div>

      <div className="panel">
        <div className="panel-header">既定モデル(エージェント/Logic/調査の共通既定。エージェント個別設定が優先)</div>
        <div className="panel-body" style={{ display: 'flex', gap: 10, alignItems: 'flex-end' }}>
          <div className="form-row" style={{ margin: 0, width: 220 }}>
            <label>プロバイダ</label>
            <select value={sel.provider} onChange={(e) => setSel({ provider: e.target.value, model: '' })}>
              {data.providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </div>
          <div className="form-row" style={{ margin: 0, width: 260 }}>
            <label>モデル</label>
            <select value={sel.model} onChange={(e) => setSel({ ...sel, model: e.target.value })}>
              <option value="">(プロバイダ既定)</option>
              {(data.providers.find((p) => p.id === sel.provider)?.models || []).map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <button className="primary" onClick={async () => {
            await api.saveModelSettings(sel); setMsg('✔ 既定モデルを保存しました'); setTimeout(() => setMsg(null), 2000)
          }}>保存</button>
          {msg && <span style={{ color: msg.startsWith('✔') ? 'var(--green)' : 'var(--red)', fontSize: 12 }}>{msg}</span>}
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">🧪 サンドボックス(最大4モデル同時比較)</div>
        <div className="panel-body">
          <textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)}
            style={{ width: '100%', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 6, padding: 10, color: 'var(--text)', fontFamily: 'inherit', fontSize: 13, marginBottom: 10 }} />
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginBottom: 10 }}>
            {data.providers.flatMap((p) => p.models.map((m) => (
              <label key={p.id + m} style={{ display: 'flex', gap: 5, alignItems: 'center', fontSize: 12, opacity: p.hasKey ? 1 : 0.4 }}>
                <input type="checkbox" disabled={!p.hasKey}
                  checked={targets.some((t) => t.provider === p.id && t.model === m)}
                  onChange={() => toggleTarget(p.id, m)} />
                {m}
              </label>
            )))}
          </div>
          <button className="primary" onClick={runSandbox} disabled={running}>{running ? '実行中…' : '▶ 比較実行'}</button>
          {outputs && (
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(${outputs.length}, 1fr)`, gap: 10, marginTop: 12 }}>
              {outputs.map((o, i) => (
                <div key={i} style={{ border: '1px solid var(--border)', borderRadius: 6, overflow: 'hidden' }}>
                  <div style={{ padding: '6px 10px', background: 'var(--bg-elevated)', fontSize: 12, fontWeight: 600 }}>
                    {o.model} {o.ms !== undefined && <span style={{ color: 'var(--text-dim)', fontWeight: 400 }}>({o.ms}ms)</span>}
                  </div>
                  <div style={{ padding: 10, fontSize: 12, whiteSpace: 'pre-wrap', maxHeight: 260, overflow: 'auto', color: o.error ? 'var(--red)' : 'var(--text)' }}>
                    {o.error ? '✕ ' + o.error : o.text}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
