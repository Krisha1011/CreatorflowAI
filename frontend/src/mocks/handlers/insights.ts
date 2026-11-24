/** Dashboard, analytics, agent runs. */
import { http, HttpResponse } from 'msw'
import type { ChannelPerformance, DashboardSummary, Kpi } from '@/lib/types'
import { db, formatPerformance, insights, timeseries } from '../db'
import { API, guarded, notFound } from '../utils'

const channels: ChannelPerformance[] = [
  { platform: 'instagram', engagement_rate: 7.8, posts: 31 },
  { platform: 'linkedin', engagement_rate: 6.4, posts: 14 },
  { platform: 'youtube', engagement_rate: 5.2, posts: 3 },
  { platform: 'facebook', engagement_rate: 4.3, posts: 6 },
]

export const insightHandlers = [
  http.get(
    `${API}/dashboard/summary`,
    guarded(({ ctx }) => {
      const mine = db.content.filter((c) => ctx.brandIds.has(c.brand_id))
      const scheduled = mine.filter((c) => c.status === 'scheduled')
      const now = Date.now()
      const upcoming = mine
        .filter((c) => c.scheduled_at && new Date(c.scheduled_at).getTime() >= now)
        .filter((c) => c.status !== 'published')
        .sort((a, b) => a.scheduled_at!.localeCompare(b.scheduled_at!))
        .slice(0, 5)
      const camps = db.campaigns.filter((c) => ctx.brandIds.has(c.brand_id))
      const summary: DashboardSummary = {
        content_created: mine.length,
        content_created_change_pct: 18,
        scheduled: scheduled.length,
        scheduled_channels: new Set(scheduled.map((c) => c.platform)).size,
        engagement_rate: 6.8,
        engagement_change_pct: 1.2,
        active_campaigns: camps.filter((c) => c.status === 'active' || c.status === 'needs_review')
          .length,
        campaigns_need_review: camps.filter((c) => c.status === 'needs_review').length,
        upcoming,
        channels: ctx.brandIds.has('b_violet') ? channels : [],
      }
      return HttpResponse.json(summary)
    }),
  ),

  http.get(
    `${API}/analytics/overview`,
    guarded(() => {
      const kpis: Kpi[] = [
        { key: 'reach', label: 'Total reach', value: 84_200, change_pct: 14.6 },
        { key: 'interactions', label: 'Interactions', value: 5_720, change_pct: 9.3 },
        { key: 'saves', label: 'Saves', value: 1_240, change_pct: 21 },
        { key: 'link_clicks', label: 'Link clicks', value: 860, change_pct: 7.8 },
      ]
      return HttpResponse.json({ kpis, source: 'seeded' })
    }),
  ),

  http.get(
    `${API}/analytics/by-format`,
    guarded(() => HttpResponse.json({ items: formatPerformance })),
  ),
  http.get(
    `${API}/analytics/by-channel`,
    guarded(() => HttpResponse.json({ items: channels })),
  ),

  http.get(
    `${API}/analytics/timeseries`,
    guarded(({ request }) => {
      const days = Number(new URL(request.url).searchParams.get('days') ?? 30)
      return HttpResponse.json({ items: timeseries(Math.min(Math.max(days, 7), 90)) })
    }),
  ),

  http.get(
    `${API}/analytics/insights`,
    guarded(() => HttpResponse.json({ items: insights })),
  ),

  http.get(
    `${API}/analytics/top-content`,
    guarded(({ ctx }) => {
      const items = db.content
        .filter((c) => ctx.brandIds.has(c.brand_id) && c.status === 'published')
        .map((c, i) => ({ content: c, reach: 4200 - i * 700, engagement_rate: 8.1 - i * 1.3 }))
      return HttpResponse.json({ items })
    }),
  ),

  // ---------- agent runs ----------
  http.get(
    `${API}/workflows/runs`,
    guarded(({ ctx }) =>
      HttpResponse.json({
        items: db.runs.filter((r) => ctx.brandIds.has(r.brand_id)).map(({ steps: _s, ...r }) => r),
        next_cursor: null,
      }),
    ),
  ),

  http.get(
    `${API}/workflows/runs/:id`,
    guarded<{ id: string }>(({ params, ctx }) => {
      const r = db.runs.find((x) => x.id === params.id && ctx.brandIds.has(x.brand_id))
      return r ? HttpResponse.json(r) : notFound('Run')
    }),
  ),
]
