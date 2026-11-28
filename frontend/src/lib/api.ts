type ApiRequestOptions = Omit<RequestInit, 'body'> & {
  body?: unknown
}

export type ApiDocument = {
  id: string
  projectId: string | null
  filename: string
  contentType: string
  sizeBytes: number
  status: 'uploaded' | 'processing' | 'indexed' | 'failed'
  pageCount: number | null
  chunkCount: number
  metadata: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

export type ApiRetrievedChunk = {
  sourceId: string
  chunkId: string
  documentId: string
  filename: string
  pageNumber: number
  rank: number
  similarityScore: number
  text: string
}

export type ApiCitation = {
  sourceId: string
  documentId: string
  filename: string
  pageNumber: number
  similarityScore: number
  text: string
}

export type ApiChatResult = {
  answer: string
  grounded: boolean
  citations: ApiCitation[]
  retrievedChunks: ApiRetrievedChunk[]
  prompt: string | null
  timings: {
    embeddingMs: number | null
    retrievalMs: number | null
    promptConstructionMs: number | null
    generationMs: number | null
    totalMs: number | null
  } | null
  groundingChecks: {
    evidenceRetrieved: boolean
    evidenceAboveThreshold: boolean
    modelSupported: boolean | null
    citationsPresent: boolean
    citationsValid: boolean | null
    answerNonempty: boolean | null
  } | null
  execution: ApiExecution | null
}

export type ApiNodeTrace = {
  nodeId: string
  nodeType: string
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped'
  input: Record<string, unknown>
  output: Record<string, unknown> | null
  error: string | null
  durationMs: number
  startedAt: string | null
  completedAt: string | null
}

export type ApiExecution = {
  id: string
  pipelineId: string
  status: 'pending' | 'running' | 'completed' | 'failed'
  inputData: Record<string, unknown> | null
  outputData: Record<string, unknown> | null
  trace: ApiNodeTrace[]
  error: string | null
  startedAt: string | null
  completedAt: string | null
  durationMs: number | null
}

export class ApiError extends Error {
  readonly status: number

  constructor(
    message: string,
    status: number,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000').replace(
  /\/+$/,
  '',
)
export const demoAccessEnabled = Boolean(import.meta.env.VITE_API_BASE_URL?.trim())
let accessToken: string | null = null

function getApiUrl(path: string): string {
  return `${apiBaseUrl}/${path.replace(/^\/+/, '')}`
}

function getAuthHeaders(): Headers {
  const headers = new Headers({ Accept: 'application/json' })
  if (accessToken !== null) {
    headers.set('Authorization', `Bearer ${accessToken}`)
  }
  return headers
}

export async function loginDemoAccess(passphrase: string): Promise<void> {
  const response = await fetch(getApiUrl('api/auth/token'), {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ passphrase }),
  })

  if (!response.ok) {
    throw new ApiError(await getErrorMessage(response), response.status)
  }

  const result = (await response.json()) as { accessToken?: unknown }
  if (typeof result.accessToken !== 'string' || result.accessToken.length === 0) {
    throw new ApiError('The API returned an invalid access token.', response.status)
  }
  accessToken = result.accessToken
}

export function clearDemoAccess(): void {
  accessToken = null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const { body, ...requestOptions } = options
  const headers = getAuthHeaders()
  new Headers(requestOptions.headers).forEach((value, key) => headers.set(key, value))

  if (body !== undefined) {
    headers.set('Content-Type', 'application/json')
  }

  const response = await fetch(getApiUrl(path), {
    ...requestOptions,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  if (!response.ok) {
    throw new ApiError(
      await getErrorMessage(response),
      response.status,
    )
  }

  if (response.status === 204) {
    return undefined as T
  }

  const responseText = await response.text()
  return responseText ? (JSON.parse(responseText) as T) : (undefined as T)
}

export async function uploadPdf(file: File): Promise<ApiDocument> {
  const headers = getAuthHeaders()
  const body = new FormData()
  body.set('file', file)

  const response = await fetch(getApiUrl('api/documents'), {
    method: 'POST',
    headers,
    body,
  })
  if (!response.ok) {
    throw new ApiError(await getErrorMessage(response), response.status)
  }
  return (await response.json()) as ApiDocument
}

export async function streamPipelineRun(
  pipelineId: string,
  inputs: Record<string, unknown>,
  onNode: (event: ApiNodeTrace) => void,
): Promise<ApiExecution> {
  const headers = getAuthHeaders()
  headers.set('Content-Type', 'application/json')
  headers.set('Accept', 'text/event-stream')
  const response = await fetch(
    getApiUrl(`api/pipelines/${encodeURIComponent(pipelineId)}/run/stream`),
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ inputs }),
    },
  )

  if (!response.ok) {
    throw new ApiError(await getErrorMessage(response), response.status)
  }
  if (!response.body) {
    throw new ApiError('The API did not return an execution event stream.', response.status)
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let execution: ApiExecution | null = null

  const processEvent = (block: string) => {
    let eventName = 'message'
    const dataLines: string[] = []
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim()
      if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
    }
    if (dataLines.length === 0) return

    let payload: unknown
    try {
      payload = JSON.parse(dataLines.join('\n'))
    } catch {
      throw new ApiError('The API returned invalid execution event data.', response.status)
    }
    if (eventName === 'node') {
      onNode(payload as ApiNodeTrace)
    } else if (eventName === 'complete') {
      execution = payload as ApiExecution
    } else if (eventName === 'error') {
      const detail = isRecord(payload) && typeof payload.detail === 'string'
        ? payload.detail
        : 'Pipeline execution failed.'
      throw new ApiError(detail, response.status)
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const blocks = buffer.split(/\r?\n\r?\n/)
      buffer = blocks.pop() ?? ''
      for (const block of blocks) processEvent(block)
      if (done) break
    }
    if (buffer.trim()) processEvent(buffer)
  } finally {
    reader.releaseLock()
  }

  if (!execution) {
    throw new ApiError('The API ended the execution stream without a result.', response.status)
  }
  return execution
}

async function getErrorMessage(response: Response): Promise<string> {
  const responseText = await response.text()
  if (!responseText) {
    return `Request failed with status ${response.status}`
  }

  try {
    const payload: unknown = JSON.parse(responseText)
    if (
      typeof payload === 'object'
      && payload !== null
      && 'detail' in payload
    ) {
      if (typeof payload.detail === 'string') {
        return payload.detail
      }
      if (
        typeof payload.detail === 'object'
        && payload.detail !== null
        && 'message' in payload.detail
        && typeof payload.detail.message === 'string'
      ) {
        return payload.detail.message
      }
    }
  } catch {
    return responseText
  }

  return responseText
}
