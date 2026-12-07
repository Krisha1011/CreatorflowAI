/** The Competitors page's insights, made to be scanned rather than read: the two charts
 * first, then headline numbers, suggested posts, what competitors are doing (signings,
 * launches...), their best posts, where you can catch up, and each competitor at a glance.
 * Long text stays short: chips and tiles instead of paragraphs. */
import {
  ArrowDown,
  CalendarDays,
  CircleCheck,
  CircleDashed,
  Clapperboard,
  ExternalLink,
  Handshake,
  Heart,
  Images,
  Lightbulb,
  Megaphone,
  MessageCircle,
  RefreshCw,
  Rocket,
  ShoppingBag,
  Sparkles,
  Star,
  Store,
  Tag as TagIcon,
  TrendingUp,
  TriangleAlert,
  Trophy,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import { Button, Card, CardTitle, SkeletonCard, Tag, toast } from '@/components/ui'
import { ContentDrawer } from '@/features/content/ContentDrawer'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatCompact, formatDateTime, formatRelative } from '@/lib/format'
import { can } from '@/lib/permissions'
import { useAnalyseCompetitors, useCompetitorInsights, useUpdateIdea } from '@/lib/queries'
import type {
  AccountStats,
  CompetitorInsight,
  CompetitorInsights,
  CompetitorMove,
  ContentIdea,
  InsightPoint,
} from '@/lib/types'
import { ideaToStudio } from './ideas'
import { FormatChart, PostingChart } from './InsightCharts'
import { FORMAT_NAME, MIN_OWN_POSTS, takeaways, type Takeaway } from './takeaways'

const IDEA_FORMAT: Record<ContentIdea['format'], string> = {
  social_caption: 'Post',
  carousel_outline: 'Carousel',
}

function errorText(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.message : fallback
}

export function InsightsSection({ brandId, owner }: { brandId: string; owner: boolean }) {
  const { data, isPending } = useCompetitorInsights(brandId)
  // A used idea's post opens here.
  const [open, setOpen] = useState<string | null>(null)
  if (isPending) return <SkeletonCard lines={3} />
  if (!data) return null
  const running = data.run?.status === 'queued' || data.run?.status === 'running'
  return (
    <>
      {!!data.competitors.length && (
        <div className="grid gap-4 min-[900px]:grid-cols-2">
          <FormatChart data={data} />
          <PostingChart data={data} />
        </div>
      )}
      <AnalyseCard data={data} brandId={brandId} owner={owner} running={running} />
      {data.analysed_at && <Takeaways data={data} />}
      {!!data.ideas.length && (
        <SuggestedPosts ideas={data.ideas} brandId={brandId} onOpen={setOpen} />
      )}
      <ContentDrawer contentId={open} onClose={() => setOpen(null)} />
      {!!data.moves.length && (
        <Moves
          moves={data.moves}
          competitors={data.competitors}
          suggestions={data.search_suggestions}
        />
      )}
      {!!data.competitors.length && <BestPosts data={data} />}
      {!!data.gaps.length && <Gaps data={data} />}
      {!!data.competitors.length && <AtAGlance data={data} />}
    </>
  )
}

/** The time given, until it has passed; then null (the component re-renders then). */
function useUntil(at: string | null | undefined) {
  const [passed, setPassed] = useState<string | null>(null)
  useEffect(() => {
    if (!at) return
    const ms = Math.min(new Date(at).getTime() - Date.now(), 2 ** 31 - 1)
    const t = setTimeout(() => setPassed(at), Math.max(ms, 0))
    return () => clearTimeout(t)
  }, [at])
  return at && passed !== at ? at : null
}

function AnalyseCard({
  data,
  brandId,
  owner,
  running,
}: {
  data: CompetitorInsights
  brandId: string
  owner: boolean
  running: boolean
}) {
  const analyse = useAnalyseCompetitors(brandId)
  const wait = useUntil(data.next_analysis_at)
  const failed = data.run?.status === 'failed' ? data.run.error : null

  function start() {
    analyse.mutate(undefined, {
      onError: (e) => toast.error(errorText(e, 'Could not start the analysis')),
    })
  }

  let line: string
  if (running) line = 'Reading their latest posts and news. This takes a minute or two.'
  else if (!data.analysed_at)
    line = owner
      ? 'See what works for your competitors and get post ideas for your brand.'
      : 'The owner can analyse the competitors you follow to get post ideas.'
  else if (data.stale)
    line = `You follow different competitors now. Analyse again to update (last time ${formatRelative(data.analysed_at)}).`
  else
    line = `Last checked ${formatRelative(data.analysed_at)}. We check again by itself every ${data.auto_every_days} days.`

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3">
        <p role={running ? 'status' : undefined} className="m-0 min-w-[220px] flex-1 text-[13px]">
          {line}
        </p>
        {owner && (
          <Button
            size="sm"
            disabled={running || analyse.isPending || !!wait}
            title={wait ? `You can analyse again at ${formatDateTime(wait)}` : undefined}
            onClick={start}
          >
            <RefreshCw aria-hidden className={running ? 'animate-spin' : ''} />
            {running ? 'Analysing…' : data.analysed_at ? 'Analyse again' : 'Analyse their posts'}
          </Button>
        )}
      </div>
      {failed && !running && (
        <p role="alert" className="m-0 mt-3 text-[13px] text-red-ink">
          The last analysis stopped: {failed}
        </p>
      )}
    </Card>
  )
}

const TAKEAWAY_ICON: Record<Takeaway['id'], LucideIcon> = {
  format: Trophy,
  rhythm: CalendarDays,
  engagement: Heart,
  moves: Rocket,
}
const YOU: Record<NonNullable<Takeaway['you']>['tone'], { icon: LucideIcon; className: string }> = {
  good: { icon: CircleCheck, className: 'text-sage-ink' },
  behind: { icon: TriangleAlert, className: 'text-amber-ink' },
}

/** The headline boxes: each asks a question, answers it big, says what that means in one
 * sentence, and how you compare. */
function Takeaways({ data }: { data: CompetitorInsights }) {
  const tiles = takeaways(data)
  if (!tiles.length) return null
  const early = !!data.own && data.own.stats.posts < MIN_OWN_POSTS
  return (
    <div>
      <ul
        aria-label="Takeaways"
        className="cf-stagger m-0 grid list-none gap-2.5 p-0 min-[560px]:grid-cols-2 min-[1000px]:grid-cols-4"
      >
        {tiles.map((t) => {
          const Icon = TAKEAWAY_ICON[t.id]
          const you = t.you && YOU[t.you.tone]
          return (
            <li
              key={t.id}
              aria-label={t.question}
              className="flex flex-col rounded-[14px] border border-line bg-paper p-3.5"
            >
              <span className="flex items-center gap-1.5 text-[12px] font-semibold text-muted">
                <Icon aria-hidden className="size-3.5 text-primary-ink" />
                {t.question}
              </span>
              <b className="mt-1 font-display text-[22px] leading-tight font-semibold">{t.value}</b>
              <p className="m-0 mt-1 text-[12.5px] leading-snug text-ink-soft">{t.text}</p>
              <div className="mt-auto pt-2.5">
                {t.you && you && (
                  <p
                    className={cn(
                      'm-0 flex items-start gap-1.5 text-[12px] font-medium',
                      you.className,
                    )}
                  >
                    <you.icon aria-hidden className="mt-px size-3.5 shrink-0" />
                    {t.you.text}
                  </p>
                )}
                {t.id === 'moves' && (
                  <a
                    href="#moves"
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-primary-ink"
                  >
                    See them below <ArrowDown aria-hidden className="size-3.5" />
                  </a>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      {early && (
        <p className="m-0 mt-2 flex items-center gap-1.5 text-[12.5px] text-muted">
          <CircleDashed aria-hidden className="size-3.5 shrink-0" />
          Once you have {MIN_OWN_POSTS} or more posts on Instagram, each box shows how you compare.
        </p>
      )}
    </div>
  )
}

// ---------------- suggested posts ----------------
function SuggestedPosts({
  ideas,
  brandId,
  onOpen,
}: {
  ideas: ContentIdea[]
  brandId: string
  onOpen: (contentId: string) => void
}) {
  const ws = useActiveWorkspace()
  const navigate = useNavigate()
  const update = useUpdateIdea(brandId)
  const canCreate = can(ws?.role, 'content.create')
  return (
    <section id="ideas" aria-label="Suggested posts">
      <h2 className="m-0 mb-1 flex items-center gap-2 text-[14px] font-semibold">
        <Lightbulb aria-hidden className="size-4 text-amber-ink" />
        Suggested posts for you
      </h2>
      <p className="m-0 mb-2.5 text-[12.5px] text-muted">
        Ideas from what works for your competitors, made for your brand.
      </p>
      <ul className="m-0 grid list-none gap-3 p-0 min-[760px]:grid-cols-2">
        {ideas.map((i) => {
          const used = i.status === 'used'
          return (
            <li
              key={i.id}
              aria-label={i.title}
              className="flex flex-col rounded-[14px] border border-line bg-paper p-3.5"
            >
              <div className="mb-1.5 flex flex-wrap gap-1">
                <Tag tone="teal">{IDEA_FORMAT[i.format]}</Tag>
                {i.product_name && <Tag tone="amber">{i.product_name}</Tag>}
                {used && <Tag tone="gray">Used</Tag>}
              </div>
              <b className="text-[14px] leading-snug">{i.title}</b>
              {i.hook && (
                <p className="m-0 mt-2 rounded-[10px] bg-subtle px-2.5 py-1.5 text-[13px] italic">
                  “{i.hook}”
                </p>
              )}
              {!!i.evidence.length && (
                <ul aria-label="Based on" className="m-0 mt-2 flex list-none flex-wrap gap-1.5 p-0">
                  {i.evidence.map((e) => (
                    <li key={e.permalink}>
                      <a
                        href={e.permalink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2 py-0.5 text-[11.5px] text-primary-ink no-underline hover:underline"
                      >
                        <TrendingUp aria-hidden className="size-3" />
                        {e.text}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-auto flex flex-wrap gap-2 pt-3">
                {used && i.content_id && (
                  <Button size="sm" variant="light" onClick={() => onOpen(i.content_id!)}>
                    Open post
                  </Button>
                )}
                {canCreate && !used && (
                  <Button
                    size="sm"
                    onClick={() => void navigate('/studio', { state: { idea: ideaToStudio(i) } })}
                  >
                    Create post
                  </Button>
                )}
                {canCreate && !used && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={update.isPending}
                    onClick={() =>
                      update.mutate(
                        { id: i.id, status: 'dismissed' },
                        { onSuccess: () => toast.success('Idea hidden') },
                      )
                    }
                  >
                    Not for us
                  </Button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// ---------------- moves ----------------
const MOVE: Record<CompetitorMove['kind'], { icon: LucideIcon; label: string }> = {
  ambassador: { icon: Star, label: 'Ambassador' },
  sponsorship: { icon: Trophy, label: 'Sponsorship' },
  collaboration: { icon: Handshake, label: 'Collaboration' },
  launch: { icon: Rocket, label: 'Launch' },
  campaign: { icon: Megaphone, label: 'Campaign' },
  event: { icon: CalendarDays, label: 'Event' },
  store: { icon: Store, label: 'Store' },
  offer: { icon: TagIcon, label: 'Offer' },
  other: { icon: ShoppingBag, label: 'Move' },
}

function moveDate(d: string) {
  if (!d) return ''
  const [y, m, day] = d.split('-').map(Number)
  const date = new Date(y!, (m ?? 1) - 1, day ?? 1)
  return date.toLocaleDateString('en-IN', {
    month: 'short',
    year: 'numeric',
    ...(day ? { day: 'numeric' } : {}),
  })
}

/** A competitor's picture, or its first letter when there's none (or it won't load). */
function BrandPicture({ name, src }: { name: string; src?: string | null }) {
  const [broken, setBroken] = useState(false)
  if (src && !broken) {
    return (
      <img
        src={src}
        alt=""
        className="size-10 shrink-0 rounded-full object-cover"
        onError={() => setBroken(true)}
      />
    )
  }
  return (
    <span
      aria-hidden
      className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-soft text-[14px] font-semibold text-primary-ink uppercase"
    >
      {name.replace(/[^\p{L}\p{N}]/gu, '').charAt(0)}
    </span>
  )
}

/** What each competitor did lately: one card per brand, its moves newest first on a
 * timeline, each with what we could do about it. */
function Moves({
  moves,
  competitors,
  suggestions,
}: {
  moves: CompetitorMove[]
  competitors: CompetitorInsight[]
  suggestions?: string
}) {
  const brands = new Map<string, CompetitorMove[]>()
  for (const m of moves) brands.set(m.username, [...(brands.get(m.username) ?? []), m])
  const cards = [...brands.entries()]
    .map(([username, ms]) => ({
      username,
      who: competitors.find((c) => c.username === username),
      moves: [...ms].sort((a, b) => (b.date || '').localeCompare(a.date || '')),
    }))
    .sort((a, b) => b.moves.length - a.moves.length)
  return (
    <section id="moves" aria-label="What they are doing">
      <h2 className="m-0 mb-1 flex items-center gap-2 text-[14px] font-semibold">
        <Rocket aria-hidden className="size-4 text-primary-ink" />
        What they are doing
      </h2>
      <p className="m-0 mb-2.5 text-[12.5px] text-muted">
        Each brand’s signings, launches and campaigns, newest first, and what you could do.
      </p>
      <div className="grid items-start gap-3 min-[900px]:grid-cols-2">
        {cards.map(({ username, who, moves: ms }) => {
          const kinds = [...new Set(ms.map((m) => m.kind))]
          return (
            <article
              key={username}
              aria-label={`@${username}`}
              className="rounded-[16px] border border-line bg-paper p-3.5"
            >
              <header className="mb-3 flex items-center gap-2.5">
                <BrandPicture name={who?.name || username} src={who?.picture_url} />
                <div className="min-w-0 flex-1">
                  <b className="block truncate text-[14px]">{who?.name || `@${username}`}</b>
                  <span className="text-[12px] text-muted">
                    @{username} · {ms.length} move{ms.length === 1 ? '' : 's'}
                  </span>
                </div>
                <span className="flex flex-wrap justify-end gap-1" aria-hidden>
                  {kinds.slice(0, 3).map((k) => {
                    const { icon: Icon } = MOVE[k]
                    return (
                      <span
                        key={k}
                        className="grid size-6 place-items-center rounded-full bg-subtle text-ink-soft"
                      >
                        <Icon className="size-3.5" />
                      </span>
                    )
                  })}
                </span>
              </header>
              <ol className="m-0 list-none p-0">
                {ms.map((m, i) => {
                  const { icon: Icon, label } = MOVE[m.kind]
                  const last = i === ms.length - 1
                  return (
                    <li
                      key={`${m.headline}-${i}`}
                      aria-label={m.headline}
                      className="relative flex gap-3 pb-3.5 last:pb-0"
                    >
                      {!last && (
                        <span
                          aria-hidden
                          className="absolute top-8 bottom-0 left-[13.5px] w-px bg-line"
                        />
                      )}
                      <span className="z-[1] grid size-7 shrink-0 place-items-center rounded-full bg-primary-soft text-primary-ink">
                        <Icon aria-hidden className="size-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[11.5px] font-medium text-muted uppercase">
                          {label}
                          {m.date && ` · ${moveDate(m.date)}`}
                        </div>
                        <b className="text-[13.5px] leading-snug">{m.headline}</b>
                        {m.detail && (
                          <p className="m-0 mt-0.5 line-clamp-2 text-[12.5px] text-muted">
                            {m.detail}
                          </p>
                        )}
                        {m.for_you && m.for_you !== '-' && (
                          <p className="m-0 mt-1.5 rounded-[10px] bg-sage-soft px-2.5 py-1.5 text-[12.5px] text-sage-ink">
                            <span className="font-semibold">Your move:</span> {m.for_you}
                          </p>
                        )}
                        {(!!m.sources.length || m.post) && (
                          <p className="m-0 mt-1 flex flex-wrap gap-x-3 text-[12px]">
                            {m.sources.map((s) => (
                              <a
                                key={s.url}
                                href={s.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-muted underline"
                              >
                                <ExternalLink aria-hidden className="size-3" />
                                {s.title || 'Source'}
                              </a>
                            ))}
                            {m.post && (
                              <a
                                href={m.post.permalink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-muted underline"
                              >
                                <ExternalLink aria-hidden className="size-3" />
                                Their post
                              </a>
                            )}
                          </p>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ol>
            </article>
          )
        })}
      </div>
      {/* Google asks for its search suggestions next to what its search found. Its own
          HTML, in a frame that can't run scripts or reach this page; links open a new tab. */}
      {suggestions && (
        <iframe
          title="Google Search suggestions"
          sandbox="allow-popups allow-popups-to-escape-sandbox"
          srcDoc={suggestions}
          className="mt-2.5 h-[64px] w-full rounded-[12px] border-0 bg-transparent"
        />
      )}
    </section>
  )
}

// ---------------- their best posts ----------------
function BestPosts({ data }: { data: CompetitorInsights }) {
  const rows = data.competitors.filter((c) => c.stats.top.length)
  if (!rows.length) return null
  return (
    <Card>
      <CardTitle
        icon={<Images />}
        title="Their best recent posts"
        subtitle="The number: how much better it did than their average post"
      />
      <div className="mt-2 grid gap-3">
        {rows.map((c) => (
          <div key={c.competitor_id}>
            <div className="mb-1.5 text-[12.5px] font-semibold">@{c.username}</div>
            <ul
              aria-label={`@${c.username} best posts`}
              className="m-0 flex list-none gap-2 overflow-x-auto p-0 pb-1"
            >
              {c.stats.top.map((p) => (
                <li key={p.permalink} className="shrink-0">
                  <a
                    href={p.permalink}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${FORMAT_NAME[p.format]?.replace(/s$/, '')} at ${p.relative.toFixed(1)}× usual`}
                    className="relative block size-28 overflow-hidden rounded-[10px] bg-subtle"
                  >
                    {p.image_url ? (
                      <img src={p.image_url} alt="" className="size-full object-cover" />
                    ) : (
                      <span className="grid size-full place-items-center p-2 text-center text-[11px] text-muted">
                        {p.caption || FORMAT_NAME[p.format]}
                      </span>
                    )}
                    <span className="absolute top-1 left-1 rounded-full bg-black/65 px-1.5 py-0.5 text-[11px] font-semibold text-white">
                      {p.relative.toFixed(1)}×
                    </span>
                    <span className="absolute right-1 bottom-1 rounded-full bg-black/65 px-1.5 py-0.5 text-[10.5px] text-white">
                      {FORMAT_NAME[p.format]?.replace(/s$/, '')}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Card>
  )
}

// ---------------- where you can catch up ----------------
function gapIcon(text: string): LucideIcon {
  const t = text.toLowerCase()
  if (t.includes('week')) return CalendarDays
  if (t.includes('question')) return MessageCircle
  if (/reel|carousel|photo|video/.test(t)) return Clapperboard
  return Sparkles
}

function Gaps({ data }: { data: CompetitorInsights }) {
  return (
    <section aria-label="What they do that you don’t">
      <h2 className="m-0 mb-1 flex items-center gap-2 text-[14px] font-semibold">
        <Sparkles aria-hidden className="size-4 text-amber-ink" />
        What they do that you don’t
      </h2>
      {data.own && (
        <p className="m-0 mb-2.5 text-[12.5px] text-muted">Compared with @{data.own.username}</p>
      )}
      <ul aria-label="Gaps" className="m-0 grid list-none gap-2.5 p-0 min-[760px]:grid-cols-2">
        {data.gaps.map((g) => {
          const Icon = gapIcon(g.text)
          // "They post 7 times a week; you post 1." → the point, then the detail.
          const [point, ...rest] = g.text.split(/;\s*/)
          return (
            <li
              key={g.text}
              className="flex gap-3 rounded-[14px] border border-line bg-paper p-3.5"
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-amber-soft text-amber-ink">
                <Icon aria-hidden className="size-4" />
              </span>
              <div className="min-w-0 text-[13px]">
                <b className="font-semibold">{point}</b>
                {!!rest.length && <span className="text-muted"> · {rest.join('; ')}</span>}
                {!!g.usernames.length && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {g.usernames.map((u) => (
                      <Tag key={u} tone="gray">
                        @{u}
                      </Tag>
                    ))}
                  </div>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// ---------------- each competitor at a glance ----------------
function pct(n: number | null | undefined) {
  return n === null || n === undefined ? '—' : `${Math.round(n * 100)}%`
}

function StatTiles({ s }: { s: AccountStats }) {
  const tiles: [string, string][] = [
    ['Posts a week', s.posts_per_week === null ? '—' : String(s.posts_per_week)],
    ['Works best', s.best_format ? (FORMAT_NAME[s.best_format] ?? s.best_format) : '—'],
    ['Engagement', pct(s.engagement_rate)],
    ['Busiest day', s.top_days[0] ?? '—'],
  ]
  return (
    <dl className="m-0 grid grid-cols-2 gap-2 min-[560px]:grid-cols-4">
      {tiles.map(([label, value]) => (
        <div key={label} className="rounded-[10px] bg-subtle px-2.5 py-2">
          <dt className="text-[11.5px] text-muted">{label}</dt>
          <dd className="m-0 text-[14px] font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Chips({
  label,
  items,
  tone = 'gray',
}: {
  label: string
  items: string[]
  tone?: 'gray' | 'teal' | 'primary' | 'amber'
}) {
  if (!items.length) return null
  return (
    <div>
      <div className="mb-1 text-[12px] font-semibold text-ink-soft">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {items.map((t) => (
          <Tag key={t} tone={tone}>
            {t}
          </Tag>
        ))}
      </div>
    </div>
  )
}

const texts = (ps: InsightPoint[]) => ps.map((p) => p.text)

function Glance({
  title,
  meta,
  children,
}: {
  title: string
  meta: ReactNode
  children: ReactNode
}) {
  return (
    <details className="group rounded-[14px] border border-line bg-paper px-3.5 py-2.5">
      <summary className="flex cursor-pointer items-center gap-2.5 text-[13px] select-none">
        <span
          aria-hidden
          className="grid size-8 shrink-0 place-items-center rounded-full bg-primary-soft text-[13px] font-semibold text-primary-ink uppercase"
        >
          {title.replace(/[^\p{L}\p{N}]/gu, '').charAt(0)}
        </span>
        <b>{title}</b>
        <span className="text-muted">{meta}</span>
      </summary>
      <div className="mt-3 grid gap-3">{children}</div>
    </details>
  )
}

function AtAGlance({ data }: { data: CompetitorInsights }) {
  return (
    <section aria-label="What each competitor posts">
      <h2 className="m-0 mb-2 text-[14px] font-semibold">Each competitor at a glance</h2>
      <div className="grid gap-2">
        {data.competitors.map((c) => (
          <CompetitorGlance key={c.competitor_id} c={c} />
        ))}
        {data.own && (
          <Glance title={`You (@${data.own.username})`} meta={`· ${data.own.stats.posts} posts`}>
            <StatTiles s={data.own.stats} />
            <Chips label="Your hashtags" items={data.own.stats.top_hashtags.slice(0, 6)} />
          </Glance>
        )}
      </div>
    </section>
  )
}

function CompetitorGlance({ c }: { c: CompetitorInsight }) {
  const s = c.stats
  return (
    <Glance title={`@${c.username}`} meta={`· ${formatCompact(s.followers)} followers`}>
      <StatTiles s={s} />
      <Chips label="What they post about" items={texts(c.themes)} tone="primary" />
      <Chips label="How they start captions" items={texts(c.hooks)} tone="teal" />
      <Chips label="Offers" items={texts(c.offers)} tone="amber" />
      <Chips
        label="Style"
        items={[c.tone, c.visual_style].filter((x): x is string => !!x && x !== '-')}
      />
      <Chips label="Hashtags" items={s.top_hashtags.slice(0, 6)} />
    </Glance>
  )
}
