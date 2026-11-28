import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import {
  addEdge,
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  EdgeChangeset,
  NodeChangeset,
  useEdgesState,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
  type OnEdgesChange,
  type OnNodesChange,
} from '@xyflow/react'
import {
  ArrowDown,
  ArrowRight,
  Activity,
  AlertCircle,
  BookOpen,
  Bug,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Clock3,
  Command,
  Copy,
  Database,
  Eye,
  FileInput,
  FileText,
  FlaskConical,
  FolderOpen,
  GitBranch,
  LayoutDashboard,
  Loader2,
  MessageSquare,
  Moon,
  MoreHorizontal,
  Pencil,
  Play,
  PanelBottom,
  Plus,
  Search,
  Save,
  Scissors,
  Send,
  Sparkles,
  Settings,
  Sun,
  Trash2,
  RotateCcw,
  Upload,
  Workflow,
  X,
  type LucideIcon,
} from 'lucide-react'
import '@xyflow/react/dist/style.css'
import './App.css'
import {
  ApiError,
  apiRequest,
  demoAccessEnabled,
  streamPipelineRun,
  uploadPdf,
  type ApiChatResult,
  type ApiDocument,
  type ApiExecution,
  type ApiNodeTrace,
  type ApiRetrievedChunk,
} from './lib/api'

type Theme = 'dark' | 'light'
type Page = 'overview' | 'projects' | 'knowledge' | 'workflows' | 'playground'
type ProjectStatus = 'ready' | 'draft'
type WorkspaceProject = {
  id: string
  name: string
  description: string
  documentCount: number
  runsThisWeek: number
  updatedLabel: string
  status: ProjectStatus
}
type ApiProject = {
  id: string
  name: string
  description: string | null
  documentCount: number
  pipelineCount: number
  updatedAt: string
}
type ProjectDialogState =
  | { kind: 'create' }
  | { kind: 'rename'; project: WorkspaceProject }
  | { kind: 'delete'; project: WorkspaceProject }
  | null
type SampleDashboardRun = {
  id: string
  projectName: string
  query: string
  status: 'completed' | 'failed'
  duration: string
  time: string
}
type PipelineNodeType =
  | 'document_loader'
  | 'text_splitter'
  | 'embedding_generator'
  | 'vector_database'
  | 'semantic_retriever'
  | 'prompt_template'
  | 'llm'
  | 'chat_output'

type ConfigField = {
  key: string
  label: string
  type: 'text' | 'number' | 'textarea' | 'select' | 'documents'
  defaultValue: string | number
  options?: string[]
  min?: number
  max?: number
  description?: string
}

type PipelineNodeDefinition = {
  type: PipelineNodeType
  label: string
  category: string
  description: string
  icon: LucideIcon
  fields: ConfigField[]
}

type WorkflowNodeData = {
  pipelineType: PipelineNodeType
  label: string
  description: string
  config: Record<string, unknown>
  run?: SampleNodeRun
}

type WorkflowNode = Node<WorkflowNodeData, 'pipeline'>
type NodeRunStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped'
type SampleNodeRun = {
  status: NodeRunStatus
  duration: string
  input: string
  output: string
  error?: string
}

type SavedWorkflow = {
  id: string
  name: string
  schemaVersion: '1.0'
  revision: number
  nodes: Array<{
    id: string
    type: PipelineNodeType
    config: Record<string, unknown>
    position: { x: number; y: number }
  }>
  edges: Array<{
    id: string
    source: string
    target: string
    sourceHandle: string | null
    targetHandle: string | null
  }>
  executionSettings: { timeoutSeconds: number; failFast: boolean }
}

const pageTitles: Record<Page, string> = {
  overview: 'Overview',
  projects: 'Projects',
  knowledge: 'Knowledge base',
  workflows: 'Workflow builder',
  playground: 'Chat playground',
}

const sampleWorkspaceProjects: WorkspaceProject[] = [
  {
    id: 'sample-rag-support',
    name: 'RAG support assistant',
    description: 'Answers grounded in the employee handbook and company policies.',
    documentCount: 3,
    runsThisWeek: 18,
    updatedLabel: '12 minutes ago',
    status: 'ready',
  },
  {
    id: 'sample-product-guide',
    name: 'Product guide copilot',
    description: 'A searchable assistant for product and troubleshooting guides.',
    documentCount: 5,
    runsThisWeek: 7,
    updatedLabel: '2 hours ago',
    status: 'ready',
  },
  {
    id: 'sample-policy-qa',
    name: 'Policy Q&A',
    description: 'A draft workspace for internal benefits and policy documents.',
    documentCount: 2,
    runsThisWeek: 0,
    updatedLabel: 'Yesterday',
    status: 'draft',
  },
]

const sampleDashboardRuns: SampleDashboardRun[] = [
  {
    id: 'sample-run-1',
    projectName: 'RAG support assistant',
    query: 'How many vacation days do full-time employees receive?',
    status: 'completed',
    duration: '4.70 s',
    time: '12 min ago',
  },
  {
    id: 'sample-run-2',
    projectName: 'Product guide copilot',
    query: 'How do I reset the device?',
    status: 'failed',
    duration: '2.40 s',
    time: '1 hr ago',
  },
  {
    id: 'sample-run-3',
    projectName: 'RAG support assistant',
    query: 'Are public holidays counted as vacation?',
    status: 'completed',
    duration: '3.18 s',
    time: 'Yesterday',
  },
]

function isWorkspaceProject(value: unknown): value is WorkspaceProject {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.name === 'string'
    && typeof value.description === 'string'
    && typeof value.documentCount === 'number'
    && Number.isFinite(value.documentCount)
    && typeof value.runsThisWeek === 'number'
    && Number.isFinite(value.runsThisWeek)
    && typeof value.updatedLabel === 'string'
    && (value.status === 'ready' || value.status === 'draft')
}

function readWorkspaceProjects(): { projects: WorkspaceProject[]; notice: string } {
  try {
    const storedProjects = window.localStorage.getItem('ragkit-projects')
    if (!storedProjects) return { projects: sampleWorkspaceProjects, notice: '' }

    const parsed: unknown = JSON.parse(storedProjects)
    if (!Array.isArray(parsed) || !parsed.every(isWorkspaceProject)) {
      return {
        projects: sampleWorkspaceProjects,
        notice: 'Saved project data is invalid. Example projects are shown instead.',
      }
    }

    return { projects: parsed, notice: '' }
  } catch (error) {
    const detail = error instanceof Error ? ` ${error.message}` : ''
    return {
      projects: sampleWorkspaceProjects,
      notice: `Could not read locally saved projects.${detail} Example projects are shown instead.`,
    }
  }
}

const nodeCatalog: PipelineNodeDefinition[] = [
  {
    type: 'document_loader',
    label: 'Document Loader',
    category: 'Sources',
    description: 'Bring documents into the workflow.',
    icon: FileInput,
    fields: [
      {
        key: 'source',
        label: 'Source',
        type: 'select',
        defaultValue: 'knowledge_base',
        options: ['knowledge_base', 'uploaded_files'],
      },
      {
        key: 'fileIds',
        label: 'Indexed PDFs',
        type: 'documents',
        defaultValue: '',
        description: 'Select specific PDFs, or leave all unchecked to use every indexed PDF.',
      },
    ],
  },
  {
    type: 'text_splitter',
    label: 'Text Splitter',
    category: 'Preparation',
    description: 'Split documents into searchable chunks.',
    icon: Scissors,
    fields: [
      { key: 'chunkSize', label: 'Chunk size', type: 'number', defaultValue: 1000, min: 100 },
      { key: 'chunkOverlap', label: 'Chunk overlap', type: 'number', defaultValue: 150, min: 0 },
    ],
  },
  {
    type: 'embedding_generator',
    label: 'Embedding Generator',
    category: 'Preparation',
    description: 'Create vector representations of text.',
    icon: Sparkles,
    fields: [{ key: 'model', label: 'Model', type: 'text', defaultValue: 'default' }],
  },
  {
    type: 'vector_database',
    label: 'Vector Database',
    category: 'Storage & Retrieval',
    description: 'Store and search document vectors.',
    icon: Database,
    fields: [
      { key: 'collectionName', label: 'Collection name', type: 'text', defaultValue: 'ragkit-documents' },
      {
        key: 'distanceMetric',
        label: 'Distance metric',
        type: 'select',
        defaultValue: 'cosine',
        options: ['cosine', 'euclidean'],
      },
    ],
  },
  {
    type: 'semantic_retriever',
    label: 'Retriever',
    category: 'Storage & Retrieval',
    description: 'Find relevant chunks for a question.',
    icon: Search,
    fields: [
      { key: 'topK', label: 'Results to retrieve', type: 'number', defaultValue: 5, min: 1, max: 50 },
      {
        key: 'scoreThreshold',
        label: 'Minimum score',
        type: 'number',
        defaultValue: 0.65,
        min: 0,
        max: 1,
      },
    ],
  },
  {
    type: 'prompt_template',
    label: 'Prompt Template',
    category: 'Generation',
    description: 'Shape the instructions sent to the model.',
    icon: FileText,
    fields: [
      {
        key: 'template',
        label: 'Prompt',
        type: 'textarea',
        defaultValue: 'Answer using only the supplied context.\n\nContext:\n{{context}}\n\nQuestion:\n{{question}}',
        description: 'Template variables are illustrative until the backend contract is connected.',
      },
    ],
  },
  {
    type: 'llm',
    label: 'LLM',
    category: 'Generation',
    description: 'Generate a response from the prompt and context.',
    icon: Sparkles,
    fields: [
      { key: 'model', label: 'Model', type: 'text', defaultValue: 'default' },
      { key: 'temperature', label: 'Temperature', type: 'number', defaultValue: 0.2, min: 0, max: 2 },
    ],
  },
  {
    type: 'chat_output',
    label: 'Chat Output',
    category: 'Outputs',
    description: 'Return the final answer to the chat.',
    icon: MessageSquare,
    fields: [
      {
        key: 'responseFormat',
        label: 'Response format',
        type: 'select',
        defaultValue: 'markdown',
        options: ['markdown', 'plain_text'],
      },
    ],
  },
]

const nodeCategories = [...new Set(nodeCatalog.map((node) => node.category))]

function isPipelineNodeType(value: unknown): value is PipelineNodeType {
  return nodeCatalog.some((definition) => definition.type === value)
}

function getNodeDefinition(type: PipelineNodeType) {
  return nodeCatalog.find((definition) => definition.type === type)!
}

function createWorkflowNode(
  id: string,
  type: PipelineNodeType,
  position: { x: number; y: number },
  config?: Record<string, unknown>,
): WorkflowNode {
  const definition = getNodeDefinition(type)
  const defaultConfig = Object.fromEntries(
    definition.fields.map((field) => [field.key, field.defaultValue]),
  )

  return {
    id,
    type: 'pipeline',
    position,
    data: {
      pipelineType: type,
      label: definition.label,
      description: definition.description,
      config: { ...defaultConfig, ...config },
    },
  }
}

const initialNodePositions: Array<{ type: PipelineNodeType; x: number; y: number }> = [
  { type: 'document_loader', x: 80, y: 90 },
  { type: 'text_splitter', x: 310, y: 90 },
  { type: 'embedding_generator', x: 540, y: 90 },
  { type: 'vector_database', x: 770, y: 90 },
  { type: 'semantic_retriever', x: 770, y: 310 },
  { type: 'prompt_template', x: 540, y: 310 },
  { type: 'llm', x: 310, y: 310 },
  { type: 'chat_output', x: 80, y: 310 },
]

const initialNodes = initialNodePositions.map(({ type, x, y }, index) =>
  createWorkflowNode(`node-${index + 1}`, type, { x, y }),
)

const initialEdges: Edge[] = initialNodes.slice(1).map((node, index) => ({
  id: `edge-${index + 1}`,
  source: initialNodes[index].id,
  target: node.id,
  type: 'smoothstep',
  animated: true,
}))

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSavedWorkflow(value: unknown): value is SavedWorkflow {
  if (
    !isRecord(value)
    || typeof value.id !== 'string'
    || typeof value.name !== 'string'
    || value.schemaVersion !== '1.0'
    || typeof value.revision !== 'number'
    || !Array.isArray(value.nodes)
    || !Array.isArray(value.edges)
    || !isRecord(value.executionSettings)
    || typeof value.executionSettings.timeoutSeconds !== 'number'
    || typeof value.executionSettings.failFast !== 'boolean'
  ) {
    return false
  }

  const validNodes = value.nodes.every((node) =>
    isRecord(node)
    && typeof node.id === 'string'
    && isPipelineNodeType(node.type)
    && isRecord(node.config)
    && isRecord(node.position)
    && typeof node.position.x === 'number'
    && Number.isFinite(node.position.x)
    && typeof node.position.y === 'number'
    && Number.isFinite(node.position.y),
  )
  const validEdges = value.edges.every((edge) =>
    isRecord(edge)
    && typeof edge.id === 'string'
    && typeof edge.source === 'string'
    && typeof edge.target === 'string'
    && (edge.sourceHandle === null || typeof edge.sourceHandle === 'string')
    && (edge.targetHandle === null || typeof edge.targetHandle === 'string'),
  )

  return validNodes && validEdges
}

function readWorkflowDraft(): {
  name: string
  nodes: WorkflowNode[]
  edges: Edge[]
  notice: string
  saved: boolean
} {
  const defaultDraft = {
    name: 'RAG support assistant',
    nodes: initialNodes,
    edges: initialEdges,
    notice: '',
    saved: false,
  }

  try {
    const storedDraft = window.localStorage.getItem('ragkit-workflow-draft')
    if (!storedDraft) return defaultDraft

    const parsed: unknown = JSON.parse(storedDraft)
    if (!isSavedWorkflow(parsed)) {
      return {
        ...defaultDraft,
        notice: 'The saved workflow draft is invalid. The example workflow was loaded instead.',
      }
    }

    const nodeIds = new Set(parsed.nodes.map((node) => node.id))
    const edgeIds = new Set(parsed.edges.map((edge) => edge.id))
    const connections = new Set(parsed.edges.map((edge) =>
      JSON.stringify([edge.source, edge.sourceHandle, edge.target, edge.targetHandle]),
    ))
    if (
      nodeIds.size !== parsed.nodes.length
      || edgeIds.size !== parsed.edges.length
      || parsed.edges.some((edge) =>
        !nodeIds.has(edge.source)
        || !nodeIds.has(edge.target)
        || edge.source === edge.target,
      )
      || connections.size !== parsed.edges.length
    ) {
      return {
        ...defaultDraft,
        notice: 'The saved workflow contains invalid nodes or connections. The example workflow was loaded instead.',
      }
    }

    return {
      name: parsed.name,
      nodes: parsed.nodes.map((node) =>
        createWorkflowNode(node.id, node.type, node.position, node.config),
      ),
      edges: parsed.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle,
        targetHandle: edge.targetHandle,
        type: 'smoothstep',
        animated: true,
      })),
      notice: 'Restored a workflow saved in this browser. It has not been sent to the backend.',
      saved: true,
    }
  } catch (error) {
    const detail = error instanceof Error ? ` ${error.message}` : ''
    return {
      ...defaultDraft,
      notice: `Could not read the saved workflow draft.${detail} The example workflow was loaded instead.`,
    }
  }
}

function createPipelinePayload(
  name: string,
  nodes: WorkflowNode[],
  edges: Edge[],
): SavedWorkflow {
  return {
    id: 'ragkit-local-workflow',
    name: name.trim() || 'Untitled workflow',
    schemaVersion: '1.0',
    revision: 1,
    nodes: nodes.map((node) => ({
      id: node.id,
      type: node.data.pipelineType,
      config: node.data.config,
      position: node.position,
    })),
    edges: edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.sourceHandle ?? null,
      targetHandle: edge.targetHandle ?? null,
    })),
    executionSettings: { timeoutSeconds: 300, failFast: true },
  }
}

function validateWorkflow(nodes: WorkflowNode[], edges: Edge[]): string[] {
  const issues: string[] = []
  const nodeIds = new Set(nodes.map((node) => node.id))
  if (nodeIds.size !== nodes.length) issues.push('Node IDs must be unique.')

  if (nodes.length === 0) issues.push('Add at least one node.')
  if (!nodes.some((node) => node.data.pipelineType === 'document_loader')) {
    issues.push('Add a Document Loader node.')
  }
  if (!nodes.some((node) => node.data.pipelineType === 'chat_output')) {
    issues.push('Add a Chat Output node.')
  }
  if (nodes.length > 1 && edges.length === 0) issues.push('Connect the nodes to define a flow.')

  const connectedNodeIds = new Set(edges.flatMap((edge) => [edge.source, edge.target]))
  if (nodes.length > 1) {
    for (const node of nodes) {
      if (!connectedNodeIds.has(node.id)) issues.push(`${node.data.label} is not connected.`)
    }
  }

  for (const edge of edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) {
      issues.push(`Connection "${edge.id}" points to a missing node.`)
    } else if (edge.source === edge.target) {
      issues.push(`Connection "${edge.id}" cannot connect a node to itself.`)
    }
  }

  const connectionKeys = edges.map((edge) =>
    JSON.stringify([edge.source, edge.sourceHandle, edge.target, edge.targetHandle]),
  )
  if (new Set(connectionKeys).size !== connectionKeys.length) {
    issues.push('Remove duplicate connections.')
  }

  return [...new Set(issues)]
}

const sampleRunDetails: Record<PipelineNodeType, Omit<SampleNodeRun, 'status'>> = {
  document_loader: {
    duration: '0.18 s',
    input: 'Source: Employee handbook.pdf',
    output: '1 PDF loaded · 12 pages',
  },
  text_splitter: {
    duration: '0.42 s',
    input: '12 extracted pages',
    output: '36 text chunks · 1,000 characters each',
  },
  embedding_generator: {
    duration: '1.26 s',
    input: '36 text chunks',
    output: '36 vector embeddings generated',
  },
  vector_database: {
    duration: '0.31 s',
    input: '36 vector embeddings',
    output: '36 vectors written to ragkit-documents',
  },
  semantic_retriever: {
    duration: '0.09 s',
    input: 'Question: How many vacation days do full-time employees receive?',
    output: '5 matching chunks · best similarity 0.94',
  },
  prompt_template: {
    duration: '0.04 s',
    input: 'Question and 5 retrieved context chunks',
    output: 'Grounded-answer prompt assembled',
  },
  llm: {
    duration: '2.40 s',
    input: 'Grounded prompt · model: gemini-2.5-flash',
    output: 'No answer returned',
    error: 'Example provider timeout — this failure is simulated for the UI preview.',
  },
  chat_output: {
    duration: '—',
    input: 'Waiting for an LLM response',
    output: 'Not reached because the example LLM step failed',
  },
}

function getSampleNodeRun(
  node: WorkflowNode,
  index: number,
  step: number,
  replaying: boolean,
  failureIndex: number,
): SampleNodeRun {
  const status: NodeRunStatus = replaying
    ? index < step
      ? 'completed'
      : index === step
        ? 'running'
        : 'pending'
    : index < failureIndex
      ? 'completed'
      : index === failureIndex
        ? 'failed'
        : 'pending'

  return { ...sampleRunDetails[node.data.pipelineType], status }
}

function readSavedTheme(): Theme {
  return window.localStorage.getItem('ragkit-theme') === 'light' ? 'light' : 'dark'
}

function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message
  }
  return error instanceof Error ? error.message : 'An unexpected error occurred.'
}

function formatUpdatedLabel(updatedAt: string): string {
  const updatedTime = Date.parse(updatedAt)
  if (Number.isNaN(updatedTime)) return 'recently'
  const minutes = Math.max(0, Math.floor((Date.now() - updatedTime) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}

function mapApiProject(project: ApiProject): WorkspaceProject {
  return {
    id: project.id,
    name: project.name,
    description: project.description ?? 'Shared team project.',
    documentCount: project.documentCount,
    runsThisWeek: 0,
    updatedLabel: formatUpdatedLabel(project.updatedAt),
    status: project.documentCount > 0 ? 'ready' : 'draft',
  }
}

function App() {
  const [theme, setTheme] = useState<Theme>(readSavedTheme)
  const [page, setPage] = useState<Page>('overview')
  const [restoredProjects] = useState(() => demoAccessEnabled
    ? { projects: [] as WorkspaceProject[], notice: 'Loading shared projects...' }
    : readWorkspaceProjects())
  const [projects, setProjects] = useState(restoredProjects.projects)
  const [projectNotice, setProjectNotice] = useState(restoredProjects.notice)
  const [projectsLoading, setProjectsLoading] = useState(demoAccessEnabled)
  const [projectLoadFailed, setProjectLoadFailed] = useState(false)
  const [projectDialog, setProjectDialog] = useState<ProjectDialogState>(null)
  const [restoredWorkflow] = useState(readWorkflowDraft)
  const [nodes, setNodes, onNodesChange] = useNodesState<WorkflowNode>(restoredWorkflow.nodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(restoredWorkflow.edges)
  const [workflowName, setWorkflowName] = useState(restoredWorkflow.name)
  const [workflowDirty, setWorkflowDirty] = useState(false)
  const [workflowHasSaved, setWorkflowHasSaved] = useState(restoredWorkflow.saved)
  const [workflowNotice, setWorkflowNotice] = useState(restoredWorkflow.notice)

  useEffect(() => {
    if (!demoAccessEnabled) return
    let active = true
    apiRequest<ApiProject[]>('api/projects')
      .then((serverProjects) => {
        if (!active) return
        setProjects(serverProjects.map(mapApiProject))
        setProjectNotice('')
        setProjectLoadFailed(false)
      })
      .catch((error: unknown) => {
        if (active) {
          setProjectNotice(`Could not load shared projects: ${getErrorMessage(error)}`)
          setProjectLoadFailed(true)
        }
      })
      .finally(() => {
        if (active) setProjectsLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  function persistProjects(nextProjects: WorkspaceProject[], action: string) {
    setProjects(nextProjects)
    try {
      window.localStorage.setItem('ragkit-projects', JSON.stringify(nextProjects))
      setProjectNotice(`${action} Saved in this browser only.`)
    } catch (error) {
      const detail = error instanceof Error ? ` ${error.message}` : ''
      setProjectNotice(`${action} Could not persist this change locally.${detail}`)
    }
  }

  async function createProject(name: string) {
    if (demoAccessEnabled) {
      try {
        const created = await apiRequest<ApiProject>('api/projects', {
          method: 'POST',
          body: { name },
        })
        setProjects((current) => [mapApiProject(created), ...current])
        setProjectNotice(`Created "${name}" on the shared server.`)
        setProjectLoadFailed(false)
        setProjectDialog(null)
      } catch (error) {
        setProjectNotice(`Could not create project: ${getErrorMessage(error)}`)
      }
      return
    }
    const project: WorkspaceProject = {
      id: `project-${Date.now()}`,
      name,
      description: 'A new local project, ready to configure.',
      documentCount: 0,
      runsThisWeek: 0,
      updatedLabel: 'Just now',
      status: 'draft',
    }
    persistProjects([project, ...projects], `Created "${name}".`)
    setProjectDialog(null)
  }

  async function renameProject(projectId: string, name: string) {
    if (demoAccessEnabled) {
      try {
        const updated = await apiRequest<ApiProject>(`api/projects/${encodeURIComponent(projectId)}`, {
          method: 'PATCH',
          body: { name },
        })
        setProjects((current) => current.map((project) =>
          project.id === projectId ? mapApiProject(updated) : project,
        ))
        setProjectNotice(`Renamed project to "${name}" on the shared server.`)
        setProjectDialog(null)
      } catch (error) {
        setProjectNotice(`Could not rename project: ${getErrorMessage(error)}`)
      }
      return
    }
    persistProjects(
      projects.map((project) =>
        project.id === projectId
          ? { ...project, name, updatedLabel: 'Just now' }
          : project,
      ),
      `Renamed project to "${name}".`,
    )
    setProjectDialog(null)
  }

  async function duplicateProject(project: WorkspaceProject) {
    if (demoAccessEnabled) {
      const name = `Copy of ${project.name}`
      try {
        const duplicate = await apiRequest<ApiProject>('api/projects', {
          method: 'POST',
          body: { name, description: project.description },
        })
        setProjects((current) => [mapApiProject(duplicate), ...current])
        setProjectNotice(`Created "${name}" on the shared server. Documents and workflows were not copied.`)
      } catch (error) {
        setProjectNotice(`Could not duplicate project: ${getErrorMessage(error)}`)
      }
      return
    }
    const duplicate: WorkspaceProject = {
      ...project,
      id: `project-${Date.now()}`,
      name: `Copy of ${project.name}`,
      runsThisWeek: 0,
      updatedLabel: 'Just now',
      status: 'draft',
    }
    persistProjects([duplicate, ...projects], `Duplicated "${project.name}".`)
  }

  async function deleteProject(projectId: string) {
    const project = projects.find((item) => item.id === projectId)
    if (!project) return
    if (demoAccessEnabled) {
      try {
        await apiRequest<void>(`api/projects/${encodeURIComponent(projectId)}`, {
          method: 'DELETE',
        })
        setProjects((current) => current.filter((item) => item.id !== projectId))
        setProjectNotice(`Deleted "${project.name}" from the shared server.`)
        setProjectDialog(null)
      } catch (error) {
        setProjectNotice(`Could not delete project: ${getErrorMessage(error)}`)
      }
      return
    }
    persistProjects(
      projects.filter((item) => item.id !== projectId),
      `Deleted "${project.name}".`,
    )
    setProjectDialog(null)
  }

  function openProjectInBuilder(project: WorkspaceProject) {
    setWorkflowName(project.name)
    setWorkflowDirty(true)
    setWorkflowHasSaved(false)
    setWorkflowNotice(
      'Project-specific workflows are not connected yet. The shared local example canvas is open.',
    )
    setPage('workflows')
  }

  function toggleTheme() {
    const nextTheme = theme === 'dark' ? 'light' : 'dark'
    setTheme(nextTheme)
    window.localStorage.setItem('ragkit-theme', nextTheme)
  }

  function markWorkflowDirty() {
    setWorkflowDirty(true)
    setWorkflowNotice('')
  }

  function handleConnect(connection: Connection) {
    setEdges((currentEdges) =>
      addEdge({ ...connection, type: 'smoothstep', animated: true }, currentEdges),
    )
    markWorkflowDirty()
  }

  function addWorkflowNode(
    type: PipelineNodeType,
    position: { x: number; y: number },
  ): string {
    const nodeId = `node-${Date.now()}-${nodes.length}`
    setNodes((currentNodes) => [
      ...currentNodes,
      createWorkflowNode(nodeId, type, position),
    ])
    markWorkflowDirty()
    return nodeId
  }

  function updateWorkflowNodeConfig(
    nodeId: string,
    key: string,
    value: string | number,
  ) {
    setNodes((currentNodes) =>
      currentNodes.map((node) =>
        node.id === nodeId
          ? { ...node, data: { ...node.data, config: { ...node.data.config, [key]: value } } }
          : node,
      ),
    )
    markWorkflowDirty()
  }

  async function saveWorkflow() {
    const payload = createPipelinePayload(workflowName, nodes, edges)
    if (demoAccessEnabled) {
      try {
        await apiRequest('api/pipelines/validate', { method: 'POST', body: payload })
        await apiRequest('api/pipelines', { method: 'POST', body: payload })
        setWorkflowDirty(false)
        setWorkflowHasSaved(true)
        setWorkflowNotice('Workflow validated and saved to the shared server.')
      } catch (error) {
        setWorkflowNotice(`Could not save workflow: ${getErrorMessage(error)}`)
      }
      return
    }

    try {
      window.localStorage.setItem('ragkit-workflow-draft', JSON.stringify(payload))
      setWorkflowDirty(false)
      setWorkflowHasSaved(true)
      setWorkflowNotice('Workflow saved in this browser only. It has not been sent to the backend.')
    } catch (error) {
      const detail = error instanceof Error ? ` ${error.message}` : ''
      setWorkflowNotice(`Could not save this workflow locally.${detail}`)
    }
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
            className={`nav-item ${page === 'projects' ? 'active' : ''}`}
            onClick={() => setPage('projects')}
            type="button"
            aria-label="Projects"
          >
            <FolderOpen size={17} />
            <span>Projects</span>
            <span className="nav-count">{projects.length}</span>
          </button>
          <button
            className={`nav-item ${page === 'workflows' ? 'active' : ''}`}
            onClick={() => setPage('workflows')}
            type="button"
            aria-label="Workflow builder"
          >
            <Workflow size={17} />
            <span>Workflow builder</span>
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
          <Dashboard
            projects={projects}
            runs={sampleDashboardRuns}
            notice={projectNotice}
            serverBacked={demoAccessEnabled}
            onCreateProject={() => setProjectDialog({ kind: 'create' })}
            onManageProjects={() => setPage('projects')}
            onOpenProject={openProjectInBuilder}
            onOpenWorkflow={() => setPage('workflows')}
          />
        ) : page === 'projects' ? (
          <ProjectsPage
            projects={projects}
            notice={projectNotice}
            loading={projectsLoading}
            loadFailed={projectLoadFailed}
            serverBacked={demoAccessEnabled}
            onCreate={() => setProjectDialog({ kind: 'create' })}
            onRename={(project) => setProjectDialog({ kind: 'rename', project })}
            onDuplicate={duplicateProject}
            onDelete={(project) => setProjectDialog({ kind: 'delete', project })}
            onOpen={openProjectInBuilder}
          />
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
            onUpdateNodeConfig={updateWorkflowNodeConfig}
            workflowName={workflowName}
            onWorkflowNameChange={(name) => {
              setWorkflowName(name)
              markWorkflowDirty()
            }}
            workflowDirty={workflowDirty}
            workflowHasSaved={workflowHasSaved}
            workflowNotice={workflowNotice}
            onSave={saveWorkflow}
            onMarkDirty={markWorkflowDirty}
            onNotice={setWorkflowNotice}
          />
        )}
        <ProjectDialog
          key={projectDialog
            ? `${projectDialog.kind}-${projectDialog.kind === 'create' ? 'new' : projectDialog.project.id}`
            : 'closed'}
          dialog={projectDialog}
          onClose={() => setProjectDialog(null)}
          onSave={createProject}
          onRename={renameProject}
          onDelete={deleteProject}
          serverBacked={demoAccessEnabled}
        />
      </main>
    </div>
  )
}

function Dashboard({
  projects,
  runs,
  notice,
  serverBacked,
  onCreateProject,
  onManageProjects,
  onOpenProject,
  onOpenWorkflow,
}: {
  projects: WorkspaceProject[]
  runs: SampleDashboardRun[]
  notice: string
  serverBacked: boolean
  onCreateProject: () => void
  onManageProjects: () => void
  onOpenProject: (project: WorkspaceProject) => void
  onOpenWorkflow: () => void
}) {
  return (
    <div className="page-content dashboard-page">
      <section className="page-heading">
        <div>
          <div className="eyebrow"><span className="eyebrow-dot" /> YOUR AI WORKSPACE</div>
          <h1>Your knowledge, made useful.</h1>
          <p>Build grounded AI experiences from the knowledge you trust.</p>
        </div>
        <button className="button button-primary" onClick={onCreateProject} type="button">
          <Plus size={16} />
          New project
        </button>
      </section>

      {notice && <div className="project-notice" role="status">{notice}</div>}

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
          <p>Recent project activity and workspace metrics.</p>
        </div>
        <div className="dashboard-heading-actions">
          <span className="sample-chip">SAMPLE METRICS</span>
          <button className="text-button" type="button" onClick={onManageProjects}>
            Manage projects <ArrowRight size={14} />
          </button>
        </div>
      </section>

      <section className="stats-grid" aria-label="Workspace overview">
        <StatCard
          icon={<FolderOpen size={17} />}
          label="Projects"
          value={String(projects.length)}
          detail={serverBacked ? 'Shared server projects' : 'Browser-local projects'}
          accent="violet"
        />
        <StatCard
          icon={<BookOpen size={17} />}
          label="Documents"
          value={String(sampleDocuments.length)}
          detail="Example knowledge base"
          accent="blue"
        />
        <StatCard
          icon={<GitBranch size={17} />}
          label="Runs this week"
          value={String(runs.length)}
          detail="Illustrative run history"
          accent="green"
        />
      </section>

      <div className="dashboard-recent-grid">
        <section className="recent-section">
          <div className="recent-heading">
            <div>
              <h2>Recent projects</h2>
              <p>{serverBacked ? 'Your latest shared project activity.' : 'Your latest local project activity.'}</p>
            </div>
            <button className="text-button" type="button" onClick={onManageProjects}>
              View all <ArrowRight size={14} />
            </button>
          </div>
          {projects.length > 0 ? (
            <div className="recent-project-list">
              {projects.slice(0, 3).map((project) => (
                <button
                  className="recent-project-row"
                  key={project.id}
                  onClick={() => onOpenProject(project)}
                  type="button"
                >
                  <span className="recent-project-icon"><FolderOpen size={16} /></span>
                  <span className="recent-project-copy">
                    <strong>{project.name}</strong>
                    <small>{project.documentCount} documents · Updated {project.updatedLabel}</small>
                  </span>
                  <span className={`project-status ${project.status}`}>
                    {project.status === 'ready' ? 'Ready' : 'Draft'}
                  </span>
                  <ArrowRight className="recent-project-arrow" size={14} />
                </button>
              ))}
            </div>
          ) : (
            <div className="empty-workflows compact-empty">
              <div className="empty-icon"><FolderOpen size={20} /></div>
              <h3>No projects yet</h3>
              <p>Create a project to organize your knowledge workflows.</p>
              <button className="button button-secondary" onClick={onCreateProject} type="button">
                Create a project <ArrowRight size={15} />
              </button>
            </div>
          )}
        </section>

        <section className="recent-section recent-runs-section">
          <div className="recent-heading">
            <div>
              <h2>Recent runs</h2>
              <p>Example execution history.</p>
            </div>
            <span className="sample-chip">SAMPLE</span>
          </div>
          <ul className="recent-run-list">
            {runs.map((run) => (
              <li className="recent-run-row" key={run.id}>
                <span className={`recent-run-icon ${run.status}`}>
                  {run.status === 'completed' ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
                </span>
                <span className="recent-run-copy">
                  <strong>{run.projectName}</strong>
                  <small>{run.query}</small>
                </span>
                <span className="recent-run-meta">
                  <strong className={run.status}>{run.duration}</strong>
                  <small>{run.time}</small>
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <footer className="dashboard-footer">
        <span>
          <span className="status-dot" />
          {serverBacked ? 'Project metadata is shared on the server.' : 'Project data is stored in this browser only.'}
        </span>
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

function ProjectsPage({
  projects,
  notice,
  loading,
  loadFailed,
  serverBacked,
  onCreate,
  onRename,
  onDuplicate,
  onDelete,
  onOpen,
}: {
  projects: WorkspaceProject[]
  notice: string
  loading: boolean
  loadFailed: boolean
  serverBacked: boolean
  onCreate: () => void
  onRename: (project: WorkspaceProject) => void
  onDuplicate: (project: WorkspaceProject) => void
  onDelete: (project: WorkspaceProject) => void
  onOpen: (project: WorkspaceProject) => void
}) {
  return (
    <div className="page-content projects-page">
      <section className="page-heading">
        <div>
          <div className="eyebrow"><span className="eyebrow-dot" /> WORKSPACE</div>
          <h1>Projects</h1>
          <p>Organize your retrieval workflows and knowledge sources.</p>
        </div>
        <button className="button button-primary" onClick={onCreate} type="button">
          <Plus size={16} />
          New project
        </button>
      </section>

      <div className="preview-notice" role="note">
        <AlertCircle size={16} />
        <span>{serverBacked
          ? 'Project details are shared with the team. Opening a project still uses the example workflow canvas; project-specific documents and runs are not connected.'
          : 'Project actions are saved in this browser only. Backend project APIs are not connected; opening a project uses the shared example workflow canvas.'}
        </span>
      </div>

      {notice && <div className="project-notice" role="status">{notice}</div>}

      {loading ? (
        <div className="project-empty-state" role="status">Loading shared projects...</div>
      ) : loadFailed ? (
        <div className="project-empty-state" role="alert">
          Shared projects could not be loaded. Check the message above and refresh after resolving the issue.
        </div>
      ) : projects.length > 0 ? (
        <section className="projects-grid" aria-label="Projects">
          {projects.map((project) => (
            <article className="project-card" key={project.id}>
              <div className="project-card-heading">
                <span className="project-card-icon"><FolderOpen size={17} /></span>
                <span className={`project-status ${project.status}`}>
                  {project.status === 'ready' ? 'Ready' : 'Draft'}
                </span>
              </div>
              <h2>{project.name}</h2>
              <p>{project.description}</p>
              <div className="project-card-stats">
                <span><FileText size={13} /> {project.documentCount} documents</span>
                <span><GitBranch size={13} /> {project.runsThisWeek} runs this week</span>
              </div>
              <div className="project-card-updated">Updated {project.updatedLabel}</div>
              <div className="project-card-actions">
                <button
                  className="button button-secondary project-open-button"
                  onClick={() => onOpen(project)}
                  type="button"
                >
                  Open workflow <ArrowRight size={14} />
                </button>
                <button
                  className="icon-button"
                  aria-label={`Rename ${project.name}`}
                  onClick={() => onRename(project)}
                  title="Rename project"
                  type="button"
                >
                  <Pencil size={15} />
                </button>
                <button
                  className="icon-button"
                  aria-label={`Duplicate ${project.name}`}
                  onClick={() => onDuplicate(project)}
                  title="Duplicate project"
                  type="button"
                >
                  <Copy size={15} />
                </button>
                <button
                  className="icon-button project-delete-button"
                  aria-label={`Delete ${project.name}`}
                  onClick={() => onDelete(project)}
                  title="Delete project"
                  type="button"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </article>
          ))}
        </section>
      ) : (
        <section className="project-empty-state">
          <span className="empty-icon"><FolderOpen size={20} /></span>
          <h2>No projects yet</h2>
          <p>Create a project to start organizing workflows and documents.</p>
          <button className="button button-primary" onClick={onCreate} type="button">
            <Plus size={15} /> Create a project
          </button>
        </section>
      )}
    </div>
  )
}

function ProjectDialog({
  dialog,
  onClose,
  onSave,
  onRename,
  onDelete,
  serverBacked,
}: {
  dialog: ProjectDialogState
  onClose: () => void
  onSave: (name: string) => void
  onRename: (projectId: string, name: string) => void
  onDelete: (projectId: string) => void
  serverBacked: boolean
}) {
  const [name, setName] = useState(() =>
    dialog?.kind === 'rename' ? dialog.project.name : '',
  )

  if (!dialog) return null

  const activeDialog = dialog
  const isDelete = activeDialog.kind === 'delete'
  const title = activeDialog.kind === 'create'
    ? 'Create project'
    : activeDialog.kind === 'rename'
      ? 'Rename project'
      : 'Delete project?'

  function submitProjectName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmedName = name.trim()
    if (!trimmedName || isDelete) return
    if (activeDialog.kind === 'rename') {
      onRename(activeDialog.project.id, trimmedName)
    } else {
      onSave(trimmedName)
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        aria-labelledby="project-dialog-title"
        aria-modal="true"
        className="project-dialog"
        role="dialog"
      >
        <div className="project-dialog-header">
          <h2 id="project-dialog-title">{title}</h2>
          <button className="icon-button" aria-label="Close dialog" onClick={onClose} type="button">
            <X size={16} />
          </button>
        </div>
        {isDelete ? (
          <>
            <p>{serverBacked
              ? <>Delete <strong>{activeDialog.kind === 'delete' ? activeDialog.project.name : ''}</strong> from the shared server? Projects with documents or pipelines, and the shared demo project, cannot be deleted.</>
              : <>Delete <strong>{activeDialog.kind === 'delete' ? activeDialog.project.name : ''}</strong> from this browser's project list? This does not delete any server data.</>}
            </p>
            <div className="project-dialog-actions">
              <button className="button button-secondary" onClick={onClose} type="button">Cancel</button>
              <button
                className="button button-danger"
                onClick={() => {
                  if (activeDialog.kind === 'delete') onDelete(activeDialog.project.id)
                }}
                type="button"
              >
                <Trash2 size={14} /> Delete project
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={submitProjectName}>
            <label className="project-name-field" htmlFor="project-name">
              Project name
              <input
                autoFocus
                id="project-name"
                maxLength={70}
                onChange={(event) => setName(event.currentTarget.value)}
                placeholder="e.g. Support knowledge assistant"
                required
                value={name}
              />
            </label>
            <p className="project-dialog-note">
              {serverBacked ? 'This project will be shared with the team.' : 'This project will be saved locally in this browser.'}
            </p>
            <div className="project-dialog-actions">
              <button className="button button-secondary" onClick={onClose} type="button">Cancel</button>
              <button className="button button-primary" disabled={!name.trim()} type="submit">
                {activeDialog.kind === 'create' ? 'Create project' : 'Save name'}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  )
}

type SampleDocument = {
  id: string
  fileName: string
  state: 'uploaded' | 'processing' | 'indexed' | 'failed'
  description: string
  progress?: number
  pageCount?: number
  chunkCount?: number
  updatedLabel: string
  preview: string
  highlight: string
  isSample?: boolean
}

const sampleDocuments: SampleDocument[] = [
  {
    id: 'employee-handbook',
    fileName: 'Employee handbook.pdf',
    state: 'indexed',
    description: 'Ready to use in a chat workflow',
    pageCount: 18,
    chunkCount: 126,
    updatedLabel: '12 minutes ago',
    preview: 'Full-time employees receive 20 paid vacation days each year, excluding public holidays. Vacation requests should be submitted to a manager in advance.',
    highlight: '20 paid vacation days',
  },
  {
    id: 'product-guide',
    fileName: 'Product guide.pdf',
    state: 'processing',
    description: 'Extracting pages and preparing searchable chunks',
    progress: 68,
    pageCount: 24,
    updatedLabel: 'Processing now',
    preview: 'Preview becomes available after indexing is complete.',
    highlight: '',
  },
  {
    id: 'benefits-overview',
    fileName: 'Benefits overview.pdf',
    state: 'failed',
    description: 'Example parsing error — retry after backend integration',
    updatedLabel: 'Yesterday',
    preview: 'The document preview is unavailable because the sample parse failed.',
    highlight: '',
  },
]

const sampleSource = {
  fileName: 'Employee handbook.pdf',
  page: 12,
  excerpt:
    'Full-time employees receive 20 paid vacation days each year, excluding public holidays. Vacation requests should be submitted to a manager in advance.',
}

type RetrievedChunk = {
  id: string
  rank: number
  fileName: string
  page: number
  similarity: number
  section: string
  text: string
  highlight: string
}

type GroundingClaim = {
  text: string
  status: 'supported' | 'unsupported'
  sourceId?: string
}

const sampleRetrievedChunks: RetrievedChunk[] = [
  {
    id: 'chunk-1',
    rank: 1,
    fileName: sampleSource.fileName,
    page: 12,
    similarity: 0.94,
    section: 'Paid time off',
    text: sampleSource.excerpt,
    highlight: '20 paid vacation days',
  },
  {
    id: 'chunk-2',
    rank: 2,
    fileName: sampleSource.fileName,
    page: 13,
    similarity: 0.86,
    section: 'Vacation requests',
    text: "Vacation requests should be submitted to a manager in advance. Approval depends on team coverage and a manager's review.",
    highlight: 'submitted to a manager in advance',
  },
  {
    id: 'chunk-3',
    rank: 3,
    fileName: 'Holiday schedule.pdf',
    page: 3,
    similarity: 0.72,
    section: 'Company holidays',
    text: "Company holidays are listed in the annual calendar and do not deduct from an employee's vacation balance.",
    highlight: 'do not deduct',
  },
]

const sampleGroundingClaims: GroundingClaim[] = [
  {
    text: 'Full-time employees receive 20 paid vacation days per year.',
    status: 'supported',
    sourceId: 'chunk-1',
  },
  {
    text: 'Vacation requests should be submitted to a manager in advance.',
    status: 'supported',
    sourceId: 'chunk-2',
  },
  {
    text: 'All requests are approved within 48 hours.',
    status: 'unsupported',
  },
]

function HighlightedPassage({ text, highlight }: { text: string; highlight: string }) {
  const start = text.toLowerCase().indexOf(highlight.toLowerCase())
  if (start === -1) return <>{text}</>

  const end = start + highlight.length
  return (
    <>
      {text.slice(0, start)}
      <mark className="retrieval-highlight">{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  )
}

function DocumentPreviewDialog({
  document: item,
  onClose,
}: {
  document: SampleDocument
  onClose: () => void
}) {
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        aria-labelledby="document-preview-title"
        aria-modal="true"
        className="document-preview-dialog"
        role="dialog"
      >
        <div className="project-dialog-header">
          <div className="document-preview-title">
            <span className="file-type-icon"><FileText size={17} /></span>
            <div>
              <h2 id="document-preview-title">{item.fileName}</h2>
              <p>Example source preview · page 12</p>
            </div>
          </div>
          <button className="icon-button" aria-label="Close preview" onClick={onClose} type="button">
            <X size={16} />
          </button>
        </div>
        <div className="document-preview-metadata">
          <span><BookOpen size={14} /> {item.pageCount} pages</span>
          <span><Database size={14} /> {item.chunkCount} chunks</span>
          <span className="processing-badge indexed"><CheckCircle2 size={13} /> Indexed</span>
        </div>
        <div className="document-preview-page">
          <div className="document-preview-page-label">PAGE 12 · PAID TIME OFF</div>
          <p><HighlightedPassage text={item.preview} highlight={item.highlight} /></p>
        </div>
        <p className="document-preview-disclaimer">
          This is illustrative sample text, not extracted from an uploaded file.
        </p>
      </section>
    </div>
  )
}

function KnowledgeBase() {
  const fileInput = useRef<HTMLInputElement | null>(null)
  const [selectedFiles, setSelectedFiles] = useState<File[]>([])
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [documentNotice, setDocumentNotice] = useState('')
  const [apiDocuments, setApiDocuments] = useState<ApiDocument[]>([])
  const [documentsLoading, setDocumentsLoading] = useState(demoAccessEnabled)
  const [isUploading, setIsUploading] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [previewDocument, setPreviewDocument] = useState<SampleDocument | null>(null)

  useEffect(() => {
    if (!demoAccessEnabled) return
    let active = true
    apiRequest<ApiDocument[]>('api/documents')
      .then((documents) => {
        if (active) setApiDocuments(documents)
      })
      .catch((error: unknown) => {
        if (active) setUploadError(`Could not load server documents: ${getErrorMessage(error)}`)
      })
      .finally(() => {
        if (active) setDocumentsLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  async function refreshDocuments() {
    const documents = await apiRequest<ApiDocument[]>('api/documents')
    setApiDocuments(documents)
  }

  function addFiles(files: FileList | File[]) {
    const incomingFiles = Array.from(files)
    const pdfFiles = incomingFiles.filter(
      (file) => file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'),
    )
    const tooLarge = pdfFiles.filter((file) => file.size > 20 * 1024 * 1024)
    const readyFiles = pdfFiles.filter((file) => file.size <= 20 * 1024 * 1024)
    const errors = [
      pdfFiles.length !== incomingFiles.length ? 'Only PDF files are supported.' : '',
      tooLarge.length > 0 ? 'Each PDF must be 20 MB or smaller.' : '',
    ].filter(Boolean)

    setUploadError(errors.join(' '))

    if (readyFiles.length > 0) {
      setSelectedFiles((currentFiles) => [...currentFiles, ...readyFiles])
    }
  }

  async function uploadSelectedFiles() {
    if (!demoAccessEnabled || selectedFiles.length === 0 || isUploading) return
    setIsUploading(true)
    setUploadError(null)
    setDocumentNotice('')
    const uploaded = new Set<File>()
    const failures: string[] = []

    for (const file of selectedFiles) {
      try {
        await uploadPdf(file)
        uploaded.add(file)
      } catch (error) {
        failures.push(`${file.name}: ${getErrorMessage(error)}`)
      }
    }

    setSelectedFiles((currentFiles) => currentFiles.filter((file) => !uploaded.has(file)))
    try {
      await refreshDocuments()
    } catch (error) {
      failures.push(`Could not refresh the document list: ${getErrorMessage(error)}`)
    }
    if (uploaded.size > 0) {
      setDocumentNotice(`Indexed ${uploaded.size} PDF${uploaded.size === 1 ? '' : 's'} on the server.`)
    }
    if (failures.length > 0) setUploadError(failures.join(' '))
    setIsUploading(false)
  }

  async function reindexDocument(document: ApiDocument) {
    setDocumentNotice('')
    setUploadError(null)
    try {
      await apiRequest<ApiDocument>(
        `api/documents/${encodeURIComponent(document.id)}/reindex`,
        { method: 'POST' },
      )
      await refreshDocuments()
      setDocumentNotice(`Re-indexed "${document.filename}".`)
    } catch (error) {
      setUploadError(`Could not re-index "${document.filename}": ${getErrorMessage(error)}`)
    }
  }

  async function deleteDocument(document: ApiDocument) {
    if (!window.confirm(`Delete "${document.filename}" and its indexed content?`)) return
    setDocumentNotice('')
    setUploadError(null)
    try {
      await apiRequest<void>(`api/documents/${encodeURIComponent(document.id)}`, {
        method: 'DELETE',
      })
      setApiDocuments((currentDocuments) =>
        currentDocuments.filter((item) => item.id !== document.id),
      )
      setDocumentNotice(`Deleted "${document.filename}".`)
    } catch (error) {
      setUploadError(`Could not delete "${document.filename}": ${getErrorMessage(error)}`)
    }
  }

  const displayedDocuments: SampleDocument[] = demoAccessEnabled
    ? apiDocuments.map((document) => ({
      id: document.id,
      fileName: document.filename,
      state: document.status,
      description: `${formatFileSize(document.sizeBytes)} · Server document`,
      pageCount: document.pageCount ?? undefined,
      chunkCount: document.chunkCount,
      updatedLabel: formatUpdatedLabel(document.updatedAt),
      preview: '',
      highlight: '',
    }))
    : sampleDocuments.map((document) => ({ ...document, isSample: true }))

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
        <span>{demoAccessEnabled
          ? 'PDFs are uploaded to the RagKit API, indexed with Gemini embeddings, and stored in the configured server storage.'
          : 'Preview mode: files selected here are not uploaded. Configure the API URL to enable server indexing.'}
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
      {documentNotice && <div className="project-notice" role="status">{documentNotice}</div>}

      {selectedFiles.length > 0 && (
        <section className="selected-files-panel">
          <div className="list-heading">
            <div>
              <h2>Selected files</h2>
              <p>{demoAccessEnabled ? 'Upload these PDFs to the shared knowledge base.' : 'Files remain in this page preview.'}</p>
            </div>
            <span className="sample-chip">{demoAccessEnabled ? 'READY' : 'LOCAL ONLY'}</span>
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
          {demoAccessEnabled && (
            <button
              className="button button-primary"
              disabled={isUploading || selectedFiles.length === 0}
              onClick={() => void uploadSelectedFiles()}
              type="button"
            >
              {isUploading ? <Loader2 className="spinning-icon" size={15} /> : <Upload size={15} />}
              {isUploading ? 'Uploading and indexing…' : 'Upload selected PDFs'}
            </button>
          )}
        </section>
      )}

      <section className="document-library">
        <div className="list-heading">
          <div>
            <h2>Documents</h2>
            <p>{demoAccessEnabled ? 'Documents indexed in the shared knowledge base.' : 'Example document states and content metrics.'}</p>
          </div>
          <span className="sample-chip">{demoAccessEnabled ? 'SERVER DATA' : 'SAMPLE DATA'}</span>
        </div>
        {documentsLoading ? (
          <p role="status">Loading server documents…</p>
        ) : displayedDocuments.length === 0 ? (
          <div className="project-empty-state">
            <h2>No PDFs indexed yet</h2>
            <p>Upload a PDF above to add searchable knowledge.</p>
          </div>
        ) : (
        <div className="document-list" role="list">
          {displayedDocuments.map((item) => (
            <article className={`document-row ${item.state}`} key={item.id} role="listitem">
              <span className="file-type-icon"><FileText size={17} /></span>
              <span className="document-row-copy">
                <strong>{item.fileName}</strong>
                <small>{item.description}</small>
                {item.state === 'processing' && item.progress !== undefined && (
                  <span className="document-row-progress">
                    <span
                      aria-label={`Sample processing progress ${item.progress}%`}
                      aria-valuemax={100}
                      aria-valuemin={0}
                      aria-valuenow={item.progress}
                      className="progress-track"
                      role="progressbar"
                    >
                      <span style={{ width: `${item.progress}%` }} />
                    </span>
                  </span>
                )}
              </span>
              <span className={`processing-badge ${item.state}`}>
                {item.state === 'processing' && <Loader2 className="spinning-icon" size={13} />}
                {item.state === 'indexed' && <CheckCircle2 size={13} />}
                {item.state === 'failed' && <AlertCircle size={13} />}
                {item.state === 'indexed'
                  ? 'Indexed'
                  : item.state === 'processing'
                    ? 'Processing'
                    : item.state === 'uploaded'
                      ? 'Uploaded'
                      : 'Failed'}
              </span>
              <span className="document-row-metrics">
                {item.state === 'indexed'
                  ? `${item.pageCount} pages · ${item.chunkCount} chunks`
                  : item.state === 'processing'
                    ? `${item.pageCount} pages · ${item.progress}%`
                    : item.state === 'uploaded'
                      ? 'Waiting for indexing'
                      : 'No indexed content'}
              </span>
              <span className="document-row-updated">{item.updatedLabel}</span>
              <button
                className="document-preview-button"
                disabled={item.state !== 'indexed' || !item.isSample}
                onClick={() => setPreviewDocument(item)}
                type="button"
              >
                <Eye size={14} />
                {item.isSample ? 'Preview' : 'No preview'}
              </button>
              {demoAccessEnabled && (() => {
                const document = apiDocuments.find((entry) => entry.id === item.id)
                return document ? (
                  <div className="document-row-actions">
                    <button
                      className="document-row-action"
                      disabled={document.status !== 'indexed'}
                      onClick={() => void reindexDocument(document)}
                      type="button"
                    >
                      <RotateCcw size={13} />
                      Re-index
                    </button>
                    <button
                      aria-label={`Delete ${document.filename}`}
                      className="icon-button project-delete-button"
                      onClick={() => void deleteDocument(document)}
                      title={`Delete ${document.filename}`}
                      type="button"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ) : null
              })()}
            </article>
          ))}
        </div>
        )}
        <p className="document-library-disclaimer">
          {demoAccessEnabled
            ? 'Render Free uses ephemeral storage: uploaded documents may be lost after a restart or redeploy.'
            : 'Example documents are separate from PDFs selected above and do not reflect server indexing.'}
        </p>
      </section>
      {previewDocument && (
        <DocumentPreviewDialog
          document={previewDocument}
          onClose={() => setPreviewDocument(null)}
        />
      )}
    </div>
  )
}

type ChatTurn = {
  id: string
  role: 'user' | 'assistant'
  text: string
  result?: ApiChatResult
}

function ChatPlayground() {
  return demoAccessEnabled ? <ConnectedChatPlayground /> : <SampleChatPlayground />
}

function ConnectedChatPlayground() {
  const [message, setMessage] = useState('')
  const [chatError, setChatError] = useState('')
  const [messages, setMessages] = useState<ChatTurn[]>([])
  const [isSending, setIsSending] = useState(false)
  const [selectedChunkId, setSelectedChunkId] = useState('')
  const sourcePanel = useRef<HTMLElement | null>(null)
  const sourcePage = useRef<HTMLDivElement | null>(null)
  const latestResult = [...messages].reverse().find((turn) => turn.result)?.result
  const selectedChunk = latestResult?.retrievedChunks.find(
    (chunk) => chunk.chunkId === selectedChunkId,
  ) ?? latestResult?.retrievedChunks[0]
  const groundingChecks = latestResult?.groundingChecks
    ? [
      { label: 'Evidence retrieved', passed: latestResult.groundingChecks.evidenceRetrieved },
      { label: 'Evidence above threshold', passed: latestResult.groundingChecks.evidenceAboveThreshold },
      { label: 'Model supports answer', passed: latestResult.groundingChecks.modelSupported },
      { label: 'Citations present', passed: latestResult.groundingChecks.citationsPresent },
      { label: 'Citations valid', passed: latestResult.groundingChecks.citationsValid },
      { label: 'Answer is non-empty', passed: latestResult.groundingChecks.answerNonempty },
    ]
    : []

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const query = message.trim()
    if (!query || isSending) return

    setChatError('')
    setMessage('')
    setMessages((currentMessages) => [
      ...currentMessages,
      { id: String(Date.now()), role: 'user', text: query },
    ])
    setIsSending(true)
    try {
      const result = await apiRequest<ApiChatResult>('api/chat', {
        method: 'POST',
        body: { query },
      })
      setMessages((currentMessages) => [
        ...currentMessages,
        { id: `${Date.now()}-answer`, role: 'assistant', text: result.answer, result },
      ])
      setSelectedChunkId(result.retrievedChunks[0]?.chunkId ?? '')
    } catch (error) {
      setChatError(`Could not get an answer: ${getErrorMessage(error)}`)
    } finally {
      setIsSending(false)
    }
  }

  return (
    <div className="page-content chat-page">
      <section className="page-heading">
        <div>
          <div className="eyebrow"><span className="eyebrow-dot" /> ASK YOUR KNOWLEDGE</div>
          <h1>Chat playground</h1>
          <p>Ask a question and inspect the server’s retrieved evidence and citations.</p>
        </div>
      </section>

      <div className="preview-notice" role="note">
        <Activity size={16} />
        <span>Connected to the RagKit API. Responses and retrieval details below are from this request.</span>
      </div>

      <div className="chat-layout">
        <section className="chat-card">
          <div className="chat-card-header">
            <div className="chat-title">
              <span className="chat-title-icon"><MessageSquare size={16} /></span>
              <div><h2>ragKit assistant</h2><p>Live API conversation</p></div>
            </div>
            <span className="processing-badge indexed"><CheckCircle2 size={13} /> Connected</span>
          </div>

          <div className="conversation">
            {messages.length === 0
              ? <p className="chat-empty-state">Ask a question about an indexed PDF.</p>
              : messages.map((turn) => (
                <article
                  className={`message ${turn.role === 'user' ? 'user-message' : 'assistant-message'}`}
                  key={turn.id}
                >
                  <span className="message-label">{turn.role === 'user' ? 'YOU' : 'RAGKIT'}</span>
                  <p>{turn.text}</p>
                  {turn.result?.citations.map((citation) => (
                    <button
                      className="citation-chip"
                      key={`${citation.sourceId}-${citation.pageNumber}`}
                      onClick={() => {
                        const chunk = turn.result?.retrievedChunks.find(
                          (item) => item.sourceId === citation.sourceId,
                        )
                        if (chunk) setSelectedChunkId(chunk.chunkId)
                        sourcePanel.current?.scrollIntoView({ behavior: 'smooth' })
                      }}
                      type="button"
                    >
                      <FileText size={14} />
                      {citation.filename} · p. {citation.pageNumber}
                      <ArrowRight size={13} />
                    </button>
                  ))}
                </article>
              ))}
            {isSending && <p role="status">Retrieving evidence and generating an answer…</p>}
          </div>

          {chatError && (
            <div className="inline-error chat-error" role="alert">
              <AlertCircle size={16} /> {chatError}
            </div>
          )}

          <form className="chat-composer" onSubmit={(event) => void handleSubmit(event)}>
            <label className="visually-hidden" htmlFor="chat-message">Ask a question</label>
            <textarea
              id="chat-message"
              onChange={(event) => setMessage(event.currentTarget.value)}
              placeholder="Ask a question about your sources..."
              rows={2}
              value={message}
              disabled={isSending}
            />
            <div className="composer-footer">
              <span>Answers include citations and retrieved passages.</span>
              <button
                className="send-button"
                disabled={!message.trim() || isSending}
                type="submit"
                aria-label="Send question"
              >
                {isSending ? <Loader2 className="spinning-icon" size={16} /> : <Send size={16} />}
              </button>
            </div>
          </form>
        </section>

        <aside className="source-preview-card retrieval-inspector" id="source-preview" ref={sourcePanel}>
          <div className="source-preview-header">
            <div><span className="eyebrow">RETRIEVAL INSPECTOR</span><h2>Retrieved passages</h2></div>
          </div>
          <div className="retrieval-inspector-summary">
            <Search size={16} />
            <span>
              <strong>{latestResult?.retrievedChunks.length ?? 0} passages</strong>
              <small>Returned for the latest question</small>
            </span>
          </div>

          <section className="grounding-check" aria-label="Grounding check">
            <div className="grounding-check-heading">
              <div><h3>Grounding check</h3><p>Evidence and citation validation</p></div>
              <strong className={latestResult?.grounded ? 'supported' : 'unsupported'}>
                {latestResult ? (latestResult.grounded ? 'Grounded' : 'Insufficient evidence') : 'No answer yet'}
              </strong>
            </div>
            {groundingChecks.length > 0 && (
              <ul className="grounding-claim-list">
                {groundingChecks.map((check) => (
                  <li className="grounding-claim" key={check.label}>
                    {check.passed === null
                      ? <CircleHelp size={14} />
                      : check.passed
                        ? <CheckCircle2 size={14} />
                        : <AlertCircle size={14} />}
                    <div>
                      <strong>{check.label}</strong>
                      <span>{check.passed === null ? 'Not reported' : check.passed ? 'Yes' : 'No'}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="retrieved-chunks" aria-label="Ranked retrieved passages">
            <div className="retrieved-chunks-heading"><h3>Retrieved chunks</h3><span>Rank · similarity</span></div>
            <div className="retrieved-chunk-list">
              {latestResult?.retrievedChunks.map((chunk: ApiRetrievedChunk) => (
                <button
                  aria-pressed={selectedChunk?.chunkId === chunk.chunkId}
                  className={`retrieved-chunk ${selectedChunk?.chunkId === chunk.chunkId ? 'selected' : ''}`}
                  key={chunk.chunkId}
                  onClick={() => setSelectedChunkId(chunk.chunkId)}
                  type="button"
                >
                  <span className="retrieved-chunk-meta">
                    <strong>#{chunk.rank} · {chunk.filename} · p. {chunk.pageNumber}</strong>
                    <span>{chunk.similarityScore.toFixed(2)}</span>
                  </span>
                  <span className="retrieved-chunk-section">{chunk.sourceId}</span>
                  <span className="retrieved-chunk-text">{chunk.text}</span>
                </button>
              ))}
              {latestResult && latestResult.retrievedChunks.length === 0 && (
                <p className="chat-empty-state">No passages met the configured evidence threshold.</p>
              )}
            </div>
          </section>

          {selectedChunk && (
            <section className="selected-source-preview" ref={sourcePage}>
              <div className="selected-source-heading">
                <div><span className="eyebrow">SOURCE PREVIEW</span><h3>Selected passage</h3></div>
              </div>
              <div className="source-file-meta">
                <span className="file-type-icon"><FileText size={17} /></span>
                <span className="file-row-copy">
                  <span className="file-name">{selectedChunk.filename}</span>
                  <span className="file-size">Page {selectedChunk.pageNumber} · Rank {selectedChunk.rank}</span>
                </span>
              </div>
              <div className="source-page">
                <div className="source-page-label">{selectedChunk.filename.toUpperCase()} · PAGE {selectedChunk.pageNumber}</div>
                <p>{selectedChunk.text}</p>
              </div>
              <div className="source-relevance">
                <span>Similarity score · rank {selectedChunk.rank}</span>
                <strong>{selectedChunk.similarityScore.toFixed(2)}</strong>
              </div>
            </section>
          )}

          {latestResult?.timings && (
            <details className="run-data-section">
              <summary>Prompt and timing details</summary>
              <p>Total: {latestResult.timings.totalMs ?? 0} ms · Retrieval: {latestResult.timings.retrievalMs ?? 0} ms · Generation: {latestResult.timings.generationMs ?? 0} ms</p>
              {latestResult.prompt && <pre>{latestResult.prompt}</pre>}
            </details>
          )}
          <p className="source-preview-footnote">All passages, scores, citations, and timings come from the API response.</p>
        </aside>
      </div>
    </div>
  )
}

function SampleChatPlayground() {
  const [message, setMessage] = useState('')
  const [chatError, setChatError] = useState<string | null>(null)
  const [selectedChunkId, setSelectedChunkId] = useState(sampleRetrievedChunks[0].id)
  const sourcePanel = useRef<HTMLElement | null>(null)
  const sourcePage = useRef<HTMLDivElement | null>(null)
  const selectedChunk = sampleRetrievedChunks.find((chunk) => chunk.id === selectedChunkId)
    ?? sampleRetrievedChunks[0]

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
                The handbook says full-time employees receive{' '}
                <span className="claim-supported">
                  20 paid vacation days per year, excluding public holidays.
                </span>{' '}
                <span className="claim-supported">
                  Vacation requests should be submitted to a manager in advance.
                </span>{' '}
                <span className="claim-unsupported">All requests are approved within 48 hours.</span>
              </p>
              <button
                className="citation-chip"
                onClick={() => {
                  setSelectedChunkId(sampleRetrievedChunks[0].id)
                  sourcePanel.current?.scrollIntoView({ behavior: 'smooth' })
                }}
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

        <aside className="source-preview-card retrieval-inspector" id="source-preview" ref={sourcePanel}>
          <div className="source-preview-header">
            <div>
              <span className="eyebrow">RETRIEVAL INSPECTOR</span>
              <h2>Retrieved passages</h2>
            </div>
            <span className="sample-chip">SAMPLE</span>
          </div>
          <div className="retrieval-inspector-summary">
            <Search size={16} />
            <span>
              <strong>3 passages</strong>
              <small>Ranked for the example question</small>
            </span>
            <span className="sample-chip">SAMPLE</span>
          </div>

          <section className="grounding-check" aria-label="Example grounding check">
            <div className="grounding-check-heading">
              <div>
                <h3>Grounding check</h3>
                <p>Sample claim audit</p>
              </div>
              <div className="grounding-check-count">
                <span className="supported">2 supported</span>
                <span className="unsupported">1 unsupported</span>
              </div>
            </div>
            <ul className="grounding-claim-list">
              {sampleGroundingClaims.map((claim) => {
                const source = claim.sourceId
                  ? sampleRetrievedChunks.find((chunk) => chunk.id === claim.sourceId)
                  : undefined
                return (
                  <li className={`grounding-claim ${claim.status}`} key={claim.text}>
                    {claim.status === 'supported'
                      ? <CheckCircle2 size={14} />
                      : <AlertCircle size={14} />}
                    <div>
                      <strong>{claim.text}</strong>
                      {source ? (
                        <button
                          className="grounding-source-link"
                          onClick={() => {
                            setSelectedChunkId(source.id)
                            sourcePage.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                          }}
                          type="button"
                        >
                          Evidence · p. {source.page}
                          <ArrowRight size={11} />
                        </button>
                      ) : (
                        <span className="grounding-no-evidence">No supporting passage found</span>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>

          <section className="retrieved-chunks" aria-label="Ranked retrieved passages">
            <div className="retrieved-chunks-heading">
              <h3>Retrieved chunks</h3>
              <span>Rank · similarity</span>
            </div>
            <div className="retrieved-chunk-list">
              {sampleRetrievedChunks.map((chunk) => (
                <button
                  aria-pressed={selectedChunk.id === chunk.id}
                  className={`retrieved-chunk ${selectedChunk.id === chunk.id ? 'selected' : ''}`}
                  key={chunk.id}
                  onClick={() => setSelectedChunkId(chunk.id)}
                  type="button"
                >
                  <span className="retrieved-chunk-meta">
                    <strong>#{chunk.rank} · {chunk.fileName} · p. {chunk.page}</strong>
                    <span>{chunk.similarity.toFixed(2)}</span>
                  </span>
                  <span className="retrieved-chunk-section">{chunk.section}</span>
                  <span className="retrieved-chunk-text">
                    <HighlightedPassage text={chunk.text} highlight={chunk.highlight} />
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section className="selected-source-preview" ref={sourcePage}>
            <div className="selected-source-heading">
              <div>
                <span className="eyebrow">SOURCE PREVIEW</span>
                <h3>Selected passage</h3>
              </div>
              <span className="sample-chip">EXAMPLE</span>
            </div>
            <div className="source-file-meta">
              <span className="file-type-icon"><FileText size={17} /></span>
              <span className="file-row-copy">
                <span className="file-name">{selectedChunk.fileName}</span>
                <span className="file-size">{selectedChunk.section} · Page {selectedChunk.page}</span>
              </span>
            </div>
            <div className="source-page">
              <div className="source-page-label">{selectedChunk.fileName.toUpperCase()} · PAGE {selectedChunk.page}</div>
              <p>
                <HighlightedPassage text={selectedChunk.text} highlight={selectedChunk.highlight} />
              </p>
            </div>
            <div className="source-relevance">
              <span>Similarity score · rank {selectedChunk.rank}</span>
              <strong>{selectedChunk.similarity.toFixed(2)}</strong>
            </div>
          </section>
          <p className="source-preview-footnote">
            Passages, scores, and grounding checks are illustrative sample data; retrieval is not connected.
          </p>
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

type WorkflowBuilderProps = {
  nodes: WorkflowNode[]
  edges: Edge[]
  onNodesChange: OnNodesChange<WorkflowNode>
  onEdgesChange: OnEdgesChange<Edge>
  onConnect: (connection: Connection) => void
  onAddNode: (type: PipelineNodeType, position: { x: number; y: number }) => string
  onUpdateNodeConfig: (nodeId: string, key: string, value: string | number) => void
  workflowName: string
  onWorkflowNameChange: (name: string) => void
  workflowDirty: boolean
  workflowHasSaved: boolean
  workflowNotice: string
  onSave: () => void
  onMarkDirty: () => void
  onNotice: (message: string) => void
}

function WorkflowBuilder(props: WorkflowBuilderProps) {
  return (
    <ReactFlowProvider>
      <WorkflowBuilderCanvas {...props} />
    </ReactFlowProvider>
  )
}

function WorkflowBuilderCanvas({
  nodes,
  edges,
  onNodesChange,
  onEdgesChange,
  onConnect,
  onAddNode,
  onUpdateNodeConfig,
  workflowName,
  onWorkflowNameChange,
  workflowDirty,
  workflowHasSaved,
  workflowNotice,
  onSave,
  onMarkDirty,
  onNotice,
}: WorkflowBuilderProps) {
  const { fitView, getViewport, screenToFlowPosition } = useReactFlow<WorkflowNode>()
  const nodesInitialized = useNodesInitialized()
  const flowAreaRef = useRef<HTMLDivElement>(null)
  const paletteDrag = useRef<{
    type: PipelineNodeType
    startX: number
    startY: number
    moved: boolean
  } | null>(null)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [showDebug, setShowDebug] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [viewMode, setViewMode] = useState<'builder' | 'execution'>('builder')
  const [isLogOpen, setIsLogOpen] = useState(false)
  const [isReplaying, setIsReplaying] = useState(false)
  const [runQuery, setRunQuery] = useState('')
  const [executionStatus, setExecutionStatus] = useState<ApiExecution['status'] | 'idle'>('idle')
  const [execution, setExecution] = useState<ApiExecution | null>(null)
  const [executionTrace, setExecutionTrace] = useState<ApiNodeTrace[]>([])
  const [traceStep, setTraceStep] = useState(
    initialNodes.findIndex((node) => node.data.pipelineType === 'llm'),
  )
  const failureNodeIndex = Math.max(
    0,
    nodes.findIndex((node) => node.data.pipelineType === 'llm'),
  )
  const activeNode = nodes.find((node) => node.id === selectedNodeId)
  const payload = createPipelinePayload(workflowName, nodes, edges)
  const workflowJSON = JSON.stringify(payload, null, 2)
  const traceByNodeId = new Map(executionTrace.map((trace) => [trace.nodeId, trace]))
  const runtimeNodes = nodes.map((node, index) => {
    const trace = traceByNodeId.get(node.id)
    const run: SampleNodeRun = demoAccessEnabled
      ? trace
        ? {
          status: trace.status,
          duration: `${(trace.durationMs / 1000).toFixed(2)} s`,
          input: JSON.stringify(trace.input, null, 2),
          output: JSON.stringify(trace.output, null, 2) ?? 'No output',
          error: trace.error ?? undefined,
        }
        : {
          status: 'pending',
          duration: '—',
          input: 'Waiting for execution',
          output: 'Not run',
        }
      : getSampleNodeRun(node, index, traceStep, isReplaying, failureNodeIndex)
    return { ...node, data: { ...node.data, run } }
  })
  const runtimeActiveNode = runtimeNodes.find((node) => node.id === selectedNodeId)

  useEffect(() => {
    if (!nodesInitialized) return
    const frame = requestAnimationFrame(() => {
      void fitView({ padding: 0.2, maxZoom: 1.1, duration: 180 })
    })
    return () => cancelAnimationFrame(frame)
  }, [fitView, nodesInitialized, viewMode])

  useEffect(() => {
    if (!nodesInitialized || !flowAreaRef.current) return
    let previousWidth = flowAreaRef.current.clientWidth
    let previousHeight = flowAreaRef.current.clientHeight
    let frame = 0
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (Math.abs(width - previousWidth) < 1 && Math.abs(height - previousHeight) < 1) return
      previousWidth = width
      previousHeight = height
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        void fitView({ padding: 0.2, maxZoom: 1.1, duration: 180 })
      })
    })
    observer.observe(flowAreaRef.current)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [fitView, nodesInitialized])

  useEffect(() => {
    if (!isReplaying) return

    const timer = window.setTimeout(() => {
      if (traceStep >= failureNodeIndex) {
        setIsReplaying(false)
      } else {
        setTraceStep((currentStep) => currentStep + 1)
      }
    }, 650)

    return () => window.clearTimeout(timer)
  }, [failureNodeIndex, isReplaying, traceStep])

  function showExecutionView() {
    setViewMode('execution')
    if (demoAccessEnabled) {
      setSelectedNodeId(executionTrace.find((trace) => trace.status === 'failed')?.nodeId ?? nodes[0]?.id ?? null)
      return
    }
    setTraceStep(failureNodeIndex)
    setIsReplaying(false)
    setShowDebug(false)
    const failedNode = nodes.find((node) => node.data.pipelineType === 'llm')
    setSelectedNodeId(failedNode?.id ?? null)
  }

  function replaySampleTrace() {
    if (demoAccessEnabled) {
      void runPipeline()
      return
    }
    setTraceStep(0)
    setIsReplaying(true)
    setSelectedNodeId(nodes[0]?.id ?? null)
  }

  function addNodeAtCenter(type: PipelineNodeType) {
    const bounds = flowAreaRef.current?.getBoundingClientRect()
    const viewport = getViewport()
    const center = bounds
      ? {
        x: (bounds.width / 2 - viewport.x) / viewport.zoom,
        y: (bounds.height / 2 - viewport.y) / viewport.zoom,
      }
      : { x: 100, y: 100 }

    const nodeId = onAddNode(type, {
      x: center.x + (nodes.length % 4) * 28,
      y: center.y + (nodes.length % 4) * 28,
    })
    setSelectedNodeId(nodeId)
    setShowDebug(false)
  }

  function handlePalettePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = paletteDrag.current
    if (!drag || drag.moved) return

    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 6) {
      drag.moved = true
    }

    const bounds = flowAreaRef.current?.getBoundingClientRect()
    const isOverCanvas = Boolean(
      drag.moved
      && bounds
      && event.clientX >= bounds.left
      && event.clientX <= bounds.right
      && event.clientY >= bounds.top
      && event.clientY <= bounds.bottom,
    )
    setDragOver((current) => current === isOverCanvas ? current : isOverCanvas)
  }

  function handlePalettePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = paletteDrag.current
    paletteDrag.current = null
    setDragOver(false)
    const bounds = flowAreaRef.current?.getBoundingClientRect()
    if (
      !drag?.moved
      || !bounds
      || event.clientX < bounds.left
      || event.clientX > bounds.right
      || event.clientY < bounds.top
      || event.clientY > bounds.bottom
    ) {
      return
    }

    const nodeId = onAddNode(
      drag.type,
      screenToFlowPosition({ x: event.clientX, y: event.clientY }),
    )
    setSelectedNodeId(nodeId)
    setShowDebug(false)
  }

  function handleNodesChange(changes: NodeChangeset<WorkflowNode>) {
    onNodesChange(changes)
    if (changes.toArray().some((change) => change.type !== 'select' && change.type !== 'dimensions')) {
      onMarkDirty()
    }
  }

  function handleEdgesChange(changes: EdgeChangeset<Edge>) {
    onEdgesChange(changes)
    if (changes.toArray().some((change) => change.type !== 'select')) onMarkDirty()
  }

  function deleteSelectedNode() {
    if (!activeNode) return
    onNodesChange(new NodeChangeset([{ type: 'remove', id: activeNode.id }]))
    onEdgesChange(new EdgeChangeset(edges
      .filter((edge) => edge.source === activeNode.id || edge.target === activeNode.id)
      .map((edge) => ({ type: 'remove' as const, id: edge.id }))))
    setSelectedNodeId(null)
    onMarkDirty()
  }

  async function handleTest() {
    const issues = validateWorkflow(nodes, edges)
    if (issues.length) {
      onNotice(`Local validation found issues: ${issues.join(' ')}`)
      return
    }
    if (!demoAccessEnabled) {
      onNotice(`Local checks passed for ${nodes.length} nodes and ${edges.length} connections. This did not run the pipeline.`)
      return
    }
    try {
      const result = await apiRequest<{ valid: boolean; executionOrder: string[] }>(
        'api/pipelines/validate',
        { method: 'POST', body: payload },
      )
      onNotice(`Backend validation passed. Execution order: ${result.executionOrder.join(' → ')}.`)
    } catch (error) {
      onNotice(`Backend validation failed: ${getErrorMessage(error)}`)
    }
  }

  async function runPipeline() {
    if (!demoAccessEnabled) {
      onNotice('Run is unavailable until the backend is connected. No run was started.')
      return
    }
    const issues = validateWorkflow(nodes, edges)
    if (issues.length) {
      onNotice(`Fix these workflow issues before running: ${issues.join(' ')}`)
      return
    }
    if (!runQuery.trim()) {
      onNotice('Enter a question for the pipeline before running it.')
      return
    }

    setExecution(null)
    setExecutionTrace([])
    setExecutionStatus('running')
    setViewMode('execution')
    setIsReplaying(false)
    onNotice('Validating and saving the workflow, then starting the pipeline…')

    try {
      await apiRequest('api/pipelines/validate', { method: 'POST', body: payload })
      await apiRequest('api/pipelines', { method: 'POST', body: payload })
      const result = await streamPipelineRun(
        payload.id,
        { query: runQuery.trim() },
        (trace) => {
          setExecutionTrace((current) => [
            ...current.filter((item) => item.nodeId !== trace.nodeId),
            trace,
          ])
          setSelectedNodeId(trace.nodeId)
        },
      )
      setExecution(result)
      setExecutionTrace(result.trace)
      setExecutionStatus(result.status)
      onNotice(
        result.status === 'completed'
          ? `Pipeline completed in ${((result.durationMs ?? 0) / 1000).toFixed(2)} seconds.`
          : `Pipeline ${result.status}${result.error ? `: ${result.error}` : '.'}`,
      )
    } catch (error) {
      setExecutionStatus('failed')
      onNotice(`Pipeline run failed: ${getErrorMessage(error)}`)
    }
  }

  const noticeIsError = /could not|invalid|missing node|found issues/i.test(workflowNotice)

  return (
    <div className="page-content workflow-page">
      <section className="workflow-header">
        <div>
          <div className="eyebrow"><span className="eyebrow-dot" /> VISUAL PIPELINE</div>
          <h1>Workflow builder</h1>
          <p>Arrange pipeline steps, configure nodes, and validate your flow.</p>
        </div>
      </section>
      <div className="workflow-view-switch" role="tablist" aria-label="Workflow view">
        <button
          aria-selected={viewMode === 'builder'}
          className={viewMode === 'builder' ? 'active' : ''}
          onClick={() => setViewMode('builder')}
          role="tab"
          type="button"
        >
          <Workflow size={14} />
          Builder
        </button>
        <button
          aria-selected={viewMode === 'execution'}
          className={viewMode === 'execution' ? 'active' : ''}
          onClick={showExecutionView}
          role="tab"
          type="button"
        >
          <Activity size={14} />
          Execution view
        </button>
      </div>
      <section className="canvas-card">
        <div className="canvas-toolbar">
          <div className="canvas-title">
            <span className="canvas-title-icon">
              {viewMode === 'execution' ? <Activity size={15} /> : <Workflow size={15} />}
            </span>
            {viewMode === 'builder' ? (
              <>
                <label className="visually-hidden" htmlFor="workflow-name">Workflow name</label>
                <input
                  id="workflow-name"
                  className="workflow-name-input"
                  onChange={(event) => onWorkflowNameChange(event.currentTarget.value)}
                  value={workflowName}
                />
                <span className="draft-badge">{workflowDirty ? 'UNSAVED' : 'DRAFT'}</span>
              </>
            ) : (
              <>
                <span>{workflowName}</span>
                {!demoAccessEnabled && <span className="sample-chip">EXAMPLE TRACE</span>}
              </>
            )}
          </div>
          {viewMode === 'builder' ? (
            <div className="canvas-actions">
              <span className="canvas-save-state">
                <span className={`status-dot ${workflowDirty ? 'status-dot-dirty' : ''}`} />
                {workflowDirty ? 'Unsaved changes' : workflowHasSaved ? 'Saved locally' : 'Example workflow'}
              </span>
              <button className="button button-secondary button-small" onClick={onSave} type="button">
                <Save size={14} />
                Save
              </button>
              {demoAccessEnabled && (
                <>
                  <label className="visually-hidden" htmlFor="workflow-run-query">Question to run</label>
                  <input
                    className="workflow-run-query"
                    id="workflow-run-query"
                    onChange={(event) => setRunQuery(event.currentTarget.value)}
                    placeholder="Question to run with indexed PDFs"
                    value={runQuery}
                  />
                </>
              )}
              <button className="button button-secondary button-small" onClick={handleTest} type="button">
                <FlaskConical size={14} />
                Test
              </button>
              <button
                className={`button button-secondary button-small ${showDebug ? 'debug-button-active' : ''}`}
                aria-pressed={showDebug}
                onClick={() => setShowDebug((current) => !current)}
                type="button"
              >
                <Bug size={14} />
                Debug
              </button>
              <button
                className="button button-primary button-small"
                disabled={demoAccessEnabled && executionStatus === 'running'}
                onClick={() => void runPipeline()}
                title={demoAccessEnabled ? 'Save and run this pipeline on the backend.' : 'Execution is not connected yet.'}
                type="button"
              >
                {demoAccessEnabled && executionStatus === 'running'
                  ? <Loader2 className="spinning-icon" size={14} />
                  : <Play size={14} />}
                {demoAccessEnabled && executionStatus === 'running' ? 'Running…' : 'Run'}
              </button>
            </div>
          ) : (
            <div className="canvas-actions runtime-toolbar-actions">
              <span className="runtime-run-state">
                <span className={`run-status-dot ${demoAccessEnabled ? executionStatus : isReplaying ? 'running' : 'failed'}`} />
                {demoAccessEnabled
                  ? executionStatus === 'idle' ? 'No run yet' : `Run ${executionStatus}`
                  : isReplaying ? 'Replaying example' : 'Example run failed'}
              </span>
              <button
                className="button button-secondary button-small"
                disabled={demoAccessEnabled ? executionStatus === 'running' : isReplaying}
                onClick={replaySampleTrace}
                type="button"
              >
                {(demoAccessEnabled ? executionStatus === 'running' : isReplaying)
                  ? <Loader2 className="spinning-icon" size={14} />
                  : <RotateCcw size={14} />}
                {demoAccessEnabled
                  ? executionStatus === 'running' ? 'Running…' : 'Run again'
                  : isReplaying ? 'Replaying…' : 'Replay example'}
              </button>
            </div>
          )}
        </div>
        {viewMode === 'execution' && (
          <div className="runtime-preview-notice">
            <Activity size={14} />
            <span>{demoAccessEnabled
              ? execution
                ? `Execution ${execution.id} · ${execution.durationMs ?? 0} ms total`
                : 'Run the workflow to stream real node states, inputs, outputs, and errors from the backend.'
              : 'This is a simulated trace for the UI preview. It does not represent a real backend execution.'}
            </span>
          </div>
        )}
        {workflowNotice && (
          <div
            className={`workflow-feedback ${noticeIsError ? 'workflow-feedback-error' : ''}`}
            role={noticeIsError ? 'alert' : 'status'}
          >
            {noticeIsError ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
            <span>{workflowNotice}</span>
            <button
              aria-label="Dismiss workflow message"
              className="workflow-feedback-dismiss"
              onClick={() => onNotice('')}
              type="button"
            >
              <X size={14} />
            </button>
          </div>
        )}
        <div
          className="workflow-editor-grid"
          onPointerCancel={() => {
            paletteDrag.current = null
          }}
          onPointerMove={handlePalettePointerMove}
          onPointerUp={handlePalettePointerUp}
        >
          {viewMode === 'builder' ? (
            <aside className="node-library" aria-label="Node library">
              <div className="editor-panel-heading">
                <div>
                  <h2>Node library</h2>
                  <p>Drag a step onto the canvas</p>
                </div>
                <span className="node-count">{nodeCatalog.length}</span>
              </div>
              <div className="node-library-list">
                {nodeCategories.map((category) => (
                  <section className="node-category" key={category}>
                    <h3>{category}</h3>
                    {nodeCatalog
                      .filter((definition) => definition.category === category)
                      .map((definition) => {
                        const Icon = definition.icon
                        return (
                          <button
                            className="node-library-item"
                            key={definition.type}
                            onClick={() => addNodeAtCenter(definition.type)}
                            onPointerDown={(event) => {
                              if (event.pointerType !== 'mouse' || event.button !== 0) return
                              paletteDrag.current = {
                                type: definition.type,
                                startX: event.clientX,
                                startY: event.clientY,
                                moved: false,
                              }
                            }}
                            title={`${definition.description} Click to add or drag onto the canvas.`}
                            type="button"
                          >
                            <span className="node-library-icon"><Icon size={15} /></span>
                            <span className="node-library-copy">
                              <span>{definition.label}</span>
                              <small>{definition.description}</small>
                            </span>
                            <Plus size={13} className="node-library-add" />
                          </button>
                        )
                      })}
                  </section>
                ))}
              </div>
            </aside>
          ) : (
            <RuntimeSummary
              nodes={runtimeNodes}
              isReplaying={isReplaying}
              isLive={demoAccessEnabled}
              status={executionStatus}
              execution={execution}
            />
          )}

          <div
            className={`flow-area ${dragOver ? 'flow-area-drag-over' : ''}`}
            ref={flowAreaRef}
          >
            <ReactFlow
              nodes={viewMode === 'execution' ? runtimeNodes : nodes}
              edges={edges}
              nodeTypes={workflowNodeTypes}
              onNodesChange={viewMode === 'builder' ? handleNodesChange : undefined}
              onEdgesChange={viewMode === 'builder' ? handleEdgesChange : undefined}
              onConnect={viewMode === 'builder' ? onConnect : undefined}
              isValidConnection={(connection) => connection.source !== connection.target}
              onNodeClick={(_, node) => {
                setSelectedNodeId(node.id)
                setShowDebug(false)
              }}
              onPaneClick={() => setSelectedNodeId(null)}
              deleteKeyCode={viewMode === 'builder' ? ['Backspace', 'Delete'] : null}
              nodesDraggable={viewMode === 'builder'}
              nodesConnectable={viewMode === 'builder'}
              minZoom={0.25}
              fitView
              fitViewOptions={{ padding: 0.2 }}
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
            <div className="canvas-hint">
              {viewMode === 'builder'
                ? 'Drag nodes to arrange · Connect handles · Select a node to configure · Delete removes selection'
                : 'Select a node to inspect its example input, output, and execution details'}
            </div>
          </div>

          <aside
            className={`node-inspector ${viewMode === 'execution' ? 'runtime-node-inspector' : ''}`}
            aria-label={viewMode === 'execution' ? 'Node run details' : showDebug ? 'Workflow debug view' : 'Node configuration'}
          >
            {viewMode === 'execution' ? (
              runtimeActiveNode
                ? <NodeRunDetails node={runtimeActiveNode} isLive={demoAccessEnabled} />
                : <div className="inspector-empty">
                  <span className="inspector-empty-icon"><Activity size={17} /></span>
                  <h2>Select a run step</h2>
                  <p>Choose a node in the graph or execution log to inspect its inputs and outputs.</p>
                </div>
            ) : showDebug ? (
              <div className="debug-view">
                <div className="editor-panel-heading">
                  <div>
                    <h2>Workflow JSON</h2>
                    <p>Pipeline schema preview</p>
                  </div>
                  <span className="sample-chip">{demoAccessEnabled ? 'SERVER' : 'LOCAL'}</span>
                </div>
                <pre>{workflowJSON}</pre>
                <p className="inspector-footnote">{demoAccessEnabled
                  ? 'This JSON is validated and saved to the backend when you save or run the workflow.'
                  : 'This preview follows the shared pipeline shape. It has not been submitted to the backend.'}
                </p>
              </div>
            ) : activeNode ? (
              <NodeConfiguration
                key={activeNode.id}
                node={activeNode}
                onDelete={deleteSelectedNode}
                onUpdate={onUpdateNodeConfig}
              />
            ) : (
              <div className="inspector-empty">
                <span className="inspector-empty-icon"><Settings size={17} /></span>
                <h2>Configure a node</h2>
                <p>Select a node on the canvas to edit its settings. You can also delete it from here.</p>
                <div className="inspector-summary">
                  <span>Nodes <strong>{nodes.length}</strong></span>
                  <span>Connections <strong>{edges.length}</strong></span>
                </div>
              </div>
            )}
          </aside>
        </div>
        {viewMode === 'execution' && (
          <ExecutionLog
            nodes={runtimeNodes}
            isOpen={isLogOpen}
            isLive={demoAccessEnabled}
            onToggle={() => setIsLogOpen((current) => !current)}
            onSelectNode={setSelectedNodeId}
          />
        )}
      </section>
    </div>
  )
}

function PipelineCanvasNode({ data, selected }: NodeProps<WorkflowNode>) {
  const definition = getNodeDefinition(data.pipelineType)
  const Icon = definition.icon
  const run = data.run

  return (
    <div className="pipeline-node">
      <div className={`pipeline-node-card ${selected ? 'pipeline-node-selected' : ''} ${run ? `pipeline-node-${run.status}` : ''}`}>
        <Handle className="pipeline-node-handle" type="target" position={Position.Left} />
        <span className="pipeline-node-icon"><Icon size={15} /></span>
        <span className="pipeline-node-copy">
          <strong>{data.label}</strong>
          <small>{definition.category}</small>
        </span>
        <Handle className="pipeline-node-handle" type="source" position={Position.Right} />
      </div>
      {run && (
        <div className={`pipeline-node-runtime-meta status-text-${run.status}`}>
          <span><RunStatusIcon status={run.status} />{run.status}</span>
          <span><Clock3 size={11} />{run.duration}</span>
        </div>
      )}
    </div>
  )
}

const workflowNodeTypes = { pipeline: PipelineCanvasNode }

function RunStatusIcon({ status }: { status: NodeRunStatus }) {
  if (status === 'completed') return <CheckCircle2 size={12} />
  if (status === 'running') return <Loader2 className="spinning-icon" size={12} />
  if (status === 'failed') return <AlertCircle size={12} />
  return <Clock3 size={12} />
}

function RuntimeSummary({
  nodes,
  isReplaying,
  isLive,
  status,
  execution,
}: {
  nodes: WorkflowNode[]
  isReplaying: boolean
  isLive: boolean
  status: ApiExecution['status'] | 'idle'
  execution: ApiExecution | null
}) {
  const completed = nodes.filter((node) => node.data.run?.status === 'completed').length
  const failed = nodes.filter((node) => node.data.run?.status === 'failed').length
  const running = nodes.filter((node) => node.data.run?.status === 'running').length
  const pending = nodes.filter((node) => node.data.run?.status === 'pending').length

  return (
    <aside className="node-library runtime-run-summary" aria-label="Execution summary">
      <div className="editor-panel-heading">
        <div>
          <h2>{isLive ? 'Run summary' : 'Example run'}</h2>
          <p>{isLive ? 'Backend execution trace' : 'Simulated execution trace'}</p>
        </div>
        {!isLive && <span className="sample-chip">SAMPLE</span>}
      </div>
      <div className="runtime-run-card">
        <span className="runtime-run-card-icon">
          {status === 'completed' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
        </span>
        <div>
            <strong>
              {isLive
                ? status === 'idle'
                  ? 'No execution yet'
                  : status === 'running'
                    ? 'Execution in progress'
                    : status === 'failed'
                      ? `Failed${nodes.find((node) => node.data.run?.status === 'failed')?.data.label
                        ? ` at ${nodes.find((node) => node.data.run?.status === 'failed')?.data.label}`
                        : ''}`
                      : 'Execution completed'
                : isReplaying
                  ? 'In progress'
                  : `Failed at ${nodes.find((node) => node.data.run?.status === 'failed')?.data.label ?? 'node'}`}
            </strong>
          <small>{isLive ? execution?.id ?? 'Run the workflow to see the execution ID.' : isReplaying ? 'Replaying sample events' : 'Run · example-024'}</small>
        </div>
      </div>
      <div className="runtime-summary-stats">
        <div><span className="summary-status completed" />Completed<strong>{completed}</strong></div>
        <div><span className="summary-status running" />Running<strong>{running}</strong></div>
        <div><span className="summary-status failed" />Failed<strong>{failed}</strong></div>
        <div><span className="summary-status pending" />Pending<strong>{pending}</strong></div>
      </div>
      <div className="runtime-run-meta">
        <span><Clock3 size={13} /> Total duration</span>
        <strong>{isLive
          ? execution
            ? `${((execution.durationMs ?? 0) / 1000).toFixed(2)} s`
            : '—'
          : isReplaying ? '00:00…' : '4.70 s'}
        </strong>
      </div>
      <p className="runtime-summary-note">{isLive
        ? execution?.error ?? 'Node events and outputs are shown as they arrive from the API.'
        : 'All run details shown here are illustrative sample data.'}
      </p>
    </aside>
  )
}

function NodeRunDetails({ node, isLive }: { node: WorkflowNode; isLive: boolean }) {
  const run: SampleNodeRun = node.data.run ?? {
    ...sampleRunDetails[node.data.pipelineType],
    status: 'pending',
  }
  const definition = getNodeDefinition(node.data.pipelineType)
  const Icon = definition.icon

  return (
    <div className="node-run-details">
      <div className="editor-panel-heading">
        <div>
          <h2>Node run details</h2>
          <p>{isLive ? 'Selected step · backend trace' : 'Selected step · example trace'}</p>
        </div>
      </div>
      <div className="selected-node-heading">
        <span className="node-library-icon"><Icon size={16} /></span>
        <span>
          <strong>{node.data.label}</strong>
          <small>{definition.type}</small>
        </span>
      </div>
      <div className={`runtime-detail-status ${run.status}`}>
        <RunStatusIcon status={run.status} />
        <span>{run.status}</span>
        <strong>{run.duration}</strong>
      </div>
      <section className="run-data-section">
        <h3>Input</h3>
        <pre>{run.input}</pre>
      </section>
      <section className="run-data-section">
        <h3>{run.status === 'failed' ? 'Last output' : 'Output'}</h3>
        <pre>{run.output}</pre>
      </section>
      {run.error && (
        <div className="run-error-detail" role="note">
          <AlertCircle size={14} />
          <span>{run.error}</span>
        </div>
      )}
      <p className="inspector-footnote">{isLive
        ? 'Input, output, status, timing, and errors are reported by this backend execution.'
        : 'Sample values only; actual node I/O will appear after backend execution is connected.'}
      </p>
    </div>
  )
}

function ExecutionLog({
  nodes,
  isOpen,
  isLive,
  onToggle,
  onSelectNode,
}: {
  nodes: WorkflowNode[]
  isOpen: boolean
  isLive: boolean
  onToggle: () => void
  onSelectNode: (nodeId: string) => void
}) {
  return (
    <section className={`execution-log-drawer ${isOpen ? 'open' : ''}`}>
      <button
        aria-expanded={isOpen}
        className="execution-log-toggle"
        onClick={onToggle}
        type="button"
      >
        <span className="execution-log-title">
          <PanelBottom size={15} />
          Execution log
          {!isLive && <span className="sample-chip">SAMPLE</span>}
        </span>
        <span className="execution-log-toggle-copy">{isOpen ? 'Hide log' : 'Show log'}</span>
        <ChevronDown className={isOpen ? 'log-chevron open' : 'log-chevron'} size={15} />
      </button>
      {isOpen && (
        <div className="execution-log-entries" role="list" aria-label={isLive ? 'Execution events' : 'Example execution events'}>
          {nodes.map((node) => {
            const run: SampleNodeRun = node.data.run ?? {
              ...sampleRunDetails[node.data.pipelineType],
              status: 'pending',
            }
            const message = run.status === 'failed'
              ? run.error ?? 'Step failed.'
              : run.status === 'running'
                ? isLive ? 'Step is currently running.' : 'Step is currently running in this simulated replay.'
                : run.status === 'pending'
                  ? 'Waiting for upstream steps.'
                  : run.output

            return (
              <button
                className={`execution-log-entry ${run.status}`}
                key={node.id}
                onClick={() => onSelectNode(node.id)}
                role="listitem"
                type="button"
              >
                <span className="execution-log-time">{run.status === 'pending' ? '--:--' : run.duration}</span>
                <RunStatusIcon status={run.status} />
                <strong>{node.data.label}</strong>
                <span className="execution-log-message">{message}</span>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}

function NodeConfiguration({
  node,
  onDelete,
  onUpdate,
}: {
  node: WorkflowNode
  onDelete: () => void
  onUpdate: (nodeId: string, key: string, value: string | number) => void
}) {
  const definition = getNodeDefinition(node.data.pipelineType)
  const Icon = definition.icon
  const [availableDocuments, setAvailableDocuments] = useState<ApiDocument[]>([])
  const [documentsLoading, setDocumentsLoading] = useState(
    demoAccessEnabled && node.data.pipelineType === 'document_loader',
  )
  const [documentsError, setDocumentsError] = useState('')
  const [refreshVersion, setRefreshVersion] = useState(0)

  function refreshDocuments() {
    if (!demoAccessEnabled) return
    setDocumentsLoading(true)
    setDocumentsError('')
    setRefreshVersion((currentVersion) => currentVersion + 1)
  }

  useEffect(() => {
    if (!demoAccessEnabled || node.data.pipelineType !== 'document_loader') return

    let active = true
    apiRequest<ApiDocument[]>('api/documents')
      .then((documents) => {
        if (active) {
          setAvailableDocuments(documents.filter((document) => document.status === 'indexed'))
          setDocumentsError('')
        }
      })
      .catch((error: unknown) => {
        if (active) setDocumentsError(`Could not load indexed PDFs: ${getErrorMessage(error)}`)
      })
      .finally(() => {
        if (active) setDocumentsLoading(false)
      })

    return () => {
      active = false
    }
  }, [node.id, node.data.pipelineType, refreshVersion])

  return (
    <div className="node-configuration">
      <div className="editor-panel-heading">
        <div>
          <h2>Node settings</h2>
          <p>Configure this workflow step</p>
        </div>
      </div>
      <div className="selected-node-heading">
        <span className="node-library-icon"><Icon size={16} /></span>
        <span>
          <strong>{definition.label}</strong>
          <small>{definition.type}</small>
        </span>
      </div>
      <p className="node-description">{definition.description}</p>
      <div className="config-fields">
        {definition.fields.map((field) => {
          const value = node.data.config[field.key] ?? field.defaultValue
          if (field.type === 'documents') {
            const selectedIds = String(value).split(',').map((id) => id.trim()).filter(Boolean)
            const unavailableIds = selectedIds.filter(
              (id) => !availableDocuments.some((document) => document.id === id),
            )
            return (
              <section className="config-document-picker" key={field.key}>
                <div className="config-document-picker-heading">
                  <span>{field.label}</span>
                  {demoAccessEnabled && (
                    <button
                      className="config-document-refresh"
                      disabled={documentsLoading}
                      onClick={() => void refreshDocuments()}
                      type="button"
                    >
                      {documentsLoading ? 'Refreshing…' : 'Refresh'}
                    </button>
                  )}
                </div>
                <p>{field.description}</p>
                {!demoAccessEnabled ? (
                  <p className="config-document-state" role="note">
                    Connect the frontend to the API to choose indexed PDFs. Leave this filter empty to use all indexed PDFs.
                  </p>
                ) : documentsLoading && availableDocuments.length === 0 ? (
                  <p className="config-document-state" role="status">Loading indexed PDFs…</p>
                ) : documentsError ? (
                  <p className="config-document-state config-document-error" role="alert">{documentsError}</p>
                ) : availableDocuments.length === 0 ? (
                  <p className="config-document-state" role="status">
                    No indexed PDFs yet. Upload documents in Knowledge base, then refresh.
                  </p>
                ) : (
                  <div className="config-document-list">
                    {availableDocuments.map((document) => (
                      <label className="config-document-option" key={document.id}>
                        <input
                          checked={selectedIds.includes(document.id)}
                          onChange={(event) => {
                            const nextIds = event.currentTarget.checked
                              ? [...selectedIds, document.id]
                              : selectedIds.filter((id) => id !== document.id)
                            onUpdate(node.id, field.key, [...new Set(nextIds)].join(','))
                          }}
                          type="checkbox"
                        />
                        <span>
                          <strong>{document.filename}</strong>
                          <small>{document.pageCount ?? '—'} pages · {document.chunkCount} chunks</small>
                        </span>
                      </label>
                    ))}
                  </div>
                )}
                {demoAccessEnabled
                  && !documentsLoading
                  && !documentsError
                  && unavailableIds.length > 0 && (
                  <div className="config-document-state config-document-error" role="alert">
                    One or more selected PDFs are no longer indexed.
                    <button
                      className="config-document-refresh"
                      onClick={() => onUpdate(node.id, field.key, '')}
                      type="button"
                    >
                      Clear selection
                    </button>
                  </div>
                )}
              </section>
            )
          }
          return (
            <label className="config-field" key={field.key}>
              <span>{field.label}</span>
              {field.type === 'textarea' ? (
                <textarea
                  onChange={(event) => onUpdate(node.id, field.key, event.currentTarget.value)}
                  rows={5}
                  value={String(value)}
                />
              ) : field.type === 'select' ? (
                <select
                  onChange={(event) => onUpdate(node.id, field.key, event.currentTarget.value)}
                  value={String(value)}
                >
                  {field.options?.map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              ) : (
                <input
                  max={field.max}
                  min={field.min}
                  onChange={(event) => {
                    const inputValue = event.currentTarget.value
                    onUpdate(node.id, field.key, field.type === 'number' && inputValue !== ''
                      ? Number(inputValue)
                      : inputValue)
                  }}
                  placeholder={field.type === 'text' ? 'Enter a value' : undefined}
                  type={field.type === 'number' ? 'number' : 'text'}
                  value={String(value)}
                />
              )}
              {field.description && <small>{field.description}</small>}
            </label>
          )
        })}
      </div>
      <button className="button button-danger button-small" onClick={onDelete} type="button">
        <Trash2 size={14} />
        Delete node
      </button>
    </div>
  )
}

export default App
