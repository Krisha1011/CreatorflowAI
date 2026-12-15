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

  // Phone notifications need the real server (the mock API is itself a service worker).
  http.get(
    `${API}/notifications/push`,
    guarded(() => HttpResponse.json({ public_key: null, devices: 0 })),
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
    guarded(() => HttpResponse.json(db.integrations)),
  ),

  http.post(
    `${API}/integrations/instagram/connect`,
    guarded(({ ctx }) => {
      if (ctx.role !== 'owner') {
        return apiError(403, 'forbidden', 'Only owners connect and post to social accounts')
      }
      if (!db.integrations.instagram.available) {
        return apiError(409, 'not_configured', "Instagram isn't set up on this server")
      }
      return HttpResponse.json({ url: 'https://www.facebook.com/dialog/oauth?config_id=test' })
    }),
  ),

  http.delete(
    `${API}/integrations/instagram`,
    guarded(({ ctx }) => {
      if (ctx.role !== 'owner') return apiError(403, 'forbidden', 'Only owners can do this')
      db.integrations.instagram.account = null
      return new HttpResponse(null, { status: 204 })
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
        cost_usd: Math.round(db.runs.reduce((s, r) => s + (r.cost_usd ?? 0), 0) * 100) / 100,
        budget_usd: 20,
        generations: db.runs.filter((r) => r.intent === 'single_post').length,
        images_generated: 4,
        image_limit: db.imageLimit,
        reels_made: 0,
        reel_limit: 20,
      }
      return HttpResponse.json(usage)
    }),
  ),

  http.put(
    `${API}/usage/image-limit`,
    guarded(async ({ request, ctx }) => {
      if (ctx.role !== 'owner') {
        return apiError(403, 'forbidden', 'Only the workspace owner can change limits')
      }
      db.imageLimit = ((await request.json()) as { limit: number }).limit
      return HttpResponse.json({
        period: 'November 2026',
        llm_calls: 0,
        tokens: 0,
        cost_usd: 0,
        budget_usd: 20,
        generations: 0,
        images_generated: 4,
        image_limit: db.imageLimit,
        reels_made: 0,
        reel_limit: 20,
      })
    }),
  ),
]
