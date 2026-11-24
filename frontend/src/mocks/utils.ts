import { HttpResponse, type HttpResponseResolver, type PathParams } from 'msw'
import { API_BASE_URL } from '@/lib/api'
import { db } from './db'

export const API = `${API_BASE_URL}/api/v1`

/**
 * 'all': every endpoint is mocked (no backend needed).
 * 'partial': endpoints the real backend already serves (auth, workspaces, brands,
 * jobs) pass through to it; the rest stay mocked until their phase lands.
 */
export const MOCK_MODE: 'all' | 'partial' =
  import.meta.env.VITE_USE_MOCKS === 'partial' ? 'partial' : 'all'

/** Tunables for the mock backend (tests set the delays to 0). */
export const mockConfig = { latencyMs: 250, streamStepMs: 700 }

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

let counter = 1000
export const newId = (prefix: string) => `${prefix}_${++counter}`

export function apiError(status: number, code: string, message: string, details: unknown = null) {
  return HttpResponse.json(
    { error: { code, message, details, trace_id: `mock-${Date.now().toString(36)}` } },
    { status },
  )
}

export const accessTokenFor = (userId: string) => `mock-access.${userId}`

export class HttpError extends Error {
  readonly response: Response
  constructor(response: Response) {
    super('http error')
    this.response = response
  }
}

/**
 * Resolve the caller and their workspace from Authorization + X-Workspace-ID,
 * enforcing the tenancy rule: unknown workspace → 404 (ADR 0002).
 */
export function requireAuth(request: Request) {
  const auth = request.headers.get('Authorization') ?? ''
  const token = auth.replace(/^Bearer\s+/i, '')
  if (MOCK_MODE === 'partial') return bridgeCtx(token)
  const userId = token.startsWith('mock-access.') ? token.slice('mock-access.'.length) : null
  const user = userId ? db.users.find((u) => u.id === userId) : undefined
  if (!user) throw new HttpError(apiError(401, 'unauthorized', 'Not authenticated'))

  const wsId = request.headers.get('X-Workspace-ID')
  const memberships = db.workspaces.filter((w) => w.members.some((m) => m.user_id === user.id))
  const ws = wsId ? memberships.find((w) => w.id === wsId) : memberships[0]
  if (!ws) throw new HttpError(apiError(404, 'not_found', 'Workspace not found'))
  const role = ws.members.find((m) => m.user_id === user.id)!.role
  const brandIds = new Set(db.brands.filter((b) => b.workspace_id === ws.id).map((b) => b.id))
  return { user, workspace: ws, role, brandIds }
}

/** Accepts every brand id (real backend UUIDs included). */
class AnyBrandIds extends Set<string> {
  override has(): boolean {
    return true
  }
}

/**
 * Partial mode: the real backend issued the JWT and owns workspaces/brands, so
 * the still-mocked endpoints serve the demo workspace's sample data to any
 * signed-in caller. Transitional until those modules exist server-side.
 */
function bridgeCtx(token: string) {
  if (!token) throw new HttpError(apiError(401, 'unauthorized', 'Not authenticated'))
  const user = db.users.find((u) => u.id === 'u_demo')!
  const workspace = db.workspaces.find((w) => w.id === 'ws_violet')!
  return { user, workspace, role: 'owner' as const, brandIds: new AnyBrandIds() as Set<string> }
}

export type Ctx = ReturnType<typeof requireAuth>

/** Wrap a resolver: adds latency, auth, and turns HttpError into its response. */
export function guarded<P extends PathParams = PathParams>(
  fn: (args: { request: Request; params: P; ctx: Ctx }) => Response | Promise<Response>,
): HttpResponseResolver<P> {
  return async ({ request, params }) => {
    if (mockConfig.latencyMs) await sleep(mockConfig.latencyMs)
    try {
      const ctx = requireAuth(request)
      return await fn({ request, params, ctx })
    } catch (e) {
      if (e instanceof HttpError) return e.response
      throw e
    }
  }
}

export function notFound(what = 'Resource') {
  return apiError(404, 'not_found', `${what} not found`)
}
