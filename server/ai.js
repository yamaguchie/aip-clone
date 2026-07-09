// AIアシスタント: APIキーがあればLLM(Claude/Gemini) + ツール呼び出し、
// なければキーワードマッチのモックにフォールバック。
import { db, getOntology, getObjects, getAgent } from './db.js'
import { createProposal } from './governance.js'
import { createLLMMessages, buildToolResults, buildAssistantMsg, resolveProvider, TOOLS, runTool } from './llm.js'

const truncate = (v, n = 220) => {
  const t = typeof v === 'string' ? v : JSON.stringify(v)
  return t.length > n ? t.slice(0, n) + '…' : t
}

export { TOOLS, runTool }

// ---- エージェント権限(サーバー側で強制) ----
export function agentTools(agent) {
  if (!agent || !agent.allowed_tools?.length) return TOOLS
  return TOOLS.filter((t) => agent.allowed_tools.includes(t.name))
}

export function scopedRunTool(agent) {
  return (name, input, created) => {
    if (agent) {
      if (agent.allowed_tools.length && !agent.allowed_tools.includes(name))
        return { error: `権限エラー: このエージェントはツール ${name} を使用できません` }
      if (name === 'query_objects' && agent.allowed_types.length && !agent.allowed_types.includes(input?.typeId))
        return { error: `権限エラー: このエージェントが参照できるタイプは ${agent.allowed_types.join(', ')} のみです` }
      if (name === 'propose_action' && agent.allowed_action_ids.length && !agent.allowed_action_ids.includes(Number(input?.actionId)))
        return { error: `権限エラー: このエージェントが提案できるアクションは #${agent.allowed_action_ids.join(', #')} のみです` }
    }
    return runTool(name, input, created)
  }
}

const AGENT_GUARD =
  'あなた自身はデータを直接変更できません。変更が必要な場合は list_actions で確認し propose_action で提案してください。' +
  '提案は人間の承認後に実行されることを必ず伝えてください。'

export function logAgentRun({ trigger, rule_id = null, object_id = null, status, summary, steps, proposalIds = [], started, agent_id: agent_id2 = null }) {
  db.prepare('INSERT INTO agent_runs (trigger_type,rule_id,object_id,status,summary,steps,proposal_ids,started_at,finished_at,agent_id) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(trigger, rule_id, object_id, status, summary, JSON.stringify(steps), JSON.stringify(proposalIds), started, new Date().toISOString(), agent_id2 ?? null)
}

export async function chat(messages, onEvent = null, agentId = null, overrides = null) {
  const started = new Date().toISOString()
  const q = messages[messages.length - 1]?.text || ''
  const agent = agentId ? getAgent(agentId) : null
  if (agentId && !agent) throw new Error(`エージェント #${agentId} が見つかりません`)
  const useLLM = process.env.ANTHROPIC_API_KEY || process.env.GOOGLE_API_KEY
  try {
    const result = useLLM ? await chatLLM(messages, onEvent, agent, overrides) : await mockChat(messages, onEvent)
    logAgentRun({
      trigger: 'chat', status: 'completed', agent_id: agent?.id ?? null,
      summary: `${agent ? '[' + agent.name + '] ' : ''}Q: ${q.slice(0, 60)} → ${String(result.text).slice(0, 100)}`,
      steps: (result.steps || []).map((t) => ({ tool: t })),
      proposalIds: (result.proposals || []).map((p) => p.id),
      started,
    })
    return result
  } catch (e) {
    logAgentRun({ trigger: 'chat', status: 'failed', agent_id: agent?.id ?? null, summary: `Q: ${q.slice(0, 60)} → エラー: ${e.message}`, steps: [], started })
    throw e
  }
}

async function chatLLM(messages, onEvent = null, agent = null, overrides = null) {
  const steps = []
  const createdProposals = []
  const system = agent ? agent.system_prompt + '\n\n' + AGENT_GUARD :
    'あなたはサプライチェーン管理プラットフォームのAIアシスタントです。' +
    'オントロジーに対してツールでデータを取得し、日本語で簡潔に回答してください(タイプ一覧は get_ontology_schema で確認)。' +
    '数値は根拠となるデータに基づいて計算し、推測で答えないでください。金額は¥表記にしてください。' +
    'データの変更を依頼されたら、あなた自身は実行できません。list_actions で適切なアクションを確認し、' +
    'propose_action で提案を作成してください。提案は人間の承認後に実行されることを必ず伝えてください。' +
    '定義済みアクションで対応できない変更依頼は、その旨を説明して断ってください。'

  const prov = resolveProvider(overrides?.provider || agent?.provider || undefined)
  const tools = agentTools(agent)
  const exec = scopedRunTool(agent)
  let conv = messages.map((m) => ({ role: m.role === 'ai' ? 'assistant' : 'user', content: m.text }))
  // LLMの会話履歴は user ロールで始まる必要がある(Gemini/Claude共通)。先頭の挨拶等を除去
  while (conv.length && conv[0].role !== 'user') conv.shift()
  for (let i = 0; i < 6; i++) {
    const res = await createLLMMessages({ system, messages: conv, tools, provider: overrides?.provider || agent?.provider || undefined, model: overrides?.model || agent?.model || undefined })
    if (res.stop_reason !== 'tool_use') {
      const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n')
      return { text, steps, proposals: createdProposals }
    }
    conv.push(buildAssistantMsg(res.content, prov))
    const results = []
    for (const block of res.content) {
      if (block.type !== 'tool_use') continue
      steps.push(`ツール実行: ${block.name}(${JSON.stringify(block.input)})`)
      const objectType = block.name === 'propose_action'
        ? db.prepare('SELECT object_type FROM actions WHERE id=?').get(Number(block.input.actionId))?.object_type
        : undefined
      const t0 = Date.now()
      onEvent?.({ type: 'tool_start', tool: block.name, input: block.input, objectType })
      const out = exec(block.name, block.input, createdProposals)
      onEvent?.({ type: 'tool_end', tool: block.name, input: block.input, objectType, ms: Date.now() - t0, result: truncate(out) })
      results.push({ name: block.name, id: block.id, output: out })
    }
    conv.push(buildToolResults(results, prov))
  }
  return { text: 'ツール呼び出しの上限に達しました。質問を分割してください。', steps, proposals: createdProposals }
}

// ---- フォールバック(APIキー未設定時) ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function mockChat(messages, onEvent = null) {
  const q = messages[messages.length - 1]?.text || ''
  const yen = (n) => '¥' + n.toLocaleString('ja-JP')
  const note = '\n\n※ ANTHROPIC_API_KEY または GOOGLE_API_KEY が未設定のためモック応答です。server/.env にキーを設定すると本物のAIに接続されます。'
  const steps = []
  const emit = async (tool, input = {}, extra = {}) => {
    steps.push(`ツール実行: ${tool}(${JSON.stringify(input)})`)
    onEvent?.({ type: 'tool_start', tool, input, objectType: extra.objectType })
    await sleep(450)
    onEvent?.({ type: 'tool_end', tool, input, ...extra })
  }

  const m = q.match(/(PR-\d+).*?([0-9,]+)\s*個?\s*(補充|入荷)/)
  if (m) {
    try {
      await emit('list_actions', {}, { result: truncate(db.prepare('SELECT name FROM actions').all().map((a) => a.name)) })
      const action = db.prepare("SELECT id FROM actions WHERE name LIKE '%補充%'").get()
      if (action) {
        const p = createProposal({
          source: 'ai', action_id: action.id, object_id: m[1],
          params: { qty: Number(m[2].replace(/,/g, '')) }, reason: `モックAIによる提案: ${q}`,
        })
        await emit('propose_action', { actionId: action.id, objectId: m[1] }, { objectType: 'product', result: `提案 #${p.id} を承認キューに登録 (pending)` })
        return { text: `${m[1]} に ${m[2]} 個の補充を提案しました。下の承認ボタンから承認すると実行されます。${note}`, steps, proposals: [p] }
      }
    } catch (e) {
      return { text: `提案を作成できませんでした: ${e.message}${note}`, steps, proposals: [] }
    }
  }
  if (/遅延|遅れ/.test(q)) {
    const orders = getObjects('order')
    await emit('query_objects', { typeId: 'order' }, { result: `${orders.length} 件取得` })
    const d = orders.filter((o) => o.status === '遅延')
    await emit('query_objects', { typeId: 'shipment' }, { result: `${getObjects('shipment').length} 件取得` })
    await emit('query_objects', { typeId: 'customer' }, { result: `${getObjects('customer').length} 件取得` })
    return { text: `遅延中の注文は ${d.length} 件です: ${d.map((o) => o.id).join(', ') || 'なし'}${note}`, steps }
  }
  if (/在庫/.test(q)) {
    await emit('query_objects', { typeId: 'product' }, { result: `${getObjects('product').length} 件取得` })
    const rows = getObjects('product').map((p) => `・${p.name}: ${p.stock.toLocaleString()}個`).join('\n')
    return { text: `製品在庫:\n${rows}${note}`, steps }
  }
  if (/売上|受注|金額/.test(q)) {
    const os = getObjects('order')
    await emit('query_objects', { typeId: 'order' }, { result: `${os.length} 件取得` })
    const total = os.reduce((a, o) => a + o.amount, 0)
    await emit('query_objects', { typeId: 'customer' }, { result: `${getObjects('customer').length} 件取得` })
    return { text: `受注総額は ${yen(total)} です。${note}`, steps }
  }
  if (/工場|稼働/.test(q)) {
    await emit('query_objects', { typeId: 'plant' }, { result: `${getObjects('plant').length} 件取得` })
    const rows = getObjects('plant').map((p) => `・${p.name}: 稼働率 ${Math.round(p.utilization * 100)}% — ${p.status}`).join('\n')
    return { text: `工場の稼働状況:\n${rows}${note}`, steps }
  }
  return { text: `モックモードでは「遅延」「在庫」「売上」「工場」「◯◯を補充して」に対応しています。${note}`, steps }
}
