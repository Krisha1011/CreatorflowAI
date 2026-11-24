export const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000'

/** Error shape returned by every backend error: {"error": {code, message, details, trace_id}}. */
export interface ApiErrorBody {
  error: { code: string; message: string; details: unknown; trace_id: string | null }
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly traceId: string | null

  constructor(status: number, body: ApiErrorBody | null) {
    super(body?.error.message ?? `Request failed with status ${status}`)
    this.status = status
    this.code = body?.error.code ?? 'http_error'
    this.traceId = body?.error.trace_id ?? null
  }
}

/** Thin fetch wrapper; replaced by an OpenAPI-generated client in Phase 2. */
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE_URL}/api/v1${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as ApiErrorBody | null
    throw new ApiError(res.status, body)
  }
  return (await res.json()) as T
}

export interface Health {
  status: 'ok'
  app: string
  version: string
  env: string
}

export const getHealth = () => apiFetch<Health>('/health')
