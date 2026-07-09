// 自律調査エージェント: アラートを起点にオントロジーを調査し、理由付きの提案を作成する
import { db, getObjects, getOntology, getAgent } from './db.js'
import { TOOLS, runTool, agentTools, scopedRunTool } from './ai.js'
import { createLLMMessages, buildToolResults, buildAssistantMsg, resolveProvider } from './llm.js'

const trunc = (v, n = 300) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return s.length > n ? s.slice(0, n) + '…' : s
}

function insertRun(trigger, ruleId, objectId, agentId = null) {
  const r = db.prepare(
    'INSERT INTO agent_runs (trigger_type,rule_id,object_id,status,started_at,agent_id) VALUES (?,?,?,?,?,?)'
  ).run(trigger, ruleId, objectId, 'running', new Date().toISOString(), agentId)
  return Number(r.lastInsertRowid)
}

function finishRun(id, status, summary, steps, proposalIds) {
  db.prepare('UPDATE agent_runs SET status=?, summary=?, steps=?, proposal_ids=?, finished_at=? WHERE id=?')
    .run(status, summary, JSON.stringify(steps), JSON.stringify(proposalIds), new Date().toISOString(), id)
}

export function getAgentRunByProposal(proposalId) {
  return db.prepare('SELECT * FROM agent_runs ORDER BY id DESC LIMIT 50').all()
    .map((r) => ({ ...r, steps: JSON.parse(r.steps), proposal_ids: JSON.parse(r.proposal_ids) }))
    .find((r) => r.proposal_ids.includes(Number(proposalId))) || null
}

export function listAgentRuns() {
  return db.prepare('SELECT * FROM agent_runs ORDER BY id DESC LIMIT 50').all()
    .map((r) => ({ ...r, steps: JSON.parse(r.steps), proposal_ids: JSON.parse(r.proposal_ids) }))
}

// アラート一覧を受け取り、agent_investigate が有効なルールの調査を非同期で起動
export function dispatchInvestigations(alerts) {
  const rules = new Map(db.prepare('SELECT * FROM rules WHERE enabled=1 AND agent_investigate=1').all().map((r) => [r.id, r]))
  let dispatched = 0
  for (const a of alerts) {
    const rule = rules.get(a.ruleId)
    if (!rule) continue
    // 重複防止: 同じルール×対象で失敗以外の実行履歴、または承認待ち提案があればスキップ
    const ranBefore = db.prepare("SELECT id FROM agent_runs WHERE rule_id=? AND object_id=? AND status != 'failed'").get(rule.id, a.objectId)
    const pending = db.prepare("SELECT id FROM proposals WHERE status='pending' AND rule_id=? AND object_id=?").get(rule.id, a.objectId)
    if (ranBefore || pending) continue
    investigate({ trigger: 'alert', rule, objectId: a.objectId, alertMessage: a.message })
      .catch((e) => console.error('[agent] 調査失敗:', e.message))
    dispatched++
  }
  return dispatched
}

export async function investigate({ trigger, rule, objectId, alertMessage }) {
  const agentDef = rule?.agent_id ? getAgent(rule.agent_id) : null
  const runId = insertRun(trigger, rule?.id ?? null, objectId, agentDef?.id ?? null)
  const steps = []
  const createdProposals = []
  try {
    const result = (process.env.ANTHROPIC_API_KEY || process.env.GOOGLE_API_KEY)
      ? await investigateLLM({ rule, objectId, alertMessage, steps, createdProposals, agentDef })
      : investigateMock({ rule, objectId, alertMessage, steps, createdProposals })
    finishRun(runId, 'completed', result, steps, createdProposals.map((p) => p.id))
    return { runId, summary: result }
  } catch (e) {
    finishRun(runId, 'failed', e.message, steps, createdProposals.map((p) => p.id))
    throw e
  }
}

// ---- LLM モード ----
async function investigateLLM({ rule, objectId, alertMessage, steps, createdProposals, agentDef = null }) {
  const system = (agentDef ? agentDef.system_prompt + '\n\n' : '') +
    'あなたはサプライチェーン運用の自律調査エージェントです。業務ルールが検知したアラートについて、' +
    'ツールでオントロジーのリンクを辿って関連オブジェクト(部品・サプライヤー・設備・品質インシデントなども含む)を調査し、根本原因を分析してください。' +
    '定義済みアクションで是正できる場合は propose_action で提案してください(reason には調査で分かった根拠を書くこと)。' +
    'あなたは直接実行できず、提案は人間の承認後に実行されます。' +
    '最後に調査結果のサマリーを日本語で簡潔に(5文以内で)出力してください。'
  const conv = [{
    role: 'user',
    content: `アラート: ${alertMessage}\n検知ルール: ${rule?.name}(対象タイプ: ${rule?.object_type})\n対象オブジェクト: ${objectId}\n調査を開始してください。`,
  }]
  const prov = resolveProvider(agentDef?.provider || undefined)
  const tools = agentTools(agentDef)
  const exec = scopedRunTool(agentDef)
  for (let i = 0; i < 8; i++) {
    const res = await createLLMMessages({ system, messages: conv, tools, provider: agentDef?.provider || undefined, model: agentDef?.model || undefined })
    if (res.stop_reason !== 'tool_use') {
      return res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n')
    }
    conv.push(buildAssistantMsg(res.content, prov))
    const results = []
    for (const block of res.content) {
      if (block.type !== 'tool_use') continue
      const t0 = Date.now()
      const out = exec(block.name, block.input, createdProposals)
      steps.push({ tool: block.name, input: block.input, result: trunc(out), ms: Date.now() - t0 })
      results.push({ name: block.name, id: block.id, output: out })
    }
    conv.push(buildToolResults(results, prov))
  }
  return '調査ステップの上限に達しました。'
}

// ---- モックモード: リンクを機械的に辿る簡易調査(APIキー未設定時) ----
function investigateMock({ rule, objectId, alertMessage, steps, createdProposals }) {
  const trace = (tool, input) => {
    const t0 = Date.now()
    const out = runTool(tool, input, createdProposals)
    steps.push({ tool, input, result: trunc(out), ms: Date.now() - t0, mock: true })
    return out
  }
  const typeId = rule?.object_type
  const rows = trace('query_objects', { typeId })
  const target = rows.find((r) => r.id === objectId)
  const findings = [`対象 ${objectId} を確認: ${trunc(target, 120)}`]

  // リンク定義に基づき関連オブジェクトを辿る(1ホップ)
  const { links } = trace('get_ontology_schema', {})
  for (const l of links) {
    let related = []
    if (l.from_type === typeId) {
      related = trace('query_objects', { typeId: l.to_type }).filter((r) =>
        Object.values(target || {}).includes(r.id) || Object.values(r).includes(objectId))
    } else if (l.to_type === typeId) {
      related = trace('query_objects', { typeId: l.from_type }).filter((r) =>
        Object.values(r).includes(objectId) || Object.values(target || {}).includes(r.id))
    } else continue
    for (const r of related.slice(0, 3)) {
      findings.push(`関連 (${l.label}): ${r.id} ${r.name || ''} ${r.status ? `[${r.status}]` : ''}`)
    }
  }

  // 紐付けアクションがあれば理由付きで提案
  if (rule?.action_id && target) {
    let params = {}
    try { params = JSON.parse(rule.action_params || '{}') } catch { params = {} }
    const p = runTool('propose_action', {
      actionId: rule.action_id, objectId, params,
      reason: `Agent調査(モック): ${alertMessage} / ${findings.slice(1).join(' / ') || '関連オブジェクトなし'}`,
    }, createdProposals)
    steps.push({ tool: 'propose_action', input: { actionId: rule.action_id, objectId, params }, result: trunc(p), mock: true })
    findings.push(`是正提案 #${createdProposals[0]?.id} を承認キューに登録`)
  } else {
    findings.push('紐付けアクションがないため提案は作成せず(調査のみ)')
  }
  findings.push('※ APIキー未設定のためモック調査です。キーを設定するとLLMが自律調査します。')
  return findings.join('\n')
}
