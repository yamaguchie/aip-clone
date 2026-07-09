import { useState, useRef } from 'react'
import { api, setProject } from '../api.js'

function parseCSV(text) {
  const rows = []
  let row = [], cell = '', inQ = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQ) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') inQ = false
      else cell += ch
    } else if (ch === '"') inQ = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell); cell = ''
      if (row.some((c) => c !== '')) rows.push(row)
      row = []
    } else cell += ch
  }
  row.push(cell)
  if (row.some((c) => c !== '')) rows.push(row)
  if (rows.length < 2) return []
  const header = rows[0].map((h) => h.trim())
  return rows.slice(1).map((r) => {
    const o = {}
    header.forEach((h, i) => {
      const v = r[i] ?? ''
      const n = Number(v)
      o[h] = v !== '' && Number.isFinite(n) ? n : v
    })
    return o
  })
}

const STEPS = ['基本情報', 'オントロジー定義', 'データ投入', '仕上げ']

export default function SetupWizard({ onClose }) {
  const [step, setStep] = useState(0)
  const [form, setForm] = useState({ id: '', name: '', icon: '📁', template: 'blank' })
  const [err, setErr] = useState(null)
  const [ontologyFiles, setOntologyFiles] = useState([])
  const [proposal, setProposal] = useState(null)
  const [proposalLoading, setProposalLoading] = useState(false)
  const [nlText, setNlText] = useState('')
  const [nlProposal, setNlProposal] = useState(null)
  const [nlLoading, setNlLoading] = useState(false)
  const [connectors, setConnectors] = useState([])
  const [importResult, setImportResult] = useState(null)
  const fileInputRef = useRef(null)

  const slugify = (name) =>
    name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || ''

  const createProject = async () => {
    setErr(null)
    if (!form.id || !form.name) { setErr('プロジェクト名とIDは必須です'); return false }
    try {
      await api.createProject(form)
      return true
    } catch (e) { setErr(e.message); return false }
  }

  const handleCSVLoad = async (files) => {
    const loaded = []
    for (const f of files) {
      const text = await f.text()
      const rows = parseCSV(text)
      loaded.push({ name: f.name, rows, headers: rows.length ? Object.keys(rows[0]) : [] })
    }
    setOntologyFiles(loaded)
    if (loaded.some((l) => l.rows.length > 0)) {
      setProposalLoading(true)
      setErr(null)
      try {
        const res = await api.proposeOntology(loaded)
        setProposal(res)
        if (res.note) setErr(res.note)
      } catch (e) { setErr(`提案生成エラー: ${e.message}`) }
      setProposalLoading(false)
    }
  }

  const applyProposal = async () => {
    if (!proposal?.types?.length) return
    try {
      const r = await api.applyOntologyProposal(proposal.types)
      setImportResult(`✔ ${r.applied} タイプをオントロジーに適用しました`)
    } catch (e) { setImportResult(`✕ ${e.message}`) }
  }

  const next = async () => {
    setErr(null)
    if (step === 0) {
      const ok = await createProject()
      if (!ok) return
    }
    if (step + 1 < STEPS.length) setStep(step + 1)
    else setProject(form.id)
  }

  const skipToEnd = () => {
    createProject().then((ok) => {
      if (ok) setProject(form.id)
    })
  }

  const renderTypeCard = (t, i) => (
    <div key={i} style={{ marginBottom: 8, padding: 8, border: '1px solid var(--border)', borderRadius: 5 }}>
      <div>{t.icon || '📄'} <strong>{t.name}</strong> <code style={{ fontSize: 10 }}>({t.id})</code></div>
      <div style={{ fontSize: 10, color: 'var(--text-dim)', marginTop: 2 }}>
        プロパティ: {(t.properties || []).map((p) => p.label || p.key).join(', ') || '(なし)'}
      </div>
      {(t.links || []).length > 0 && (
        <div style={{ fontSize: 10, color: 'var(--violet)' }}>
          リンク: {t.links.filter((l) => l.toType).map((l) => `${l.label}→${l.toType}`).join(', ') || 'なし'}
        </div>
      )}
    </div>
  )

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ width: 560 }}>
        <h3>新規プロジェクトセットアップ {step + 1}/{STEPS.length}</h3>

        <div style={{ display: 'flex', gap: 4, marginBottom: 14 }}>
          {STEPS.map((s, i) => (
            <div key={i} style={{
              flex: 1, height: 4, borderRadius: 2,
              background: i <= step ? 'var(--accent)' : 'var(--border)',
              opacity: i === step ? 1 : 0.5,
            }} />
          ))}
        </div>

        {step === 0 && (
          <div>
            <div className="form-row"><label>プロジェクト名 *</label>
              <input value={form.name} placeholder="小売在庫管理" autoFocus
                onChange={(e) => setForm({ ...form, name: e.target.value, id: form.idTouched ? form.id : slugify(e.target.value) })} /></div>
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10 }}>
              <div className="form-row"><label>ID(英小文字とハイフン) *</label>
                <input value={form.id} placeholder="retail-inventory"
                  onChange={(e) => setForm({ ...form, id: e.target.value, idTouched: true })} /></div>
              <div className="form-row"><label>アイコン</label>
                <input value={form.icon} onChange={(e) => setForm({ ...form, icon: e.target.value })} /></div>
            </div>
            <div className="form-row"><label>テンプレート</label>
              <select value={form.template} onChange={(e) => setForm({ ...form, template: e.target.value })}>
                <option value="blank">空のプロジェクト(オントロジーを一から定義)</option>
                <option value="manufacturing-demo">製造業デモ(サンプル一式入り)</option>
              </select></div>
          </div>
        )}

        {step === 1 && (
          <div>
            {form.template !== 'blank' ? (
              <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-dim)' }}>
                テンプレートを選択したため、オントロジー定義はスキップされます。
              </div>
            ) : (
              <div>
                <p style={{ marginBottom: 10, color: 'var(--text-dim)' }}>
                  オントロジーを定義します。自然言語で説明してAI生成するか、CSVファイルをアップロードしてAI提案を受けるか、スキップして後から手動で定義できます。
                </p>

                <div style={{ marginBottom: 14, border: '1px solid var(--border)', borderRadius: 6, padding: 12, background: 'var(--bg)' }}>
                  <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 6 }}>自然言語でオントロジーを生成</div>
                  <textarea
                    value={nlText}
                    onChange={(e) => setNlText(e.target.value)}
                    placeholder="例: 顧客管理システム。顧客(Customer)は名前・メール・電話番号を持ち、注文(Order)は顧客に紐づき、注文日・金額・ステータスを持つ。商品(Product)は名前・価格・カテゴリを持ち、注文に含まれる。"
                    style={{ width: '100%', minHeight: 80, background: 'var(--bg-panel)', border: '1px solid var(--border)', borderRadius: 4, padding: 8, fontSize: 12, fontFamily: 'inherit', resize: 'vertical' }}
                  />
                  <div style={{ marginTop: 6, display: 'flex', gap: 8, alignItems: 'center' }}>
                    <button className="primary" disabled={nlLoading || !nlText.trim()} onClick={async () => {
                      setNlLoading(true); setErr(null)
                      try { setNlProposal(await api.generateOntologyFromText(nlText)) }
                      catch (e) { setErr('生成エラー: ' + e.message) }
                      setNlLoading(false)
                    }}>AIで生成</button>
                    {nlLoading && <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>生成中…</span>}
                  </div>
                </div>

                <div style={{ marginBottom: 14 }}>
                  <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 6 }}>またはCSVから生成</div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <input type="file" accept=".csv,text/csv" multiple ref={fileInputRef}
                      style={{ display: 'none' }}
                      onChange={(e) => handleCSVLoad(Array.from(e.target.files || []))} />
                    <button className="ghost" onClick={() => fileInputRef.current?.click()}>
                      📄 CSVをアップロード
                    </button>
                    {ontologyFiles.length > 0 && (
                      <span style={{ fontSize: 11, color: 'var(--green)' }}>
                        ✔ {ontologyFiles.length} ファイル ({ontologyFiles.reduce((a, f) => a + f.rows.length, 0)}行)
                      </span>
                    )}
                  </div>
                </div>

                {proposalLoading && <div style={{ color: 'var(--text-dim)', fontSize: 12 }}>AIがサンプルデータを分析中…</div>}

                {proposal?.types && !proposalLoading && (
                  <div style={{ fontSize: 12 }}>
                    <div style={{ fontWeight: 600, marginBottom: 6 }}>提案されたオントロジー:</div>
                    {proposal.types.map((t, i) => renderTypeCard(t, i))}
                    {importResult && <div style={{ marginTop: 6, color: importResult.startsWith('✔') ? 'var(--green)' : 'var(--red)' }}>{importResult}</div>}
                    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                      {!importResult && <button className="primary" onClick={applyProposal}>提案を適用</button>}
                    </div>
                  </div>
                )}

                {nlProposal?.types && !nlLoading && (
                  <div style={{ fontSize: 12, marginTop: 10 }}>
                    <div style={{ fontWeight: 600, marginBottom: 6 }}>自然言語から生成されたオントロジー:</div>
                    {nlProposal.types.map((t, i) => renderTypeCard(t, i))}
                    {nlProposal.note && <div style={{ fontSize: 10, color: 'var(--text-dim)', marginTop: 4 }}>※ {nlProposal.note}</div>}
                    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                      <button className="primary" onClick={async () => {
                        try {
                          const r = await api.applyOntologyProposal(nlProposal.types)
                          setErr(r.applied + ' タイプを適用しました')
                        } catch (e) { setErr('適用エラー: ' + e.message) }
                      }}>生成結果を適用</button>
                    </div>
                  </div>
                )}

                {(proposal?.types || nlProposal?.types) && (
                  <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '14px 0' }} />
                )}

                {!proposalLoading && !nlLoading && !proposal?.types && !nlProposal?.types && (
                  <div style={{ color: 'var(--text-dim)', fontSize: 12, marginTop: 8 }}>
                    上記のいずれかの方法でオントロジーを生成するか、「スキップして完了」で後から手動定義できます。
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {step === 2 && (
          <div style={{ padding: 8, color: 'var(--text-dim)' }}>
            <p>データの取り込みはコネクタ画面で行えます。後続のステップでコネクタを設定してください。</p>
            <div style={{ marginTop: 10, padding: 10, background: 'var(--bg)', borderRadius: 5 }}>
              <strong>次のステップ:</strong>
              <ol style={{ marginLeft: 18, marginTop: 6, lineHeight: 1.8 }}>
                <li>コネクタ画面でCSV/REST API/SQLite DBを追加</li>
                <li>データのプレビューを確認</li>
                <li>列→プロパティのマッピングを設定</li>
                <li>取り込み実行</li>
              </ol>
            </div>
          </div>
        )}

        {step === 3 && (
          <div style={{ padding: 8, color: 'var(--text-dim)' }}>
            <p>セットアップは完了しました。以下の画面で設定を続けられます:</p>
            <ul style={{ marginLeft: 18, marginTop: 8, lineHeight: 1.8 }}>
              <li><strong>オントロジー</strong> — タイプ・プロパティ・リンクの編集</li>
              <li><strong>ルール/アクション</strong> — 業務ルールと自動対応の定義</li>
              <li><strong>エージェント</strong> — AIエージェントの設定</li>
              <li><strong>アプリ</strong> — ダッシュボードページの作成</li>
              <li><strong>AIアシスタント</strong> — データに関する質問</li>
              <li><strong>データカタログ</strong> — カタログテーブルとオントロジーマッピング</li>
            </ul>
          </div>
        )}

        {err && <div className="form-error">{err}</div>}

        <div className="modal-actions">
          {step > 0 && <button className="ghost" onClick={() => setStep(step - 1)}>戻る</button>}
          {step < STEPS.length - 1 ? (
            <div>
              <button className="ghost" onClick={skipToEnd}>スキップして完了</button>
              <button className="primary" onClick={next}>次へ</button>
            </div>
          ) : (
            <button className="primary" onClick={() => setProject(form.id)}>
              プロジェクトを開く
            </button>
          )}
        </div>
      </div>
    </div>
  )
}