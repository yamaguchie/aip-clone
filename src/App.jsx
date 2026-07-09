import { useState, useEffect } from 'react'
import Dashboard from './components/Dashboard.jsx'
import OntologyExplorer from './components/OntologyExplorer.jsx'
import Assistant from './components/Assistant.jsx'
import PipelineBuilder from './components/PipelineBuilder.jsx'
import Connectors from './components/Connectors.jsx'
import Governance from './components/Governance.jsx'
import Agents from './components/Agents.jsx'
import NotificationCenter from './components/NotificationCenter.jsx'
import AgentStudio from './components/AgentStudio.jsx'
import LogicBuilder from './components/LogicBuilder.jsx'
import ModelCatalog from './components/ModelCatalog.jsx'
import Evals from './components/Evals.jsx'
import PageBuilder from './components/PageBuilder.jsx'
import ProjectSwitcher from './components/ProjectSwitcher.jsx'
import DataCatalog from './components/DataCatalog.jsx'
import { getProject } from './api.js'

const NAV = [
  { id: 'dashboard', icon: '📊', label: 'ダッシュボード', section: 'ワークスペース' },
  { id: 'apps',      icon: '🧩', label: 'アプリ',         section: 'ワークスペース' },
  { id: 'assistant', icon: '✦',  label: 'AIアシスタント', section: 'ワークスペース' },
  { id: 'ontology',  icon: '◈',  label: 'オントロジー',   section: 'データ基盤' },
  { id: 'catalog',   icon: '🗂', label: 'データカタログ', section: 'データ基盤' },
  { id: 'connectors', icon: '⇄', label: 'コネクタ',       section: 'データ基盤' },
  { id: 'agentstudio', icon: '🎭', label: 'Agent Studio', section: 'AI開発' },
  { id: 'logic', icon: 'ƒ', label: 'Logic', section: 'AI開発' },
  { id: 'models', icon: '▣', label: 'Model Catalog', section: 'AI開発' },
  { id: 'evals', icon: '✓', label: 'Evals', section: 'AI開発' },
  { id: 'governance', icon: '⚖', label: 'ルール/アクション', section: 'ガバナンス' },
  { id: 'agents', icon: '🤖', label: 'エージェント', section: 'ガバナンス' },
  { id: 'pipeline',  icon: '⇶',  label: 'パイプライン',   section: 'データ基盤' },
]

export default function App() {
  const [view, setView] = useState('dashboard')
  const [focus, setFocus] = useState(null)

  const navigate = (v, f = null) => { setFocus(f); setView(v) }

  useEffect(() => {
    const handler = (e) => {
      const link = e.detail
      const parts = link.split(':')
      if (parts[0] === 'governance' && parts[1]) navigate('governance', { typeId: parts[1] })
      else if (parts[0] === 'pipeline') navigate('pipeline')
      else if (parts[0] === 'agents') navigate('agents')
      else if (parts[0] === 'catalog') navigate('catalog')
    }
    window.addEventListener('navigate', handler)
    return () => window.removeEventListener('navigate', handler)
  }, [])

  let sections = []
  for (const item of NAV) {
    let s = sections.find((x) => x.name === item.section)
    if (!s) { s = { name: item.section, items: [] }; sections.push(s) }
    s.items.push(item)
  }

  return (
    <>
      <div className="topbar">
        <div className="logo">AIP <span>Clone</span></div>
        <ProjectSwitcher />
        <div className="spacer" />
        <NotificationCenter />
        <div className="env">オントロジー v3.2</div>
        <div className="user">Y</div>
      </div>
      <div className="main">
        <nav className="sidebar">
          {sections.map((s) => (
            <div key={s.name}>
              <div className="section">{s.name}</div>
              {s.items.map((item) => (
                <button
                  key={item.id}
                  className={'navitem' + (view === item.id ? ' active' : '')}
                  onClick={() => setView(item.id)}
                >
                  <span className="icon">{item.icon}</span>
                  {item.label}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="content" key={getProject() || 'default'}>
          {view === 'dashboard' && <Dashboard onNavigate={navigate} />}
          {view === 'assistant' && <Assistant />}
          {view === 'ontology' && <OntologyExplorer focus={focus} />}
          {view === 'catalog' && <DataCatalog />}
          {view === 'connectors' && <Connectors />}
          {view === 'governance' && <Governance focus={focus} onNavigate={navigate} />}
          {view === 'agents' && <Agents onNavigate={navigate} focus={focus} />}
          {view === 'pipeline' && <PipelineBuilder />}
          {view === 'agentstudio' && <AgentStudio />}
          {view === 'logic' && <LogicBuilder />}
          {view === 'models' && <ModelCatalog />}
          {view === 'evals' && <Evals />}
          {view === 'apps' && <PageBuilder onNavigate={navigate} />}
        </div>
      </div>
    </>
  )
}
