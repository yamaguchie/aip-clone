import { db, getOntology, getObjects, getSetting } from './db.js'
import { createProposal } from './governance.js'

const PROVIDER = (override) => override || getSetting('ai.provider') || process.env.AI_PROVIDER || 'anthropic'
export const resolveProvider = (o) => PROVIDER(o)

export const MODEL_CATALOG = {
  anthropic: { label: 'Anthropic (Claude)', keyEnv: 'ANTHROPIC_API_KEY', models: ['claude-sonnet-4-5', 'claude-opus-4-8', 'claude-haiku-4-5-20251001'] },
  gemini: { label: 'Google (Gemini)', keyEnv: 'GOOGLE_API_KEY', models: ['gemini-2.5-flash', 'gemini-2.5-pro'] },
}
export const hasKey = (provider) => !!process.env[MODEL_CATALOG[provider]?.keyEnv]

const MODEL = (provider, override) => {
  if (override) return override
  const settingProvider = getSetting('ai.provider') || process.env.AI_PROVIDER || 'anthropic'
  if (settingProvider === provider) {
    const m = getSetting('ai.model') || process.env.AI_MODEL
    if (m) return m
  }
  return MODEL_CATALOG[provider]?.models[0] || 'claude-sonnet-4-5'
}

export const TOOLS = [
  {
    name: 'get_ontology_schema',
    description: 'オントロジーのスキーマ(オブジェクトタイプ・プロパティ・リンクタイプ)を取得する',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'list_actions',
    description: '実行可能なアクション(検証付き書き込み操作)の一覧を取得する。actionId・対象タイプ・必要パラメータが分かる。',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'propose_action',
    description: 'アクションの実行を提案する。直接は実行されず、人間の承認キューに登録される。ユーザーがデータの変更(補充・キャンセル・再手配など)を依頼したときに使う。',
    input_schema: {
      type: 'object',
      properties: {
        actionId: { type: 'number', description: 'list_actions で得たアクションID' },
        objectId: { type: 'string', description: '対象オブジェクトID (例: PR-400)' },
        params: { type: 'object', description: 'アクションのパラメータ (例: {"qty": 1000})' },
        reason: { type: 'string', description: '提案理由(承認者に表示される)' },
      },
      required: ['actionId', 'objectId'],
    },
  },
  {
    name: 'query_objects',
    description: '指定したオブジェクトタイプの全インスタンスを取得する。件数が多い場合に備えfilterで絞り込める。',
    input_schema: {
      type: 'object',
      properties: {
        typeId: { type: 'string', description: 'オブジェクトタイプID (例: order, product)' },
        filterKey: { type: 'string', description: '絞り込むプロパティ名(任意)' },
        filterValue: { type: 'string', description: '一致させる値(任意)' },
      },
      required: ['typeId'],
    },
  },
]

export function runTool(name, input, created) {
  if (name === 'get_ontology_schema') return getOntology()
  if (name === 'list_actions') {
    return db.prepare('SELECT * FROM actions').all().map((a) => ({
      actionId: a.id, name: a.name, objectType: a.object_type,
      params: JSON.parse(a.params), validations: JSON.parse(a.validations),
    }))
  }
  if (name === 'propose_action') {
    const p = createProposal({
      source: 'ai', action_id: input.actionId, object_id: input.objectId,
      params: input.params || {}, reason: input.reason || 'AIアシスタントによる提案',
    })
    created.push(p)
    return { proposalId: p.id, status: 'pending', note: '承認キューに登録しました。人間の承認後に実行されます。' }
  }
  if (name === 'query_objects') {
    let rows = getObjects(input.typeId)
    if (input.filterKey && input.filterValue !== undefined) {
      rows = rows.filter((r) => String(r[input.filterKey]) === String(input.filterValue))
    }
    return rows
  }
  return { error: 'unknown tool' }
}

function convertTools(tools = TOOLS, provider = PROVIDER()) {
  if (provider === 'gemini') {
    return tools.map((t) => ({
      functionDeclarations: [{
        name: t.name,
        description: t.description,
        parameters: { ...t.input_schema, type: 'object' },
      }],
    }))
  }
  return tools
}

function parseResponse(res, provider = PROVIDER()) {
  if (provider === 'gemini') {
    const cand = res.response?.candidates?.[0]
    if (!cand) return { content: [], stop_reason: 'end_turn' }
    const parts = cand.content?.parts || []
    const content = []
    for (const p of parts) {
      if (p.text) content.push({ type: 'text', text: p.text })
      if (p.functionCall) {
        content.push({ type: 'tool_use', id: p.functionCall.name, name: p.functionCall.name, input: p.functionCall.args })
      }
    }
    const finish = cand.finishReason?.toLowerCase?.() || 'end_turn'
    const stop_reason = finish === 'function_call' ? 'tool_use' : finish === 'stop' ? 'end_turn' : finish
    return { content, stop_reason }
  }
  return res
}

function buildToolResults(results, provider = PROVIDER()) {
  if (provider === 'gemini') {
    return {
      role: 'user',
      parts: results.map((r) => ({
        functionResponse: { name: r.name, response: { output: r.output } },
      })),
    }
  }
  return { role: 'user', content: results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: JSON.stringify(r.output) })) }
}

function buildAssistantMsg(content, provider = PROVIDER()) {
  if (provider === 'gemini') {
    const parts = content.map((c) =>
      c.type === 'tool_use' ? { functionCall: { name: c.name, args: c.input } } : { text: c.text }
    )
    return { role: 'model', parts }
  }
  return { role: 'assistant', content }
}

function convertMessages(messages, provider = PROVIDER()) {
  if (provider === 'gemini') {
    return messages.map((m) => {
      if (typeof m.content === 'string') {
        return { role: m.role === 'assistant' ? 'model' : m.role, parts: [{ text: m.content }] }
      }
      if (Array.isArray(m.content)) {
        const parts = m.content.map((c) => {
          if (c.type === 'tool_use') return { functionCall: { name: c.name, args: c.input } }
          if (c.type === 'tool_result') return { functionResponse: { name: c.name, response: { output: JSON.parse(c.content) } } }
          return { text: c.text || '' }
        })
        return { role: m.role === 'assistant' ? 'model' : 'user', parts }
      }
      return { role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: '' }] }
    })
  }
  return messages
}

export async function createLLMMessages({ system, messages, tools, maxTokens = 1500, provider: pOverride, model: mOverride }) {
  const provider = PROVIDER(pOverride)
  const model = MODEL(provider, mOverride)
  const toolDefs = tools === undefined ? TOOLS : tools
  const useTools = Array.isArray(toolDefs) && toolDefs.length > 0

  if (provider === 'gemini') {
    const { GoogleGenerativeAI } = await import('@google/generative-ai')
    const genAI = new GoogleGenerativeAI(process.env.GOOGLE_API_KEY || '')
    const gModel = genAI.getGenerativeModel({
      model,
      systemInstruction: system,
      tools: useTools ? convertTools(toolDefs, provider) : undefined,
    })
    const geminiMessages = convertMessages(messages, provider)
    const chat = gModel.startChat({ history: geminiMessages.slice(0, -1) })
    const last = geminiMessages[geminiMessages.length - 1]
    const res = await chat.sendMessage(last.parts)
    return { ...parseResponse({ response: res }, provider), provider, model }
  }

  const { default: Anthropic } = await import('@anthropic-ai/sdk')
  const client = new Anthropic()
  const res = await client.messages.create({
    model,
    max_tokens: maxTokens,
    system,
    tools: useTools ? convertTools(toolDefs, provider) : undefined,
    messages,
  })
  return { content: res.content, stop_reason: res.stop_reason, provider, model }
}

export { convertTools, buildToolResults, buildAssistantMsg }