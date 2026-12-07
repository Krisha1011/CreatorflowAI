/** The Competitors page's insights, made to be scanned rather than read: the two charts
 * first, then headline numbers, suggested posts, what competitors are doing (signings,
 * launches...), their best posts, where you can catch up, and each competitor at a glance.
 * Long text stays short: chips and tiles instead of paragraphs. */
import {
  ArrowDown,
  Clock,
  Users,
  Bookmark,
  Send,
  Camera,
  ChevronDown,
  GalleryHorizontal,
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
  Star,
  Store,
  Tag as TagIcon,
  TrendingUp,
  TriangleAlert,
  Trophy,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import { Button, Card, CardTitle, SkeletonCard, Tag, toast } from '@/components/ui'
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
import { FORMAT_NAME, MIN_OWN_POSTS, reach, takeaways, type Takeaway } from './takeaways'

const IDEA_FORMAT: Record<ContentIdea['format'], string> = {
  social_caption: 'Post',
  carousel_outline: 'Carousel',
}

function errorText(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.message : fallback
}

/** "Analyse their posts" / "Analyse again", with when it last ran; the page puts it under
 * "Looking in". */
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
  return (
    <>
      {!!data.competitors.length && (
        <div className="grid gap-4 min-[900px]:grid-cols-2">
          <FormatChart data={data} />
          <PostingChart data={data} />
        </div>
      )}
      {data.analysed_at && <Takeaways data={data} />}
      {!!data.ideas.length && (
        <SuggestedPosts ideas={data.ideas} brandId={brandId} data={data} onOpen={setOpen} />
      )}
      <ContentDrawer contentId={open} onClose={() => setOpen(null)} />
      {!!data.moves.length && <Moves moves={data.moves} competitors={data.competitors} />}
      {!!data.competitors.length && <BestPosts data={data} />}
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
        {extra}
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
        <span className="ml-auto text-muted">{carousel ? 'Carousel' : 'Post'}</span>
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
  const ws = useActiveWorkspace()
  const { brand } = useActiveBrand()
  const navigate = useNavigate()
  const update = useUpdateIdea(brandId)
  const canCreate = can(ws?.role, 'content.create')
  // Folded until asked for; the Home card's link (#ideas) opens it.
  const { hash } = useLocation()
  const [open, setOpen] = useState(hash === '#ideas')
  const ours = brand?.id === brandId ? brand : null
  const handle =
    ours?.visual.handle?.replace(/^@/, '') ||
    data.own?.username ||
    (ours?.name ?? 'your.brand').toLowerCase().replace(/\s+/g, '')
  // Their posts an idea comes from, with pictures where we kept one.
  const tops = new Map(
    data.competitors.flatMap((c) => c.stats.top.map((p) => [p.permalink, p] as const)),
  )
  const n = ideas.length
  const colors = ours?.visual.colors ?? []
  const { c1, c2 } = brandColors(colors)
  return (
    <section
      id="ideas"
      aria-label="Suggested posts"
      className="rounded-[16px] border border-line bg-paper p-3.5"
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-amber-soft text-amber-ink">
          <Lightbulb aria-hidden className="size-5" />
        </span>
        <div className="min-w-[180px] flex-1">
          <h2 className="m-0 text-[14px] font-semibold">Suggested posts for you</h2>
          <p className="m-0 text-[12.5px] text-muted">
            {n} post idea{n === 1 ? '' : 's'} from what works for your competitors, each with a
            preview.
          </p>
        </div>
        {!open && (
          <span aria-hidden className="flex -space-x-3">
            {ideas.slice(0, 3).map((i, k) => (
              <span
                key={i.id}
                className="h-11 w-9 rounded-[8px] shadow-sm ring-2 ring-paper"
                style={{
                  background: `linear-gradient(140deg, ${c1}, ${c2})`,
                  transform: `rotate(${(k - 1) * 6}deg)`,
                }}
              />
            ))}
          </span>
        )}
        <Button
          size="sm"
          variant={open ? 'light' : undefined}
          aria-expanded={open}
          aria-controls="ideas-list"
          onClick={() => setOpen(!open)}
        >
          {open ? 'Hide ideas' : `See ${n} post idea${n === 1 ? '' : 's'}`}
          <ChevronDown aria-hidden className={cn('transition-transform', open && 'rotate-180')} />
        </Button>
      </div>
      {open && (
        <ul
          id="ideas-list"
          className="m-0 mt-3 grid animate-fade list-none gap-3 p-0 min-[1000px]:grid-cols-2"
        >
          {ideas.map((i) => {
            const used = i.status === 'used'
            return (
              <li
                key={i.id}
                aria-label={i.title}
                className="grid gap-3 rounded-[14px] border border-line bg-paper p-3 min-[480px]:grid-cols-[170px_1fr]"
              >
                <IdeaPreview idea={i} handle={handle} colors={ours?.visual.colors ?? []} />
                <div className="flex min-w-0 flex-col">
                  <div className="mb-1.5 flex flex-wrap gap-1">
                    <Tag tone="teal">{IDEA_FORMAT[i.format]}</Tag>
                    {i.product_name && <Tag tone="amber">{i.product_name}</Tag>}
                    {used && <Tag tone="gray">Used</Tag>}
                  </div>
                  <b className="text-[14px] leading-snug">{i.title}</b>
                  {i.why && <p className="m-0 mt-1 text-[12.5px] text-muted">{i.why}</p>}
                  {!!i.evidence.length && (
                    <div className="mt-2.5">
                      <div className="mb-1 text-[11.5px] font-semibold text-ink-soft">
                        Inspired by
                      </div>
                      <ul
                        aria-label="Based on"
                        className="m-0 flex list-none flex-wrap gap-1.5 p-0"
                      >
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
                                  <img
                                    src={pic}
                                    alt=""
                                    className="size-6 rounded-full object-cover"
                                  />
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
                  <div className="mt-auto flex flex-wrap gap-2 pt-3">
                    {used && i.content_id && (
                      <Button size="sm" variant="light" onClick={() => onOpen(i.content_id!)}>
                        Open post
                      </Button>
                    )}
                    {canCreate && !used && (
                      <Button
                        size="sm"
                        onClick={() =>
                          void navigate('/studio', { state: { idea: ideaToStudio(i) } })
                        }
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
                </div>
              </li>
            )
          })}
        </ul>
      )}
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
function BrandPicture({
  name,
  src,
  small = false,
}: {
  name: string
  src?: string | null
  small?: boolean
}) {
  const [broken, setBroken] = useState(false)
  const size = small ? 'size-6 text-[11px]' : 'size-10 text-[14px]'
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

/** One brand's moves: folded to its name and latest move; open it for the timeline. */
function MoveCard({
  username,
  who,
  moves,
}: {
  username: string
  who?: CompetitorInsight
  moves: CompetitorMove[]
}) {
  const [open, setOpen] = useState(false)
  const kinds = [...new Set(moves.map((m) => m.kind))]
  const id = `moves-${username.replace(/[^a-z0-9]/gi, '-')}`
  return (
    <article
      aria-label={`@${username}`}
      className={cn(
        'rounded-[16px] border bg-paper transition-colors',
        open ? 'border-primary/30' : 'border-line hover:border-primary/20',
      )}
    >
      <h3 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="flex w-full cursor-pointer items-center gap-2.5 rounded-[16px] bg-transparent p-3.5 text-left font-normal text-ink"
        >
          <BrandPicture name={who?.name || username} src={who?.picture_url} />
          <span className="min-w-0 flex-1">
            <b className="block truncate text-[14px]">{who?.name || `@${username}`}</b>
            <span className="block text-[12px] text-muted">
              @{username} · {moves.length} move{moves.length === 1 ? '' : 's'}
            </span>
            {!open && (
              <span className="mt-0.5 block truncate text-[12.5px] text-ink-soft">
                Latest: {moves[0]!.headline}
              </span>
            )}
          </span>
          <span className="flex shrink-0 gap-1" aria-hidden>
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
          <ChevronDown
            aria-hidden
            className={cn('size-4 shrink-0 text-muted transition-transform', open && 'rotate-180')}
          />
        </button>
      </h3>
      {open && (
        <ol id={id} className="m-0 animate-fade list-none px-3.5 pb-3.5">
          {moves.map((m, i) => {
            const { icon: Icon, label } = MOVE[m.kind]
            return (
              <li
                key={`${m.headline}-${i}`}
                aria-label={m.headline}
                className="relative flex gap-3 pb-3.5 last:pb-0"
              >
                {i < moves.length - 1 && (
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
                  {m.detail && <p className="m-0 mt-0.5 text-[12.5px] text-muted">{m.detail}</p>}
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
      )}
    </article>
  )
}

/** What each competitor did lately: one card per brand (most moves first), folded until
 * clicked. */
function Moves({
  moves,
  competitors,
}: {
  moves: CompetitorMove[]
  competitors: CompetitorInsight[]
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
        Signings, launches and campaigns. Open a brand to see each one and what you could do.
      </p>
      <div className="grid items-start gap-3 min-[900px]:grid-cols-2">
        {cards.map((c) => (
          <MoveCard key={c.username} username={c.username} who={c.who} moves={c.moves} />
        ))}
      </div>
    </section>
  )
}

// ---------------- their best posts ----------------
const POST_ICON: Record<string, LucideIcon> = {
  reel: Clapperboard,
  video: Clapperboard,
  carousel: GalleryHorizontal,
  photo: Camera,
}
// #1, #2, #3: gold, silver, bronze-ish, from the theme.
const RANK = [
  'bg-amber-soft text-amber-ink',
  'bg-paper text-ink-soft',
  'bg-primary-soft text-primary-ink',
]

/** Each competitor's top posts as big picture cards, one brand at a time: its rank, how
 * much better it did than their average post, likes and comments. */
function BestPosts({ data }: { data: CompetitorInsights }) {
  const rows = data.competitors.filter((c) => c.stats.top.length)
  const [pick, setPick] = useState<string | null>(null)
  if (!rows.length) return null
  const c = rows.find((r) => r.competitor_id === pick) ?? rows[0]!
  return (
    <Card>
      <CardTitle
        icon={<Images />}
        title="Their best recent posts"
        subtitle="The posts that did best, and how many times their average post they got"
      />
      {rows.length > 1 && (
        <div role="group" aria-label="Brand" className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
          {rows.map((r) => {
            const on = r === c
            return (
              <button
                key={r.competitor_id}
                type="button"
                aria-pressed={on}
                onClick={() => setPick(r.competitor_id)}
                className={cn(
                  'inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border py-1 pr-3 pl-1 text-[12.5px] font-medium transition-colors',
                  on
                    ? 'border-primary/40 bg-primary-soft text-primary-ink'
                    : 'border-line bg-paper text-ink-soft hover:bg-subtle',
                )}
              >
                <BrandPicture name={r.name || r.username} src={r.picture_url} small />@{r.username}
              </button>
            )
          })}
        </div>
      )}
      <ul
        key={c.competitor_id}
        aria-label={`@${c.username} best posts`}
        className="cf-stagger m-0 mt-2 flex snap-x list-none gap-3 overflow-x-auto overflow-y-hidden p-0 pt-1.5 pb-2"
      >
        {c.stats.top.map((p, i) => {
          const Icon = POST_ICON[p.format] ?? Camera
          const kind = FORMAT_NAME[p.format]?.replace(/s$/, '') ?? 'Post'
          return (
            <li key={p.permalink} className="w-40 shrink-0 snap-start min-[560px]:w-44">
              <a
                href={p.permalink}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`#${i + 1}: ${kind}, ${p.relative.toFixed(1)}× their average post`}
                className="group relative block aspect-[4/5] overflow-hidden rounded-[14px] bg-subtle ring-1 ring-line transition-transform hover:-translate-y-0.5"
              >
                {p.image_url ? (
                  <img
                    src={p.image_url}
                    alt=""
                    loading="lazy"
                    className="size-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                ) : (
                  <span className="grid size-full place-items-center bg-linear-to-br from-primary/35 via-amber-soft to-sage/40 p-3 pb-16 text-center text-[12.5px] font-medium text-ink italic">
                    <span className="line-clamp-5">“{p.caption || kind}”</span>
                  </span>
                )}
                <span
                  aria-hidden
                  className="absolute inset-0 bg-linear-to-t from-black/75 via-black/5 to-transparent"
                />
                <span
                  className={cn(
                    'absolute top-2 left-2 grid size-7 place-items-center rounded-full text-[12px] font-bold shadow-sm',
                    RANK[i] ?? RANK[2],
                  )}
                >
                  {i + 1}
                </span>
                <span className="absolute top-2 right-2 inline-flex items-center gap-0.5 rounded-full bg-paper/95 px-2 py-0.5 text-[12px] font-bold text-sage-ink shadow-sm">
                  <TrendingUp aria-hidden className="size-3" />
                  {p.relative.toFixed(1)}×
                </span>
                <span className="absolute inset-x-0 bottom-0 p-2.5 text-white">
                  <span className="flex items-center gap-1 text-[11px] opacity-90">
                    <Icon aria-hidden className="size-3" />
                    {kind}
                    {p.timestamp && ` · ${formatRelative(p.timestamp)}`}
                  </span>
                  {p.image_url && p.caption && (
                    <span className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug">
                      {p.caption}
                    </span>
                  )}
                  <span className="mt-1 flex items-center gap-2.5 text-[12px] font-semibold">
                    <span className="inline-flex items-center gap-1">
                      <Heart aria-hidden className="size-3.5 fill-current" />
                      {p.likes === null ? 'Hidden' : formatCompact(p.likes)}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MessageCircle aria-hidden className="size-3.5" />
                      {formatCompact(p.comments)}
                    </span>
                  </span>
                </span>
              </a>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

// ---------------- each competitor at a glance ----------------
function GlanceStats({ s }: { s: AccountStats }) {
  const items: [LucideIcon, string, string][] = [
    [CalendarDays, s.posts_per_week === null ? '—' : String(s.posts_per_week), 'posts a week'],
    [Trophy, s.best_format ? (FORMAT_NAME[s.best_format] ?? s.best_format) : '—', 'work best'],
    [Heart, s.engagement_rate == null ? '—' : reach(s.engagement_rate), 'followers react'],
    [Clock, s.top_days[0] ?? '—', 'busiest day'],
  ]
  return (
    <dl className="m-0 grid grid-cols-2 gap-1.5">
      {items.map(([Icon, value, label]) => (
        <div key={label} className="flex flex-col-reverse rounded-[10px] bg-subtle px-2.5 py-1.5">
          <dt className="text-[11px] text-muted">{label}</dt>
          <dd className="m-0 flex items-center gap-1 text-[13.5px] font-semibold">
            <Icon aria-hidden className="size-3.5 shrink-0 text-primary-ink" />
            <span className="min-w-0">{value}</span>
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** Short words as chips that wrap onto more lines when long. */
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
          <Tag key={t} tone={tone} className="max-w-full py-1 leading-snug whitespace-normal">
            {t}
          </Tag>
        ))}
      </div>
    </div>
  )
}

/** Whole sentences (how captions start, offers) as a short list. */
function Lines({ label, items, icon: Icon }: { label: string; items: string[]; icon: LucideIcon }) {
  if (!items.length) return null
  return (
    <div>
      <div className="mb-1 text-[12px] font-semibold text-ink-soft">{label}</div>
      <ul className="m-0 grid list-none gap-1 p-0">
        {items.map((t) => (
          <li key={t} className="flex gap-1.5 text-[12.5px] leading-snug text-ink-soft">
            <Icon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-primary-ink" />
            <span className="min-w-0">{t}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

const texts = (ps: InsightPoint[]) => ps.map((p) => p.text)

/** A profile card, folded to the picture, name and a one-line summary. Opening it shows
 * the four numbers and everything we read about them. */
function ProfileCard({
  name,
  handle,
  picture,
  followers,
  you = false,
  s,
  children,
}: {
  name: string
  handle: string
  picture?: string | null
  followers: number
  you?: boolean
  s: AccountStats
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const id = `profile-${handle.replace(/[^a-z0-9]/gi, '-')}`
  const summary = [
    s.posts_per_week !== null && `${s.posts_per_week} posts a week`,
    s.best_format && `${FORMAT_NAME[s.best_format] ?? s.best_format} work best`,
  ].filter(Boolean)
  return (
    <article
      aria-label={`${handle} profile`}
      className={cn(
        'min-w-0 overflow-hidden rounded-[16px] border bg-paper transition-colors',
        you
          ? 'border-primary/40'
          : open
            ? 'border-primary/30'
            : 'border-line hover:border-primary/20',
      )}
    >
      <div
        aria-hidden
        className={cn(
          'h-9 bg-linear-to-r',
          you
            ? 'from-primary/30 via-primary-soft to-amber-soft'
            : 'from-primary-soft via-amber-soft to-sage-soft',
        )}
      />
      <h3 className="m-0 -mt-5">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="flex w-full cursor-pointer items-end gap-2.5 bg-transparent px-3.5 pb-3 text-left font-normal text-ink"
        >
          <span className="shrink-0 rounded-full bg-paper p-[3px]">
            <BrandPicture name={name} src={picture} />
          </span>
          <span className="min-w-0 flex-1 pb-0.5">
            <span className="flex items-center gap-1.5">
              <b className="truncate text-[14px]">{name}</b>
              {you && <Tag tone="primary">You</Tag>}
            </span>
            <span className="block truncate text-[12px] text-muted">
              {handle} · {formatCompact(followers)} followers
            </span>
            {!open && !!summary.length && (
              <span className="block truncate text-[12px] text-ink-soft">
                {summary.join(' · ')}
              </span>
            )}
          </span>
          <span className="mb-1 inline-flex shrink-0 items-center gap-1 text-[12px] text-muted">
            {open ? 'Close' : 'Open'}
            <ChevronDown
              aria-hidden
              className={cn('size-4 transition-transform', open && 'rotate-180')}
            />
          </span>
        </button>
      </h3>
      {open && (
        <div id={id} className="grid animate-fade gap-3 px-3.5 pb-3.5">
          <GlanceStats s={s} />
          {children}
        </div>
      )}
    </article>
  )
}

function AtAGlance({ data }: { data: CompetitorInsights }) {
  return (
    <section aria-label="What each competitor posts">
      <h2 className="m-0 mb-1 flex items-center gap-2 text-[14px] font-semibold">
        <Users aria-hidden className="size-4 text-primary-ink" />
        Each competitor at a glance
      </h2>
      <p className="m-0 mb-2.5 text-[12.5px] text-muted">
        Open a brand to see its numbers and what it posts about. You’re last, to compare.
      </p>
      <div className="grid grid-cols-1 items-start gap-3 min-[760px]:grid-cols-2">
        {data.competitors.map((c) => (
          <ProfileCard
            key={c.competitor_id}
            name={c.name || `@${c.username}`}
            handle={`@${c.username}`}
            picture={c.picture_url}
            followers={c.stats.followers}
            s={c.stats}
          >
            <Chips label="What they post about" items={texts(c.themes)} tone="primary" />
            <Lines label="How they start captions" items={texts(c.hooks)} icon={MessageCircle} />
            <Lines label="Offers" items={texts(c.offers)} icon={TagIcon} />
            <Chips
              label="Style"
              items={[c.tone, c.visual_style].filter((x): x is string => !!x && x !== '-')}
            />
            <Chips label="Hashtags" items={c.stats.top_hashtags.slice(0, 6)} />
          </ProfileCard>
        ))}
        {data.own && (
          <ProfileCard
            name="You"
            handle={`@${data.own.username}`}
            followers={data.own.stats.followers}
            you
            s={data.own.stats}
          >
            <Chips label="Your hashtags" items={data.own.stats.top_hashtags.slice(0, 6)} />
          </ProfileCard>
        )}
      </div>
    </section>
  )
}
