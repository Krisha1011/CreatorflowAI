/** Competitors: a stand-in for the discovery agent. "Find again" finishes at once with
 * three sample accounts; adding checks nothing but rejects "ghost" usernames. */
import { http, HttpResponse } from 'msw'
import type {
  AccountStats,
  Competitor,
  CompetitorInsight,
  CompetitorInsights,
  CompetitorList,
  CompetitorMove,
  ContentIdea,
  ContentItem,
} from '@/lib/types'
import { db, NO_IMAGES } from '../db'
import { API, apiError, guarded, newId, notFound } from '../utils'

export type MockCompetitor = Competitor & { brand_id: string }
export type MockIdea = ContentIdea & { brand_id: string }
/** The last analysis of a brand's followed competitors. */
export interface MockAnalysis {
  usernames: string[]
  run: NonNullable<CompetitorInsights['run']>
  own: NonNullable<CompetitorInsights['own']>
  competitors: CompetitorInsight[]
  gaps: CompetitorInsights['gaps']
  moves: CompetitorMove[]
  /** Google's search suggestions (HTML) for the news behind the moves. */
  search_suggestions: string
  /** When "Analyse" works again (null: now). */
  next_analysis_at: string | null
}

type IdParams = { id: string }
type OneParams = { id: string; cid: string }
type IdeaParams = { id: string; iid: string }

const MAX_TRACKED = 5

function sample(brandId: string, market: string): MockCompetitor[] {
  const now = new Date().toISOString()
  const also = market === 'Anywhere' ? [] : [`Also in ${market}`]
  const base = {
    brand_id: brandId,
    website: null,
    picture_url: null,
    last_post_at: now,
    market,
    source: 'search',
    status: 'suggested' as const,
    created_at: now,
  }
  return [
    {
      ...base,
      id: newId('comp'),
      username: 'knotty.tales',
      name: 'Knotty Tales',
      biography: 'Crochet plushies and amigurumi toys made in India',
      followers: 3100,
      engagement_rate: 0.042,
      label: 'direct_rival',
      score: 88,
      reasons: [
        'Also sells handmade crochet toys',
        ...also,
        'About your size (3.1k followers)',
        'Posted 2 days ago',
      ],
    },
    {
      ...base,
      id: newId('comp'),
      username: 'amigurumi.world.india',
      name: 'Amigurumi World India',
      biography: 'Crochet amigurumi plushies and toys, now in India',
      followers: 40000,
      engagement_rate: 0.018,
      label: 'leader',
      score: 74,
      reasons: ['A leading amigurumi brand', ...also, '13× your followers'],
    },
    {
      ...base,
      id: newId('comp'),
      username: 'yarnfriends',
      name: 'Yarn Friends',
      biography: 'Crochet yarn shop for plushies and toys',
      followers: 1500,
      engagement_rate: 0.031,
      label: 'direct_rival',
      score: 61,
      source: 'own_mentions',
      reasons: ['You mention them in your posts', 'About your size (1.5k followers)'],
    },
  ]
}

function listing(brandId: string): CompetitorList {
  const mine = db.competitors.filter((c) => c.brand_id === brandId)
  const out = ({ brand_id: _b, ...c }: MockCompetitor): Competitor => c
  return {
    market: db.competitorMarket[brandId] ?? 'India',
    max_tracked: MAX_TRACKED,
    instagram_connected: !!db.integrations.instagram.account,
    run: db.competitorRuns[brandId] ?? null,
    items: mine
      .filter((c) => c.status !== 'dismissed')
      .sort((a, b) => (a.status === b.status ? b.score - a.score : a.status === 'tracked' ? -1 : 1))
      .map(out),
    dismissed: mine.filter((c) => c.status === 'dismissed').map(out),
  }
}

function ownerOnly(role: string) {
  return role === 'owner' ? null : apiError(403, 'forbidden', 'Only the owner manages competitors')
}

const tracked = (brandId: string) =>
  db.competitors.filter((c) => c.brand_id === brandId && c.status === 'tracked').length

// ---------- insights and post ideas (phase 2) ----------
function stats(username: string, followers: number, best: 'reel' | 'carousel'): AccountStats {
  const other = best === 'reel' ? 'carousel' : 'reel'
  return {
    posts: 25,
    followers,
    posts_per_week: 4.5,
    top_days: ['Fri', 'Sun'],
    formats: {
      [best]: { count: 10, share: 0.4, relative: 1.8 },
      [other]: { count: 5, share: 0.2, relative: 1.1 },
      photo: { count: 10, share: 0.4, relative: 0.5 },
    },
    best_format: best,
    engagement_rate: 0.031,
    hashtags_per_post: 4,
    top_hashtags: ['#crochet', '#amigurumi', '#handmade'],
    caption_words: 38,
    question_share: 0.5,
    top: [1, 2, 3].map((n) => ({
      n,
      permalink: `https://www.instagram.com/p/${username}-${n}/`,
      format: n === 3 ? 'photo' : best,
      relative: 2.6 - n * 0.4,
      likes: 900 - n * 100,
      comments: 30,
      timestamp: new Date().toISOString(),
      caption: `A sample caption from @${username}, post ${n}`,
      image_url: null,
    })),
  }
}

function analyse(brandId: string, followed: MockCompetitor[]): MockAnalysis {
  const now = new Date().toISOString()
  const competitors = followed.map((c, i) => ({
    competitor_id: c.id,
    username: c.username ?? '',
    name: c.name,
    picture_url: c.picture_url,
    stats: stats(c.username ?? '', c.followers ?? 0, i % 2 ? 'carousel' : 'reel'),
    themes: [{ text: 'Behind-the-scenes making videos', posts: [1, 2] }],
    hooks: [{ text: 'Ends with a question to the reader', posts: [1, 3] }],
    offers: [],
    tone: 'Warm and playful',
    visual_style: 'Soft pastel flat lays',
  }))
  const first = competitors[0]
  const product = db.brandAssets.find((a) => a.brand_id === brandId && a.kind === 'product')
  const base = [
    {
      title: 'Show a toy being made, start to finish',
      format: 'social_caption' as const,
      hook: 'Watch one ball of yarn become a bunny',
      brief: 'A short making-of post showing one plushie from yarn to finished toy, in our voice.',
      why: `Making-of reels did best for @${first.username}`,
    },
    {
      title: '5 ways to care for a crochet toy',
      format: 'carousel_outline' as const,
      hook: 'Keep your plushie soft for years',
      brief: 'A carousel with five simple care tips, one per slide, ending with a question.',
      why: 'How-to carousels get saved and shared',
    },
  ]
  const ideas: MockIdea[] = base.map((x, n) => {
    const top = first.stats.top[n]
    return {
      ...x,
      id: newId('idea'),
      brand_id: brandId,
      evidence: [
        {
          username: first.username,
          permalink: top.permalink,
          text: `@${first.username}: a ${top.format} at ${top.relative.toFixed(1)}\u00d7 their usual engagement`,
        },
      ],
      product_id: n === 0 && product ? product.id : null,
      product_name: n === 0 && product ? (product.name ?? '') : '',
      status: 'new' as const,
      created_at: now,
      rank: n,
      content_id: null,
      // The first idea comes with a ready-made post; the second is only an idea.
      draft:
        n === 0
          ? {
              payload: {
                hook: x.hook,
                body: 'From one ball of yarn to a bunny you can hug: here is how we make each one.',
                cta: 'Which animal should we make next?',
                hashtags: ['#crochet', '#handmade'],
                visual_brief: 'Hands crocheting a small bunny on a wooden table.',
                alt_text: 'Hands crocheting a bunny.',
                slides: null,
              },
              validation: { errors: [], warnings: [], voice_score: null },
            }
          : null,
    }
  })
  db.contentIdeas = [
    ...db.contentIdeas.filter((i) => i.brand_id !== brandId || i.status !== 'new'),
    ...ideas,
  ]
  return {
    usernames: followed.map((c) => c.username ?? '').sort(),
    run: { id: newId('run'), status: 'completed', error: null, created_at: now },
    own: {
      username: db.integrations.instagram.account?.username ?? 'you',
      stats: stats('you', 1200, 'carousel'),
    },
    competitors,
    gaps: [
      { text: 'Your competitors post about 4 times a week; you post 1.', usernames: [] },
      {
        text: `Reels do best for @${first.username}; only 10% of your posts are reels.`,
        usernames: [first.username],
      },
    ],
    moves: [
      {
        username: first.username,
        name: first.name,
        kind: 'ambassador',
        headline: 'Signed a craft creator as ambassador',
        detail: `${first.name} signed a well-known craft creator for its new range in November.`,
        date: '2026-11',
        for_you: 'Team up with a small local crochet creator for a monthly pattern.',
        sources: [{ url: 'https://news.example/craft', title: 'news.example' }],
        post: null,
      },
    ],
    search_suggestions:
      '<base target="_blank"><a href="https://www.google.com/search?q=knotty">knotty tales news</a>',
    next_analysis_at: null,
  }
}

const followedOf = (brandId: string) =>
  db.competitors.filter((c) => c.brand_id === brandId && c.status === 'tracked' && c.username)

function insights(brandId: string): CompetitorInsights {
  const a = db.competitorAnalyses[brandId]
  const followed = followedOf(brandId)
  const ids = new Set(followed.map((c) => c.id))
  const names = followed.map((c) => c.username ?? '').sort()
  return {
    run: a?.run ?? null,
    analysed_at: a?.run.created_at ?? null,
    stale: a ? a.usernames.join() !== names.join() : followed.length > 0,
    next_analysis_at: a?.next_analysis_at ?? null,
    own: a?.own ?? null,
    competitors: a ? a.competitors.filter((c) => ids.has(c.competitor_id)) : [],
    gaps: a?.gaps ?? [],
    moves: a ? a.moves.filter((m) => names.includes(m.username)) : [],
    search_suggestions: a?.search_suggestions ?? '',
    auto_every_days: 7,
    ideas: db.contentIdeas
      .filter((i) => i.brand_id === brandId && i.status !== 'dismissed')
      .sort((x, y) => (x.status === y.status ? 0 : x.status === 'new' ? -1 : 1))
      .map(({ brand_id: _b, ...i }) => i),
  }
}

const noRole = () => apiError(403, 'forbidden', "Your role can't see competitors")

export const competitorHandlers = [
  http.get(
    `${API}/brands/:id/competitors/insights`,
    guarded<IdParams>(({ params, ctx }) => {
      if (ctx.role === 'reviewer') return noRole()
      if (!ctx.brandIds.has(params.id)) return notFound('Brand')
      return HttpResponse.json(insights(params.id))
    }),
  ),

  http.post(
    `${API}/brands/:id/competitors/analyse`,
    guarded<IdParams>(({ params, ctx }) => {
      const denied = ownerOnly(ctx.role)
      if (denied) return denied
      if (!ctx.brandIds.has(params.id)) return notFound('Brand')
      if (!db.integrations.instagram.account) {
        return apiError(409, 'instagram_needed', 'Connect Instagram in Settings first.')
      }
      const followed = followedOf(params.id)
      if (!followed.length) {
        return apiError(
          409,
          'nothing_followed',
          'Follow at least one competitor with an Instagram account.',
        )
      }
      db.competitorAnalyses[params.id] = analyse(params.id, followed)
      return HttpResponse.json(insights(params.id), { status: 202 })
    }),
  ),

  http.patch(
    `${API}/brands/:id/competitors/ideas/:iid`,
    guarded<IdeaParams>(async ({ request, params, ctx }) => {
      if (ctx.role === 'reviewer') return noRole()
      const idea = db.contentIdeas.find((i) => i.id === params.iid && i.brand_id === params.id)
      if (!idea || !ctx.brandIds.has(params.id)) return notFound('Idea')
      const { status } = (await request.json()) as { status: ContentIdea['status'] }
      idea.status = status
      db.lastIdeaUpdate = { id: idea.id, status }
      const { brand_id: _b, ...out } = idea
      return HttpResponse.json(out)
    }),
  ),

  http.post(
    `${API}/brands/:id/competitors/ideas/:iid/use`,
    guarded<IdeaParams>(({ params, ctx }) => {
      if (ctx.role === 'reviewer') return noRole()
      const idea = db.contentIdeas.find((i) => i.id === params.iid && i.brand_id === params.id)
      if (!idea || !ctx.brandIds.has(params.id)) return notFound('Idea')
      if (idea.content_id)
        return HttpResponse.json({ content_id: idea.content_id }, { status: 201 })
      if (!idea.draft) {
        return apiError(409, 'no_draft', 'This idea has no ready-made post.')
      }
      const now = new Date().toISOString()
      const item: ContentItem = {
        id: newId('c'),
        brand_id: params.id,
        campaign_id: null,
        title: idea.draft.payload.hook,
        format: idea.format,
        platform: 'instagram',
        status: 'draft',
        scheduled_at: null,
        published_url: null,
        published_at: null,
        publish_error: null,
        current: idea.draft.payload,
        validation: idea.draft.validation,
        sources: [],
        review_comment: null,
        ...NO_IMAGES,
        image_pending: true,
        created_at: now,
        updated_at: now,
      }
      db.content.unshift(item)
      db.versions[item.id] = []
      idea.status = 'used'
      idea.content_id = item.id
      return HttpResponse.json({ content_id: item.id }, { status: 201 })
    }),
  ),

  http.get(
    `${API}/brands/:id/competitors`,
    guarded<IdParams>(({ params, ctx }) => {
      if (ctx.role === 'reviewer') {
        return apiError(403, 'forbidden', "Your role can't see competitors")
      }
      if (!ctx.brandIds.has(params.id)) return notFound('Brand')
      return HttpResponse.json(listing(params.id))
    }),
  ),

  http.post(
    `${API}/brands/:id/competitors/discover`,
    guarded<IdParams>(async ({ request, params, ctx }) => {
      const denied = ownerOnly(ctx.role)
      if (denied) return denied
      if (!ctx.brandIds.has(params.id)) return notFound('Brand')
      const body = (await request.json()) as { market?: string | null }
      // Like the server: an empty box or "anywhere"/"worldwide" means the whole world.
      const typed = body.market?.trim()
      const market =
        typed === undefined
          ? db.competitorMarket[params.id] || 'India'
          : /^(|any(where)?|world(wide)?|whole world|global|everywhere)$/i.test(typed)
            ? 'Anywhere'
            : typed
      db.competitorMarket[params.id] = market
      const keep = db.competitors.filter(
        (c) => c.brand_id !== params.id || c.status !== 'suggested',
      )
      const known = new Set(keep.filter((c) => c.brand_id === params.id).map((c) => c.username))
      db.competitors = [...keep, ...sample(params.id, market).filter((c) => !known.has(c.username))]
      db.competitorRuns[params.id] = {
        id: newId('run'),
        status: 'completed',
        error: null,
        created_at: new Date().toISOString(),
      }
      return HttpResponse.json(listing(params.id), { status: 202 })
    }),
  ),

  http.post(
    `${API}/brands/:id/competitors`,
    guarded<IdParams>(async ({ request, params, ctx }) => {
      const denied = ownerOnly(ctx.role)
      if (denied) return denied
      if (!ctx.brandIds.has(params.id)) return notFound('Brand')
      const body = (await request.json()) as { username?: string; website?: string }
      db.lastCompetitorAdd = body
      const name = (body.username ?? '').replace(/^@/, '').trim().toLowerCase()
      if (name.startsWith('ghost')) {
        return apiError(
          422,
          'cant_read',
          `@${name} can't be read: it doesn't exist, or it's a personal account.`,
        )
      }
      const now = new Date().toISOString()
      const c: MockCompetitor = {
        id: newId('comp'),
        brand_id: params.id,
        username: name || null,
        name: name || body.website || 'Website',
        biography: '',
        website: body.website ?? null,
        picture_url: null,
        followers: name ? 2400 : null,
        engagement_rate: null,
        last_post_at: null,
        market: db.competitorMarket[params.id] ?? 'India',
        label: 'direct_rival',
        score: 0,
        reasons: ['You named them'],
        source: 'owner',
        status: tracked(params.id) < MAX_TRACKED ? 'tracked' : 'suggested',
        created_at: now,
      }
      db.competitors.push(c)
      const { brand_id: _b, ...out } = c
      return HttpResponse.json(out, { status: 201 })
    }),
  ),

  http.patch(
    `${API}/brands/:id/competitors/:cid`,
    guarded<OneParams>(async ({ request, params, ctx }) => {
      const denied = ownerOnly(ctx.role)
      if (denied) return denied
      const c = db.competitors.find((x) => x.id === params.cid && x.brand_id === params.id)
      if (!c || !ctx.brandIds.has(params.id)) return notFound('Competitor')
      const { status } = (await request.json()) as { status: Competitor['status'] }
      if (status === 'tracked' && c.status !== 'tracked' && tracked(params.id) >= MAX_TRACKED) {
        return apiError(409, 'too_many', 'You can follow 5 competitors. Remove one first.')
      }
      c.status = status
      const { brand_id: _b, ...out } = c
      return HttpResponse.json(out)
    }),
  ),

  http.delete(
    `${API}/brands/:id/competitors/:cid`,
    guarded<OneParams>(({ params, ctx }) => {
      const denied = ownerOnly(ctx.role)
      if (denied) return denied
      const before = db.competitors.length
      db.competitors = db.competitors.filter(
        (x) => !(x.id === params.cid && x.brand_id === params.id),
      )
      if (db.competitors.length === before) return notFound('Competitor')
      return new HttpResponse(null, { status: 204 })
    }),
  ),
]
