/** Dashboard, analytics, agent runs. */
import { http, HttpResponse } from 'msw'
import type {
  CampaignRunRequest,
  ChannelPerformance,
  DashboardSummary,
  Kpi,
  WorkflowRunDetail,
} from '@/lib/types'
import { db, formatPerformance, insights, run, timeseries } from '../db'
import { API, apiError, guarded, newId, notFound } from '../utils'
import { decideCampaign, finishRun } from './planning'

/** Drafts are live content rows (their status changes after approval). */
function withLiveDrafts(r: WorkflowRunDetail): WorkflowRunDetail {
  return { ...r, drafts: r.drafts.map((d) => db.content.find((c) => c.id === d.id) ?? d) }
}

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
        items: db.runs
          .filter((r) => ctx.brandIds.has(r.brand_id))
          .map(
            ({
              steps: _s,
              drafts: _d,
              strategy: _st,
              schedule_proposal: _sp,
              request: _r,
              error: _e,
              review_comment: _c,
              llm_calls: _l,
              ...r
            }) => r,
          ),
        next_cursor: null,
      }),
    ),
  ),

  http.post(
    `${API}/workflows/runs`,
    guarded(async ({ request, ctx }) => {
      const body = (await request.json()) as CampaignRunRequest
      if (ctx.role === 'reviewer') {
        return apiError(403, 'forbidden', 'Only owners and editors can start agent runs')
      }
      if (!ctx.brandIds.has(body.brand_id)) return notFound('Brand')
      if (!body.objective || body.objective.trim().length < 10) {
        return apiError(422, 'validation_error', 'Objective must be at least 10 characters')
      }
      const r = run(
        newId('run'),
        'campaign',
        'awaiting_approval',
        `Campaign · ${body.posts} posts: ${body.objective.slice(0, 40)}`,
        new Date().toISOString(),
        0,
        3600,
      )
      r.brand_id = body.brand_id
      r.request = body as unknown as Record<string, unknown>
      // Like the API: the run gets its own campaign; its drafts wait for the editor.
      const now = new Date()
      const campaignId = body.campaign_id ?? newId('cp')
      if (!body.campaign_id) {
        db.campaigns.unshift({
          id: campaignId,
          brand_id: body.brand_id,
          name: body.objective.trim().slice(0, 100),
          objective: 'Brand awareness',
          audience_message: body.objective.trim(),
          start_date: now.toISOString(),
          end_date: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
          channels: body.channels,
          status: 'planning',
          planned_count: body.posts ?? 3,
          approved_count: 0,
          in_review_count: 0,
          draft_count: 0,
          blocked_count: 0,
          sent_back_count: 0,
          review_state: 'not_sent',
          review_comment: null,
          submitted_at: null,
          reviewed_at: null,
          strategy: null,
          run_id: r.id,
          run_status: 'awaiting_approval',
          created_at: now.toISOString(),
        })
      }
      r.campaign_id = campaignId
      r.drafts = []
      db.runs.unshift(r)
      return HttpResponse.json(withLiveDrafts(r), { status: 202 })
    }),
  ),

  http.post(
    `${API}/workflows/runs/:id/:action`,
    guarded<{ id: string; action: string }>(async ({ request, params, ctx }) => {
      const r = db.runs.find((x) => x.id === params.id && ctx.brandIds.has(x.brand_id))
      if (!r) return notFound('Run')
      if (params.action === 'schedule') {
        let n = 0
        for (const p of r.schedule_proposal) {
          const c = db.content.find((x) => x.id === p.content_id)
          if (c && c.status === 'approved') {
            c.scheduled_at = p.slot
            c.status = 'scheduled'
            n++
          }
        }
        if (!n) return apiError(409, 'nothing_to_schedule', 'Nothing to schedule')
        return HttpResponse.json(withLiveDrafts(r))
      }
      if (ctx.role === 'editor') {
        return apiError(403, 'forbidden', 'Only reviewers and owners can approve runs')
      }
      const body = (await request.json().catch(() => ({}))) as { comment?: string }
      const camp = r.campaign_id ? db.campaigns.find((c) => c.id === r.campaign_id) : undefined
      if (camp) {
        // A campaign run's decision is the campaign's decision.
        const res = decideCampaign(camp, params.action === 'approve', body.comment ?? null)
        if (res.status !== 200) return res
        return HttpResponse.json(withLiveDrafts(r), { status: 202 })
      }
      if (r.status !== 'awaiting_approval') {
        return apiError(409, 'invalid_transition', `This run is ${r.status}`)
      }
      const approve = params.action === 'approve'
      for (const d of r.drafts) {
        const c = db.content.find((x) => x.id === d.id)
        if (c && c.status === 'in_review') {
          c.status = approve ? 'approved' : 'draft'
          c.review_comment = approve ? null : (body.comment ?? null)
        }
      }
      finishRun(r, approve, body.comment ?? null)
      return HttpResponse.json(withLiveDrafts(r), { status: 202 })
    }),
  ),

  http.get(
    `${API}/workflows/runs/:id`,
    guarded<{ id: string }>(({ params, ctx }) => {
      const r = db.runs.find((x) => x.id === params.id && ctx.brandIds.has(x.brand_id))
      return r ? HttpResponse.json(withLiveDrafts(r)) : notFound('Run')
    }),
  ),
]
