/** Notifications, members, connected accounts, usage. */
import { http, HttpResponse } from 'msw'
import type { Usage } from '@/lib/types'
import { db, membersOf } from '../db'
import { API, apiError, guarded } from '../utils'

export const settingsHandlers = [
  http.get(
    `${API}/notifications`,
    guarded(() =>
      HttpResponse.json({
        items: [...db.notifications].sort((a, b) => b.created_at.localeCompare(a.created_at)),
        unread: db.notifications.filter((n) => !n.read).length,
      }),
    ),
  ),

  http.post(
    `${API}/notifications/read`,
    guarded(() => {
      db.notifications.forEach((n) => (n.read = true))
      return new HttpResponse(null, { status: 204 })
    }),
  ),

  http.get(
    `${API}/workspace/members`,
    guarded(({ ctx }) => HttpResponse.json({ items: membersOf(ctx.workspace.id) })),
  ),

  http.patch(
    `${API}/me`,
    guarded(async ({ request, ctx }) => {
      const body = (await request.json()) as { name?: string }
      if (body.name !== undefined && !body.name.trim()) {
        return apiError(422, 'validation_error', 'Name is required')
      }
      if (body.name) ctx.user.name = body.name
      const { password: _pw, ...user } = ctx.user
      return HttpResponse.json(user)
    }),
  ),

  http.get(
    `${API}/integrations`,
    guarded(() => HttpResponse.json({ items: db.accounts })),
  ),

  http.post(
    `${API}/integrations/:platform/:action`,
    guarded<{ platform: string; action: string }>(({ params, ctx }) => {
      if (ctx.role !== 'owner') return apiError(403, 'forbidden', 'Only owners manage integrations')
      const acc = db.accounts.find((a) => a.platform === params.platform)
      if (!acc) return apiError(404, 'not_found', 'Unknown platform')
      acc.connected = params.action === 'connect'
      acc.handle = acc.connected ? (acc.handle ?? `@${ctx.workspace.slug}`) : null
      return HttpResponse.json(acc)
    }),
  ),

  http.get(
    `${API}/usage`,
    guarded(() => {
      const tokens = db.runs.reduce((s, r) => s + r.total_tokens, 0)
      const usage: Usage = {
        period: 'November 2026',
        llm_calls: db.runs.reduce((s, r) => s + r.steps.length, 0),
        tokens,
        cost_usd: Math.round(db.runs.reduce((s, r) => s + r.cost_usd, 0) * 100) / 100,
        budget_usd: 20,
        generations: db.runs.filter((r) => r.intent === 'single_post').length,
      }
      return HttpResponse.json(usage)
    }),
  ),
]
