import { useState, type ReactNode } from 'react'
import {
  addEdge,
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
} from '@xyflow/react'
import {
  ArrowDown,
  ArrowRight,
  BookOpen,
  ChevronDown,
  CircleHelp,
  Command,
  FileText,
  GitBranch,
  LayoutDashboard,
  Moon,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Workflow,
} from 'lucide-react'
import '@xyflow/react/dist/style.css'
import './App.css'

type Theme = 'dark' | 'light'
type Page = 'overview' | 'workflows'

const initialNodes: Node[] = [
  {
    id: 'documents',
    type: 'input',
    position: { x: 80, y: 120 },
    data: { label: 'Document sources' },
  },
  {
    id: 'retrieve',
    position: { x: 360, y: 120 },
    data: { label: 'Retrieve context' },
  },
  {
    id: 'answer',
    type: 'output',
    position: { x: 640, y: 120 },
    data: { label: 'Generate answer' },
  },
]

const initialEdges: Edge[] = [
  { id: 'documents-retrieve', source: 'documents', target: 'retrieve', animated: true },
  { id: 'retrieve-answer', source: 'retrieve', target: 'answer', animated: true },
]

function readSavedTheme(): Theme {
  return window.localStorage.getItem('ragkit-theme') === 'light' ? 'light' : 'dark'
}

function App() {
  const [theme, setTheme] = useState<Theme>(readSavedTheme)
  const [page, setPage] = useState<Page>('overview')
  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges)

  function toggleTheme() {
    const nextTheme = theme === 'dark' ? 'light' : 'dark'
    setTheme(nextTheme)
    window.localStorage.setItem('ragkit-theme', nextTheme)
  }

  function handleConnect(connection: Connection) {
    setEdges((currentEdges) => addEdge({ ...connection, animated: true }, currentEdges))
  }

  function addWorkflowNode() {
    setNodes((currentNodes) => [
      ...currentNodes,
      {
        id: `step-${Date.now()}`,
        position: { x: 180, y: 300 },
        data: { label: 'New step' },
      },
    ])
  }

  return (
    <div className="app-shell" data-theme={theme}>
      <aside className="sidebar">
        <button
          className="brand"
          onClick={() => setPage('overview')}
          type="button"
          aria-label="ragKit home"
        >
          <span className="brand-mark">
            <svg aria-hidden="true" viewBox="0 0 32 32" fill="none">
              <path d="M6.5 9 16 4l9.5 5v11L16 27l-9.5-5V9Z" />
              <path d="m6.5 9 9.5 5 9.5-5M16 14v13" />
              <path d="m11 6.7 9.5 5" className="brand-mark-detail" />
            </svg>
          </span>
          <span className="brand-wordmark">rag<span>Kit</span></span>
        </button>

        <button className="workspace-switcher" type="button">
          <span className="workspace-avatar">RK</span>
          <span className="workspace-copy">
            <span className="workspace-label">WORKSPACE</span>
            <span className="workspace-name">My workspace</span>
          </span>
          <ChevronDown size={15} />
        </button>

        <div className="sidebar-section-label">BUILD</div>
        <nav className="primary-nav" aria-label="Main navigation">
          <button
            className={`nav-item ${page === 'overview' ? 'active' : ''}`}
            onClick={() => setPage('overview')}
            type="button"
            aria-label="Overview"
          >
            <LayoutDashboard size={17} />
            <span>Overview</span>
          </button>
          <button
            className={`nav-item ${page === 'workflows' ? 'active' : ''}`}
            onClick={() => setPage('workflows')}
            type="button"
            aria-label="Workflow builder"
          >
            <Workflow size={17} />
            <span>Workflow builder</span>
            <span className="nav-count">1</span>
          </button>
        </nav>

        <div className="sidebar-section-label secondary-label">YOUR DATA</div>
        <nav className="primary-nav" aria-label="Data navigation">
          <button className="nav-item muted-nav-item" disabled type="button" aria-label="Knowledge base">
            <BookOpen size={17} />
            <span>Knowledge base</span>
            <span className="coming-soon">SOON</span>
          </button>
          <button className="nav-item muted-nav-item" disabled type="button" aria-label="Runs">
            <GitBranch size={17} />
            <span>Runs</span>
          </button>
        </nav>

        <div className="sidebar-spacer" />
        <div className="sidebar-bottom">
          <button className="nav-item" type="button" aria-label="Help center">
            <CircleHelp size={17} />
            <span>Help center</span>
          </button>
          <button className="nav-item" type="button" aria-label="Settings">
            <Settings size={17} />
            <span>Settings</span>
          </button>
          <div className="profile-card">
            <span className="profile-avatar">G</span>
            <span className="profile-copy">
              <span className="profile-name">Your account</span>
              <span className="profile-email">Workspace owner</span>
            </span>
            <MoreHorizontal size={17} />
          </div>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>My workspace</span>
            <span className="breadcrumb-divider">/</span>
            <span className="breadcrumb-current">
              {page === 'overview' ? 'Overview' : 'Workflow builder'}
            </span>
          </div>
          <div className="topbar-actions">
            <button className="search-button" type="button" aria-label="Search">
              <Search size={16} />
              <span>Search</span>
              <kbd>
                <Command size={11} /> K
              </kbd>
            </button>
            <span className="topbar-divider" />
            <button
              className="theme-toggle"
              onClick={toggleTheme}
              type="button"
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            >
              {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <button className="help-button" type="button" aria-label="Help">
              <CircleHelp size={17} />
            </button>
          </div>
        </header>

        {page === 'overview' ? (
          <Dashboard onOpenWorkflow={() => setPage('workflows')} />
        ) : (
          <WorkflowBuilder
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={handleConnect}
            onAddNode={addWorkflowNode}
          />
        )}
      </main>
    </div>
  )
}

function Dashboard({ onOpenWorkflow }: { onOpenWorkflow: () => void }) {
  return (
    <div className="page-content dashboard-page">
      <section className="page-heading">
        <div>
          <div className="eyebrow"><span className="eyebrow-dot" /> YOUR AI WORKSPACE</div>
          <h1>Your knowledge, made useful.</h1>
          <p>Build grounded AI experiences from the knowledge you trust.</p>
        </div>
        <button className="button button-primary" onClick={onOpenWorkflow} type="button">
          <Plus size={16} />
          New workflow
        </button>
      </section>

      <section className="welcome-card">
        <div className="welcome-copy">
          <div className="welcome-pill"><Sparkles size={13} /> YOUR RAG WORKSPACE</div>
          <h2 className="welcome-headline">
            Knowledge in.<br />
            Clear answers out.
            <span className="typing-caret" aria-hidden="true" />
          </h2>
          <p>
            Build a reliable RAG assistant from trusted sources, with a clear
            workflow behind every answer.
          </p>
          <button className="button button-light" onClick={onOpenWorkflow} type="button">
            Explore workflow builder
            <ArrowRight size={16} />
          </button>
        </div>
        <div className="welcome-art" aria-hidden="true">
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <div className="art-node art-node-source"><FileText size={17} /></div>
          <div className="art-node art-node-retrieve"><Search size={18} /></div>
          <div className="art-node art-node-answer"><Sparkles size={19} /></div>
          <div className="art-line art-line-one" />
          <div className="art-line art-line-two" />
          <span className="art-sparkle sparkle-one">✦</span>
          <span className="art-sparkle sparkle-two">✧</span>
        </div>
      </section>

      <section className="section-heading">
        <div>
          <h2>Your workspace</h2>
          <p>A quick look at what you’ve built so far.</p>
        </div>
        <button className="text-button" type="button" onClick={onOpenWorkflow}>
          View workflows <ArrowRight size={14} />
        </button>
      </section>

      <section className="stats-grid" aria-label="Workspace overview">
        <StatCard
          icon={<Workflow size={17} />}
          label="Workflows"
          value="0"
          detail="Create your first pipeline"
          accent="violet"
        />
        <StatCard
          icon={<BookOpen size={17} />}
          label="Knowledge sources"
          value="0"
          detail="Connect documents and data"
          accent="blue"
        />
        <StatCard
          icon={<GitBranch size={17} />}
          label="Runs this week"
          value="0"
          detail="Your execution history"
          accent="green"
        />
      </section>

      <section className="recent-section">
        <div className="recent-heading">
          <div>
            <h2>Recent workflows</h2>
            <p>Your latest pipelines will show up here.</p>
          </div>
          <button className="icon-button" type="button" aria-label="More workflow options">
            <MoreHorizontal size={18} />
          </button>
        </div>
        <div className="empty-workflows">
          <div className="empty-icon"><Workflow size={20} /></div>
          <h3>No workflows yet</h3>
          <p>Start with a visual pipeline and shape how your AI works.</p>
          <button className="button button-secondary" onClick={onOpenWorkflow} type="button">
            Create a workflow <ArrowRight size={15} />
          </button>
        </div>
      </section>

      <footer className="dashboard-footer">
        <span><span className="status-dot" /> Workspace initialized</span>
        <span>ragKit workspace</span>
      </footer>
    </div>
  )
}

function StatCard({
  icon,
  label,
  value,
  detail,
  accent,
}: {
  icon: ReactNode
  label: string
  value: string
  detail: string
  accent: string
}) {
  return (
    <article className="stat-card">
      <div className={`stat-icon ${accent}`}>{icon}</div>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      <div className="stat-detail">{detail}</div>
      <ArrowDown className="stat-arrow" size={14} />
    </article>
  )
}

function WorkflowBuilder({
  nodes,
  edges,
  onNodesChange,
  onEdgesChange,
  onConnect,
  onAddNode,
}: {
  nodes: Node[]
  edges: Edge[]
  onNodesChange: ReturnType<typeof useNodesState>[2]
  onEdgesChange: ReturnType<typeof useEdgesState>[2]
  onConnect: (connection: Connection) => void
  onAddNode: () => void
}) {
  return (
    <div className="page-content workflow-page">
      <section className="workflow-header">
        <div>
          <div className="eyebrow"><span className="eyebrow-dot" /> VISUAL PIPELINE</div>
          <h1>Workflow builder</h1>
          <p>Connect the steps that turn your sources into grounded answers.</p>
        </div>
        <button className="button button-primary" onClick={onAddNode} type="button">
          <Plus size={16} />
          Add node
        </button>
      </section>
      <section className="canvas-card">
        <div className="canvas-toolbar">
          <div className="canvas-title">
            <span className="canvas-title-icon"><Workflow size={15} /></span>
            <span>Untitled workflow</span>
            <span className="draft-badge">DRAFT</span>
          </div>
          <div className="canvas-actions">
            <span className="canvas-save-state"><span className="status-dot" /> All changes saved</span>
            <button
              className="button button-primary button-small"
              disabled
              title="Workflow execution will be available when the backend is connected."
              type="button"
            >
              <Sparkles size={14} />
              Run workflow
            </button>
          </div>
        </div>
        <div className="flow-area">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            fitView
            fitViewOptions={{ padding: 0.3 }}
          >
            <Background color="var(--flow-dot)" gap={22} size={1} />
            <Controls />
            <MiniMap
              pannable
              zoomable
              nodeColor="var(--flow-minimap-node)"
              maskColor="var(--flow-minimap-mask)"
            />
          </ReactFlow>
          <div className="canvas-hint">Drag nodes to arrange · Connect handles to build your flow</div>
        </div>
      </section>
    </div>
  )
}

export default App
