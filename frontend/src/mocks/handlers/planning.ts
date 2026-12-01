/** Calendar + campaigns. */
import { http, HttpResponse } from 'msw'
import type {
  Campaign,
  CampaignCreate,
  ContentItem,
  Platform,
  WorkflowRunDetail,
} from '@/lib/types'
import { db, NO_IMAGES } from '../db'
import { API, apiError, guarded, newId, notFound } from '../utils'
import { findContent } from './content'

type IdParams = { id: string }

const APPROVED_OR_LATER = new Set(['approved', 'scheduled', 'published'])

function withProgress(c: Campaign): Campaign {
  const linked = db.content.filter((x) => x.campaign_id === c.id)
  const approvedLinked = linked.filter((x) => APPROVED_OR_LATER.has(x.status)).length
  const drafts = linked.filter((x) => x.status === 'draft')
  const inReview = linked.filter((x) => x.status === 'in_review').length
  // Same rules as the API: a campaign is sent and decided as one package.
  const review_state: Campaign['review_state'] = inReview
    ? 'in_review'
    : drafts.length
      ? drafts.some((d) => d.review_comment)
        ? 'changes_requested'
        : 'not_sent'
      : approvedLinked
        ? 'approved'
        : 'not_sent'
  return {
    ...c,
    status: inReview && ['planning', 'active'].includes(c.status) ? 'needs_review' : c.status,
    planned_count: Math.max(c.planned_count, linked.length),
    approved_count: Math.max(c.approved_count, approvedLinked),
    in_review_count: inReview,
    draft_count: drafts.length,
    blocked_count: drafts.filter((d) => d.validation.errors.length).length,
    sent_back_count: drafts.filter((d) => d.review_comment).length,
    review_state,
  }
}

/** A campaign run paused on its campaign's decision continues (mock "resume"). */
export function finishRun(r: WorkflowRunDetail, approve: boolean, comment: string | null) {
  r.status = 'completed'
  r.approval_status = approve ? 'approved' : 'changes_requested'
  r.review_comment = comment
  r.steps = r.steps.map((s) => (s.node === 'human_approval' ? { ...s, status: 'completed' } : s))
  if (approve) {
    r.schedule_proposal = r.drafts.map((d, i) => ({
      content_id: d.id,
      title: d.title,
      platform: d.platform,
      format: d.format,
      slot: new Date(Date.UTC(2026, 10, 26 + i, 13, 0)).toISOString(),
    }))
  }
}

/** Approve every post in review, or send all of them back with one comment. */
export function decideCampaign(c: Campaign, approve: boolean, comment: string | null) {
  const waiting = db.content.filter((x) => x.campaign_id === c.id && x.status === 'in_review')
  if (!waiting.length) {
    return apiError(409, 'invalid_transition', 'Nothing in this campaign is waiting for review')
  }
  if (approve && waiting.some((x) => x.validation.errors.length)) {
    return apiError(409, 'validation_failed', 'Fix the validation errors before approving')
  }
  const now = new Date().toISOString()
  for (const x of waiting) {
    x.status = approve ? 'approved' : 'draft'
    x.review_comment = approve ? null : comment
    if (!approve) x.ai_revision = null
    x.updated_at = now
  }
  c.review_comment = comment
  c.reviewed_at = now
  for (const r of db.runs) {
    if (r.status === 'awaiting_approval' && r.campaign_id === c.id) finishRun(r, approve, comment)
  }
  return HttpResponse.json(withProgress(c))
}

export const planningHandlers = [
  // ---------- calendar ----------
  http.get(
    `${API}/calendar`,
    guarded(({ request, ctx }) => {
      const url = new URL(request.url)
      const from = url.searchParams.get('from')
      const to = url.searchParams.get('to')
      const platform = url.searchParams.get('platform')
      const campaignId = url.searchParams.get('campaign_id')
      const items = db.content
        .filter((c) => ctx.brandIds.has(c.brand_id) && c.scheduled_at)
        .filter((c) => !from || c.scheduled_at! >= from)
        .filter((c) => !to || c.scheduled_at! < to)
        .filter((c) => !platform || c.platform === platform)
        .filter((c) => !campaignId || c.campaign_id === campaignId)
        .sort((a, b) => a.scheduled_at!.localeCompare(b.scheduled_at!))
      return HttpResponse.json({ items, next_cursor: null })
    }),
  ),

  /** Add a planned item to the calendar (creates a draft with a slot). */
  http.post(
    `${API}/calendar`,
    guarded(async ({ request, ctx }) => {
      const body = (await request.json()) as {
        brand_id: string
        title: string
        platform: Platform
        format: ContentItem['format']
        scheduled_at: string
        campaign_id?: string | null
      }
      if (!ctx.brandIds.has(body.brand_id)) return notFound('Brand')
      if (!body.title?.trim()) return apiError(422, 'validation_error', 'Title is required')
      if (new Date(body.scheduled_at).getTime() < Date.now()) {
        return apiError(422, 'in_past', 'Pick a time in the future')
      }
      const now = new Date().toISOString()
      const item: ContentItem = {
        id: newId('c'),
        brand_id: body.brand_id,
        campaign_id: body.campaign_id ?? null,
        title: body.title,
        format: body.format,
        platform: body.platform,
        status: 'draft',
        scheduled_at: body.scheduled_at,
        published_url: null,
        published_at: null,
        publish_error: null,
        current: {
          hook: '',
          body: '',
          cta: '',
          hashtags: [],
          visual_brief: '',
          alt_text: null,
          slides: null,
        },
        validation: { errors: [], warnings: [], voice_score: null },
        sources: [],
        review_comment: null,
        ...NO_IMAGES,
        created_at: now,
        updated_at: now,
      }
      db.content.unshift(item)
      db.versions[item.id] = []
      return HttpResponse.json(item, { status: 201 })
    }),
  ),

  /** Drag-to-reschedule. */
  http.patch(
    `${API}/calendar/:id`,
    guarded<IdParams>(async ({ request, params, ctx }) => {
      const c = findContent(params.id, ctx.brandIds)
      if (!c) return notFound('Content')
      const { scheduled_at } = (await request.json()) as { scheduled_at: string }
      if (c.status === 'published') return apiError(409, 'invalid_transition', 'Already published')
      if (new Date(scheduled_at).getTime() < Date.now()) {
        return apiError(422, 'in_past', 'Cannot schedule in the past')
      }
      const camp = c.campaign_id ? db.campaigns.find((x) => x.id === c.campaign_id) : undefined
      if (camp && (scheduled_at < camp.start_date || scheduled_at > camp.end_date)) {
        return apiError(422, 'outside_campaign', `Must be within "${camp.name}" dates`)
      }
      c.scheduled_at = scheduled_at
      c.updated_at = new Date().toISOString()
      return HttpResponse.json(c)
    }),
  ),

  // ---------- campaigns ----------
  http.get(
    `${API}/campaigns`,
    guarded(({ ctx }) =>
      HttpResponse.json({
        items: db.campaigns.filter((c) => ctx.brandIds.has(c.brand_id)).map(withProgress),
        next_cursor: null,
      }),
    ),
  ),

  http.get(
    `${API}/campaigns/:id`,
    guarded<IdParams>(({ params, ctx }) => {
      const c = db.campaigns.find((x) => x.id === params.id && ctx.brandIds.has(x.brand_id))
      return c ? HttpResponse.json(withProgress(c)) : notFound('Campaign')
    }),
  ),

  http.post(
    `${API}/campaigns/:id/generate`,
    guarded<IdParams>(({ params, ctx }) => {
      const c = db.campaigns.find((x) => x.id === params.id && ctx.brandIds.has(x.brand_id))
      if (!c) return notFound('Campaign')
      c.run_id = 'run_2'
      c.run_status = 'running'
      return HttpResponse.json(withProgress(c), { status: 202 })
    }),
  ),

  http.post(
    `${API}/campaigns/:id/submit`,
    guarded<IdParams>(({ params, ctx }) => {
      const c = db.campaigns.find((x) => x.id === params.id && ctx.brandIds.has(x.brand_id))
      if (!c) return notFound('Campaign')
      if (ctx.role === 'reviewer') {
        return apiError(403, 'forbidden', 'Only owners and editors can manage campaigns')
      }
      const drafts = db.content.filter((x) => x.campaign_id === c.id && x.status === 'draft')
      if (!drafts.length) {
        return apiError(409, 'nothing_to_send', 'This campaign has no drafts to send for review')
      }
      if (drafts.some((d) => d.validation.errors.length)) {
        return apiError(409, 'validation_failed', 'Fix the validation errors first')
      }
      const now = new Date().toISOString()
      for (const d of drafts) {
        d.status = 'in_review'
        d.review_comment = null
        d.updated_at = now
      }
      c.submitted_at = now
      return HttpResponse.json(withProgress(c))
    }),
  ),

  http.post(
    `${API}/campaigns/:id/:decision`,
    guarded<{ id: string; decision: string }>(async ({ request, params, ctx }) => {
      if (params.decision !== 'approve' && params.decision !== 'request-changes') {
        return notFound('Action')
      }
      const c = db.campaigns.find((x) => x.id === params.id && ctx.brandIds.has(x.brand_id))
      if (!c) return notFound('Campaign')
      if (ctx.role === 'editor') {
        return apiError(403, 'forbidden', 'Only reviewers and owners can approve campaigns')
      }
      const body = (await request.json().catch(() => ({}))) as { comment?: string }
      return decideCampaign(c, params.decision === 'approve', body.comment?.trim() || null)
    }),
  ),

  /** Create a campaign; the mock "Strategy Agent" fills pillars + content mix and linked drafts. */
  http.post(
    `${API}/campaigns`,
    guarded(async ({ request, ctx }) => {
      const body = (await request.json()) as CampaignCreate
      if (!ctx.brandIds.has(body.brand_id)) return notFound('Brand')
      if (!body.name?.trim()) {
        return apiError(422, 'validation_error', 'Campaign name is required', [{ loc: ['name'] }])
      }
      if (body.end_date < body.start_date) {
        return apiError(422, 'validation_error', 'End date must be after start date')
      }
      const id = newId('cp')
      const mix = { educational: 2, behind_the_scenes: 1, product: 1, community: 1 }
      const { generate: _g, posts: _p, ...fields } = body
      const c: Campaign = {
        ...fields,
        id,
        status: 'planning',
        planned_count: 5,
        approved_count: 0,
        in_review_count: 0,
        draft_count: 0,
        blocked_count: 0,
        sent_back_count: 0,
        review_state: 'not_sent',
        review_comment: null,
        submitted_at: null,
        reviewed_at: null,
        run_id: null,
        run_status: null,
        strategy: {
          theme: `${body.name}`,
          pillars: ['Educate', 'Show the process', 'Invite the community'],
          content_mix: mix,
        },
        created_at: new Date().toISOString(),
      }
      db.campaigns.unshift(c)
      const now = new Date().toISOString()
      Object.entries(mix).forEach(([kind, n]) => {
        for (let i = 0; i < n; i++) {
          const cid = newId('c')
          db.content.push({
            id: cid,
            brand_id: body.brand_id,
            campaign_id: id,
            title: `${body.name}: ${kind.replace(/_/g, ' ')} ${i + 1}`,
            format: kind === 'educational' ? 'carousel_outline' : 'social_caption',
            platform: body.channels[i % body.channels.length] ?? 'instagram',
            status: 'draft',
            scheduled_at: null,
            published_url: null,
            published_at: null,
            publish_error: null,
            current: {
              hook: `${kind.replace(/_/g, ' ')} idea for ${body.name}`,
              body: body.audience_message,
              cta: 'Tell us what you think.',
              hashtags: ['#CreativeTips', '#BrandBuilding', '#SmallBusiness'],
              visual_brief: 'On-brand lavender palette, natural light.',
              alt_text: null,
              slides: null,
            },
            validation: { errors: [], warnings: [], voice_score: 4.3 },
            sources: [{ chunk_id: 'kd_1_ch0', label: 'Brand Guidelines p.2' }],
            review_comment: null,
            ...NO_IMAGES,
            created_at: now,
            updated_at: now,
          })
          db.versions[cid] = []
        }
      })
      return HttpResponse.json(withProgress(c), { status: 201 })
    }),
  ),
]
