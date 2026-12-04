/** Dashboard, analytics, agent runs. */
import { http, HttpResponse } from 'msw'
import type {
  Analytics,
  CampaignRunRequest,
  ChannelActivity,
  ContentItem,
  DashboardSummary,
  WorkflowRunDetail,
} from '@/lib/types'
import { db, run } from '../db'
import { API, apiError, guarded, newId, notFound } from '../utils'
import { decideCampaign, finishRun } from './planning'

/** Drafts are live content rows (their status changes after approval). */
function withLiveDrafts(r: WorkflowRunDetail): WorkflowRunDetail {
  return { ...r, drafts: r.drafts.map((d) => db.content.find((c) => c.id === d.id) ?? d) }
}

const CHANNELS = ['instagram', 'linkedin', 'facebook', 'youtube'] as const
const STATUSES = ['draft', 'in_review', 'approved', 'scheduled', 'published', 'failed'] as const

function channelsOf(items: ContentItem[]): ChannelActivity[] {
  return CHANNELS.filter((p) => items.some((c) => c.platform === p)).map((platform) => {
    const mine = items.filter((c) => c.platform === platform)
    return {
      platform,
      in_progress: mine.filter((c) => ['draft', 'in_review', 'approved'].includes(c.status)).length,
      scheduled: mine.filter((c) => c.status === 'scheduled').length,
      published: mine.filter((c) => c.status === 'published').length,
    }
  })
}

/** Same shapes as the API: real counts over the mock rows (no engagement numbers). */
/** Like the API: only the owner sees what a run cost. */
function withCost<T extends { cost_usd: number | null }>(r: T, role: string): T {
  return role === 'owner' ? r : { ...r, cost_usd: null, text_cost_usd: null, image_cost_usd: null }
}

export const insightHandlers = [
  http.get(
    `${API}/dashboard/summary`,
    guarded(({ ctx }) => {
      const mine = db.content.filter((c) => ctx.brandIds.has(c.brand_id))
      const scheduled = mine.filter((c) => c.status === 'scheduled')
      // Due posts (time passed, not marked posted yet) stay listed, first.
      const upcoming = scheduled
        .filter((c) => c.scheduled_at)
        .sort((a, b) => a.scheduled_at!.localeCompare(b.scheduled_at!))
        .slice(0, 5)
      const camps = db.campaigns.filter((c) => ctx.brandIds.has(c.brand_id))
      const summary: DashboardSummary = {
        period_days: 30,
        content_created: mine.length,
        content_created_change_pct: null,
        published: mine.filter((c) => c.status === 'published').length,
        published_change_pct: null,
        scheduled: scheduled.length,
        scheduled_channels: new Set(scheduled.map((c) => c.platform)).size,
        active_campaigns: camps.filter((c) =>
          ['planning', 'active', 'needs_review'].includes(c.status),
        ).length,
        campaigns_need_review: new Set(
          mine.filter((c) => c.status === 'in_review' && c.campaign_id).map((c) => c.campaign_id),
        ).size,
        upcoming,
        channels: channelsOf(mine),
      }
      return HttpResponse.json(summary)
    }),
  ),

  http.get(
    `${API}/analytics`,
    guarded(({ request, ctx }) => {
      const days = Number(new URL(request.url).searchParams.get('days') ?? 30)
      if (days < 7 || days > 90) return apiError(422, 'validation_error', 'Pick 7 to 90 days')
      const mine = db.content.filter((c) => ctx.brandIds.has(c.brand_id))
      const published = mine.filter((c) => c.status === 'published')
      const count = (f: (c: ContentItem) => boolean) => mine.filter(f).length
      const today = new Date()
      const body: Analytics = {
        period_days: days,
        kpis: [
          {
            key: 'created',
            label: 'Posts created',
            value: mine.length,
            change_pct: null,
            unit: null,
          },
          {
            key: 'approved',
            label: 'Posts approved',
            value: count((c) => ['approved', 'scheduled', 'published'].includes(c.status)),
            change_pct: null,
            unit: null,
          },
          {
            key: 'published',
            label: 'Posts published',
            value: published.length,
            change_pct: null,
            unit: null,
          },
          {
            key: 'review_hours',
            label: 'Avg. time to approval',
            value: 5.5,
            change_pct: null,
            unit: 'h',
          },
        ],
        timeseries: Array.from({ length: days }, (_, i) => {
          const d = new Date(today.getTime() - (days - 1 - i) * 86_400_000)
          const day = d.toISOString().slice(0, 10)
          return {
            date: day,
            created: count((c) => c.created_at.slice(0, 10) === day),
            published: published.filter((c) => c.published_at?.slice(0, 10) === day).length,
          }
        }),
        by_format: [...new Set(mine.map((c) => c.format))].map((format) => ({
          format,
          created: count((c) => c.format === format),
          published: published.filter((c) => c.format === format).length,
        })),
        by_channel: CHANNELS.filter((p) => mine.some((c) => c.platform === p)).map((platform) => ({
          platform,
          created: count((c) => c.platform === platform),
          published: published.filter((c) => c.platform === platform).length,
        })),
        pipeline: STATUSES.map((status) => ({ status, count: count((c) => c.status === status) })),
        ai: {
          llm_calls: 12,
          tokens: 31_400,
          images: 4,
          // Like the API: only the owner gets the money.
          ...(ctx.role === 'owner'
            ? { cost_usd: 0.17, text_cost_usd: 0.035, image_cost_usd: 0.135 }
            : { cost_usd: null, text_cost_usd: null, image_cost_usd: null }),
          text_model: 'gemini-3.8-flash',
          image_model: 'gemini-nano-banana-2.1',
          agent_runs: db.runs.length,
        },
        recent_published: published.slice(0, 5),
      }
      return HttpResponse.json(body)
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
            }) => withCost(r, ctx.role),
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
      return r ? HttpResponse.json(withCost(withLiveDrafts(r), ctx.role)) : notFound('Run')
    }),
  ),
]
