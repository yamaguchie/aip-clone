import { useState, useEffect, useCallback, useRef } from 'react'
import { api } from '../api.js'

const OPS = ['eq', 'ne', 'gt', 'lt', 'gte', 'lte', 'contains']
const OP_LABEL = { eq: '=', ne: '≠', gt: '>', lt: '<', gte: '≥', lte: '≤', contains: '含む' }
const SEV = { critical: 'red', warning: 'orange', info: 'blue' }
const SEV_LABEL = { critical: '重大', warning: '警告', info: '情報' }

export default function Governance({ focus = null, onNavigate = null }) {
  const [rules, setRules] = useState(null)
  const [actions, setActions] = useState([])
  const [logs, setLogs] = useState([])
  const [types, setTypes] = useState([])
  const [alerts, setAlerts] = useState([])
  const [proposals, setProposals] = useState([])
  const [agentDefs, setAgentDefs] = useState([])
  const [flashId, setFlashId] = useState(null)
  const [flashRuleId, setFlashRuleId] = useState(null)

  const jumpToRule = (ruleId) => {
    const el = document.getElementById('rule-' + ruleId)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setFlashRuleId(ruleId)
    setTimeout(() => setFlashRuleId(null), 3000)
  }
  const [showRuleModal, setShowRuleModal] = useState(false)
  const [showActionModal, setShowActionModal] = useState(false)
  const [ruleForm, setRuleForm] = useState({ op: 'eq', severity: 'warning' })
  const [editingRuleId, setEditingRuleId] = useState(null)
  const [actionForm, setActionForm] = useState({ params: '[]', validations: '[]', effects: '[]' })
  const [err, setErr] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [demoStatus, setDemoStatus] = useState(null)
  const [demoLoading, setDemoLoading] = useState(false)
  const [autoRefresh, setAutoRefresh] = useState(false)
  const autoRef = useRef(null)

  const reload = useCallback(async () => {
    try {
      const [r, a, l, o, al, pr] = await Promise.all([
        api.getRules(), api.getActions(), api.getActionLogs(), api.getOntology(), api.getAlerts(), api.getProposals(),
      ])
      setRules(r); setActions(a); setLogs(l); setTypes(o.types); setAlerts(al); setProposals(pr)
      api.getAgents().then(setAgentDefs).catch(() => {})
    } catch (e) { setLoadError(e.message) }
  }, [])
  useEffect(() => { reload() }, [reload])
  // 他画面からの提案フォーカス: 該当行へスクロールしてハイライト
  useEffect(() => {
    if (!focus?.proposalId || !proposals.length) return
    const el = document.getElementById('proposal-' + focus.proposalId)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      setFlashId(focus.proposalId)
      const t = setTimeout(() => setFlashId(null), 3000)
      return () => clearTimeout(t)
    }
  }, [focus, proposals])

  // Load demo status
  useEffect(() => { api.getDemoStatus().then(setDemoStatus).catch(() => {}) }, [])

  // Auto-refresh polling
  useEffect(() => {
    if (!autoRefresh) { autoRef.current = null; return }
    let running = true
    const tick = async () => {
      try { await reload() } catch { /* ignore */ }
      if (running) autoRef.current = setTimeout(tick, 3000)
    }
    tick()
    return () => { running = false; if (autoRef.current) clearTimeout(autoRef.current) }
  }, [autoRefresh])

  if (loadError) return <div style={{ color: 'var(--red)' }}>APIに接続できません: {loadError}</div>
  if (!rules) return <div style={{ color: 'var(--text-dim)' }}>読み込み中…</div>

  const typeName = (id) => types.find((t) => t.id === id)?.name || id

  const saveRule = async () => {
    setErr(null)
    try {
      if (editingRuleId) await api.updateRule(editingRuleId, ruleForm)
      else await api.createRule(ruleForm)
      setShowRuleModal(false); setRuleForm({ op: 'eq', severity: 'warning' }); setEditingRuleId(null); reload()
    } catch (e) { setErr(e.message) }
  }

  const openEditRule = (r) => {
    setEditingRuleId(r.id)
    setRuleForm({ ...r, action_id: r.action_id || '' })
    setErr(null)
    setShowRuleModal(true)
  }

  const openRuleFromProposal = (p) => {
    const srcRule = rules.find((r) => r.id === p.rule_id)
    setEditingRuleId(null)
    setRuleForm({
      name: (srcRule?.name || p.actionName) + ' (提案由来)',
      object_type: p.object_type,
      key: srcRule?.key || '',
      op: srcRule?.op || 'eq',
      value: srcRule?.value || '',
      severity: srcRule?.severity || 'warning',
      message: p.reason,
      action_id: p.action_id || '',
      auto_propose: 1,
      action_params: JSON.stringify(p.params || {}),
      agent_investigate: 0,
    })
    setErr(null)
    setShowRuleModal(true)
  }

  const saveAction = async () => {
    setErr(null)
    try {
      const parse = (s, label) => {
        try { return JSON.parse(s || '[]') } catch { throw new Error(`${label} のJSONが不正です`) }
      }
      await api.createAction({
        name: actionForm.name,
        object_type: actionForm.object_type || types[0]?.id,
        params: parse(actionForm.params, 'パラメータ'),
        validations: parse(actionForm.validations, '検証'),
        effects: parse(actionForm.effects, '効果'),
      })
      setShowActionModal(false); setActionForm({ params: '[]', validations: '[]', effects: '[]' }); reload()
    } catch (e) { setErr(e.message) }
  }

  return (
    <div>
      <h1>業務ルール & アクション</h1>
      <div className="subtitle">条件ベースのアラートルールと、検証付き書き込み操作(アクション)を管理します</div>

      {demoStatus && (
        <div className="panel" style={{ marginBottom: 16, border: '1px solid var(--accent)', background: 'rgba(46,160,67,0.06)' }}>
          <div className="panel-body" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '10px 14px' }}>
            <span style={{ fontSize: 13, whiteSpace: 'nowrap' }}>🎬 デモ: {demoStatus.tick}/{demoStatus.total}</span>
            <div style={{ flex: 1, height: 6, background: 'var(--bg-elevated)', borderRadius: 3, minWidth: 80 }}>
              <div style={{ width: `${(demoStatus.tick / demoStatus.total) * 100}%`, height: '100%', background: 'var(--accent)', borderRadius: 3, transition: 'width 0.3s' }} />
            </div>
            <span style={{ fontSize: 11, color: 'var(--text-dim)', flex: 1 }}>
              {demoStatus.tick > 0 && demoStatus.ticks[demoStatus.tick - 1]
                ? `✓ ${demoStatus.ticks[demoStatus.tick - 1].label}: ${demoStatus.ticks[demoStatus.tick - 1].description}`
                : '「次のデータ」を押してシナリオを進行'}
            </span>
            <button className="primary" disabled={demoLoading || demoStatus.tick >= demoStatus.total}
              style={{ padding: '4px 14px', fontSize: 13, whiteSpace: 'nowrap' }}
              onClick={async () => {
                setDemoLoading(true)
                try {
                  await api.demoTick()
                  setAutoRefresh(true)
                  const s = await api.getDemoStatus()
                  setDemoStatus(s)
                  await reload()
                } catch (e) { setErr(e.message) }
                setDemoLoading(false)
              }}>{demoLoading ? '⏳' : '▶ 次のデータ'}</button>
            <button className="ghost" style={{ padding: '4px 10px', fontSize: 12, whiteSpace: 'nowrap' }}
              onClick={async () => {
                setAutoRefresh(false)
                await api.demoReset()
                const s = await api.getDemoStatus()
                setDemoStatus(s)
                await reload()
              }}>リセット</button>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap' }}>
              <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
              自動更新
            </label>
          </div>
        </div>
      )}

      <div className="cards">
        <div className="card">
          <div className="label">有効ルール</div>
          <div className="value">{rules.filter((r) => r.enabled).length} / {rules.length}</div>
        </div>
        <div className="card">
          <div className="label">現在のアラート</div>
          <div className="value" style={{ color: alerts.length ? 'var(--orange)' : 'var(--green)' }}>{alerts.length}</div>
        </div>
        <div className="card">
          <div className="label">定義済みアクション</div>
          <div className="value">{actions.length}</div>
        </div>
        <div className="card">
          <div className="label">承認待ち提案</div>
          <div className="value" style={{ color: proposals.filter((p) => p.status === 'pending').length ? 'var(--accent)' : 'var(--text)' }}>
            {proposals.filter((p) => p.status === 'pending').length}
          </div>
        </div>
        <div className="card">
          <div className="label">アクション実行履歴</div>
          <div className="value">{logs.length}</div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">🗳 承認キュー(人間の承認後に実行されます)</div>
        <div className="panel-body" style={{ padding: 0, maxHeight: 300, overflow: 'auto' }}>
          {proposals.length === 0 && <div style={{ padding: 14, color: 'var(--text-dim)' }}>提案はありません。ルールの自動提案またはAIアシスタントから作成されます。</div>}
          {proposals.length > 0 && (
            <table>
              <thead><tr><th>#</th><th>日時</th><th>提案元</th><th>アクション</th><th>対象</th><th>パラメータ</th><th>理由</th><th>状態</th><th /></tr></thead>
              <tbody>
                {proposals.map((p) => (
                  <tr key={p.id} id={'proposal-' + p.id} className={flashId === p.id ? 'row-flash' : ''}>
                    <td style={{ fontFamily: 'var(--mono)', whiteSpace: 'nowrap', color: 'var(--text-dim)' }}>
                      <button className="ghost" style={{ padding: '2px 8px', fontSize: 12 }}
                        title="対応するAgent実行を開く"
                        onClick={async (e) => {
                          e.stopPropagation()
                          const run = await api.getAgentRunByProposal(p.id)
                          if (run) onNavigate?.('agents', { agentRunId: run.id })
                        }}>#{p.id}</button>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{new Date(p.created_at).toLocaleString('ja-JP')}</td>
                    <td><span className={'tag ' + (p.source === 'ai' ? 'violet' : 'blue')}>{p.source === 'ai' ? 'Agent' : p.source === 'rule' ? 'ルール' : '手動'}</span></td>
                    <td>
                      {p.rule_id ? (
                        <button className="ghost" style={{ padding: '2px 8px', fontSize: 12 }}
                          title={rules.find((r) => r.id === p.rule_id)?.name || ''}
                          onClick={() => jumpToRule(p.rule_id)}>
                          #{p.rule_id}
                        </button>
                      ) : '—'}
                    </td>
                    <td>⚡ {p.actionName}</td>
                    <td style={{ fontFamily: 'var(--mono)' }}>{p.object_id}</td>
                    <td style={{ fontFamily: 'var(--mono)', fontSize: 11 }}>{Object.entries(p.params).map(([k, v]) => `${k}:${v}`).join(' ') || '—'}</td>
                    <td style={{ fontSize: 12, color: 'var(--text-dim)', maxWidth: 220 }}>{p.reason}</td>
                    <td>
                      {p.status === 'pending' && <span className="tag orange">承認待ち</span>}
                      {p.status === 'approved' && <span className="tag green" title={p.detail}>実行済</span>}
                      {p.status === 'rejected' && <span className="tag blue">却下</span>}
                      {p.status === 'failed' && <span className="tag red" title={p.detail}>失敗</span>}
                    </td>
                    <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                      <button className="ghost" style={{ padding: '4px 8px', fontSize: 11, marginRight: 4 }}
                        title="この提案をもとに業務ルールを作成"
                        onClick={() => openRuleFromProposal(p)}>ルール化</button>
                      {p.status === 'pending' && (
                        <>
                          <button className="primary" style={{ padding: '4px 10px', fontSize: 12, marginRight: 6 }}
                            onClick={async () => {
                              let params = null
                              const missing = p.actionParams.filter((d) => p.params[d.key] === undefined || p.params[d.key] === '')
                              if (missing.length) {
                                params = { ...p.params }
                                for (const d of missing) {
                                  const v = prompt(`パラメータ: ${d.label}`)
                                  if (v === null) return
                                  params[d.key] = d.kind === 'number' ? Number(v) : v
                                }
                              }
                              await api.approveProposal(p.id, params)
                              reload()
                            }}>承認</button>
                          <button className="ghost" onClick={async () => { await api.rejectProposal(p.id); reload() }}>却下</button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">
          📏 業務ルール
          <span style={{ flex: 1 }} />
          <button className="ghost" onClick={() => setShowRuleModal(true)}>+ ルール追加</button>
        </div>
        <div className="panel-body" style={{ padding: 0 }}>
          <table>
            <thead><tr><th>ID</th><th>有効</th><th>名前</th><th>対象</th><th>条件</th><th>重要度</th><th>該当</th><th>推奨アクション</th><th /></tr></thead>
            <tbody>
              {rules.map((r) => {
                const hits = alerts.filter((a) => a.ruleId === r.id).length
                return (
                  <tr key={r.id} id={'rule-' + r.id} className={flashRuleId === r.id ? 'row-flash' : ''}>
                    <td style={{ fontFamily: 'var(--mono)', fontWeight: 600 }}>#{r.id}</td>
                    <td>
                      <input type="checkbox" checked={!!r.enabled}
                        onChange={async () => { await api.updateRule(r.id, { enabled: r.enabled ? 0 : 1 }); reload() }} />
                    </td>
                    <td>{r.name}</td>
                    <td>{typeName(r.object_type)}</td>
                    <td style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>{r.key} {OP_LABEL[r.op] || r.op} {r.value}</td>
                    <td><span className={'tag ' + (SEV[r.severity] || 'blue')}>{SEV_LABEL[r.severity] || r.severity}</span></td>
                    <td>{r.enabled ? (hits ? <span style={{ color: 'var(--orange)' }}>{hits} 件</span> : '0 件') : '—'}</td>
                    <td>
                      {r.action_id ? (
                        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          ⚡ {actions.find((a) => a.id === r.action_id)?.name || `#${r.action_id}`}
                          {!!r.auto_propose && <span className="tag violet">自動提案</span>}
                          {!!r.agent_investigate && <span className="tag violet">Agent調査</span>}
                          {hits > 0 && (
                            <button className="ghost" onClick={async () => {
                              const act = actions.find((a) => a.id === r.action_id)
                              const params = {}
                              for (const pd of act?.params || []) {
                                const v = prompt(`一括実行パラメータ: ${pd.label}`)
                                if (v === null) return
                                params[pd.key] = pd.kind === 'number' ? Number(v) : v
                              }
                              const res = await api.remediateRule(r.id, params)
                              alert(`一括実行: ${res.succeeded}/${res.total} 件成功\n` + res.results.map((x) => `${x.objectId}: ${x.ok ? x.changes.join(', ') : x.error}`).join('\n'))
                              reload()
                            }}>一括実行</button>
                          )}
                        </span>
                      ) : '—'}
                    </td>
                    <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                      <button className="ghost" style={{ marginRight: 6 }} onClick={() => openEditRule(r)}>編集</button>
                      <button className="icon-btn" onClick={async () => {
                        if (!confirm(`ルール「${r.name}」を削除しますか?`)) return
                        await api.deleteRule(r.id); reload()
                      }}>✕</button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">
          ⚡ アクション定義
          <span style={{ flex: 1 }} />
          <button className="ghost" onClick={() => setShowActionModal(true)}>+ アクション追加</button>
        </div>
        <div className="panel-body" style={{ padding: 0 }}>
          <table>
            <thead><tr><th>名前</th><th>対象</th><th>パラメータ</th><th>検証</th><th>効果</th><th /></tr></thead>
            <tbody>
              {actions.map((a) => (
                <tr key={a.id}>
                  <td>{a.name}</td>
                  <td>{typeName(a.object_type)}</td>
                  <td>{a.params.map((p) => p.label).join(', ') || '—'}</td>
                  <td>{a.validations.length} 件</td>
                  <td style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>
                    {a.effects.map((e) => `${e.key} ${e.op === 'increment' ? '+=' : '='} ${e.param !== undefined ? '{' + e.param + '}' : e.value}`).join(', ')}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <button className="icon-btn" onClick={async () => {
                      if (!confirm(`アクション「${a.name}」を削除しますか?`)) return
                      await api.deleteAction(a.id); reload()
                    }}>✕</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">📜 アクション監査ログ(最新50件)</div>
        <div className="panel-body" style={{ padding: 0, maxHeight: 260, overflow: 'auto' }}>
          {logs.length === 0 && <div style={{ padding: 14, color: 'var(--text-dim)' }}>まだ実行履歴がありません。オントロジー画面のオブジェクト詳細からアクションを実行できます。</div>}
          {logs.length > 0 && (
            <table>
              <thead><tr><th>日時</th><th>アクション</th><th>対象</th><th>結果</th><th>詳細</th></tr></thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{new Date(l.executed_at).toLocaleString('ja-JP')}</td>
                    <td>{l.action_name}</td>
                    <td style={{ fontFamily: 'var(--mono)' }}>{l.object_id}</td>
                    <td><span className={'tag ' + (l.status === 'success' ? 'green' : 'red')}>{l.status === 'success' ? '成功' : '拒否'}</span></td>
                    <td style={{ fontSize: 12, color: 'var(--text-dim)' }}>{l.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* ルール追加モーダル */}
      {showRuleModal && (
        <div className="modal-backdrop" onClick={() => { setShowRuleModal(false); setEditingRuleId(null) }}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>{editingRuleId ? `ルールを編集: ${ruleForm.name}` : '業務ルールを追加'}</h3>
            <div className="form-row"><label>名前 *</label>
              <input value={ruleForm.name ?? ''} placeholder="高額注文の承認待ち" onChange={(e) => setRuleForm({ ...ruleForm, name: e.target.value })} /></div>
            <div className="form-row"><label>対象タイプ *</label>
              <select value={ruleForm.object_type ?? ''} onChange={(e) => setRuleForm({ ...ruleForm, object_type: e.target.value })}>
                <option value="">選択…</option>
                {types.map((t) => <option key={t.id} value={t.id}>{t.icon} {t.name}</option>)}
              </select></div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 1fr', gap: 8 }}>
              <div className="form-row"><label>プロパティ *</label>
                <input value={ruleForm.key ?? ''} placeholder="amount" onChange={(e) => setRuleForm({ ...ruleForm, key: e.target.value })} /></div>
              <div className="form-row"><label>演算子</label>
                <select value={ruleForm.op} onChange={(e) => setRuleForm({ ...ruleForm, op: e.target.value })}>
                  {OPS.map((o) => <option key={o} value={o}>{OP_LABEL[o]}</option>)}
                </select></div>
              <div className="form-row"><label>値 *</label>
                <input value={ruleForm.value ?? ''} placeholder="10000000" onChange={(e) => setRuleForm({ ...ruleForm, value: e.target.value })} /></div>
            </div>
            <div className="form-row"><label>重要度</label>
              <select value={ruleForm.severity} onChange={(e) => setRuleForm({ ...ruleForm, severity: e.target.value })}>
                <option value="critical">重大</option><option value="warning">警告</option><option value="info">情報</option>
              </select></div>
            <div className="form-row"><label>推奨アクション(同じ対象タイプのみ)</label>
              <select value={ruleForm.action_id ?? ''} onChange={(e) => setRuleForm({ ...ruleForm, action_id: e.target.value || null })}>
                <option value="">なし</option>
                {actions.filter((a) => !ruleForm.object_type || a.object_type === ruleForm.object_type).map((a) => (
                  <option key={a.id} value={a.id}>⚡ {a.name}</option>
                ))}
              </select></div>
            <div className="form-row"><label>メッセージ({'{プロパティ名}'} で埋め込み)</label>
              <input value={ruleForm.message ?? ''} placeholder="{id} は高額注文です(¥{amount})" onChange={(e) => setRuleForm({ ...ruleForm, message: e.target.value })} /></div>
            {ruleForm.action_id && (
              <>
                <div className="form-row" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input type="checkbox" id="autoprop" checked={!!ruleForm.auto_propose}
                    onChange={(e) => setRuleForm({ ...ruleForm, auto_propose: e.target.checked ? 1 : 0 })} />
                  <label htmlFor="autoprop" style={{ margin: 0 }}>検知時に自動で承認キューへ提案する(固定パラメータ)</label>
                </div>
                <div className="form-row" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input type="checkbox" id="agentinv" checked={!!ruleForm.agent_investigate}
                    onChange={(e) => setRuleForm({ ...ruleForm, agent_investigate: e.target.checked ? 1 : 0 })} />
                  <label htmlFor="agentinv" style={{ margin: 0 }}>検知時にAgentが自動調査して理由付きで提案する</label>
                </div>
                {!!ruleForm.agent_investigate && (
                  <div className="form-row"><label>調査を担当するエージェント(未指定 = 汎用)</label>
                    <select value={ruleForm.agent_id ?? ''} onChange={(e) => setRuleForm({ ...ruleForm, agent_id: e.target.value || null })}>
                      <option value="">汎用(制限なし)</option>
                      {agentDefs.map((a) => <option key={a.id} value={a.id}>🎭 {a.name}</option>)}
                    </select></div>
                )}
                {!!ruleForm.auto_propose && (
                  <div className="form-row"><label>提案時の固定パラメータ (JSON) 例: {'{"qty":1000}'}</label>
                    <input value={ruleForm.action_params ?? '{}'} style={{ fontFamily: 'var(--mono)' }}
                      onChange={(e) => setRuleForm({ ...ruleForm, action_params: e.target.value })} /></div>
                )}
              </>
            )}
            {err && <div className="form-error">{err}</div>}
            <div className="modal-actions">
              <button className="ghost" onClick={() => { setShowRuleModal(false); setEditingRuleId(null) }}>キャンセル</button>
              <button className="primary" onClick={saveRule}>保存</button>
            </div>
          </div>
        </div>
      )}

      {/* アクション追加モーダル */}
      {showActionModal && (
        <div className="modal-backdrop" onClick={() => setShowActionModal(false)}>
          <div className="modal" style={{ width: 520 }} onClick={(e) => e.stopPropagation()}>
            <h3>アクションを追加(上級者向け: JSON定義)</h3>
            <div className="form-row"><label>名前 *</label>
              <input value={actionForm.name ?? ''} placeholder="注文を承認" onChange={(e) => setActionForm({ ...actionForm, name: e.target.value })} /></div>
            <div className="form-row"><label>対象タイプ *</label>
              <select value={actionForm.object_type ?? types[0]?.id} onChange={(e) => setActionForm({ ...actionForm, object_type: e.target.value })}>
                {types.map((t) => <option key={t.id} value={t.id}>{t.icon} {t.name}</option>)}
              </select></div>
            <div className="form-row"><label>パラメータ 例: {'[{"key":"qty","label":"数量","kind":"number"}]'}</label>
              <input value={actionForm.params} onChange={(e) => setActionForm({ ...actionForm, params: e.target.value })} style={{ fontFamily: 'var(--mono)' }} /></div>
            <div className="form-row"><label>検証 例: {'[{"key":"status","op":"eq","value":"受付","message":"受付のみ承認可"}]'}</label>
              <input value={actionForm.validations} onChange={(e) => setActionForm({ ...actionForm, validations: e.target.value })} style={{ fontFamily: 'var(--mono)' }} /></div>
            <div className="form-row"><label>効果 例: {'[{"op":"set","key":"status","value":"処理中"}]'}</label>
              <input value={actionForm.effects} onChange={(e) => setActionForm({ ...actionForm, effects: e.target.value })} style={{ fontFamily: 'var(--mono)' }} /></div>
            {err && <div className="form-error">{err}</div>}
            <div className="modal-actions">
              <button className="ghost" onClick={() => setShowActionModal(false)}>キャンセル</button>
              <button className="primary" onClick={saveAction}>保存</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
