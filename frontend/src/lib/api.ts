type ApiRequestOptions = Omit<RequestInit, 'body'> & {
  body?: unknown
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

export async function loginDemoAccess(passphrase: string): Promise<void> {
  const response = await fetch(`${apiBaseUrl}/api/auth/token`, {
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

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const { body, ...requestOptions } = options
  const headers = new Headers(requestOptions.headers)
  headers.set('Accept', 'application/json')
  if (accessToken !== null) {
    headers.set('Authorization', `Bearer ${accessToken}`)
  }

  if (body !== undefined) {
    headers.set('Content-Type', 'application/json')
  }

  const response = await fetch(`${apiBaseUrl}/${path.replace(/^\/+/, '')}`, {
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
