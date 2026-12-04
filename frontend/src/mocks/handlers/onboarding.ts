/** Onboarding wizard and brand change proposals: a small state machine standing in for
 * the onboarding agent. Each run "step" happens when the wizard listens to the run's
 * events, which end with a pause (awaiting_input) or the finish (done). */
import { http, HttpResponse } from 'msw'
import type {
  BrandGuidelines,
  BrandProposal,
  DraftProfile,
  JobEvent,
  Onboarding,
  OnboardingAnswers,
  ProductPick,
} from '@/lib/types'
import { db, DEFAULT_VISUAL, SAMPLE_IMAGE } from '../db'
import { API, apiError, guarded, mockConfig, newId, notFound, sleep } from '../utils'
import { sse } from './content'

type Next = 'questions' | 'draft' | 'samples' | 'samples2' | 'done'

export interface MockOnboarding extends Onboarding {
  /** Where the running agent goes next. */
  next: Next | null
}

export type MockProposal = BrandProposal & { brand_id: string }

type IdParams = { id: string }
type DecideParams = { id: string; pid: string; action: string }

const NODES: Record<Next, [string, string][]> = {
  questions: [
    ['collect_answers', 'Read your answers'],
    ['read_instagram', 'Read 3 captions'],
    ['look_at_photos', 'Looked at 3 photos · 2 look like products'],
    ['assess_gaps', 'Need a little more before drafting'],
  ],
  draft: [
    ['assess_gaps', 'Enough to go on'],
    ['draft_profile', 'Drafted your profile'],
    ['check_draft', 'Removed 1 item the sources don’t back up'],
  ],
  samples: [
    ['human_confirm', 'Saved the brand profile'],
    ['sample_posts', 'Wrote 3 sample posts'],
  ],
  samples2: [
    ['sample_feedback', 'Not quite'],
    ['adjust_profile', 'Adjusted the voice'],
    ['sample_posts', 'Wrote 3 sample posts'],
  ],
  done: [['sample_feedback', 'Sounds like them']],
}

const ACTIVE: Onboarding['status'][] = ['running', 'needs_input', 'draft_ready', 'samples']

function blank(brandId: string, status: Onboarding['status'] = 'not_started'): MockOnboarding {
  return {
    status,
    run_id: null,
    brand_id: brandId,
    answers: { kind: null, about: '', goal: null, website: '', rivals: '' },
    instagram: { available: db.integrations.instagram.available, username: null },
    questions: [],
    draft: null,
    evidence: {},
    dropped: [],
    products: [],
    samples: [],
    sample_round: 0,
    error: null,
    next: null,
  }
}

/** Signup starts onboarding for the new owner (Home offers to resume it). */
export function beginOnboarding(workspaceId: string, brandId: string) {
  db.onboarding[workspaceId] = blank(brandId, 'answering')
}

function rowFor(workspaceId: string): MockOnboarding {
  const brand = db.brands.find((b) => b.workspace_id === workspaceId)!
  const row = db.onboarding[workspaceId] ?? blank(brand.id)
  row.instagram = {
    available: db.integrations.instagram.available,
    username: db.integrations.instagram.account?.username ?? null,
  }
  return row
}

function view(row: MockOnboarding): Onboarding {
  const { next: _next, ...out } = row
  return out
}

const PHOTOS = [1, 2].map((n) => ({ n, image_url: SAMPLE_IMAGE, label: `Crochet toy ${n}` }))

function draftFor(row: MockOnboarding): DraftProfile {
  const brand = db.brands.find((b) => b.id === row.brand_id)!
  return {
    name: brand.name,
    description: row.answers.about || 'Handmade crochet toys, made to order.',
    industry: 'Handmade toys',
    website: row.answers.website || null,
    primary_platform: 'instagram',
    colors: ['#c98a6b', '#f3e6da'],
    handle: row.instagram.username ? `@${row.instagram.username}` : '',
    logo_url: null,
    voice_tone: 'Friendly, confident and creative',
    voice_traits: ['warm', 'chatty'],
    audience: ['New parents'],
    pain_points: [],
    words_to_use: ['made by hand'],
    words_to_avoid: [],
    claims_to_avoid: [],
    cta_style: 'Ask a question',
    emoji_policy: 'light',
    hashtag_policy: '3 to 5 relevant hashtags',
    notes: '',
  }
}

function samples(round: number) {
  const tag = round > 1 ? ' (warmer)' : ''
  return [
    {
      hook: `Meet our makers${tag}`,
      body: 'Every toy starts as a ball of yarn.',
      cta: 'Say hi below',
      hashtags: ['crochet'],
    },
    {
      hook: `Why kids love Bunny${tag}`,
      body: 'Soft, safe and made by hand.',
      cta: 'Tell us your favourite',
      hashtags: [],
    },
    {
      hook: `Behind the scenes${tag}`,
      body: 'A peek at the studio table.',
      cta: 'Save this',
      hashtags: ['handmade'],
    },
  ]
}

function saveProfile(row: MockOnboarding, draft: DraftProfile) {
  const brand = db.brands.find((b) => b.id === row.brand_id)!
  const now = new Date().toISOString()
  Object.assign(brand, {
    name: draft.name,
    description: draft.description,
    industry: draft.industry,
    website: draft.website,
    primary_platform: draft.primary_platform,
    visual: {
      ...DEFAULT_VISUAL,
      ...brand.visual,
      colors: draft.colors.length ? draft.colors : brand.visual.colors,
    },
    updated_at: now,
  })
  const prev = db.guidelines.filter((g) => g.brand_id === brand.id).at(-1)
  db.guidelines.push({
    id: newId('g'),
    brand_id: brand.id,
    version: (prev?.version ?? 0) + 1,
    voice: { tone: draft.voice_tone, traits: draft.voice_traits },
    audience: { segments: draft.audience, pain_points: draft.pain_points },
    words_to_use: draft.words_to_use,
    words_to_avoid: draft.words_to_avoid,
    claims_to_avoid: draft.claims_to_avoid,
    platforms: [draft.primary_platform],
    cta_style: draft.cta_style,
    emoji_policy: draft.emoji_policy,
    hashtag_policy: draft.hashtag_policy,
    notes: draft.notes,
    created_at: now,
  })
}

/** The agent's work between two pauses. */
function advance(row: MockOnboarding) {
  const next = row.next
  row.next = null
  if (next === 'questions') {
    row.status = 'needs_input'
    row.questions = [
      {
        id: 'voice',
        kind: 'voice',
        text: "Paste 2 or 3 captions you've written, or say how you talk to followers",
        hint: 'e.g. Warm and chatty',
        photos: [],
      },
      {
        id: 'products',
        kind: 'products',
        text: 'Do you sell these?',
        hint: 'Tick the ones you sell and name them.',
        photos: PHOTOS,
      },
    ]
  } else if (next === 'draft') {
    row.status = 'draft_ready'
    row.questions = []
    row.draft = draftFor(row)
    row.evidence = { description: 'your answer about what you post', voice_traits: 'your captions' }
    row.dropped = [
      { field: 'notes', reason: 'mentions a price (“₹499”) that isn’t in your posts, bio or site' },
    ]
    // The photos ticked in the follow-up, under the names given.
    row.products = (db.lastOnboardingAnswers?.products ?? []).flatMap((x) => {
      const photo = PHOTOS.find((p) => p.n === x.n)
      return photo ? [{ ...photo, label: x.name }] : []
    })
  } else if (next === 'samples' || next === 'samples2') {
    row.status = 'samples'
    row.draft = null
    row.products = []
    row.sample_round = next === 'samples' ? 1 : 2
    row.samples = samples(row.sample_round)
  } else if (next === 'done') {
    row.status = 'done'
    row.samples = []
  }
}

function resume(row: MockOnboarding, next: Next) {
  row.status = 'running'
  row.next = next
  return HttpResponse.json(view(row))
}

function notWaiting() {
  return apiError(409, 'not_waiting', 'Onboarding isn’t waiting for this')
}

function ownerOnly(role: string) {
  return role === 'owner'
    ? null
    : apiError(403, 'forbidden', 'Only the workspace owner can change the brand')
}

export const onboardingHandlers = [
  http.get(
    `${API}/onboarding`,
    guarded(({ ctx }) => ownerOnly(ctx.role) ?? HttpResponse.json(view(rowFor(ctx.workspace.id)))),
  ),

  http.post(
    `${API}/onboarding/start`,
    guarded(async ({ request, ctx }) => {
      const denied = ownerOnly(ctx.role)
      if (denied) return denied
      const prev = rowFor(ctx.workspace.id)
      if (ACTIVE.includes(prev.status)) {
        return apiError(409, 'already_running', 'Onboarding is already under way')
      }
      const answers = (await request.json()) as OnboardingAnswers
      const row: MockOnboarding = {
        ...blank(prev.brand_id),
        answers,
        instagram: prev.instagram,
        run_id: newId('run'),
      }
      db.onboarding[ctx.workspace.id] = row
      db.lastOnboardingAnswers = null
      // Little to go on (no Instagram, a short answer): the agent asks first.
      const thin = !row.instagram.username || answers.about.length < 60
      return resume(row, thin ? 'questions' : 'draft')
    }),
  ),

  http.post(
    `${API}/onboarding/answers`,
    guarded(async ({ request, ctx }) => {
      const row = rowFor(ctx.workspace.id)
      if (row.status !== 'needs_input') return notWaiting()
      db.lastOnboardingAnswers = (await request.json()) as {
        answers: Record<string, string>
        products: ProductPick[]
      }
      return resume(row, 'draft')
    }),
  ),

  http.post(
    `${API}/onboarding/confirm`,
    guarded(async ({ request, ctx }) => {
      const row = rowFor(ctx.workspace.id)
      if (row.status !== 'draft_ready') return notWaiting()
      const body = (await request.json()) as { draft: DraftProfile; products: ProductPick[] }
      db.lastOnboardingConfirm = body
      saveProfile(row, body.draft)
      return resume(row, 'samples')
    }),
  ),

  http.post(
    `${API}/onboarding/samples/feedback`,
    guarded(async ({ request, ctx }) => {
      const row = rowFor(ctx.workspace.id)
      if (row.status !== 'samples') return notWaiting()
      const body = (await request.json()) as { fits: boolean; comment?: string }
      if (!body.fits && (body.comment ?? '').trim().length < 3) {
        return apiError(422, 'validation_error', 'Say what’s off, so the next posts fit better')
      }
      return resume(row, !body.fits && row.sample_round < 2 ? 'samples2' : 'done')
    }),
  ),

  http.post(
    `${API}/onboarding/skip`,
    guarded(({ ctx }) => {
      const row = rowFor(ctx.workspace.id)
      if (row.status === 'running') {
        return apiError(409, 'already_running', 'Wait a moment: the agent is still working')
      }
      row.status = row.status === 'samples' ? 'done' : 'skipped'
      row.next = null
      db.onboarding[ctx.workspace.id] = row
      return HttpResponse.json(view(row))
    }),
  ),

  // The onboarding run's live steps. Other runs fall through to the content mocks.
  http.get(
    `${API}/workflows/runs/:id/events`,
    guarded<IdParams>(({ params }) => {
      const row = Object.values(db.onboarding).find((r) => r.run_id === params.id)
      if (!row) return undefined as unknown as Response
      const runId = params.id
      async function* events(): AsyncGenerator<JobEvent> {
        const ts = () => new Date().toISOString()
        if (row!.status === 'running' && row!.next) {
          for (const [node, message] of NODES[row!.next]) {
            yield { run_id: runId, node, status: 'started', message, ts: ts() }
            await sleep(mockConfig.streamStepMs)
            yield { run_id: runId, node, status: 'completed', message, ts: ts() }
          }
          advance(row!)
        }
        const done = row!.status === 'done'
        yield {
          run_id: runId,
          node: 'end',
          status: done ? 'done' : 'awaiting_input',
          message: done ? 'You’re all set' : 'Waiting for you',
          ts: ts(),
        }
      }
      return sse(events())
    }),
  ),

  // ---------- brand change proposals ----------
  http.get(
    `${API}/brands/:id/proposals`,
    guarded<IdParams>(({ params, ctx }) => {
      const denied = ownerOnly(ctx.role)
      if (denied) return denied
      if (!ctx.brandIds.has(params.id)) return notFound('Brand')
      return HttpResponse.json({
        items: db.proposals
          .filter((p) => p.brand_id === params.id && p.status === 'pending')
          .map(({ brand_id: _b, ...p }) => p),
      })
    }),
  ),

  http.post(
    `${API}/brands/:id/proposals/:pid/:action`,
    guarded<DecideParams>(({ params, ctx }) => {
      const denied = ownerOnly(ctx.role)
      if (denied) return denied
      const p = db.proposals.find((x) => x.id === params.pid && x.brand_id === params.id)
      if (!p || !ctx.brandIds.has(params.id)) return notFound('Proposal')
      if (p.status !== 'pending') {
        return apiError(409, 'already_decided', 'This proposal was already decided')
      }
      if (params.action === 'accept') {
        const g = db.guidelines.filter((x) => x.brand_id === params.id).at(-1)!
        const next: BrandGuidelines = {
          ...g,
          id: newId('g'),
          version: g.version + 1,
          created_at: new Date().toISOString(),
        }
        if (p.field === 'notes') next.notes = String(p.proposed_value)
        if (p.field === 'words_to_use') next.words_to_use = p.proposed_value as string[]
        db.guidelines.push(next)
        p.status = 'accepted'
      } else {
        p.status = 'dismissed'
      }
      const { brand_id: _b, ...out } = p
      return HttpResponse.json(out)
    }),
  ),
]
