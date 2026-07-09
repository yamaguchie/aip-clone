import { useState, useEffect, useCallback } from 'react'
import { api } from '../api.js'

const TOOL_DEFS = [
  { name: 'get_ontology_schema', label: 'スキーマ取得' },
  { name: 'query_objects', label: 'オブジェクト検索' },
  { name: 'list_actions', label: 'アクション一覧' },
  { name: 'propose_action', label: 'アクション提案' },
]

const empty = { name: '', description: '', system_prompt: '', allowed_tools: [], allowed_types: [], allowed_action_ids: [], provider: '', model: '' }

export default function AgentStudio() {
  const [agents, setAgents] = useState(null)
  const [types, setTypes] = useState([])
  const [actions, setActions] = useState([])
  const [models, setModels] = useState(null)
  const [form, setForm] = useState(null) // 編集中 {id?, ...}
  const [msg, setMsg] = useState(null)
  const [loadError, setLoadError] = useState(null)

  const reload = useCallback(async () => {
    try {
      const [a, o, ac, m] = await Promise.all([api.getAgents(), api.getOntology(), api.getActions(), api.getModels()])
      setAgents(a); setTypes(o.types); setActions(ac); setModels(m)
    } catch (e) { setLoadError(e.message) }
  }, [])
  useEffect(() => { reload() }, [reload])

  if (loadError) return <div style={{ color: 'var(--red)' }}>APIに接続できません: {loadError}</div>
  if (!agents) return <div style={{ color: 'var(--text-dim)' }}>読み込み中…</div>

  const toggle = (key, value) => {
    const list = form[key].includes(value) ? form[key].filter((x) => x !== value) : [...form[key], value]
    setForm({ ...form, [key]: list })
  }

  const save = async () => {
    setMsg(null)
    try {
      if (!form.name || !form.system_prompt) throw new Error('名前とシステムプロンプトは必須です')
      if (form.id) await api.updateAgent(form.id, form)
      else await api.createAgent(form)
      setForm(null); reload()
    } catch (e) { setMsg('✕ ' + e.message) }
  }

  return (
    <div>
      <h1>Agent Studio</h1>
      <div className="subtitle">用途別エージェントの定義 — ツール/参照タイプ/提案可能アクションはサーバー側で強制されます</div>

      <div style={{ display: 'grid', gridTemplateColumns: '340px 1fr', gap: 14 }}>
        <div className="panel">
          <div className="panel-header">
            エージェント
            <span style={{ flex: 1 }} />
            <button className="ghost" onClick={() => setForm({ ...empty })}>+ 追加</button>
          </div>
          <div style={{ padding: 8 }}>
            {agents.map((a) => (
              <div key={a.id} className={'objtype' + (form?.id === a.id ? ' active' : '')}
                onClick={() => setForm({ ...a })}>
                <div style={{ flex: 1 }}>
                  <div>🎭 {a.name} {!a.enabled && <span className="tag red">無効</span>}</div>
                  <div className="meta">{a.description || '—'}</div>
                  <div className="meta" style={{ marginTop: 2 }}>
                    参照: {a.allowed_types.length ? a.allowed_types.join(', ') : '全タイプ'} /
                    提案: {a.allowed_action_ids.length ? a.allowed_action_ids.length + '件' : '全アクション'}
                  </div>
                </div>
                <button className="icon-btn" onClick={async (e) => {
                  e.stopPropagation()
                  if (!confirm(`「${a.name}」を削除しますか?`)) return
                  await api.deleteAgent(a.id)
                  if (form?.id === a.id) setForm(null)
                  reload()
                }}>✕</button>
              </div>
            ))}
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">{form ? (form.id ? `編集: ${form.name}` : '新規エージェント') : 'エージェント設定'}</div>
          <div className="panel-body">
            {!form && <div style={{ color: 'var(--text-dim)' }}>左の一覧から選択するか「+ 追加」で新規作成してください。作成したエージェントはAIアシスタント画面のセレクタから利用できます。</div>}
            {form && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div className="form-row"><label>名前 *</label>
                    <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
                  <div className="form-row"><label>説明</label>
                    <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
                </div>
                <div className="form-row"><label>システムプロンプト *(エージェントの役割・行動方針)</label>
                  <textarea rows={5} value={form.system_prompt}
                    style={{ width: '100%', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 5, padding: '8px 10px', color: 'var(--text)', fontFamily: 'inherit', fontSize: 13 }}
                    onChange={(e) => setForm({ ...form, system_prompt: e.target.value })} /></div>

                <div className="form-row"><label>使用可能ツール(未選択 = 全許可)</label>
                  <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                    {TOOL_DEFS.map((t) => (
                      <label key={t.name} style={{ display: 'flex', gap: 5, alignItems: 'center', fontSize: 12 }}>
                        <input type="checkbox" checked={form.allowed_tools.includes(t.name)} onChange={() => toggle('allowed_tools', t.name)} />
                        {t.label}
                      </label>
                    ))}
                  </div></div>

                <div className="form-row"><label>参照可能タイプ(未選択 = 全許可)</label>
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                    {types.map((t) => (
                      <label key={t.id} style={{ display: 'flex', gap: 5, alignItems: 'center', fontSize: 12 }}>
                        <input type="checkbox" checked={form.allowed_types.includes(t.id)} onChange={() => toggle('allowed_types', t.id)} />
                        {t.icon} {t.name}
                      </label>
                    ))}
                  </div></div>

                <div className="form-row"><label>提案可能アクション(未選択 = 全許可)</label>
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                    {actions.map((a) => (
                      <label key={a.id} style={{ display: 'flex', gap: 5, alignItems: 'center', fontSize: 12 }}>
                        <input type="checkbox" checked={form.allowed_action_ids.includes(a.id)} onChange={() => toggle('allowed_action_ids', a.id)} />
                        ⚡ {a.name}
                      </label>
                    ))}
                  </div></div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div className="form-row"><label>プロバイダ(空 = 既定設定)</label>
                    <select value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value, model: '' })}>
                      <option value="">既定</option>
                      {models?.providers.map((p) => <option key={p.id} value={p.id}>{p.label}{p.hasKey ? '' : '(キー未設定)'}</option>)}
                    </select></div>
                  <div className="form-row"><label>モデル(空 = 既定)</label>
                    <select value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })}>
                      <option value="">既定</option>
                      {(models?.providers.find((p) => p.id === form.provider)?.models || []).map((m) => <option key={m} value={m}>{m}</option>)}
                    </select></div>
                </div>

                {msg && <div className="form-error">{msg}</div>}
                <div className="modal-actions" style={{ justifyContent: 'flex-start' }}>
                  <button className="primary" onClick={save}>保存</button>
                  <button className="ghost" onClick={() => setForm(null)}>閉じる</button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
