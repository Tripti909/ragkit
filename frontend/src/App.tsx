import {
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from 'react'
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
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Command,
  FileText,
  GitBranch,
  LayoutDashboard,
  Loader2,
  MessageSquare,
  Moon,
  MoreHorizontal,
  Plus,
  Search,
  Send,
  Settings,
  Sparkles,
  Sun,
  Upload,
  Workflow,
  X,
} from 'lucide-react'
import '@xyflow/react/dist/style.css'
import './App.css'

type Theme = 'dark' | 'light'
type Page = 'overview' | 'knowledge' | 'workflows' | 'playground'

const pageTitles: Record<Page, string> = {
  overview: 'Overview',
  knowledge: 'Knowledge base',
  workflows: 'Workflow builder',
  playground: 'Chat playground',
}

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
          <button
            className={`nav-item ${page === 'playground' ? 'active' : ''}`}
            onClick={() => setPage('playground')}
            type="button"
            aria-label="Chat playground"
          >
            <MessageSquare size={17} />
            <span>Chat playground</span>
          </button>
        </nav>

        <div className="sidebar-section-label secondary-label">YOUR DATA</div>
        <nav className="primary-nav" aria-label="Data navigation">
          <button
            className={`nav-item ${page === 'knowledge' ? 'active' : ''}`}
            onClick={() => setPage('knowledge')}
            type="button"
            aria-label="Knowledge base"
          >
            <BookOpen size={17} />
            <span>Knowledge base</span>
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
            <span className="breadcrumb-current">{pageTitles[page]}</span>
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
        ) : page === 'knowledge' ? (
          <KnowledgeBase />
        ) : page === 'playground' ? (
          <ChatPlayground />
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

type SampleProcessingState = {
  fileName: string
  state: 'processing' | 'indexed' | 'failed'
  description: string
  progress?: number
}

const sampleProcessingStates: SampleProcessingState[] = [
  {
    fileName: 'Employee handbook.pdf',
    state: 'processing',
    description: 'Splitting content into searchable chunks',
    progress: 68,
  },
  {
    fileName: 'Product guide.pdf',
    state: 'indexed',
    description: 'Ready to use in a chat workflow',
  },
  {
    fileName: 'Benefits overview.pdf',
    state: 'failed',
    description: 'Example parsing error — retry after backend integration',
  },
]

const sampleSource = {
  fileName: 'Employee handbook.pdf',
  page: 12,
  excerpt:
    'Full-time employees receive 20 paid vacation days each year, excluding public holidays. Vacation requests should be submitted to a manager in advance.',
}

function KnowledgeBase() {
  const fileInput = useRef<HTMLInputElement | null>(null)
  const [selectedFiles, setSelectedFiles] = useState<File[]>([])
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [isDragging, setIsDragging] = useState(false)

  function addFiles(files: FileList | File[]) {
    const incomingFiles = Array.from(files)
    const pdfFiles = incomingFiles.filter(
      (file) => file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'),
    )

    setUploadError(
      pdfFiles.length === incomingFiles.length
        ? null
        : 'Only PDF files are supported. Choose a PDF and try again.',
    )

    if (pdfFiles.length > 0) {
      setSelectedFiles((currentFiles) => [...currentFiles, ...pdfFiles])
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    if (event.currentTarget.files) {
      addFiles(event.currentTarget.files)
    }
    event.currentTarget.value = ''
  }

  function handleFileDrop(event: DragEvent<HTMLButtonElement>) {
    event.preventDefault()
    setIsDragging(false)
    addFiles(event.dataTransfer.files)
  }

  return (
    <div className="page-content knowledge-page">
      <section className="page-heading">
        <div>
          <div className="eyebrow"><span className="eyebrow-dot" /> YOUR SOURCES</div>
          <h1>Knowledge base</h1>
          <p>Bring your documents together so your workflows can answer from them.</p>
        </div>
        <button
          className="button button-primary"
          onClick={() => fileInput.current?.click()}
          type="button"
        >
          <Plus size={16} />
          Add PDFs
        </button>
      </section>

      <input
        ref={fileInput}
        accept=".pdf,application/pdf"
        className="visually-hidden"
        multiple
        onChange={handleFileChange}
        type="file"
        aria-label="Choose PDF documents"
      />

      <div className="preview-notice" role="note">
        <AlertCircle size={16} />
        <span>
          Upload and processing are UI previews for now. Files are only held temporarily in this
          page; nothing is sent to a server.
        </span>
      </div>

      <button
        className={`upload-dropzone ${isDragging ? 'dragging' : ''}`}
        onClick={() => fileInput.current?.click()}
        onDragEnter={(event) => {
          event.preventDefault()
          setIsDragging(true)
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          if (event.currentTarget === event.target) {
            setIsDragging(false)
          }
        }}
        onDrop={handleFileDrop}
        type="button"
      >
        <span className="upload-icon"><Upload size={20} /></span>
        <span className="upload-title">Drop PDF files here, or browse</span>
        <span className="upload-description">PDF only · Select one or more files</span>
      </button>

      {uploadError && (
        <div className="inline-error" role="alert">
          <AlertCircle size={16} />
          {uploadError}
        </div>
      )}

      {selectedFiles.length > 0 && (
        <section className="selected-files-panel">
          <div className="list-heading">
            <div>
              <h2>Selected files</h2>
              <p>Ready to upload when the backend is connected.</p>
            </div>
            <span className="sample-chip">LOCAL ONLY</span>
          </div>
          <ul className="file-list">
            {selectedFiles.map((file, index) => (
              <li className="file-row" key={`${file.name}-${file.lastModified}-${index}`}>
                <span className="file-type-icon"><FileText size={17} /></span>
                <span className="file-row-copy">
                  <span className="file-name">{file.name}</span>
                  <span className="file-size">{formatFileSize(file.size)}</span>
                </span>
                <span className="file-ready-state">Ready</span>
                <button
                  className="icon-button"
                  onClick={() =>
                    setSelectedFiles((currentFiles) =>
                      currentFiles.filter((_, fileIndex) => fileIndex !== index),
                    )
                  }
                  type="button"
                  aria-label={`Remove ${file.name}`}
                >
                  <X size={16} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="empty-documents">
        <div className="empty-icon"><BookOpen size={20} /></div>
        <h2>No indexed documents yet</h2>
        <p>
          {selectedFiles.length > 0
            ? 'Your selected files are local previews. They will appear here after upload is connected.'
            : 'Add a PDF to start building your knowledge base.'}
        </p>
        {selectedFiles.length === 0 && (
          <button
            className="button button-secondary"
            onClick={() => fileInput.current?.click()}
            type="button"
          >
            Choose a PDF <ArrowRight size={15} />
          </button>
        )}
      </section>

      <section className="processing-preview">
        <div className="list-heading">
          <div>
            <h2>Processing status</h2>
            <p>Example states for the document processing flow.</p>
          </div>
          <span className="sample-chip">SAMPLE DATA</span>
        </div>
        <div className="processing-grid">
          {sampleProcessingStates.map((item) => (
            <ProcessingStatusCard item={item} key={item.fileName} />
          ))}
        </div>
      </section>
    </div>
  )
}

function ProcessingStatusCard({ item }: { item: SampleProcessingState }) {
  const stateDetails = {
    processing: { label: 'Processing' },
    indexed: { label: 'Indexed' },
    failed: { label: 'Needs attention' },
  }[item.state]

  return (
    <article className={`processing-card ${item.state}`}>
      <div className="processing-card-top">
        <span className="file-type-icon"><FileText size={17} /></span>
        <span className={`processing-badge ${item.state}`}>
          {item.state === 'processing' && <Loader2 className="spinning-icon" size={13} />}
          {item.state === 'indexed' && <CheckCircle2 size={13} />}
          {item.state === 'failed' && <AlertCircle size={13} />}
          {stateDetails.label}
        </span>
      </div>
      <h3>{item.fileName}</h3>
      <p>{item.description}</p>
      {item.progress !== undefined && (
        <div className="progress-wrap">
          <div
            aria-label={`Sample processing progress ${item.progress}%`}
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={item.progress}
            className="progress-track"
            role="progressbar"
          >
            <span style={{ width: `${item.progress}%` }} />
          </div>
          <span>{item.progress}%</span>
        </div>
      )}
    </article>
  )
}

function ChatPlayground() {
  const [message, setMessage] = useState('')
  const [chatError, setChatError] = useState<string | null>(null)
  const sourcePanel = useRef<HTMLElement | null>(null)

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!message.trim()) {
      return
    }
    setChatError('Chat is not connected yet. Your message was not sent.')
  }

  return (
    <div className="page-content chat-page">
      <section className="page-heading">
        <div>
          <div className="eyebrow"><span className="eyebrow-dot" /> ASK YOUR KNOWLEDGE</div>
          <h1>Chat playground</h1>
          <p>Try a question and inspect the source behind a grounded answer.</p>
        </div>
      </section>

      <div className="preview-notice" role="note">
        <AlertCircle size={16} />
        <span>
          The conversation and citation below are examples. Chat is not connected to the backend
          yet.
        </span>
      </div>

      <div className="chat-layout">
        <section className="chat-card">
          <div className="chat-card-header">
            <div className="chat-title">
              <span className="chat-title-icon"><MessageSquare size={16} /></span>
              <div>
                <h2>ragKit assistant</h2>
                <p>Example conversation</p>
              </div>
            </div>
            <span className="sample-chip">SAMPLE</span>
          </div>

          <div className="conversation">
            <article className="message user-message">
              <span className="message-label">YOU · EXAMPLE QUESTION</span>
              <p>How many vacation days do full-time employees receive?</p>
            </article>
            <article className="message assistant-message">
              <span className="message-label">RAGKIT · SAMPLE ANSWER</span>
              <p>
                The handbook says full-time employees receive 20 paid vacation days per year,
                excluding public holidays.
              </p>
              <button
                className="citation-chip"
                onClick={() => sourcePanel.current?.scrollIntoView({ behavior: 'smooth' })}
                type="button"
              >
                <FileText size={14} />
                {sampleSource.fileName} · p. {sampleSource.page}
                <ArrowRight size={13} />
              </button>
            </article>
          </div>

          {chatError && (
            <div className="inline-error chat-error" role="alert">
              <AlertCircle size={16} />
              {chatError}
            </div>
          )}

          <form className="chat-composer" onSubmit={handleSubmit}>
            <label className="visually-hidden" htmlFor="chat-message">
              Ask a question
            </label>
            <textarea
              id="chat-message"
              onChange={(event) => {
                setMessage(event.currentTarget.value)
                setChatError(null)
              }}
              placeholder="Ask a question about your sources..."
              rows={2}
              value={message}
            />
            <div className="composer-footer">
              <span>Answers will include source citations.</span>
              <button
                className="send-button"
                disabled={!message.trim()}
                type="submit"
                aria-label="Send question"
              >
                <Send size={16} />
              </button>
            </div>
          </form>
        </section>

        <aside className="source-preview-card" id="source-preview" ref={sourcePanel}>
          <div className="source-preview-header">
            <div>
              <span className="eyebrow">SOURCE PREVIEW</span>
              <h2>Retrieved evidence</h2>
            </div>
            <span className="sample-chip">EXAMPLE</span>
          </div>
          <div className="source-file-meta">
            <span className="file-type-icon"><FileText size={17} /></span>
            <span className="file-row-copy">
              <span className="file-name">{sampleSource.fileName}</span>
              <span className="file-size">Page {sampleSource.page} · Sample citation</span>
            </span>
          </div>
          <div className="source-page">
            <div className="source-page-label">EMPLOYEE HANDBOOK · PAGE 12</div>
            <p>
              Full-time employees receive <mark>20 paid vacation days each year</mark>, excluding
              public holidays. Vacation requests should be submitted to a manager in advance.
            </p>
          </div>
          <div className="source-relevance">
            <span>Example relevance</span>
            <strong>0.94</strong>
          </div>
          <p className="source-preview-footnote">Preview values are illustrative, not retrieved from a document.</p>
        </aside>
      </div>
    </div>
  )
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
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
