import { http, HttpResponse } from 'msw'
import { FORMAT_LABEL } from '@/lib/format'
import type {
  ContentDetail,
  ContentItem,
  ContentStatus,
  DraftPayload,
  GenerateRequest,
  JobEvent,
  ValidationReport,
} from '@/lib/types'
import { db, NO_IMAGES, mockImages, run } from '../db'
import { API, apiError, guarded, mockConfig, newId, notFound, sleep } from '../utils'

type IdParams = { id: string }

/** Content status machine (Phase 6). Anything else is a 409. */
const TRANSITIONS: Record<string, { from: ContentStatus[]; to: ContentStatus }> = {
  submit: { from: ['draft'], to: 'in_review' },
  approve: { from: ['in_review'], to: 'approved' },
  'request-changes': { from: ['in_review'], to: 'draft' },
  schedule: { from: ['approved'], to: 'scheduled' },
  unschedule: { from: ['scheduled'], to: 'approved' },
  retry: { from: ['failed'], to: 'scheduled' },
}

export function findContent(id: string, brandIds: Set<string>) {
  const c = db.content.find((x) => x.id === id)
  return c && brandIds.has(c.brand_id) ? c : undefined
}

export function detail(c: ContentItem): ContentDetail {
  return { ...c, versions: [...(db.versions[c.id] ?? [])].reverse() }
}

/** Deterministic validators (the real ones live in the backend, Phase 4). */
export function validate(brandId: string, p: DraftPayload, platform: string): ValidationReport {
  const g = db.guidelines
    .filter((x) => x.brand_id === brandId)
    .sort((a, b) => b.version - a.version)[0]
  const text = `${p.hook} ${p.body} ${p.cta}`.toLowerCase()
  const errors: ValidationReport['errors'] = []
  const warnings: ValidationReport['warnings'] = []
  for (const term of [...(g?.words_to_avoid ?? []), ...(g?.claims_to_avoid ?? [])]) {
    if (text.includes(term.toLowerCase())) {
      errors.push({
        code: 'banned_claim',
        message: `Contains a banned term: "${term}".`,
        field: 'body',
      })
    }
  }
  for (const risky of ['guaranteed', '100%', 'best in the world']) {
    if (text.includes(risky) && !errors.some((e) => e.message.includes(risky))) {
      errors.push({ code: 'risky_claim', message: `Risky claim: "${risky}".`, field: 'body' })
    }
  }
  const limit = 2200
  const len = `${p.hook}\n\n${p.body}\n\n${p.cta}`.length
  if (len > limit) {
    errors.push({
      code: 'too_long',
      message: `${len} characters; ${platform} allows ${limit}.`,
      field: 'body',
    })
  }
  if (p.hashtags.length > 30)
    errors.push({ code: 'hashtag_limit', message: 'More than 30 hashtags.', field: 'hashtags' })
  if (p.hashtags.length < 3) {
    warnings.push({
      code: 'hashtag_count',
      message: `${p.hashtags.length} hashtags; brand policy suggests 3–5.`,
      field: 'hashtags',
    })
  }
  return { errors, warnings, voice_score: errors.length ? 3.2 : 4.4 }
}

function generatePayload(req: GenerateRequest): DraftPayload {
  const topic = req.brief.trim().replace(/\.$/, '')
  const short = topic.length > 60 ? `${topic.slice(0, 57)}…` : topic
  const base: DraftPayload = {
    hook: `Small details, big difference: ${short.toLowerCase()}.`,
    body: `Here's how we approach it at the studio — a ${req.tone.toLowerCase()} take focused on ${req.goal.toLowerCase()}.\n\n1. Start with one clear idea.\n2. Use natural light and a simple background.\n3. Keep your brand colours consistent.\n\nThoughtful design is a creative process, not a lucky accident.`,
    cta: 'Save this for your next shoot and tell us which tip you will try first.',
    hashtags: ['#CreativeTips', '#BrandBuilding', '#SmallBusiness', '#ProductPhotography'],
    visual_brief:
      'Bright flat-lay on a soft lavender backdrop, product centred, blush accents, 4:5 crop, space for a short headline.',
    alt_text: 'Flat-lay of a product on a lavender background with soft daylight.',
    slides: null,
  }
  if (req.format === 'carousel_outline') {
    base.slides = [
      { heading: short, text: 'Why this matters for your brand', visual_note: 'Bold title slide' },
      { heading: 'Tip 1', text: 'Start with one clear idea', visual_note: 'Before/after' },
      { heading: 'Tip 2', text: 'Use natural light', visual_note: 'Window-light setup' },
      { heading: 'Save this', text: 'Your checklist for next time', visual_note: 'Checklist card' },
    ]
  }
  return base
}

export function sse(events: AsyncIterable<JobEvent>) {
  const enc = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      for await (const e of events) controller.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`))
      controller.close()
    },
  })
  return new HttpResponse(stream, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
  })
}

/** job id -> pending generation */
const jobs = new Map<string, { req: GenerateRequest; runId: string; userName: string }>()

/** run id -> content id of an AI revision (mock applies it instantly). */
const revisions = new Map<string, string>()

export const contentHandlers = [
  http.post(
    `${API}/content/:id/revise`,
    guarded<IdParams>(async ({ request, params, ctx }) => {
      const c = findContent(params.id, ctx.brandIds)
      if (!c) return notFound('Content')
      if (ctx.role === 'reviewer') return apiError(403, 'forbidden', 'Only owners and editors')
      if (c.status !== 'draft') {
        return apiError(409, 'invalid_transition', 'Only drafts can be revised with AI')
      }
      const body = (await request.json().catch(() => ({}))) as { note?: string }
      const feedback = [c.review_comment, body.note].filter(Boolean).join('\nEditor note: ')
      if (!feedback) return apiError(422, 'nothing_to_revise', 'Say what should change')
      const runId = newId('run')
      const versions = (db.versions[c.id] ??= [])
      const payload = { ...c.current, body: `${c.current.body}\n\n(Revised: ${feedback})` }
      versions.push({
        id: newId('ver'),
        version: versions.length + 1,
        payload,
        edited_by_user: false,
        author: 'Content Creation Agent',
        model: 'mock-llm',
        prompt_version: 'content_create/v1',
        guideline_version: null,
        created_at: new Date().toISOString(),
      })
      c.current = payload
      c.ai_revision = {
        run_id: runId,
        version: versions.length,
        feedback,
        at: new Date().toISOString(),
      }
      c.updated_at = new Date().toISOString()
      revisions.set(runId, c.id)
      return HttpResponse.json({ job_id: runId, run_id: runId }, { status: 202 })
    }),
  ),

  http.get(
    `${API}/content`,
    guarded(({ request, ctx }) => {
      const url = new URL(request.url)
      const status = url.searchParams.get('status')
      const campaignId = url.searchParams.get('campaign_id')
      const brandId = url.searchParams.get('brand_id')
      const items = db.content
        .filter((c) => ctx.brandIds.has(c.brand_id))
        .filter((c) => !status || status.split(',').includes(c.status))
        .filter((c) => !campaignId || c.campaign_id === campaignId)
        .filter((c) => !brandId || c.brand_id === brandId)
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      return HttpResponse.json({ items, next_cursor: null })
    }),
  ),

  http.get(
    `${API}/content/:id`,
    guarded<IdParams>(({ params, ctx }) => {
      const c = findContent(params.id, ctx.brandIds)
      return c ? HttpResponse.json(detail(c)) : notFound('Content')
    }),
  ),

  /** Manual edit: creates a new version marked edited_by_user; approved/scheduled go back to review. */
  http.delete(
    `${API}/content/:id`,
    guarded<IdParams>(({ params, ctx }) => {
      if (ctx.role === 'reviewer') return apiError(403, 'forbidden', 'You cannot delete posts')
      const item = db.content.find((c) => c.id === params.id && ctx.brandIds.has(c.brand_id))
      if (!item) return notFound('Content')
      if (item.status === 'published') {
        return apiError(409, 'already_published', 'A published post cannot be deleted')
      }
      db.content = db.content.filter((c) => c !== item)
      return new HttpResponse(null, { status: 204 })
    }),
  ),

  http.patch(
    `${API}/content/:id`,
    guarded<IdParams>(async ({ request, params, ctx }) => {
      const c = findContent(params.id, ctx.brandIds)
      if (!c) return notFound('Content')
      const body = (await request.json()) as { title?: string; payload?: DraftPayload }
      if (body.title) c.title = body.title
      if (body.payload) {
        c.current = body.payload
        c.validation = validate(c.brand_id, body.payload, c.platform)
        const versions = (db.versions[c.id] ??= [])
        versions.push({
          id: newId('ver'),
          version: versions.length + 1,
          payload: body.payload,
          edited_by_user: true,
          author: ctx.user.name,
          model: null,
          prompt_version: null,
          guideline_version: null,
          created_at: new Date().toISOString(),
        })
        if (c.status === 'approved' || c.status === 'scheduled') c.status = 'in_review'
      }
      c.updated_at = new Date().toISOString()
      return HttpResponse.json(detail(c))
    }),
  ),

  http.post(
    `${API}/content/:id/images/regenerate`,
    guarded<{ id: string }>(async ({ request, params, ctx }) => {
      const c = findContent(params.id, ctx.brandIds)
      if (!c) return notFound('Content')
      if (ctx.role === 'reviewer') {
        return apiError(403, 'forbidden', 'Only owners and editors can create content')
      }
      const body = (await request.json().catch(() => ({}))) as {
        slot?: number
        feedback?: string
        mode?: 'new' | 'edit'
      }
      if (body.mode === 'edit' && !body.feedback?.trim()) {
        return apiError(422, 'validation_error', 'Write what should change in the image')
      }
      db.lastImageRequest = body
      const count = c.current.slides?.length || 1
      const old = new Map((c.images ?? []).map((im) => [im.slot, im]))
      const fresh = mockImages(`${c.id}_${Date.now()}`, count, c.platform).map((im) => {
        const prev = old.get(im.slot)
        return {
          ...im,
          content_id: c.id,
          feedback: body.feedback?.trim() || null,
          previous: prev ? [{ ...prev, previous: [] }, ...(prev.previous ?? [])].slice(0, 2) : [],
        }
      })
      c.images =
        body.slot === undefined
          ? fresh
          : (c.images ?? []).map((im) => (im.slot === body.slot ? fresh[im.slot]! : im))
      c.image_error = null
      if (c.status === 'approved') c.status = 'in_review'
      return HttpResponse.json(detail(c), { status: 202 })
    }),
  ),

  http.post(
    `${API}/content/:id/images/:imageId/restore`,
    guarded<{ id: string; imageId: string }>(async ({ params, ctx }) => {
      const c = findContent(params.id, ctx.brandIds)
      if (!c) return notFound('Content')
      if (ctx.role === 'reviewer') {
        return apiError(403, 'forbidden', 'Only owners and editors can create content')
      }
      const images = c.images ?? []
      const n = images.findIndex((im) => im.previous?.some((p) => p.id === params.imageId))
      if (n < 0) return notFound('Image')
      const cur = images[n]!
      const pick = cur.previous.find((p) => p.id === params.imageId)!
      const demoted = { ...cur, previous: [] }
      images[n] = {
        ...cur,
        id: pick.id,
        url: pick.url,
        feedback: pick.feedback ?? null,
        created_at: pick.created_at,
        previous: [demoted, ...cur.previous.filter((p) => p.id !== params.imageId)],
      }
      if (c.status === 'approved') c.status = 'in_review'
      return HttpResponse.json(detail(c))
    }),
  ),

  http.post(
    `${API}/content/:id/posted`,
    guarded<{ id: string }>(async ({ request, params, ctx }) => {
      const c = findContent(params.id, ctx.brandIds)
      if (!c) return notFound('Content')
      if (!['owner', 'editor'].includes(ctx.role)) {
        return apiError(403, 'forbidden', 'Only owners and editors can do this')
      }
      if (!['approved', 'scheduled', 'failed'].includes(c.status)) {
        return apiError(
          409,
          'invalid_transition',
          `Can't mark content that is ${c.status} as posted`,
        )
      }
      const body = (await request.json().catch(() => ({}))) as { url?: string }
      c.status = 'published'
      c.published_url = body.url ?? null
      c.published_at = new Date().toISOString()
      c.updated_at = c.published_at
      return HttpResponse.json(detail(c))
    }),
  ),

  http.post(
    `${API}/integrations/instagram/posts/:id`,
    guarded<{ id: string }>(({ params, ctx }) => {
      const c = findContent(params.id, ctx.brandIds)
      if (!c) return notFound('Content')
      if (ctx.role !== 'owner') {
        return apiError(403, 'forbidden', 'Only owners connect and post to social accounts')
      }
      if (!db.integrations.instagram.account) {
        return apiError(409, 'not_connected', 'Connect Instagram in Settings first')
      }
      if (!['approved', 'scheduled', 'failed'].includes(c.status)) {
        return apiError(409, 'invalid_transition', `Can't post content that is ${c.status}`)
      }
      c.status = 'published'
      c.published_url = 'https://www.instagram.com/p/MOCK/'
      c.published_at = new Date().toISOString()
      c.updated_at = c.published_at
      return HttpResponse.json(detail(c))
    }),
  ),

  http.post(
    `${API}/content/:id/:action`,
    guarded<{ id: string; action: string }>(async ({ request, params, ctx }) => {
      const t = TRANSITIONS[params.action]
      if (!t) return notFound('Action')
      const c = findContent(params.id, ctx.brandIds)
      if (!c) return notFound('Content')
      if (c.campaign_id && ['submit', 'approve'].includes(params.action)) {
        return apiError(
          409,
          'campaign_review',
          'This post is part of a campaign: it is sent and approved with the whole campaign',
        )
      }
      if (c.campaign_id && params.action === 'request-changes') {
        const body = (await request
          .clone()
          .json()
          .catch(() => ({}))) as { comment?: string }
        if (!body.comment?.trim()) {
          return apiError(422, 'comment_required', 'Say what should change in this post')
        }
      }
      if (
        (params.action === 'approve' || params.action === 'request-changes') &&
        !['owner', 'reviewer'].includes(ctx.role)
      ) {
        return apiError(403, 'forbidden', 'Only reviewers and owners can approve')
      }
      if (!t.from.includes(c.status)) {
        return apiError(
          409,
          'invalid_transition',
          `Cannot ${params.action} an item that is ${c.status}`,
        )
      }
      if (params.action === 'submit' && c.validation.errors.length) {
        return apiError(409, 'validation_failed', 'Fix validation errors before sending for review')
      }
      if (params.action === 'request-changes') {
        const body = (await request.json().catch(() => ({}))) as { comment?: string }
        c.review_comment = body.comment ?? null
      }
      if (params.action === 'schedule' && !c.scheduled_at) {
        return apiError(409, 'no_slot', 'Pick a date on the calendar first')
      }
      c.status = t.to
      c.updated_at = new Date().toISOString()
      return HttpResponse.json(detail(c))
    }),
  ),

  http.post(
    `${API}/content/generate`,
    guarded(async ({ request, ctx }) => {
      const req = (await request.json()) as GenerateRequest
      db.lastBrief = req
      if (!ctx.brandIds.has(req.brand_id)) return notFound('Brand')
      if (!req.brief || req.brief.trim().length < 10) {
        return apiError(422, 'validation_error', 'Brief must be at least 10 characters', [
          { loc: ['brief'], msg: 'too short' },
        ])
      }
      if (req.brief.length > 2000) {
        return apiError(422, 'validation_error', 'Brief must be 2,000 characters or fewer')
      }
      const r = run(
        newId('run'),
        'single_post',
        'running',
        `Draft: ${req.brief.slice(0, 40)}`,
        new Date().toISOString(),
        0,
        0,
      )
      r.brand_id = req.brand_id
      r.steps = []
      db.runs.unshift(r)
      jobs.set(r.id, { req, runId: r.id, userName: ctx.user.name })
      return HttpResponse.json({ job_id: r.id, run_id: r.id }, { status: 202 })
    }),
  ),

  http.get(
    `${API}/workflows/runs/:id/events`,
    guarded<IdParams>(({ params }) => {
      const revised = revisions.get(params.id)
      if (revised) {
        const runId = params.id
        return sse(
          (async function* () {
            const ts = new Date().toISOString()
            yield {
              run_id: runId,
              node: 'content_creation',
              status: 'completed',
              message: 'Rewrote 1 draft',
              ts,
            }
            yield {
              run_id: runId,
              node: 'end',
              status: 'done',
              message: 'Revision saved',
              ts,
              content_id: revised,
            }
          })(),
        )
      }
      const job = jobs.get(params.id)
      if (!job) return notFound('Job')
      const { req, runId } = job
      const r = db.runs.find((x) => x.id === runId)!
      const payload = generatePayload(req)
      const validation = validate(req.brand_id, payload, req.platform)
      const steps: [string, string][] = [
        ['supervisor', `Routing: single post · ${FORMAT_LABEL[req.format]}`],
        ['brand_intelligence', 'Brand context retrieved · 6 sources'],
        ['content_creation', 'Drafting post'],
        ['creative_asset', 'Visual brief ready'],
        [
          'validation',
          `Validation: ${validation.errors.length} errors · ${validation.warnings.length} warning${validation.warnings.length === 1 ? '' : 's'}`,
        ],
      ]
      async function* events(): AsyncGenerator<JobEvent> {
        const ts = () => new Date().toISOString()
        const t0 = Date.now()
        for (const [node, message] of steps) {
          yield { run_id: runId, node, status: 'started', message, ts: ts() }
          await sleep(mockConfig.streamStepMs)
          r.steps.push({
            id: newId('step'),
            node,
            status: 'completed',
            input_summary: node === 'supervisor' ? req.brief.slice(0, 80) : 'state',
            output_summary: message,
            latency_ms: mockConfig.streamStepMs,
            tokens_in: node === 'validation' ? 0 : 900,
            tokens_out: node === 'content_creation' ? 650 : 80,
            error: null,
            started_at: ts(),
          })
          yield { run_id: runId, node, status: 'completed', message, ts: ts() }
        }
        const now = ts()
        const item: ContentItem = {
          id: newId('c'),
          brand_id: req.brand_id,
          campaign_id: null,
          title: req.brief.slice(0, 60),
          format: req.format,
          platform: req.platform,
          status: 'draft',
          scheduled_at: null,
          published_url: null,
          published_at: null,
          publish_error: null,
          current: payload,
          validation,
          sources: [
            { chunk_id: 'kd_1_ch0', label: 'Brand Guidelines p.2' },
            { chunk_id: 'kd_2_ch1', label: 'Product Catalog p.3' },
          ],
          review_comment: null,
          ...NO_IMAGES,
          created_at: now,
          updated_at: now,
        }
        db.content.unshift(item)
        db.versions[item.id] = [
          {
            id: newId('ver'),
            version: 1,
            payload,
            edited_by_user: false,
            author: 'Content Creation Agent',
            model: 'gemini-3.8-flash',
            prompt_version: 'content_create/v1',
            guideline_version: 3,
            created_at: now,
          },
        ]
        r.status = 'completed'
        r.duration_ms = Date.now() - t0
        r.total_tokens = r.steps.reduce((s, x) => s + x.tokens_in + x.tokens_out, 0)
        r.text_cost_usd = Math.round(r.total_tokens * 0.000009 * 1000) / 1000
        r.cost_usd = Math.round((r.text_cost_usd + (r.image_cost_usd ?? 0)) * 1000) / 1000
        yield {
          run_id: runId,
          node: 'end',
          status: 'done',
          message: 'Draft saved',
          ts: now,
          content_id: item.id,
        }
      }
      return sse(events())
    }),
  ),
]
