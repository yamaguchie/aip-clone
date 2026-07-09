import { useState, useEffect } from 'react'
import { api, getProject, setProject } from '../api.js'
import SetupWizard from './SetupWizard.jsx'

// トップバーのプロジェクト切替 + 新規プロジェクト作成 (spec-04)
export default function ProjectSwitcher() {
  const [projects, setProjects] = useState([])
  const [showNew, setShowNew] = useState(false)
  const [showWizard, setShowWizard] = useState(false)
  const [form, setForm] = useState({ id: '', name: '', icon: '📁', template: 'blank' })
  const [err, setErr] = useState(null)

  useEffect(() => { api.getProjects().then(setProjects).catch(() => {}) }, [])

  const current = getProject() || projects.find((p) => p.current)?.id || projects[0]?.id || ''

  const slugify = (name) =>
    name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || ''

  const create = async () => {
    setErr(null)
    try {
      if (!form.id || !form.name) throw new Error('IDと名前は必須です')
      await api.createProject(form)
      setProject(form.id) // 作成したPJへ切替(リロード)
    } catch (e) { setErr(e.message) }
  }

  const remove = async () => {
    const p = projects.find((x) => x.id === current)
    if (!p) return
    if (!confirm(`プロジェクト「${p.name}」を削除しますか?\nデータはゴミ箱ディレクトリに退避されます。`)) return
    try {
      await api.deleteProject(p.id)
      localStorage.removeItem('aip.project')
      location.reload()
    } catch (e) { alert(e.message) }
  }

  return (
    <>
      <select
        value={current}
        onChange={(e) => {
          if (e.target.value === '__new__') { setShowNew(true); e.target.value = current; return }
          setProject(e.target.value)
        }}
        style={{ background: 'var(--bg-elevated)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 4, padding: '4px 8px', fontSize: 12, maxWidth: 220 }}
      >
        {projects.map((p) => <option key={p.id} value={p.id}>{p.icon} {p.name}</option>)}
        <option value="__new__">＋ 新規プロジェクト…</option>
      </select>
      {projects.length > 1 && (
        <button className="icon-btn" title="現在のプロジェクトを削除" onClick={remove}>🗑</button>
      )}

      {showNew && (
        <div className="modal-backdrop" onClick={() => setShowNew(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>新規プロジェクト</h3>
            <div className="form-row"><label>プロジェクト名 *</label>
              <input value={form.name} placeholder="小売在庫管理"
                onChange={(e) => setForm({ ...form, name: e.target.value, id: form.idTouched ? form.id : slugify(e.target.value) })} /></div>
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10 }}>
              <div className="form-row"><label>ID(英小文字とハイフン)*</label>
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
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 8 }}>
              空のプロジェクトでは、オントロジー画面でタイプを定義するか、コネクタ画面でデータを取り込んで新規タイプを作成してください。
            </div>
            {err && <div className="form-error">{err}</div>}
            <div className="modal-actions">
              <button className="ghost" onClick={() => setShowNew(false)}>キャンセル</button>
              <button className="ghost" onClick={() => { setShowNew(false); setShowWizard(true) }}>ウィザードで作成</button>
              <button className="primary" onClick={create}>作成して切替</button>
            </div>
          </div>
        </div>
      )}

      {showWizard && <SetupWizard onClose={() => setShowWizard(false)} />}
    </>
  )
}
