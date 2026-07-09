// Logicビルダー実行エンジン: ステップ列(input/tool/llm/condition/output)を順に評価する
import { runTool, createLLMMessages } from './llm.js'
import { logAgentRun } from './ai.js'

const OPS = {
  eq: (a, b) => String(a) === String(b),
  ne: (a, b) => String(a) !== String(b),
  gt: (a, b) => Number(a) > Number(b),
  lt: (a, b) => Number(a) < Number(b),
  gte: (a, b) => Number(a) >= Number(b),
  lte: (a, b) => Number(a) <= Number(b),
}

const resolveVar = (vars, path) =>
  String(path).split('.').reduce((a, k) => (a == null ? a : a[k]), vars)

// "{{変数}}" をテンプレート展開(オブジェクトはJSON化)
const tpl = (str, vars) =>
  String(str).replace(/\{\{([\w.]+)\}\}/g, (_, k) => {
    const v = resolveVar(vars, k)
    return typeof v === 'string' ? v : JSON.stringify(v ?? null)
  })

export async function runLogic(fn, inputs = {}) {
  const steps = typeof fn.steps === 'string' ? JSON.parse(fn.steps) : fn.steps
  const vars = { ...inputs }
  const log = []
  const started = new Date().toISOString()
  let output
  let i = 0
  let guard = 0

  try {
    while (i < steps.length) {
      if (++guard > 50) throw new Error('ステップ実行回数の上限(50)を超えました。condition のループを確認してください')
      const st = steps[i]
      const t0 = Date.now()

      if (st.kind === 'input') {
        if (vars[st.name] === undefined || vars[st.name] === '')
          throw new Error(`入力「${st.name}」が指定されていません`)
        if (st.type === 'number') vars[st.name] = Number(vars[st.name])
        log.push({ i, kind: 'input', detail: `${st.name} = ${JSON.stringify(vars[st.name])}`, ms: 0 })
        i++
      } else if (st.kind === 'tool') {
        const args = JSON.parse(tpl(JSON.stringify(st.args || {}), vars))
        const created = []
        const out = runTool(st.tool, args, created)
        if (out?.error) throw new Error(`ツールエラー: ${out.error}`)
        vars[st.as || `step${i}`] = out
        log.push({ i, kind: 'tool', detail: `${st.tool}(${JSON.stringify(args)}) → ${st.as || 'step' + i}`,
                   rows: Array.isArray(out) ? out.length : undefined, ms: Date.now() - t0 })
        i++
      } else if (st.kind === 'llm') {
        const res = await createLLMMessages({
          system: 'あなたは業務データ処理を行う関数です。指示に従い、前置きや説明なしで結果のみを出力してください。',
          messages: [{ role: 'user', content: tpl(st.prompt || '', vars) }],
          tools: [],
        })
        const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n')
        vars[st.as || `step${i}`] = text
        log.push({ i, kind: 'llm', detail: `${(st.prompt || '').slice(0, 50)}… → ${st.as || 'step' + i}`, ms: Date.now() - t0 })
        i++
      } else if (st.kind === 'condition') {
        const val = resolveVar(vars, st.var)
        const ok = (OPS[st.op] || OPS.eq)(val, st.value)
        log.push({ i, kind: 'condition', detail: `${st.var}(=${JSON.stringify(val)}) ${st.op} ${st.value} → ${ok ? 'then:' + st.thenGoto : 'else:' + st.elseGoto}`, ms: 0 })
        i = Number(ok ? st.thenGoto : st.elseGoto)
        if (!Number.isInteger(i) || i < 0) throw new Error('condition のジャンプ先が不正です')
      } else if (st.kind === 'output') {
        output = st.var ? resolveVar(vars, st.var) : vars
        log.push({ i, kind: 'output', detail: st.var || '(全変数)', ms: 0 })
        break
      } else {
        throw new Error(`未対応のステップ種別: ${st.kind}`)
      }
    }
    logAgentRun({
      trigger: 'logic', status: 'completed', started,
      summary: `Logic「${fn.name}」→ ${String(typeof output === 'string' ? output : JSON.stringify(output)).slice(0, 120)}`,
      steps: log.map((l) => ({ tool: `${l.kind}: ${l.detail}` })),
    })
    return { output, log }
  } catch (e) {
    logAgentRun({
      trigger: 'logic', status: 'failed', started,
      summary: `Logic「${fn.name}」→ エラー: ${e.message}`,
      steps: log.map((l) => ({ tool: `${l.kind}: ${l.detail}` })),
    })
    throw Object.assign(e, { log })
  }
}
