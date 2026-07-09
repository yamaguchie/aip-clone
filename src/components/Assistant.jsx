import { useState, useRef, useEffect } from 'react'
import { api } from '../api.js'
import OntologyLiveGraph from './OntologyLiveGraph.jsx'

const SUGGESTIONS = ['遅延している注文と対応案は?', '在庫が少ない製品は?', 'PR-400を1000個補充して', '工場の稼働状況は?']

export default function Assistant({ onActivity = () => {}, embedded = false }) {
  const [messages, setMessages] = useState([
    { role: 'ai', text: 'こんにちは。オントロジーに接続されたAIアシスタントです。注文・在庫・工場・顧客について質問してください。', steps: [] },
  ])
  const [input, setInput] = useState('')
  const [thinking, setThinking] = useState(false)
  const [decisions, setDecisions] = useState({}) // proposalId -> 結果テキスト
  const [activeTypes, setActiveTypes] = useState([]) // 参照中のEntityタイプ
  const [allActive, setAllActive] = useState(false)  // スキーマ全体参照中
  const [liveTool, setLiveTool] = useState(null)     // 実行中のツール名
  const [toolLog, setToolLog] = useState([])          // ツール実行ログ(入力と結果)
  const [agents, setAgents] = useState([])
  const [agentId, setAgentId] = useState('')
  const endRef = useRef(null)

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages, thinking])
  useEffect(() => { api.getAgents().then((a) => setAgents(a.filter((x) => x.enabled))).catch(() => {}) }, [])

  const decide = async (proposal, approve) => {
    try {
      const r = approve ? await api.approveProposal(proposal.id) : await api.rejectProposal(proposal.id)
      setDecisions((d) => ({
        ...d,
        [proposal.id]: r.status === 'approved' ? `✔ 承認し実行しました(${r.detail})`
          : r.status === 'rejected' ? '— 却下しました'
          : `✕ 実行失敗: ${r.detail}`,
      }))
    } catch (e) {
      setDecisions((d) => ({ ...d, [proposal.id]: '✕ ' + e.message }))
    }
    onActivity()
  }

  const send = async (text) => {
    const q = (text ?? input).trim()
    if (!q || thinking) return
    const next = [...messages, { role: 'user', text: q }]
    setMessages(next)
    setInput('')
    setThinking(true)
    setActiveTypes([]); setAllActive(false); setLiveTool(null); setToolLog([])
    const refsOf = (ev) => {
      if (ev.tool === 'query_objects' && ev.input?.typeId) return [ev.input.typeId]
      if (ev.tool === 'propose_action' && ev.objectType) return [ev.objectType]
      return []
    }
    try {
      const a = await api.chatStream(next.map(({ role, text }) => ({ role, text })), (ev) => {
        if (ev.type === 'tool_start') {
          setLiveTool(ev.tool)
          if (ev.tool === 'get_ontology_schema') setAllActive(true)
          const refs = refsOf(ev)
          if (refs.length) setActiveTypes((t) => [...new Set([...t, ...refs])])
          setToolLog((l) => [...l, { tool: ev.tool, input: ev.input, running: true }])
        }
        if (ev.type === 'tool_end') {
          setLiveTool(null)
          setToolLog((l) => {
            const c = [...l]
            for (let i = c.length - 1; i >= 0; i--) {
              if (c[i].running && c[i].tool === ev.tool) {
                c[i] = { ...c[i], running: false, result: ev.result, ms: ev.ms }
                break
              }
            }
            return c
          })
        }
      }, agentId ? Number(agentId) : null)
      setMessages((m) => [...m, { role: 'ai', text: a.text, steps: a.steps || [], proposals: a.proposals || [] }])
      onActivity()
    } catch (e) {
      setMessages((m) => [...m, { role: 'ai', text: 'エラー: ' + e.message, steps: [] }])
    } finally {
      setThinking(false)
      setLiveTool(null)
    }
  }

  return (
    <div style={{ height: '100%' }}>
      {!embedded && (
        <>
          <h1>AIアシスタント</h1>
          <div className="subtitle">Claude API + ツール呼び出しでオントロジーを検索します(キー未設定時はモック)</div>
        </>
      )}
      <div style={{ height: embedded ? '100%' : 'calc(100% - 60px)', display: 'grid', gridTemplateColumns: 'minmax(420px, 1fr) minmax(320px, 420px)', gap: 14 }}>
      <div className="chat-layout" style={{ height: '100%', minWidth: 0 }}>
        <div className="chat-messages">
          {messages.map((m, i) => (
            <div key={i} className={'msg ' + m.role}>
              <div className="avatar">{m.role === 'ai' ? '✦' : 'Y'}</div>
              <div className="bubble">
                {m.text}
                {m.steps?.length > 0 && (
                  <div className="steps">{m.steps.map((s, j) => <div key={j}>⚙ {s}</div>)}</div>
                )}
                {m.proposals?.map((p) => (
                  <div key={p.id} className="proposal-card">
                    <div style={{ fontWeight: 600 }}>⚡ 提案 #{p.id}: {p.actionName} — {p.object_id}</div>
                    {Object.keys(p.params).length > 0 && (
                      <div style={{ fontFamily: 'var(--mono)', fontSize: 11, margin: '4px 0' }}>
                        {Object.entries(p.params).map(([k, v]) => `${k}: ${v}`).join(' / ')}
                      </div>
                    )}
                    <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 8 }}>{p.reason}</div>
                    {decisions[p.id] ? (
                      <div style={{ fontSize: 12, color: decisions[p.id].startsWith('✔') ? 'var(--green)' : decisions[p.id].startsWith('—') ? 'var(--text-dim)' : 'var(--red)' }}>
                        {decisions[p.id]}
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button className="primary" style={{ padding: '5px 14px', fontSize: 12 }} onClick={() => decide(p, true)}>承認して実行</button>
                        <button className="ghost" onClick={() => decide(p, false)}>却下</button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
          {thinking && (
            <div className="msg ai">
              <div className="avatar">✦</div>
              <div className="bubble" style={{ color: 'var(--text-dim)' }}>オントロジーを検索中…</div>
            </div>
          )}
          <div ref={endRef} />
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
          <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>エージェント:</span>
          <select value={agentId} onChange={(e) => setAgentId(e.target.value)}
            style={{ background: 'var(--bg-panel)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 5, padding: '4px 8px', fontSize: 12 }}>
            <option value="">✦ 汎用アシスタント</option>
            {agents.map((a) => <option key={a.id} value={a.id}>🎭 {a.name}</option>)}
          </select>
          {agentId && (
            <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>
              {agents.find((a) => a.id === Number(agentId))?.description}
            </span>
          )}
        </div>
        <div className="suggestions">
          {SUGGESTIONS.map((s) => (
            <button key={s} className="suggestion" onClick={() => send(s)}>{s}</button>
          ))}
        </div>
        <div className="chat-input">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && send()}
            placeholder="データについて質問する…"
          />
          <button className="primary" onClick={() => send()} disabled={thinking}>送信</button>
        </div>
      </div>
      <div style={{ minWidth: 0, height: '100%' }}>
        <OntologyLiveGraph activeTypes={activeTypes} allActive={allActive} liveTool={liveTool} busy={thinking} toolLog={toolLog} />
      </div>
      </div>
    </div>
  )
}
