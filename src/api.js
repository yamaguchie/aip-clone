// ---- マルチプロジェクト (spec-04) ----
export const getProject = () => localStorage.getItem('aip.project') || ''
export const setProject = (id) => {
  localStorage.setItem('aip.project', id)
  location.reload() // 全画面をアクティブPJで再取得
}

async function req(method, url, body) {
  const headers = {}
  if (body) headers['Content-Type'] = 'application/json'
  const pid = getProject()
  if (pid) headers['X-Project'] = pid
  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error || `${res.status} ${res.statusText}`)
  return json
}

export const api = {
  getOntology: () => req('GET', '/api/ontology'),
  createType: (t) => req('POST', '/api/ontology/types', t),
  updateType: (id, t) => req('PUT', `/api/ontology/types/${id}`, t),
  deleteType: (id) => req('DELETE', `/api/ontology/types/${id}`),
  addProperty: (typeId, p) => req('POST', `/api/ontology/types/${typeId}/properties`, p),
  deleteProperty: (propId) => req('DELETE', `/api/ontology/properties/${propId}`),
  addLink: (l) => req('POST', '/api/ontology/links', l),
  deleteLink: (id) => req('DELETE', `/api/ontology/links/${id}`),
  getObjects: (typeId) => req('GET', `/api/objects/${typeId}`),
  createObject: (typeId, o) => req('POST', `/api/objects/${typeId}`, o),
  updateObject: (typeId, id, o) => req('PUT', `/api/objects/${typeId}/${id}`, o),
  deleteObject: (typeId, id) => req('DELETE', `/api/objects/${typeId}/${id}`),
  chat: (messages) => req('POST', '/api/chat', { messages }),
  chatStream: async (messages, onEvent, agentId = null) => {
    const headers = { 'Content-Type': 'application/json' }
    if (getProject()) headers['X-Project'] = getProject()
    const res = await fetch('/api/chat/stream', {
      method: 'POST', headers, body: JSON.stringify({ messages, agentId }),
    })
    if (!res.ok || !res.body) throw new Error(`${res.status} ${res.statusText}`)
    const reader = res.body.getReader()
    const dec = new TextDecoder()
    let buf = ''
    let final = null
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buf += dec.decode(value, { stream: true })
      let i
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2)
        if (!chunk.startsWith('data: ')) continue
        const ev = JSON.parse(chunk.slice(6))
        if (ev.type === 'done' || ev.type === 'error') final = ev
        onEvent?.(ev)
      }
    }
    if (!final) throw new Error('応答が途切れました')
    if (final.type === 'error') throw new Error(final.error)
    return final
  },
  getConnectors: () => req('GET', '/api/connectors'),
  createConnector: (c) => req('POST', '/api/connectors', c),
  deleteConnector: (id) => req('DELETE', `/api/connectors/${id}`),
  previewConnector: (id) => req('GET', `/api/connectors/${id}/data?limit=50`),
  importConnector: (id, body) => req('POST', `/api/connectors/${id}/import`, body),
  getPipelines: () => req('GET', '/api/pipelines'),
  createPipeline: (p) => req('POST', '/api/pipelines', p),
  savePipeline: (id, p) => req('PUT', `/api/pipelines/${id}`, p),
  deletePipeline: (id) => req('DELETE', `/api/pipelines/${id}`),
  runPipeline: (id) => req('POST', `/api/pipelines/${id}/run`),
  getRuns: (id) => req('GET', `/api/pipelines/${id}/runs`),
  getRules: () => req('GET', '/api/rules'),
  createRule: (r) => req('POST', '/api/rules', r),
  updateRule: (id, r) => req('PUT', `/api/rules/${id}`, r),
  deleteRule: (id) => req('DELETE', `/api/rules/${id}`),
  getAlerts: () => req('GET', '/api/alerts'),
  remediateRule: (id, params) => req('POST', `/api/rules/${id}/remediate`, { params }),
  getProposals: (status) => req('GET', '/api/proposals' + (status ? `?status=${status}` : '')),
  approveProposal: (id, params) => req('POST', `/api/proposals/${id}/approve`, { params }),
  rejectProposal: (id) => req('POST', `/api/proposals/${id}/reject`),
  getAgentRunByProposal: (id) => req('GET', `/api/proposals/${id}/agent-run`),
  getAgentRuns: () => req('GET', '/api/agent/runs'),
  investigate: (ruleId, objectId) => req('POST', '/api/agent/investigate', { ruleId, objectId }),
  getAgents: () => req('GET', '/api/agents'),
  createAgent: (a) => req('POST', '/api/agents', a),
  updateAgent: (id, a) => req('PUT', `/api/agents/${id}`, a),
  deleteAgent: (id) => req('DELETE', `/api/agents/${id}`),
  getLogic: () => req('GET', '/api/logic'),
  createLogic: (f) => req('POST', '/api/logic', f),
  updateLogic: (id, f) => req('PUT', `/api/logic/${id}`, f),
  deleteLogic: (id) => req('DELETE', `/api/logic/${id}`),
  runLogic: (id, inputs) => req('POST', `/api/logic/${id}/run`, { inputs }),
  getModels: () => req('GET', '/api/models'),
  saveModelSettings: (m) => req('PUT', '/api/models/settings', m),
  sandbox: (prompt, targets) => req('POST', '/api/models/sandbox', { prompt, targets }),
  getEvalSuites: () => req('GET', '/api/evals'),
  createEvalSuite: (e) => req('POST', '/api/evals', e),
  deleteEvalSuite: (id) => req('DELETE', `/api/evals/${id}`),
  getEvalCases: (id) => req('GET', `/api/evals/${id}/cases`),
  addEvalCase: (id, c) => req('POST', `/api/evals/${id}/cases`, c),
  deleteEvalCase: (caseId) => req('DELETE', `/api/evals/cases/${caseId}`),
  runEvalSuite: (id, provider, model) => req('POST', `/api/evals/${id}/run`, { provider, model }),
  getEvalRuns: (id) => req('GET', `/api/evals/${id}/runs`),
  getActions: (typeId) => req('GET', '/api/actions' + (typeId ? `?typeId=${typeId}` : '')),
  createAction: (a) => req('POST', '/api/actions', a),
  deleteAction: (id) => req('DELETE', `/api/actions/${id}`),
  executeAction: (id, objectId, params) => req('POST', `/api/actions/${id}/execute`, { objectId, params }),
getActionLogs: () => req('GET', '/api/action-logs'),
  getDemoStatus: () => req('GET', '/api/demo'),
  demoTick: () => req('POST', '/api/demo/tick'),
  demoReset: () => req('POST', '/api/demo/reset'),
  // spec-02: 自動化基盤
  getNotifications: (limit) => req('GET', `/api/notifications${limit ? `?limit=${limit}` : ''}`),
  getUnreadCount: () => req('GET', '/api/notifications/unread-count'),
  markRead: (id) => req('POST', `/api/notifications/${id}/read`),
  markAllRead: () => req('POST', '/api/notifications/read-all'),
  getAutomationSettings: () => req('GET', '/api/automation/settings'),
  setAutomationSettings: (s) => req('PUT', '/api/automation/settings', s),
  getAutomationStatus: () => req('GET', '/api/automation/status'),
  // 自然言語→オントロジー生成
  generateOntologyFromText: (text) => req('POST', '/api/ontology/generate-from-text', { text }),
  // データカタログ→オントロジー生成
  generateOntologyFromCatalog: (tableId, prompt) => req('POST', '/api/ontology/generate-from-catalog', { tableId, prompt }),
  // データカタログ
  getDataCatalog: () => req('GET', '/api/data-catalog'),
  createCatalogTable: (t) => req('POST', '/api/data-catalog', t),
  updateCatalogTable: (id, t) => req('PUT', `/api/data-catalog/${id}`, t),
  updateCatalogColumn: (tableId, colId, col) => req('PUT', `/api/data-catalog/${tableId}/columns/${colId}`, col),
  deleteCatalogTable: (id) => req('DELETE', `/api/data-catalog/${id}`),
  // オントロジーマッピング
  getOntologyMappings: () => req('GET', '/api/ontology/mappings'),
  createMapping: (m) => req('POST', '/api/ontology/mappings', m),
  updateMapping: (id, m) => req('PUT', `/api/ontology/mappings/${id}`, m),
  deleteMapping: (id) => req('DELETE', `/api/ontology/mappings/${id}`),
  getPages: () => req('GET', '/api/pages'),
  getPage: (id) => req('GET', `/api/pages/${id}`),
  createPage: (p) => req('POST', '/api/pages', p),
  updatePage: (id, p) => req('PUT', `/api/pages/${id}`, p),
  deletePage: (id) => req('DELETE', `/api/pages/${id}`),
  getObjectView: (typeId) => req('GET', `/api/object-views/${typeId}`),
  saveObjectView: (typeId, layout) => req('PUT', `/api/object-views/${typeId}`, { layout }),
  getProjects: () => req('GET', '/api/projects'),
  createProject: (p) => req('POST', '/api/projects', p),
  deleteProject: (id) => req('DELETE', `/api/projects/${id}`),
  getImportMappings: (connectorId) => req('GET', `/api/connectors/${connectorId}/mappings`),
  getCatalog: () => req('GET', '/api/catalog'),
  getCatalogSample: (connectorId, table, limit = 20) => req('GET', `/api/catalog/${connectorId}/tables/${encodeURIComponent(table)}/sample?limit=${limit}`),
  proposeCatalogOntology: (connectorId, tables, prompt) => req('POST', '/api/catalog/propose', { connectorId, tables, prompt }),
  applyCatalogOntology: (connectorId, proposal) => req('POST', '/api/catalog/apply', { connectorId, proposal }),
  proposeOntology: (samples) => req('POST', '/api/ontology/propose', { samples }),
  applyOntologyProposal: (types) => req('POST', '/api/ontology/propose/apply', { types }),
  cloneProject: (id, body) => req('POST', `/api/projects/${id}/clone`, body),
  exportProject: (id) => req('GET', `/api/projects/${id}/export`),
}

export const yen = (n) => '¥' + Number(n).toLocaleString('ja-JP')
export const fmtValue = (key, v) => {
  if (v === undefined || v === null || v === '') return '—'
  if (key === 'utilization') return Math.round(v * 100) + '%'
  if (/price|amount|revenue/i.test(key)) return yen(v)
  if (typeof v === 'number') return v.toLocaleString()
  return String(v)
}
