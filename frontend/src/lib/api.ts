import type { JobEvent } from './types'

export const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000'
const API_ROOT = `${API_BASE_URL}/api/v1`

/** Error shape returned by every backend error: {"error": {code, message, details, trace_id}}. */
export interface ApiErrorBody {
  error: { code: string; message: string; details: unknown; trace_id: string | null }
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: unknown
  readonly traceId: string | null

  constructor(status: number, body: ApiErrorBody | null) {
    super(body?.error.message ?? `Request failed with status ${status}`)
    this.status = status
    this.code = body?.error.code ?? 'http_error'
    this.details = body?.error.details ?? null
    this.traceId = body?.error.trace_id ?? null
  }
}

// ---- auth/session hooks (set by AuthProvider / workspace store) ----
interface ClientSession {
  getAccessToken: () => string | null
  getWorkspaceId: () => string | null
  /** Called on 401; returns a new access token or null (then the user is signed out). */
  refresh: () => Promise<string | null>
}

let session: ClientSession = {
  getAccessToken: () => null,
  getWorkspaceId: () => null,
  refresh: async () => null,
}

export function configureApiSession(next: ClientSession) {
  session = next
}

function buildHeaders(init?: RequestInit, token?: string | null): Headers {
  const headers = new Headers(init?.headers)
  if (!(init?.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const t = token ?? session.getAccessToken()
  if (t) headers.set('Authorization', `Bearer ${t}`)
  const ws = session.getWorkspaceId()
  if (ws) headers.set('X-Workspace-ID', ws)
  return headers
}

async function rawFetch(path: string, init?: RequestInit): Promise<Response> {
  let res = await fetch(`${API_ROOT}${path}`, { ...init, headers: buildHeaders(init) })
  if (res.status === 401 && !path.startsWith('/auth/')) {
    const fresh = await session.refresh()
    if (fresh)
      res = await fetch(`${API_ROOT}${path}`, { ...init, headers: buildHeaders(init, fresh) })
  }
  return res
}

const MEDIA_PATH = '/api/v1/media/'

/**
 * Image links (signed, `/api/v1/media/...`) are paths on the backend. The app is
 * served from another origin (Vite on :5173), so an <img> must point at the backend
 * itself, or the browser would ask the frontend server and get its HTML page back.
 */
export function mediaUrl(url: string): string {
  return url.startsWith(MEDIA_PATH) ? `${API_BASE_URL}${url}` : url
}

/** Rewrite every media link in a response, wherever it sits (posts, assets, runs…). */
function withMediaUrls(value: unknown): unknown {
  if (typeof value === 'string') return mediaUrl(value)
  if (Array.isArray(value)) return value.map(withMediaUrls)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) out[k] = withMediaUrls(v)
    return out
  }
  return value
}

/** JSON request helper. Throws ApiError for non-2xx responses. */
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await rawFetch(path, init)
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null
    throw new ApiError(res.status, body)
  }
  if (res.status === 204) return undefined as T
  return withMediaUrls(await res.json()) as T
}

export const api = {
  get: <T>(path: string) => apiFetch<T>(path),
  post: <T>(path: string, body?: unknown) =>
    apiFetch<T>(path, {
      method: 'POST',
      body: body instanceof FormData ? body : JSON.stringify(body ?? {}),
    }),
  put: <T>(path: string, body: unknown) =>
    apiFetch<T>(path, { method: 'PUT', body: JSON.stringify(body) }),
  patch: <T>(path: string, body: unknown) =>
    apiFetch<T>(path, { method: 'PATCH', body: JSON.stringify(body) }),
  delete: <T = void>(path: string) => apiFetch<T>(path, { method: 'DELETE' }),
}

function xhrUpload(
  path: string,
  form: FormData,
  onProgress: (fraction: number) => void,
  token: string | null,
  signal?: AbortSignal,
): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${API_ROOT}${path}`)
    // FormData sets its own Content-Type (with the boundary).
    buildHeaders({ body: form }, token).forEach((v, k) => xhr.setRequestHeader(k, v))
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total)
    }
    xhr.onload = () => {
      let body: unknown = null
      try {
        body = JSON.parse(xhr.responseText)
      } catch {
        body = null
      }
      resolve({ status: xhr.status, body })
    }
    xhr.onerror = () => reject(new ApiError(0, null))
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'))
    signal?.addEventListener('abort', () => xhr.abort())
    xhr.send(form)
  })
}

/**
 * Upload a file with progress (fetch can't report upload progress). Same auth, workspace
 * header, 401 refresh and error shape as apiFetch.
 */
export async function uploadWithProgress<T>(
  path: string,
  form: FormData,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<T> {
  let res = await xhrUpload(path, form, onProgress, null, signal)
  if (res.status === 401) {
    const fresh = await session.refresh()
    if (fresh) res = await xhrUpload(path, form, onProgress, fresh, signal)
  }
  if (res.status < 200 || res.status >= 300) {
    throw new ApiError(res.status, res.body as ApiErrorBody | null)
  }
  return withMediaUrls(res.body) as T
}

/** Build a query string, skipping empty values. */
export function qs(params: Record<string, string | number | null | undefined>): string {
  const entries = Object.entries(params).filter(
    ([, v]) => v !== undefined && v !== null && v !== '',
  )
  if (!entries.length) return ''
  return `?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString()}`
}

/**
 * Read a Server-Sent Events stream with fetch (not EventSource) so the
 * Authorization header can be sent. Calls onEvent for every `data:` message.
 */
export async function streamEvents(
  path: string,
  onEvent: (event: JobEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await rawFetch(path, { signal, headers: { Accept: 'text/event-stream' } })
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null
    throw new ApiError(res.status, body)
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += value
    let sep: number
    while ((sep = buffer.indexOf('\n\n')) >= 0) {
      const chunk = buffer.slice(0, sep)
      buffer = buffer.slice(sep + 2)
      const data = chunk
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('\n')
      if (data) onEvent(JSON.parse(data) as JobEvent)
    }
  }
}

export interface Health {
  status: 'ok'
  app: string
  version: string
  env: string
}

export const getHealth = () => api.get<Health>('/health')
