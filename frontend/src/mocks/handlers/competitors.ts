/** Competitors: a stand-in for the discovery agent. "Find again" finishes at once with
 * three sample accounts; adding checks nothing but rejects "ghost" usernames. */
import { http, HttpResponse } from 'msw'
import type { Competitor, CompetitorList } from '@/lib/types'
import { db } from '../db'
import { API, apiError, guarded, newId, notFound } from '../utils'

export type MockCompetitor = Competitor & { brand_id: string }

type IdParams = { id: string }
type OneParams = { id: string; cid: string }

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

export const competitorHandlers = [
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
