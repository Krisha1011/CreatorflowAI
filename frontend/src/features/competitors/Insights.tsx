/** The Competitors page's overview: a few lines on what we found, each with something to
 * try, and every number behind a button; then the posts we suggest for you. */
import {
  ArrowRight,
  Bookmark,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crown,
  Heart,
  MessageCircle,
  Image as ImageIcon,
  Images,
  Play,
  RefreshCw,
  Send,
  ShoppingBag,
  Swords,
  TrendingUp,
  Trophy,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import { Button, Modal, SkeletonCard, Tag, buttonClass, toast } from '@/components/ui'
import { ContentDrawer } from '@/features/content/ContentDrawer'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatCompact, formatDateTime, formatRelative } from '@/lib/format'
import { can } from '@/lib/permissions'
import {
  useActiveBrand,
  useAnalyseCompetitors,
  useCompetitorInsights,
  useUpdateIdea,
} from '@/lib/queries'
import type { CompetitorInsights, ContentIdea } from '@/lib/types'
import {
  FORMAT_ICON,
  KINDS,
  METRICS,
  METRIC_ICON,
  kindRows,
  formatName,
  glance,
  postsOf,
  type Format,
  type Glance,
} from './compare'
import { FitsBrand } from './BrandVoice'
import { ideaToStudio } from './ideas'
import { useUntil } from './useUntil'

const IDEA_FORMAT: Record<ContentIdea['format'], string> = {
  social_caption: 'Post',
  carousel_outline: 'Carousel',
  reel: 'Reel',
}

function errorText(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.message : fallback
}

/** "Analyse their posts" / "Update the analysis", with when it last ran; the page puts it at the
 * top right, beside its title. */
export function AnalyseBar({
  brandId,
  owner,
  extra,
}: {
  brandId: string
  owner: boolean
  /** Shown beside the Analyse button (the page's "Add a brand"). */
  extra?: ReactNode
}) {
  const { data } = useCompetitorInsights(brandId)
  if (!data) return null
  const running = data.run?.status === 'queued' || data.run?.status === 'running'
  return <AnalyseCard data={data} brandId={brandId} owner={owner} running={running} extra={extra} />
}

export function InsightsSection({ brandId }: { brandId: string }) {
  const { data, isPending } = useCompetitorInsights(brandId)
  // A used idea's post opens here.
  const [open, setOpen] = useState<string | null>(null)
  if (isPending) return <SkeletonCard lines={3} />
  if (!data) return null
  const summary = !!data.competitors.length && !!data.analysed_at
  if (!summary && !data.ideas.length) return null
  return (
    <div className="grid grid-cols-1 gap-5">
      {summary && <Overview data={data} />}
      {!!data.ideas.length && (
        <SuggestedPosts ideas={data.ideas} brandId={brandId} data={data} onOpen={setOpen} />
      )}
      <ContentDrawer contentId={open} onClose={() => setOpen(null)} />
    </div>
  )
}

const GLANCE_ICON: Record<Glance['id'], LucideIcon> = {
  kind: FORMAT_ICON.reel,
  rhythm: CalendarDays,
  reactions: Heart,
}

/** The overview: a few lines on what we found across the brands you follow, each with
 * something to try, and a way into Compare. Every number sits under "See all the numbers", open from the start. */
function Overview({ data }: { data: CompetitorInsights }) {
  const [open, setOpen] = useState(true)
  const rows = glance(
    data.competitors.map((c) => ({ name: c.name || `@${c.username}`, s: c.stats })),
    data.own?.stats ?? null,
  )
  const counts = [...new Set(data.competitors.map((c) => c.stats.posts))]
  const from =
    counts.length === 1
      ? `each brand’s last ${counts[0]} posts`
      : `each brand’s latest posts (up to ${Math.max(...counts)})`
  // The kind line shows that kind's icon.
  const kind = KINDS.find((k) => rows[0]?.id === 'kind' && rows[0].fact.startsWith(k.label))
  // Likes on a post, on average, for every brand and you; the kind of post that wins for each.
  const likes = [
    ...data.competitors.map((c) => ({
      key: c.competitor_id,
      name: c.name || `@${c.username}`,
      picture: c.picture_url ?? null,
      you: false,
      avg: avgLikes(c.stats),
    })),
    ...(data.own
      ? [{ key: 'you', name: 'You', picture: null, you: true, avg: avgLikes(data.own.stats) }]
      : []),
  ]
    .filter((r): r is typeof r & { avg: number } => r.avg != null)
    .sort((x, y) => y.avg - x.avg)
  const most = Math.max(1, ...likes.map((r) => r.avg))
  const read = data.competitors.reduce((n, c) => n + c.stats.posts, 0)
  // Each brand's best kind of post, by name: the one with the most likes for them, even
  // when it only wins by a little, so every brand gets a plain answer.
  const named = data.competitors.map((c) => {
    const rows = c.stats.posts ? kindRows(c.stats) : []
    return {
      name: c.name || `@${c.username}`,
      kind: (rows.find((r) => r.count >= 2) ?? rows[0])?.id,
    }
  })
  const wins = KINDS.map((k) => {
    const brands = named.filter((b) => b.kind === k.id).map((b) => b.name)
    return { ...k, brands, n: brands.length }
  })
  const won = wins.reduce((n, w) => n + w.n, 0)
  // Each finding sits under the tile it is about, with its icon, instead of in a card of its own.
  const finding = (id: Glance['id']) => {
    const r = rows.find((x) => x.id === id)
    if (!r) return null
    const icon = id === 'kind' && kind ? FORMAT_ICON[kind.formats[0]!] : GLANCE_ICON[id]
    return { ...r, icon }
  }
  const likesNotes = [finding('rhythm'), finding('reactions')].filter((r) => r != null)
  const winsNotes = [finding('kind')].filter((r) => r != null)
  return (
    <section aria-label="At a glance" className="@container grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[200px] flex-1">
          <h2 className="m-0 font-display text-[20px] leading-tight font-bold tracking-[-0.01em]">
            At a glance
          </h2>
          <p className="m-0 mt-0.5 text-[12.5px] text-muted">
            From {from} · Updated {formatRelative(data.analysed_at!)}
          </p>
        </div>
        <Link to="/competitors/compare" className={buttonClass('primary', 'sm')}>
          <Swords aria-hidden />
          Compare one by one
        </Link>
      </div>

      <div className="grid gap-4 @3xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Tile
          icon={Heart}
          title="Likes on a post"
          hint="On average, from the posts we read"
          notes={likesNotes}
        >
          {likes.length ? (
            <ul aria-label="Likes on a post" className="m-0 grid list-none gap-3 p-0">
              {likes.map((r) => (
                <li
                  key={r.key}
                  className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto] items-center gap-3"
                >
                  <span className="flex min-w-0 items-center gap-2 text-[13px] font-medium">
                    {r.you ? (
                      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-sage-soft text-[10px] font-bold text-sage-ink">
                        You
                      </span>
                    ) : (
                      <BrandPicture name={r.name} src={r.picture} small />
                    )}
                    <span className="truncate">{r.you ? 'Your posts' : r.name}</span>
                  </span>
                  <span aria-hidden className="h-2.5 overflow-hidden rounded-full bg-subtle">
                    <span
                      className={cn('block h-full rounded-full', r.you ? 'bg-sage' : 'bg-primary')}
                      style={{ width: `${Math.max(3, (r.avg / most) * 100)}%` }}
                    />
                  </span>
                  <span className="text-right text-[13px] font-semibold tabular-nums">
                    {formatCompact(r.avg)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 text-[13px] text-muted">
              Their likes are hidden, so there’s nothing to show.
            </p>
          )}
        </Tile>

        <div className="grid content-start gap-4">
          <div className="grid grid-cols-2 gap-4">
            <Figure label="Brands you follow" value={String(data.competitors.length)} />
            <Figure label="Posts we read" value={formatCompact(read)} />
          </div>
          <Tile
            icon={Crown}
            title="What wins for them"
            hint="The kind of post that gets each brand the most"
            notes={winsNotes}
          >
            {won ? (
              <>
                <div
                  aria-hidden
                  className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-subtle"
                >
                  {wins
                    .filter((w) => w.n)
                    .map((w) => (
                      <span
                        key={w.id}
                        className={cn(
                          'h-full first:rounded-l-full last:rounded-r-full',
                          KIND_TINT[w.id],
                        )}
                        style={{ width: `${(w.n / won) * 100}%` }}
                      />
                    ))}
                </div>
                <ul aria-label="What wins for them" className="m-0 grid list-none gap-1.5 p-0">
                  {wins
                    .filter((w) => w.n)
                    .map((w) => (
                      <li key={w.id} className="flex items-center gap-2 text-[13px]">
                        <span
                          aria-hidden
                          className={cn('size-2.5 shrink-0 rounded-full', KIND_TINT[w.id])}
                        />
                        <span className="shrink-0 font-medium">{w.label}</span>
                        <span className="min-w-0 flex-1 truncate text-right text-muted">
                          {w.brands.join(', ')}
                        </span>
                      </li>
                    ))}
                </ul>
              </>
            ) : (
              <p className="m-0 text-[13px] text-muted">
                No clear winner yet: too few likes to tell.
              </p>
            )}
          </Tile>
        </div>
      </div>

      <div className="overflow-hidden rounded-[20px] border border-line bg-paper shadow-card">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="all-numbers"
          onClick={() => setOpen(!open)}
          className="flex w-full cursor-pointer items-center gap-2 bg-transparent px-5 py-3.5 text-left text-[13px] font-semibold text-ink hover:bg-subtle/50"
        >
          See all the numbers
          <span className="hidden font-normal text-muted sm:inline">
            · followers, posts a week and fans who react, for every brand
          </span>
          <ChevronDown
            aria-hidden
            className={cn('ml-auto size-4 text-muted transition-transform', open && 'rotate-180')}
          />
        </button>
        {open && (
          <div id="all-numbers" className="animate-fade border-t border-line">
            <NumbersTable data={data} />
          </div>
        )}
      </div>
    </section>
  )
}

/** Each kind of post's own colour in "What wins for them", with its name beside it. */
const KIND_TINT: Record<(typeof KINDS)[number]['id'], string> = {
  video: 'bg-primary',
  photo: 'bg-glow-1',
  carousel: 'bg-sage',
}

/** Likes on a post, on average, over the posts whose likes show; null when none show. */
function avgLikes(s: Stats) {
  const shown = postsOf(s).filter((p) => p.likes != null)
  if (!shown.length) return null
  return Math.round(shown.reduce((n, p) => n + (p.likes ?? 0), 0) / shown.length)
}

/** One dashboard card: an icon, a name and a short line, then what's inside. */
function Tile({
  icon: Icon,
  title,
  hint,
  children,
  notes = [],
}: {
  icon: LucideIcon
  title: string
  hint: string
  children: ReactNode
  /** What we found about this tile's numbers, each with something to try. */
  notes?: (Glance & { icon: LucideIcon })[]
}) {
  return (
    <div className="flex min-w-0 flex-col gap-5 rounded-[20px] border border-line bg-paper p-5 shadow-card sm:p-6">
      <div className="flex items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-subtle text-ink-soft">
          <Icon aria-hidden className="size-4" />
        </span>
        <div className="min-w-0">
          <h3 className="m-0 text-[15px] leading-tight font-semibold">{title}</h3>
          <p className="m-0 text-[12px] text-muted">{hint}</p>
        </div>
      </div>
      {children}
      {notes.length > 0 && (
        <ul
          aria-label={`What we found: ${title}`}
          className="m-0 mt-auto grid list-none gap-3 border-t border-line p-0 pt-4"
        >
          {notes.map((n) => (
            <li key={n.id} className="flex gap-2.5">
              <n.icon aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-ink" />
              <div className="min-w-0">
                <p className="m-0 text-[13px] leading-snug font-semibold">{n.fact}</p>
                <p className="m-0 mt-0.5 text-[12.5px] leading-snug text-sage-ink">{n.tip}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** A big number with its name, in a small card. */
function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[20px] border border-line bg-paper p-5 shadow-card">
      <p className="m-0 text-[12px] text-muted">{label}</p>
      <p className="m-0 mt-1 font-display text-[28px] leading-none font-bold tabular-nums">
        {value}
      </p>
    </div>
  )
}

type MetricId = (typeof METRICS)[number]['id']
type Stats = CompetitorInsights['competitors'][number]['stats']
type Row = {
  key: string
  name: string
  username: string
  picture: string | null
  s: Stats
  you: boolean
}

/** Each number's own tint, for its card's icon only (the bars keep one colour). */
const METRIC_TINT: Record<MetricId, string> = {
  followers: 'bg-primary-soft text-primary-ink',
  rhythm: 'bg-amber-soft text-amber-ink',
  engagement: 'bg-teal-soft text-teal-ink',
}

/** 1st, 2nd, 3rd, 4th… */
function ordinal(n: number) {
  const end = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
  return `${n}${end}`
}

/** Who leads on a number, in one plain sentence. */
function leadLine(id: MetricId, lead: Row, shown: string) {
  const low = shown.replace(/^Under/, 'under')
  if (id === 'followers') {
    return lead.you
      ? `You have the most followers: ${low}.`
      : `${lead.name} has the most followers: ${low}.`
  }
  if (id === 'rhythm') {
    const often = low === 'under 1' ? 'under once' : `about ${low} times`
    return lead.you
      ? `You post the most often: ${often} a week.`
      : `${lead.name} posts the most often: ${often} a week.`
  }
  return lead.you
    ? `Your followers react the most: ${low} like or comment on a post.`
    : `${lead.name}’s followers react the most: ${low} like or comment on a post.`
}

/** Why a number isn't shown: never a zero in its place. */
function missingWhy(id: MetricId, s: Stats) {
  if (id === 'engagement' && s.followers === 0) return 'No followers yet, so nothing to count from'
  if (id === 'rhythm') return 'Not enough posts yet to count'
  return 'Not available yet'
}

/** Every brand you follow and you, ranked on one number at a time (followers, posts a week,
 * fans who react), with a medal for the top three and a crown on the leader; then the kind
 * of post that works best for each. Each brand opens its own Compare tab. */
function NumbersTable({ data }: { data: CompetitorInsights }) {
  const { brand } = useActiveBrand()
  const [by, setBy] = useState<MetricId>('followers')
  // The bars grow in once, when the numbers open.
  const [grown, setGrown] = useState(false)
  useEffect(() => {
    const id = requestAnimationFrame(() => setGrown(true))
    return () => cancelAnimationFrame(id)
  }, [])
  const ids = useId()
  const rows: Row[] = [
    ...data.competitors.map((c) => ({
      key: c.competitor_id,
      name: c.name || `@${c.username}`,
      username: c.username,
      picture: c.picture_url ?? null,
      s: c.stats,
      you: false,
    })),
    ...(data.own
      ? [
          {
            key: 'you',
            name: brand?.name ?? `@${data.own.username}`,
            username: data.own.username,
            picture: null,
            s: data.own.stats,
            you: true,
          },
        ]
      : []),
  ]
  const leaders = METRICS.map((m) => {
    const values = rows.map((r) => m.get(r.s)).filter((v): v is number => v != null)
    const top = values.length ? Math.max(...values) : null
    const lead = top != null && top > 0 ? rows.find((r) => m.get(r.s) === top) : undefined
    return { m, top, lead }
  })
  const { m, top, lead } = leaders.find((l) => l.m.id === by)!
  const counted = rows.filter((r) => m.get(r.s) != null).sort((a, b) => m.get(b.s)! - m.get(a.s)!)
  const missing = rows.filter((r) => m.get(r.s) == null)
  // Equal numbers share a place.
  const place = (v: number) => counted.findIndex((r) => m.get(r.s) === v) + 1
  const you = rows.find((r) => r.you)
  const yours = you ? m.get(you.s) : null
  return (
    <div className="grid gap-5 px-5 pt-4 pb-5">
      <div role="tablist" aria-label="Rank brands by" className="grid gap-2.5 sm:grid-cols-3">
        {leaders.map(({ m: x, top: best, lead: first }) => {
          const Icon = METRIC_ICON[x.id]
          const sel = x.id === by
          return (
            <button
              key={x.id}
              type="button"
              role="tab"
              id={`${ids}-${x.id}`}
              aria-label={x.label}
              aria-selected={sel}
              aria-controls={`${ids}-panel`}
              onClick={() => setBy(x.id)}
              className={cn(
                'flex cursor-pointer items-start gap-3 rounded-[16px] border p-3.5 text-left transition-[background-color,border-color,box-shadow]',
                sel
                  ? 'border-ink bg-paper shadow-card ring-1 ring-ink'
                  : 'border-line bg-subtle/50 hover:border-ink/30 hover:bg-paper',
              )}
            >
              <span
                aria-hidden
                className={cn(
                  'grid size-10 shrink-0 place-items-center rounded-[12px]',
                  METRIC_TINT[x.id],
                )}
              >
                <Icon className="size-5" />
              </span>
              <span className="min-w-0">
                <span className="block text-[14px] font-semibold text-ink">{x.label}</span>
                <span className="block text-[11.5px] leading-snug text-muted">{x.meaning}</span>
                {first && best != null && (
                  <span className="mt-1.5 inline-flex max-w-full items-start gap-1 rounded-[10px] bg-amber-soft px-2 py-0.5 text-[11.5px] leading-snug font-semibold text-amber-ink">
                    <Crown aria-hidden className="mt-0.5 size-3 shrink-0" />
                    <span className="min-w-0">
                      {first.you ? 'You' : first.name} · {x.show(best)}
                    </span>
                  </span>
                )}
              </span>
            </button>
          )
        })}
      </div>

      <div
        role="tabpanel"
        id={`${ids}-panel`}
        aria-labelledby={`${ids}-${by}`}
        className="grid gap-3"
      >
        {lead && top != null ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <p className="m-0 text-[15px] leading-snug font-semibold">
              {leadLine(m.id, lead, m.show(top))}
            </p>
            {you && yours != null && !lead.you && (
              <Tag tone="sage">
                You’re {ordinal(place(yours))} of {counted.length}
              </Tag>
            )}
          </div>
        ) : (
          <p className="m-0 text-[13.5px] text-muted">No numbers to rank yet.</p>
        )}
        <ol
          aria-label={`Ranked by ${m.label.toLowerCase()}`}
          className="m-0 grid list-none gap-1 p-0"
        >
          {[...counted, ...missing].map((r) => {
            const v = m.get(r.s)
            const rank = v != null ? place(v) : null
            const leads = v != null && v === top && top > 0 && rows.length > 1
            const width = v != null && top ? Math.max((v / top) * 100, v > 0 ? 3 : 0) : 0
            return (
              <li
                key={r.key}
                className={cn(
                  'flex items-center gap-3 rounded-[14px] px-2.5 py-2 transition-colors',
                  r.you ? 'bg-sage-soft/60 ring-1 ring-sage/50' : 'hover:bg-subtle/60',
                )}
              >
                <RankBadge n={rank} />
                <BrandPicture name={r.name} src={r.picture} size="size-9 text-[13px]" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 truncate text-[13.5px] font-semibold">{r.name}</span>
                    {r.you ? (
                      <Tag tone="sage">You</Tag>
                    ) : (
                      <Link
                        to={`/competitors/compare?with=${encodeURIComponent(r.username)}`}
                        aria-label={`Compare ${r.name} with you`}
                        className="group inline-flex shrink-0 items-center gap-0.5 text-[11.5px] font-semibold text-primary-ink no-underline hover:underline"
                      >
                        Compare
                        <ArrowRight
                          aria-hidden
                          className="size-3 transition-transform group-hover:translate-x-0.5"
                        />
                      </Link>
                    )}
                    <span
                      className={cn(
                        'ml-auto inline-flex shrink-0 items-center gap-1 tabular-nums',
                        v != null ? 'text-[15px] font-bold' : 'text-[12.5px] text-muted',
                      )}
                    >
                      {v != null ? m.show(v) : 'Not counted yet'}
                      {leads && (
                        <>
                          <span className="grid size-5 place-items-center rounded-full bg-amber-soft">
                            <Crown aria-hidden className="size-3 text-amber-ink" />
                          </span>
                          <span className="sr-only">(leads)</span>
                        </>
                      )}
                    </span>
                  </div>
                  {v != null ? (
                    <span aria-hidden className="mt-1.5 block h-2.5 rounded-full bg-subtle">
                      <span
                        className={cn(
                          'block h-full rounded-full bg-linear-to-r transition-[width] duration-700 ease-out motion-reduce:transition-none',
                          r.you ? 'from-sage/60 to-sage' : 'from-primary/45 to-primary',
                        )}
                        style={{ width: grown ? `${width}%` : '0%' }}
                      />
                    </span>
                  ) : (
                    <span className="mt-0.5 block text-[12px] text-muted">
                      {missingWhy(m.id, r.s)}
                    </span>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
      </div>

      <WorksBest rows={rows} />
      {!data.own && (
        <p className="m-0 text-[12.5px] text-muted">
          Your own numbers aren’t available yet: they show after the next analysis.
        </p>
      )}
    </div>
  )
}

/** A place on the scoreboard: gold, silver and bronze for the top three. */
function RankBadge({ n }: { n: number | null }) {
  const look =
    n === 1
      ? 'bg-amber-soft text-amber-ink ring-amber-ink/30'
      : n === 2
        ? 'bg-subtle text-ink-soft ring-ink/15'
        : n === 3
          ? 'bg-rose-soft text-rose-ink ring-rose-ink/25'
          : 'text-muted ring-transparent'
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-7 shrink-0 place-items-center rounded-full text-[12.5px] font-bold tabular-nums ring-1',
        look,
      )}
    >
      {n ?? '–'}
    </span>
  )
}

/** The kind of post that works best for each brand, grouped: "Reels: adidas, PUMA…". */
function WorksBest({ rows }: { rows: Row[] }) {
  const groups = new Map<string, Row[]>()
  for (const r of rows) {
    const f = r.s.best_format
    if (f) groups.set(f, [...(groups.get(f) ?? []), r])
  }
  if (!groups.size) return null
  const brands = (rs: Row[]) => rs.filter((r) => !r.you).length
  const list = [...groups.entries()].sort((a, b) => brands(b[1]) - brands(a[1]))
  const [topKind, topRows] = list[0]!
  const most = brands(topRows)
  const all = brands(rows)
  return (
    <section aria-label="What works best" className="grid gap-2.5 border-t border-line pt-4">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <h3 className="m-0 flex items-center gap-1.5 text-[14px] font-semibold">
          <Trophy aria-hidden className="size-4 text-amber-ink" />
          What works best
        </h3>
        <span className="text-[12.5px] text-muted">
          The kind of post each brand’s followers like most
          {most > 1 && ` · ${formatName(topKind)} win for ${most} of ${all} brands`}
        </span>
      </div>
      <ul className="m-0 grid list-none gap-2.5 p-0 sm:grid-cols-2 lg:grid-cols-3">
        {list.map(([kind, rs]) => {
          const Icon = FORMAT_ICON[kind as Format] ?? Trophy
          return (
            <li key={kind} className="flex items-center gap-3 rounded-[14px] bg-subtle/60 p-3">
              <span
                aria-hidden
                className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-primary-soft text-primary-ink"
              >
                <Icon className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <b className="block text-[13.5px]">{formatName(kind)}</b>
                <span className="line-clamp-2 text-[12px] leading-snug text-muted">
                  {rs.map((r) => (r.you ? 'You' : r.name)).join(', ')}
                </span>
              </div>
              <span aria-hidden className="flex shrink-0 -space-x-2">
                {rs.slice(0, 4).map((r) => (
                  <span
                    key={r.key}
                    className={cn('rounded-full ring-2', r.you ? 'ring-sage' : 'ring-paper')}
                  >
                    <BrandPicture name={r.name} src={r.picture} size="size-7 text-[11px]" />
                  </span>
                ))}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function AnalyseCard({
  data,
  brandId,
  owner,
  running,
  extra,
}: {
  data: CompetitorInsights
  brandId: string
  owner: boolean
  running: boolean
  extra?: ReactNode
}) {
  const analyse = useAnalyseCompetitors(brandId)
  const wait = useUntil(data.next_analysis_at)
  const failed = data.run?.status === 'failed' ? data.run.error : null

  function start() {
    analyse.mutate(undefined, {
      onError: (e) => toast.error(errorText(e, 'Could not start the analysis')),
    })
  }

  // A line under the buttons only when there's something to do or wait for.
  let line = ''
  if (running) line = 'Reading their latest posts and news. This takes a minute or two.'
  else if (!data.analysed_at)
    line = owner
      ? 'See what works for your competitors and get post ideas for your brand.'
      : 'The owner can analyse the competitors you follow to get post ideas.'
  else if (data.stale)
    line = `You follow different competitors now. Update the analysis to include them (last time ${formatRelative(data.analysed_at)}).`

  // Sits at the top right of the page, beside the title.
  return (
    <div className="grid max-w-[340px] gap-1.5 sm:justify-items-end sm:text-right">
      {(extra || owner) && (
        <div className="flex flex-wrap gap-2 sm:justify-end">
          {extra}
          {owner && (
            <Button
              size="sm"
              disabled={running || analyse.isPending || !!wait}
              title={wait ? `You can analyse again at ${formatDateTime(wait)}` : undefined}
              onClick={start}
            >
              <RefreshCw aria-hidden className={running ? 'animate-spin' : ''} />
              {running
                ? 'Analysing…'
                : data.analysed_at
                  ? 'Update the analysis'
                  : 'Analyse their posts'}
            </Button>
          )}
        </div>
      )}
      {line && (
        <p
          role={running ? 'status' : undefined}
          className="m-0 text-[12px] leading-snug text-muted"
        >
          {line}
        </p>
      )}
      {failed && !running && (
        <p role="alert" className="m-0 text-[12px] leading-snug text-red-ink">
          The last analysis stopped: {failed}
        </p>
      )}
    </div>
  )
}

// ---------------- suggested posts ----------------
/** Whether a "#rrggbb" colour is light, so text on it should be dark. */
function isLight(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return false
  const n = parseInt(m[1]!, 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  return 0.299 * r + 0.587 * g + 0.114 * b > 170
}

/** The brand's first two "#rrggbb" colours (ours as a fallback), and whether text on them
 * should be dark. */
function brandColors(colors: string[]) {
  const hex = colors.filter((c) => /^#?[0-9a-f]{6}$/i.test(c.trim()))
  const [c1, c2] = [hex[0] ?? '#8a4b55', hex[1] ?? hex[0] ?? '#6f8a6c']
  return { c1, c2, dark: isLight(c1) && isLight(c2) }
}

/** How the suggested post could look on Instagram, in the brand's colours: its opening
 * line on the picture, the start of the caption under it. Nothing is generated for it. */
function IdeaPreview({
  idea,
  handle,
  colors,
}: {
  idea: ContentIdea
  handle: string
  colors: string[]
}) {
  const { c1, c2, dark } = brandColors(colors)
  const carousel = idea.format === 'carousel_outline'
  const reel = idea.format === 'reel'
  return (
    <figure
      aria-label={`Preview: ${idea.title}`}
      className="m-0 overflow-hidden rounded-[12px] border border-line bg-paper text-[11.5px] shadow-sm"
    >
      <figcaption className="flex items-center gap-1.5 px-2 py-1.5">
        <span
          aria-hidden
          className="grid size-5 place-items-center rounded-full text-[9px] font-bold uppercase"
          style={{ background: c1, color: isLight(c1) ? '#1f1f1f' : '#fff' }}
        >
          {handle.replace(/[^\p{L}\p{N}]/gu, '').charAt(0)}
        </span>
        <b className="truncate">{handle}</b>
        <span className="ml-auto text-muted">{reel ? 'Reel' : carousel ? 'Carousel' : 'Post'}</span>
      </figcaption>
      <div
        className="relative grid aspect-[4/5] place-items-center p-4 text-center"
        style={{ background: `linear-gradient(140deg, ${c1}, ${c2})` }}
      >
        <p
          className={cn(
            'm-0 line-clamp-6 font-display text-[16px] leading-snug font-semibold',
            dark ? 'text-[#1f1f1f]' : 'text-white drop-shadow-sm',
          )}
        >
          {idea.hook || idea.title}
        </p>
        {reel && (
          <span className="absolute top-2 left-2 grid size-7 place-items-center rounded-full bg-black/45 text-white">
            <Play aria-hidden className="size-3.5 translate-x-px fill-current" />
          </span>
        )}
        {carousel && (
          <span className="absolute top-2 right-2 rounded-full bg-black/55 px-1.5 py-0.5 text-[10px] font-semibold text-white">
            1/5
          </span>
        )}
        {idea.product_name && (
          <span className="absolute bottom-2 left-2 inline-flex max-w-[85%] items-center gap-1 truncate rounded-full bg-white/90 px-2 py-0.5 text-[10.5px] font-medium text-[#1f1f1f]">
            <ShoppingBag aria-hidden className="size-3 shrink-0" />
            {idea.product_name}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2.5 px-2 pt-1.5 text-ink-soft" aria-hidden>
        <Heart className="size-3.5" />
        <MessageCircle className="size-3.5" />
        <Send className="size-3.5" />
        {carousel && (
          <span className="mx-auto flex gap-0.5">
            {[0, 1, 2, 3, 4].map((i) => (
              <span key={i} className={cn('size-1 rounded-full', i ? 'bg-line' : 'bg-primary')} />
            ))}
          </span>
        )}
        <Bookmark className="ml-auto size-3.5" />
      </div>
      <div className="px-2 pt-1 pb-2">
        <p className="m-0 line-clamp-2 leading-snug text-ink-soft">
          <b className="text-ink">{handle}</b> {idea.brief}
        </p>
      </div>
    </figure>
  )
}

function SuggestedPosts({
  ideas,
  brandId,
  data,
  onOpen,
}: {
  ideas: ContentIdea[]
  brandId: string
  data: CompetitorInsights
  onOpen: (contentId: string) => void
}) {
  const { brand } = useActiveBrand()
  const { hash, key } = useLocation()
  useEffect(() => {
    if (hash === '#ideas') {
      document.getElementById('ideas')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
    }
  }, [hash, key])
  const ours = brand?.id === brandId ? brand : null
  const handle =
    ours?.visual.handle?.replace(/^@/, '') ||
    data.own?.username ||
    (ours?.name ?? 'your.brand').toLowerCase().replace(/\s+/g, '')
  const colors = ours?.visual.colors ?? []
  // One row of big cards that slides sideways on its own (the page never does); a card opens
  // the whole idea. The arrows move the row a screenful at a time for mouse users.
  const row = useRef<HTMLUListElement>(null)
  const slide = (dir: 1 | -1) =>
    row.current?.scrollBy?.({ left: dir * row.current.clientWidth * 0.85, behavior: 'smooth' })
  const [shown, setShown] = useState<string | null>(null)
  const idea = ideas.find((i) => i.id === shown) ?? null
  const n = ideas.length
  return (
    <section id="ideas" aria-label="Suggested posts" className="min-w-0 [contain:inline-size]">
      <div className="flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="m-0 font-display text-[20px] leading-tight font-bold tracking-[-0.01em]">
            Suggested posts for you
          </h2>
          <p className="m-0 mt-0.5 text-[12.5px] text-muted">
            {n} idea{n === 1 ? '' : 's'} learned from what works for your competitors. Tap one to
            see how to make it.
          </p>
        </div>
        {n > 1 && (
          <span className="hidden shrink-0 gap-1.5 sm:flex">
            <Button size="sm" variant="light" aria-label="Earlier ideas" onClick={() => slide(-1)}>
              <ChevronLeft aria-hidden />
            </Button>
            <Button size="sm" variant="light" aria-label="More ideas" onClick={() => slide(1)}>
              <ChevronRight aria-hidden />
            </Button>
          </span>
        )}
      </div>
      <ul
        ref={row}
        aria-label="Post ideas"
        className="m-0 mt-3 flex list-none snap-x snap-mandatory gap-4 overflow-x-auto overscroll-x-contain p-0 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {ideas.map((i) => (
          <li key={i.id} aria-label={i.title} className="w-[min(80%,19rem)] shrink-0 snap-start">
            <button
              type="button"
              onClick={() => setShown(i.id)}
              className="group block w-full cursor-pointer rounded-[16px] border-0 bg-transparent p-0 text-left text-ink"
            >
              <IdeaCover idea={i} colors={colors} />
              <span className="mt-2.5 block truncate text-[15px] font-semibold group-hover:underline">
                {i.title}
              </span>
              <span className="mt-0.5 block truncate text-[12.5px] text-muted">
                {[IDEA_FORMAT[i.format], i.product_name, i.status === 'used' && 'Used']
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <Modal
        open={!!idea}
        onOpenChange={(v) => !v && setShown(null)}
        title={idea?.title ?? ''}
        description={
          idea
            ? [IDEA_FORMAT[idea.format], idea.product_name].filter(Boolean).join(' · ')
            : undefined
        }
        className="max-w-2xl"
      >
        {idea && (
          <IdeaDetails
            idea={idea}
            brandId={brandId}
            handle={handle}
            colors={colors}
            data={data}
            onOpen={(id) => {
              setShown(null)
              onOpen(id)
            }}
            onDone={() => setShown(null)}
          />
        )}
      </Modal>
    </section>
  )
}

/** The card's picture: the opening line on the brand's colours, with how well the idea did
 * for them in a chip, like the stats on a travel card. */
function IdeaCover({ idea, colors }: { idea: ContentIdea; colors: string[] }) {
  const { c1, c2, dark } = brandColors(colors)
  const lift = idea.evidence.map((e) => /(\d[\d.,]*%) more likes/.exec(e.text)?.[1]).find(Boolean)
  const Icon =
    idea.format === 'reel' ? Play : idea.format === 'carousel_outline' ? Images : ImageIcon
  return (
    <span
      className="relative grid aspect-[16/10] place-items-center overflow-hidden rounded-[16px] p-5 text-center shadow-sm transition-transform duration-200 group-hover:scale-[1.015]"
      style={{ background: `linear-gradient(140deg, ${c1}, ${c2})` }}
    >
      <span
        className={cn(
          'line-clamp-3 font-display text-[17px] leading-snug font-semibold',
          dark ? 'text-[#1f1f1f]' : 'text-white drop-shadow-sm',
        )}
      >
        {idea.hook || idea.title}
      </span>
      <span className="absolute top-2.5 left-2.5 grid size-7 place-items-center rounded-full bg-black/45 text-white">
        <Icon aria-hidden className="size-3.5" />
      </span>
      {lift && (
        <span className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-1 text-[11.5px] font-semibold text-[#1f1f1f]">
          <TrendingUp aria-hidden className="size-3.5" />
          {lift} more likes for them
        </span>
      )}
    </span>
  )
}

/** Everything about one idea, in the window a card opens: how it looks, why, how to film it,
 * what it was learned from, and the buttons to make it or hide it. */
function IdeaDetails({
  idea: i,
  brandId,
  handle,
  colors,
  data,
  onOpen,
  onDone,
}: {
  idea: ContentIdea
  brandId: string
  handle: string
  colors: string[]
  data: CompetitorInsights
  onOpen: (contentId: string) => void
  onDone: () => void
}) {
  const ws = useActiveWorkspace()
  const navigate = useNavigate()
  const update = useUpdateIdea(brandId)
  const canCreate = can(ws?.role, 'content.create')
  const used = i.status === 'used'
  // Their posts an idea comes from, with pictures where we kept one.
  const tops = new Map(
    data.competitors.flatMap((c) => c.stats.top.map((p) => [p.permalink, p] as const)),
  )
  return (
    <div className="grid gap-4 sm:grid-cols-[200px_minmax(0,1fr)]">
      <IdeaPreview idea={i} handle={handle} colors={colors} />
      <div className="flex min-w-0 flex-col">
        {used && (
          <div className="mb-1.5">
            <Tag tone="gray">Used</Tag>
          </div>
        )}
        {i.why && <p className="m-0 text-[13px] text-muted">{i.why}</p>}
        {i.format === 'reel' && (
          <dl className="m-0 mt-2 grid gap-1 text-[12.5px] leading-snug">
            {!!i.shots?.length && (
              <div>
                <dt className="inline font-semibold">Film: </dt>
                <dd className="m-0 inline">{i.shots.join(' · ')}</dd>
              </div>
            )}
            {i.look?.scene && (
              <div>
                <dt className="inline font-semibold">Where: </dt>
                <dd className="m-0 inline">{i.look.scene}</dd>
              </div>
            )}
            {i.look?.vibe && (
              <div>
                <dt className="inline font-semibold">Style: </dt>
                <dd className="m-0 inline">{i.look.vibe}</dd>
              </div>
            )}
          </dl>
        )}
        <FitsBrand text={i.fits_brand} className="mt-2" />
        {!!i.evidence.length && (
          <div className="mt-3">
            <div className="mb-1 text-[11.5px] font-semibold text-ink-soft">Learned from</div>
            <ul aria-label="Based on" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
              {i.evidence.map((e) => {
                const pic = tops.get(e.permalink)?.image_url
                return (
                  <li key={e.permalink}>
                    <a
                      href={e.permalink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-full bg-primary-soft py-0.5 pr-2.5 pl-0.5 text-[11.5px] text-primary-ink no-underline hover:underline"
                    >
                      {pic ? (
                        <img src={pic} alt="" className="size-6 rounded-full object-cover" />
                      ) : (
                        <span className="grid size-6 place-items-center rounded-full bg-paper">
                          <TrendingUp aria-hidden className="size-3" />
                        </span>
                      )}
                      {e.text}
                    </a>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
        <div className="mt-auto flex flex-wrap gap-2 pt-4">
          {used && i.content_id && (
            <Button size="sm" variant="light" onClick={() => onOpen(i.content_id!)}>
              Open post
            </Button>
          )}
          {canCreate && !used && i.format === 'reel' && (
            <Button size="sm" onClick={() => void navigate('/studio/reel')}>
              Make this reel
            </Button>
          )}
          {canCreate && !used && i.format !== 'reel' && (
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
                  {
                    onSuccess: () => {
                      onDone()
                      toast.success('Idea hidden')
                    },
                  },
                )
              }
            >
              Not for us
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}

/** A competitor's picture, or its first letter when there's none (or it won't load). */
export function BrandPicture({
  name,
  src,
  small = false,
  size: sized,
}: {
  name: string
  src?: string | null
  small?: boolean
  /** Size and text classes, in place of the two built-in sizes. */
  size?: string
}) {
  const [broken, setBroken] = useState(false)
  const size = sized ?? (small ? 'size-6 text-[11px]' : 'size-10 text-[14px]')
  if (src && !broken) {
    return (
      <img
        src={src}
        alt=""
        className={cn(size, 'shrink-0 rounded-full object-cover')}
        onError={() => setBroken(true)}
      />
    )
  }
  return (
    <span
      aria-hidden
      className={cn(
        size,
        'grid shrink-0 place-items-center rounded-full bg-primary-soft font-semibold text-primary-ink uppercase',
      )}
    >
      {name.replace(/[^\p{L}\p{N}]/gu, '').charAt(0)}
    </span>
  )
}
