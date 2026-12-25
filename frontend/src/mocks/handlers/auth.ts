import { http, HttpResponse } from 'msw'
import type { LoginResponse, Me, WorkspaceSummary } from '@/lib/types'
import { db, DEFAULT_VISUAL } from '../db'
import { beginOnboarding } from './onboarding'
import { joinWithInvite } from './team'
import { API, accessTokenFor, apiError, guarded, mockConfig, newId, sleep } from '../utils'

const revoked = new Set<string>()

function issue(userId: string): LoginResponse {
  const refresh = `mock-refresh.${userId}.${Date.now()}`
  db.refreshTokens.set(refresh, userId)
  const { password: _pw, ...user } = db.users.find((u) => u.id === userId)!
  return {
    access_token: accessTokenFor(userId),
    refresh_token: refresh,
    token_type: 'bearer',
    user,
  }
}

export const authHandlers = [
  http.post(`${API}/auth/login`, async ({ request }) => {
    await sleep(mockConfig.latencyMs)
    const { email, password } = (await request.json()) as { email: string; password: string }
    const user = db.users.find((u) => u.email.toLowerCase() === email?.toLowerCase())
    if (!user || user.password !== password) {
      return apiError(401, 'invalid_credentials', 'Email or password is incorrect')
    }
    return HttpResponse.json(issue(user.id))
  }),

  http.post(`${API}/auth/signup`, async ({ request }) => {
    await sleep(mockConfig.latencyMs)
    const body = (await request.json()) as {
      name: string
      email: string
      password: string
      workspace_name?: string
      invite_token?: string
    }
    if (db.users.some((u) => u.email.toLowerCase() === body.email.toLowerCase())) {
      return apiError(409, 'email_taken', 'An account with this email already exists', {
        field: 'email',
      })
    }
    const id = newId('u')
    db.users.push({
      id,
      name: body.name,
      email: body.email,
      avatar_url: null,
      password: body.password,
    })
    if (body.invite_token) {
      const joined = joinWithInvite(body.invite_token, id, body.email)
      if (joined instanceof Response) {
        db.users = db.users.filter((u) => u.id !== id)
        return joined
      }
      return HttpResponse.json(issue(id), { status: 201 })
    }
    const workspaceName = body.workspace_name ?? 'My workspace'
    const wsId = newId('ws')
    db.workspaces.push({
      id: wsId,
      name: workspaceName,
      slug: workspaceName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      timezone: 'Asia/Kolkata',
      members: [{ user_id: id, role: 'owner', joined_at: new Date().toISOString() }],
    })
    const brandId = newId('b')
    beginOnboarding(wsId, brandId)
    db.brands.push({
      id: brandId,
      workspace_id: wsId,
      name: workspaceName,
      description: '',
      industry: null,
      website: null,
      primary_platform: 'instagram',
      visual: { ...DEFAULT_VISUAL },
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    return HttpResponse.json(issue(id), { status: 201 })
  }),

  http.post(`${API}/auth/refresh`, async ({ request }) => {
    const { refresh_token } = (await request.json()) as { refresh_token: string }
    // The mock DB is in-memory and re-seeds on every page load, so also accept a
    // well-formed token for a seeded user (unless it was revoked by logout).
    const parsed = /^mock-refresh\.([^.]+)\./.exec(refresh_token ?? '')?.[1]
    const userId =
      db.refreshTokens.get(refresh_token) ??
      (parsed && !revoked.has(refresh_token) && db.users.some((u) => u.id === parsed)
        ? parsed
        : undefined)
    if (!userId) return apiError(401, 'invalid_refresh', 'Session expired')
    db.refreshTokens.delete(refresh_token)
    return HttpResponse.json(issue(userId))
  }),

  http.post(`${API}/auth/logout`, async ({ request }) => {
    const body = (await request.json().catch(() => ({}))) as { refresh_token?: string }
    if (body.refresh_token) {
      db.refreshTokens.delete(body.refresh_token)
      revoked.add(body.refresh_token)
    }
    return new HttpResponse(null, { status: 204 })
  }),

  http.post(
    `${API}/me/delete`,
    guarded(async ({ request, ctx }) => {
      const { password } = (await request.json()) as { password: string }
      if (password !== ctx.user.password) {
        return apiError(400, 'wrong_password', "Your password isn't right")
      }
      const id = ctx.user.id
      const gone = new Set(
        db.workspaces
          .filter((w) => {
            const owners = w.members.filter((m) => m.role === 'owner')
            return owners.length === 1 && owners[0]!.user_id === id
          })
          .map((w) => w.id),
      )
      db.workspaces = db.workspaces.filter((w) => !gone.has(w.id))
      for (const w of db.workspaces) w.members = w.members.filter((m) => m.user_id !== id)
      db.brands = db.brands.filter((b) => !gone.has(b.workspace_id))
      db.users = db.users.filter((u) => u.id !== id)
      return new HttpResponse(null, { status: 204 })
    }),
  ),

  http.get(
    `${API}/me`,
    guarded(({ ctx }) => {
      const { password: _pw, ...user } = ctx.user
      const workspaces: WorkspaceSummary[] = db.workspaces
        .filter((w) => w.members.some((m) => m.user_id === user.id))
        .map((w) => ({
          id: w.id,
          name: w.name,
          slug: w.slug,
          timezone: w.timezone,
          role: w.members.find((m) => m.user_id === user.id)!.role,
        }))
      return HttpResponse.json<Me>({ user, workspaces })
    }),
  ),
]
