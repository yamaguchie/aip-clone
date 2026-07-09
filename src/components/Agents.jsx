import { useState, useEffect, useCallback } from 'react'
import { api } from '../api.js'

const TRIGGER = { alert: { label: 'アラート', cls: 'red' }, chat: { label: 'チャット', cls: 'blue' }, manual: { label: '手動', cls: 'violet' } }
const STATUS = { running: { label: '実行中', cls: 'blue' }, completed: { label: '完了', cls: 'green' }, failed: { label: '失敗', cls: 'red' } }

export default function Agents({ compact = false, refreshSignal = 0, onNavigate = null, focus = null }) {
  const [runs, setRuns] = useState(null)
  const [rules, setRules] = useState([])
  const [expanded, setExpanded] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [flashRunId, setFlashRunId] = useState(null)

  const reload = useCallback(async () => {
    try {
      const [r, rl] = await Promise.all([api.getAgentRuns(), api.getRules()])
      setRuns(r); setRules(rl)
    } catch (e) { setLoadError(e.message) }
  }, [])

  useEffect(() => { reload() }, [reload, refreshSignal])
  // 他画面からagentRunIdでフォーカス
  useEffect(() => {
    if (!focus?.agentRunId || !runs?.length) return
    setExpanded(focus.agentRunId)
    setFlashRunId(focus.agentRunId)
    const t = setTimeout(() => setFlashRunId(null), 3000)
    const el = document.getElementById('agentrun-' + focus.agentRunId)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    return () => clearTimeout(t)
  }, [focus, runs])
  // 実行中がある間はポーリング
  useEffect(() => {
    if (!runs?.some((r) => r.status === 'running')) return
    const t = setInterval(reload, 3000)
    return () => clearInterval(t)
  }, [runs, reload])

  if (loadError) return <div style={{ color: 'var(--red)' }}>APIに接続できません: {loadError}</div>
  if (!runs) return <div style={{ color: 'var(--text-dim)' }}>読み込み中…</div>

  const completed = runs.filter((r) => r.status === 'completed')
  const avgMs = completed.length
    ? Math.round(completed.reduce((a, r) => a + (new Date(r.finished_at) - new Date(r.started_at)), 0) / completed.length)
    : 0
  const proposals = runs.reduce((a, r) => a + r.proposal_ids.length, 0)
  const ruleName = (id) => rules.find((r) => r.id === id)?.name || (id ? `#${id}` : '—')

  return (
    <div>
      {!compact && (
        <>
          <h1>エージェント</h1>
          <div className="subtitle">Agentの全実行(自動調査・チャット)とツール呼び出し履歴を監視します</div>
        </>
      )}

      <div className="cards">
        <div className="card"><div className="label">総実行数</div><div className="value">{runs.length}</div></div>
        <div className="card">
          <div className="label">実行中</div>
          <div className="value" style={{ color: runs.some((r) => r.status === 'running') ? 'var(--accent)' : 'var(--text)' }}>
            {runs.filter((r) => r.status === 'running').length}
          </div>
        </div>
        <div className="card"><div className="label">作成された提案</div><div className="value">{proposals}</div></div>
        <div className="card"><div className="label">平均実行時間</div><div className="value">{avgMs >= 1000 ? (avgMs / 1000).toFixed(1) + 's' : avgMs + 'ms'}</div></div>
        <div className="card">
          <div className="label">失敗</div>
          <div className="value" style={{ color: runs.some((r) => r.status === 'failed') ? 'var(--red)' : 'var(--green)' }}>
            {runs.filter((r) => r.status === 'failed').length}
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-header">
          🤖 実行履歴(行をクリックで調査ステップを表示)
          <span style={{ flex: 1 }} />
          <button className="ghost" onClick={reload}>更新</button>
        </div>
        <div className="panel-body" style={{ padding: 0 }}>
          {runs.length === 0 && (
            <div style={{ padding: 14, color: 'var(--text-dim)' }}>
              まだ実行履歴がありません。ルールに「Agent調査」を設定してアラートを発生させるか、AIアシスタントと会話すると記録されます。
            </div>
          )}
          {runs.length > 0 && (
            <table>
              <thead><tr><th>ID</th>{!compact && <th>開始</th>}<th>トリガー</th>{!compact && <th>ルール</th>}<th>対象</th><th>状態</th>{!compact && <th>サマリー</th>}<th>提案</th></tr></thead>
              <tbody>
                {runs.map((r) => (
                  <>
                    <tr key={r.id} id={'agentrun-' + r.id} onClick={() => setExpanded(expanded === r.id ? null : r.id)} style={{ cursor: 'pointer' }} className={flashRunId === r.id ? 'row-flash' : ''}>
                      <td style={{ fontFamily: 'var(--mono)' }}>#{r.id}</td>
                      {!compact && <td style={{ whiteSpace: 'nowrap' }}>{new Date(r.started_at).toLocaleString('ja-JP')}</td>}
                      <td><span className={'tag ' + (TRIGGER[r.trigger_type]?.cls || 'blue')}>{TRIGGER[r.trigger_type]?.label || r.trigger_type}</span></td>
                      {!compact && <td>{ruleName(r.rule_id)}</td>}
                      <td style={{ fontFamily: 'var(--mono)' }}>{r.object_id || '—'}</td>
                      <td><span className={'tag ' + (STATUS[r.status]?.cls || 'blue')}>{STATUS[r.status]?.label || r.status}</span></td>
                      {!compact && <td style={{ fontSize: 12, color: 'var(--text-dim)', maxWidth: 340, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.summary}</td>}
                      <td>
                        {r.proposal_ids.length === 0 && '—'}
                        {r.proposal_ids.map((id) => (
                          <button key={id} className="ghost" style={{ padding: '2px 8px', fontSize: 12, marginRight: 4 }}
                            title="承認キューで開く"
                            onClick={(e) => { e.stopPropagation(); onNavigate?.('governance', { proposalId: id }) }}>
                            #{id}
                          </button>
                        ))}
                      </td>
                    </tr>
                    {expanded === r.id && (
                      <tr key={r.id + '-detail'}>
                        <td colSpan={compact ? 5 : 8} style={{ background: '#0d1316', padding: 14 }}>
                          <div style={{ whiteSpace: 'pre-wrap', marginBottom: 12, lineHeight: 1.6 }}>{r.summary}</div>
                          {r.steps.length === 0 && <div style={{ color: 'var(--text-dim)', fontSize: 12 }}>ツール呼び出しはありません</div>}
                          {r.steps.map((s, i) => (
                            <div key={i} style={{ fontFamily: 'var(--mono)', fontSize: 11, padding: '6px 0', borderBottom: '1px solid rgba(47,61,71,0.4)' }}>
                              <span style={{ color: 'var(--accent)' }}>⚙ {typeof s === 'string' ? s : s.tool}</span>
                              {s.input && <span style={{ color: 'var(--text-dim)' }}> {JSON.stringify(s.input)}</span>}
                              {s.ms !== undefined && <span style={{ color: 'var(--green)' }}> {s.ms}ms</span>}
                              {s.result && <div style={{ color: 'var(--text-dim)', marginTop: 2, wordBreak: 'break-all' }}>→ {s.result}</div>}
                            </div>
                          ))}
                        </td>
                      </tr>
                    )}
                  </>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  )
}
