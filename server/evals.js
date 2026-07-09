// AIP Evals相当: エージェント/Logic関数の出力をテストケースで評価(LLM-as-judge)
import { db } from './db.js'
import { chat } from './ai.js'
import { createLLMMessages, hasKey, resolveProvider } from './llm.js'
import { runLogic } from './logic.js'

export function listSuites() {
  return db.prepare('SELECT * FROM eval_suites').all().map((s) => ({
    ...s,
    caseCount: db.prepare('SELECT COUNT(*) AS c FROM eval_cases WHERE suite_id=?').get(s.id).c,
    targetName: s.target_kind === 'agent'
      ? db.prepare('SELECT name FROM agents WHERE id=?').get(s.target_id)?.name
      : db.prepare('SELECT name FROM logic_functions WHERE id=?').get(s.target_id)?.name,
    lastRun: db.prepare('SELECT id, finished_at, results FROM eval_runs WHERE suite_id=? ORDER BY id DESC LIMIT 1').get(s.id) || null,
  }))
}

export async function runSuite(suiteId, provider = null, model = null) {
  const suite = db.prepare('SELECT * FROM eval_suites WHERE id=?').get(Number(suiteId))
  if (!suite) throw Object.assign(new Error('スイートが見つかりません'), { code: 404 })
  const prov = resolveProvider(provider || undefined)
  if (!hasKey(prov)) throw Object.assign(new Error(`プロバイダ ${prov} のAPIキーが未設定のため評価を実行できません`), { code: 400 })
  const cases = db.prepare('SELECT * FROM eval_cases WHERE suite_id=?').all(suite.id)
  if (!cases.length) throw Object.assign(new Error('テストケースがありません'), { code: 400 })

  const started = new Date().toISOString()
  const results = []
  for (const c of cases) {
    let output = ''
    let judge = { pass: false, score: 0, comment: '' }
    try {
      if (suite.target_kind === 'agent') {
        const r = await chat([{ role: 'user', text: c.input }], null, suite.target_id,
          provider ? { provider, model } : null)
        output = r.text
      } else {
        let inputs = {}
        try { inputs = JSON.parse(c.input) } catch { inputs = {} }
        const r = await runLogic(db.prepare('SELECT * FROM logic_functions WHERE id=?').get(suite.target_id), inputs)
        output = typeof r.output === 'string' ? r.output : JSON.stringify(r.output)
      }
      // LLM-as-judge 採点
      const j = await createLLMMessages({
        system: 'あなたはAI出力の評価者です。合格基準に照らして出力を採点し、JSONのみを返してください: {"pass": true/false, "score": 0〜100の整数, "comment": "簡潔な理由(日本語)"}',
        messages: [{ role: 'user', content: `# 入力\n${c.input}\n\n# AIの出力\n${output}\n\n# 合格基準\n${c.criteria}` }],
        tools: [], provider: provider || undefined, model: model || undefined,
      })
      const text = j.content.filter((b) => b.type === 'text').map((b) => b.text).join('')
      const m = text.match(/\{[\s\S]*\}/)
      if (m) judge = { pass: false, score: 0, comment: '', ...JSON.parse(m[0]) }
      else judge = { pass: false, score: 0, comment: '採点結果を解析できませんでした: ' + text.slice(0, 100) }
    } catch (e) {
      judge = { pass: false, score: 0, comment: '実行エラー: ' + e.message }
    }
    results.push({
      caseId: c.id, input: c.input, criteria: c.criteria,
      output: String(output).slice(0, 600),
      pass: !!judge.pass, score: Number(judge.score) || 0, comment: judge.comment || '',
    })
  }

  const r = db.prepare('INSERT INTO eval_runs (suite_id,provider,model,started_at,finished_at,results) VALUES (?,?,?,?,?,?)')
    .run(suite.id, prov, model || '', started, new Date().toISOString(), JSON.stringify(results))
  return {
    runId: Number(r.lastInsertRowid), provider: prov, model: model || '(既定)',
    passed: results.filter((x) => x.pass).length, total: results.length, results,
  }
}
