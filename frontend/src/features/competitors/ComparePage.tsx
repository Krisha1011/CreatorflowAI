/** Compare: one tab per brand you follow, each next to yours, for someone new to Instagram.
 * It reads in order: the key takeaway, one of your posts next to a similar post of theirs,
 * what works for them and for you (with one small test), their best content, then post ideas
 * that each end in a draft to review. Every number and their news are folded away. */
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  ChevronDown,
  Clock,
  Crown,
  ExternalLink,
  FilePenLine,
  Heart,
  Info,
  Lightbulb,
  MessageCircle,
  Newspaper,
  Package,
  PartyPopper,
  Play,
  RefreshCw,
  Sparkles,
  Swords,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import {
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  Select,
  SkeletonCard,
  Masonry,
  Modal,
  Tag,
  buttonClass,
  toast,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { formatCompact } from '@/lib/format'
import { can } from '@/lib/permissions'
import {
  useActiveBrand,
  useAnalyseCompetitors,
  useComparePair,
  useCompetitorInsights,
  useInstagramAccount,
} from '@/lib/queries'
import type {
  AccountStats,
  CompetitorInsight,
  CompetitorInsights,
  CompetitorMove,
} from '@/lib/types'
import {
  FORMAT_ICON,
  KIND_EMOJI,
  KINDS,
  METRICS,
  METRIC_ICON,
  ahead,
  bestKind,
  bestOfKind,
  capFirst,
  firstWords,
  fromLine,
  kindGroup,
  kindOf,
  kindRows,
  leadWords,
  likesVs,
  lowerFirst,
  isStill,
  matchStills,
  topicEmoji,
  outOfTen,
  per100,
  postRate,
  postedAgo,
  postedOn,
  postsOf,
  score,
  takeaway,
  type Format,
  type KindId,
  type Side,
  type TopPost,
} from './compare'
import { CopyButton } from './CopyButton'
import { InstagramFrame } from '@/features/content/PostPreview'
import { IdeaPicture } from './PostLook'
import { lookBrief, lookOf, useBrandStyle } from './looks'
import { ideaToStudio } from './ideas'
import { BrandPicture } from './Insights'
import { MOVE, moveDate, type MoveTone } from './moves'
import { RowCard, ScrollRow } from './ScrollRow'
import { useUntil } from './useUntil'

/** Them in wine, you in green, everywhere on the page. */
type Who = 'them' | 'you'
const SOFT: Record<Who, string> = {
  them: 'bg-primary-soft text-primary-ink',
  you: 'bg-sage-soft text-sage-ink',
}

interface Account {
  name: string
  handle: string
  picture: string | null
}

type Note = NonNullable<CompetitorInsight['notes']>[number]
type Idea = CompetitorInsights['ideas'][number]
type Plan = ReturnType<typeof takeaway>

/** The main parts of a tab under the takeaway, in reading order. */
const PARTS = [
  { id: 'pair', title: 'Your post vs theirs' },
  { id: 'works', title: 'What works for them' },
  { id: 'best', title: 'Their best content' },
  { id: 'ideas', title: 'Your next posts' },
] as const
type PartId = (typeof PARTS)[number]['id']
/** The parts that fold away, first on the tab: every number, and their news. */
const DETAILS = ['numbers', 'news'] as const
type DetailId = (typeof DETAILS)[number]
/** Best content: every kind of post, or one kind. */
type BestTab = 'all' | KindId

export function ComparePage() {
  const { brand } = useActiveBrand()
  const ig = useInstagramAccount()
  const { data, error, isPending, refetch } = useCompetitorInsights(brand?.id)
  const [params, setParams] = useSearchParams()
  if (!brand) return null
  const rivals = data?.competitors ?? []
  const c = rivals.find((r) => r.username === params.get('with')) ?? rivals[0]
  const you: Account = {
    name: brand.name,
    handle: `@${brand.visual.handle?.replace(/^@/, '') || data?.own?.username || 'you'}`,
    picture: ig?.picture_url ?? null,
  }

  return (
    <>
      <PageHeader
        icon={<Swords />}
        title="Compare"
        subtitle="What works for brands you follow, and what to try next."
        action={
          <Link to="/competitors" className={buttonClass('light', 'sm')}>
            <ArrowLeft aria-hidden />
            All competitors
          </Link>
        }
      />
      <div className="grid gap-4">
        {error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : isPending || !data ? (
          <SkeletonCard lines={5} />
        ) : !c ? (
          <EmptyState
            icon={<Swords />}
            title="Nothing to compare yet"
            description="Follow a few brands on the Competitors page and analyse their posts. Each one then gets a tab here, next to yours."
            action={
              <Link to="/competitors" className={buttonClass('primary', 'sm')}>
                Go to Competitors
              </Link>
            }
          />
        ) : (
          <>
            <div
              role="tablist"
              aria-label="Brand to compare with"
              className="-mx-1 flex gap-2 overflow-x-auto px-1 pt-1 pb-1"
            >
              {rivals.map((r) => {
                const on = r === c
                return (
                  <button
                    key={r.competitor_id}
                    type="button"
                    role="tab"
                    id={`tab-${r.competitor_id}`}
                    aria-selected={on}
                    aria-label={`${r.name || `@${r.username}`} vs you`}
                    aria-controls="compare-panel"
                    onClick={() => setParams({ with: r.username }, { replace: true })}
                    className={cn(
                      'inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-full border py-1.5 pr-4 pl-1.5 text-[13px] transition-[background-color,border-color,box-shadow,transform] active:scale-[0.97]',
                      on
                        ? 'border-primary/50 bg-paper font-semibold text-ink shadow-card'
                        : 'border-line bg-transparent text-ink-soft hover:bg-paper',
                    )}
                  >
                    <BrandPicture name={r.name || r.username} src={r.picture_url} small />
                    {r.name || `@${r.username}`}
                    <span className="font-normal text-muted">vs you</span>
                  </button>
                )
              })}
            </div>
            <div
              key={c.competitor_id}
              role="tabpanel"
              id="compare-panel"
              aria-labelledby={`tab-${c.competitor_id}`}
              className="cf-stagger @container grid gap-4"
            >
              <Matchup c={c} data={data} you={you} connected={!!ig} />
            </div>
          </>
        )}
      </div>
    </>
  )
}

function Matchup({
  c,
  data,
  you,
  connected,
}: {
  c: CompetitorInsight
  data: CompetitorInsights
  you: Account
  connected: boolean
}) {
  const ws = useActiveWorkspace()
  const navigate = useNavigate()
  const canCreate = can(ws?.role, 'content.create')
  const them: Account = {
    name: c.name || `@${c.username}`,
    handle: `@${c.username}`,
    picture: c.picture_url,
  }
  const y = data.own?.stats ?? null
  const moves = data.moves
    .filter((m) => m.username === c.username)
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
  // Your next posts: the ideas learned from them first, then the best of the rest.
  const fresh = data.ideas.filter((i) => i.status === 'new')
  const fromThem = (i: Idea) => i.evidence.some((e) => e.username === c.username)
  const ideas = [...fresh.filter(fromThem), ...fresh.filter((i) => !fromThem(i))].slice(0, 3)
  const notes = new Map((c.notes ?? []).map((n) => [n.n, n]))
  const plan = takeaway(them.name, c.stats, y)
  // Their post in the side by side: not shown again under their best content.
  const paired = pairedPost(c, y)
  const [tab, setTab] = useState<BestTab>('all')
  // The numbers and their news open first; each folds away.
  const [open, setOpen] = useState<DetailId[]>(['numbers', 'news'])
  const toggle = (id: DetailId) =>
    setOpen((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]))

  /** Scroll to a part, opening it first if it's folded. */
  function go(id: PartId | DetailId) {
    if ((DETAILS as readonly string[]).includes(id)) {
      setOpen((o) => (o.includes(id as DetailId) ? o : [...o, id as DetailId]))
    }
    window.setTimeout(() =>
      document
        .getElementById(`part-${id}`)
        ?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }),
    )
  }
  const create = canCreate
    ? (i: Idea, caption: string, look: string) =>
        void navigate('/studio', { state: { idea: ideaToStudio(i, caption, look) } })
    : undefined

  return (
    <>
      {/* Masonry: each card goes into whichever column is shorter, so neither column ends
          far above the other whatever the analysis holds. Reading order stays as written.
          The side by side and what works for them are tall, so each gets the full width
          (its own two columns) instead of leaving a gap beside it. */}
      <Masonry>
        <Disclosure
          id="numbers"
          icon={Crown}
          title="All the numbers"
          hint="Followers, how often they post, and what they post."
          open={open.includes('numbers')}
          onToggle={() => toggle('numbers')}
        >
          <Header them={them} you={you} t={c.stats} y={y} analysedAt={data.analysed_at} />
          <div className="grid gap-3 @xl:grid-cols-2">
            <PostMix who="them" name={them.name} s={c.stats} />
            <PostMix who="you" name="you" s={y} />
          </div>
        </Disclosure>
        <Disclosure
          id="news"
          icon={Newspaper}
          title="Their news and your move"
          hint={
            moves.length
              ? `${moves.length} recent ${moves.length === 1 ? 'move' : 'moves'}`
              : `No news lately`
          }
          open={open.includes('news')}
          onToggle={() => toggle('news')}
        >
          <Moves them={them} moves={moves} />
        </Disclosure>
        <Takeaway plan={plan} from={fromLine(c.stats, data.analysed_at)} go={go} />
      </Masonry>
      <Section id="pair">
        <PostVsPost
          them={them}
          you={you}
          c={c}
          y={y}
          hasOwn={!!data.own}
          connected={connected}
          canCreate={canCreate}
          analysedAt={data.analysed_at}
        />
      </Section>
      <Section id="works">
        <WhatWorks them={them} c={c} notes={notes} />
      </Section>
      <Section id="best">
        <BestContent them={them} c={c} notes={notes} tab={tab} onTab={setTab} skip={paired} />
      </Section>
      <Section id="ideas">
        <NextPosts them={them} ideas={ideas} onCreate={create} />
      </Section>
    </>
  )
}

/** The post of theirs the side by side opens on: the one the analysis matched, else their
 * best one with a post of yours of the same kind. */
function pairedPost(c: CompetitorInsight, y: AccountStats | null) {
  const theirs = postsOf(c.stats).filter(isStill)
  const vs = c.vs_you
  const ai = vs ? theirs.find((p) => p.n === vs.their_post) : undefined
  return (ai ?? matchStills(theirs, y ? postsOf(y) : [])[0])?.n
}

// ---------------- the key takeaway ----------------
/** One sentence to remember, joining what works for them with what works for you; one thing
 * to try; why it matters; a way down to your next posts, and where the numbers come from.
 * Nothing here posts anything. */
function Takeaway({
  plan,
  from,
  go,
}: {
  plan: Plan
  from: string
  go: (id: PartId | DetailId) => void
}) {
  return (
    <section
      aria-label="Key takeaway"
      className="overflow-hidden rounded-[20px] bg-[#2a2421] text-[#fbf8f2] shadow-card"
    >
      <div className="relative overflow-hidden p-6">
        <span
          aria-hidden
          className="absolute -top-14 -right-12 size-44 rounded-full bg-glow-1/25 blur-2xl"
        />
        <h2 className="relative m-0 flex items-center gap-1.5 text-[11.5px] font-semibold tracking-[0.06em] text-glow-3 uppercase">
          <Sparkles aria-hidden className="size-3.5" />
          Key takeaway
        </h2>
        <p className="relative m-0 mt-2 font-display text-[20px] leading-snug font-bold tracking-[-0.01em]">
          {plan.headline}
        </p>
        {plan.next && (
          <p className="relative m-0 mt-3 flex items-start gap-2 rounded-[14px] bg-[#fbf8f2]/10 px-3.5 py-2.5 text-[14.5px] leading-snug font-semibold ring-1 ring-[#fbf8f2]/15">
            <Lightbulb aria-hidden className="mt-0.5 size-4 shrink-0 text-glow-3" />
            {plan.next}
          </p>
        )}
        {plan.why && (
          <p className="relative m-0 mt-3 text-[13px] leading-snug text-[#fbf8f2]/75">
            <b className="font-semibold text-[#fbf8f2]">Why this matters: </b>
            {plan.why}
          </p>
        )}
        <div className="relative mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <button
            type="button"
            onClick={() => go('ideas')}
            className={cn(
              buttonClass('light', 'sm'),
              'border-0 bg-[#fbf8f2] text-[#2a2421] hover:bg-[#f3eee5]',
            )}
          >
            See your next posts
            <ArrowDown aria-hidden />
          </button>
          <span className="flex items-center gap-1.5 text-[12px] text-[#fbf8f2]/60">
            <Clock aria-hidden className="size-3.5 shrink-0" />
            {from}
          </span>
        </div>
      </div>
    </section>
  )
}

/** Each main part's icon, in its card's corner. */
const PART_ICON: Record<PartId, LucideIcon> = {
  pair: Swords,
  works: Crown,
  best: TrendingUp,
  ideas: Lightbulb,
}

/** A main part of the tab: one dashboard card with its name at the top. */
function Section({ id, children }: { id: PartId; children: ReactNode }) {
  const title = PARTS.find((p) => p.id === id)!.title
  const Icon = PART_ICON[id]
  return (
    <section
      id={`part-${id}`}
      aria-label={title}
      className="@container min-w-0 scroll-mt-4 overflow-hidden rounded-[20px] border border-line bg-paper shadow-card"
    >
      <div className="flex items-center gap-3 px-5 pt-5 sm:px-6 sm:pt-6">
        <span
          aria-hidden
          className={cn(
            'grid size-9 shrink-0 place-items-center rounded-full',
            id === 'ideas' ? 'bg-sage-soft text-sage-ink' : 'bg-subtle text-ink-soft',
          )}
        >
          <Icon className="size-4" />
        </span>
        <h2 className="m-0 min-w-0 font-display text-[18px] leading-tight font-bold tracking-[-0.01em]">
          {title}
        </h2>
      </div>
      <div className="grid gap-5 p-5 sm:p-6">{children}</div>
    </section>
  )
}

/** A part that folds away: its name and a line on what's inside. */
function Disclosure({
  id,
  icon: Icon,
  title,
  hint,
  open,
  onToggle,
  children,
}: {
  id: DetailId
  icon: LucideIcon
  title: string
  hint: string
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <section
      id={`part-${id}`}
      aria-label={title}
      className="@container min-w-0 scroll-mt-4 rounded-[20px] border border-line bg-paper shadow-card"
    >
      <h3 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={onToggle}
          className="flex w-full cursor-pointer items-center gap-3 rounded-[20px] bg-transparent px-4 py-3.5 text-left text-ink hover:bg-subtle/40"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-subtle text-ink-soft">
            <Icon aria-hidden className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] leading-tight font-semibold">{title}</span>
            <span className="block text-[12.5px] font-normal text-muted">{hint}</span>
          </span>
          <span className="hidden text-[12px] font-medium text-muted sm:inline">
            {open ? 'Hide' : 'Show'}
          </span>
          <ChevronDown
            aria-hidden
            className={cn('size-5 shrink-0 text-muted transition-transform', open && 'rotate-180')}
          />
        </button>
      </h3>
      {open && (
        <div id={`${id}-body`} className="grid animate-fade gap-5 border-t border-line p-5">
          {children}
        </div>
      )}
    </section>
  )
}

/** Small capital letters over a box: "WHAT THEY WROTE". */
function Label({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.06em] uppercase',
        className ?? 'text-muted',
      )}
    >
      {children}
    </div>
  )
}

/** A post's picture (or its kind, with no picture), linked to Instagram, with what kind of
 * post it is. */
function Picture({
  p,
  label,
  ratio = 'aspect-[4/3]',
  className,
  badge,
}: {
  p: TopPost
  label: string
  /** The picture's shape, as a Tailwind aspect class. */
  ratio?: string
  className?: string
  badge?: ReactNode
}) {
  const f = p.format as Format
  const Icon = FORMAT_ICON[f] ?? FORMAT_ICON.photo
  return (
    <a
      href={p.permalink}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Open ${label} on Instagram`}
      className={cn(
        'group relative block overflow-hidden rounded-[14px] bg-subtle',
        ratio,
        className,
      )}
    >
      {p.image_url ? (
        <img
          src={p.image_url}
          alt=""
          loading="lazy"
          className="size-full object-cover transition-transform duration-500 group-hover:scale-105"
        />
      ) : (
        // No picture kept: the kind of post, big.
        <span className="grid size-full place-content-center justify-items-center gap-1.5 bg-linear-to-br from-primary/20 via-amber-soft to-sage/30 p-3 text-center text-[11.5px] text-ink-soft">
          <Icon aria-hidden className="size-9 opacity-60" />
          No picture saved
        </span>
      )}
      <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-paper/90 px-2 py-0.5 text-[11.5px] font-semibold text-ink shadow-card">
        <Icon aria-hidden className="size-3" />
        {kindOf(f).label}
      </span>
      {(f === 'reel' || f === 'video') && (
        <span
          aria-hidden
          className="absolute top-2 right-2 grid size-8 place-items-center rounded-full bg-black/45 text-white"
        >
          <Play className="size-3.5 translate-x-px fill-current" />
        </span>
      )}
      {badge}
    </a>
  )
}

function Reactions({ p }: { p: TopPost }) {
  return (
    <>
      <span className="inline-flex items-center gap-1">
        <Heart aria-hidden className="size-3.5 text-red-ink" />
        {p.likes === null ? 'Likes hidden' : `${formatCompact(p.likes)} likes`}
      </span>
      <span className="inline-flex items-center gap-1">
        <MessageCircle aria-hidden className="size-3.5" />
        {formatCompact(p.comments)} comments
      </span>
    </>
  )
}

/** "A note for later": what shows here once the next analysis has run. */
function Later({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 rounded-[14px] border border-dashed border-line p-3 text-[12.5px] text-muted">
      {children}
    </p>
  )
}

// ---------------- 1. your post vs theirs ----------------
/** For a pair read before the lively read and fun ideas came in: the owner updates the
 * analysis right here; anyone else is told who can. */
function GetFunIdeas() {
  const ws = useActiveWorkspace()
  const { brand } = useActiveBrand()
  const { data } = useCompetitorInsights(brand?.id)
  const analyse = useAnalyseCompetitors(brand?.id ?? '')
  const wait = useUntil(data?.next_analysis_at)
  const owner = can(ws?.role, 'competitors.manage')
  const running = data?.run?.status === 'queued' || data?.run?.status === 'running'
  return (
    <div className="relative overflow-hidden rounded-[16px] border border-dashed border-amber-ink/40 bg-amber-soft/50 p-4">
      <p className="m-0 flex items-center gap-1.5 text-[13.5px] font-semibold text-amber-ink">
        <PartyPopper aria-hidden className="size-4" />
        See what makes their picture work
      </p>
      <p className="m-0 mt-1 text-[12.5px] leading-snug text-ink-soft">
        Update the analysis for a lively read of their picture.
      </p>
      {owner ? (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Button
            size="sm"
            disabled={running || analyse.isPending || !!wait}
            onClick={() =>
              analyse.mutate(undefined, {
                onError: (e) =>
                  toast.error(e instanceof Error ? e.message : 'Could not start the analysis'),
              })
            }
          >
            <RefreshCw aria-hidden className={running ? 'animate-spin' : ''} />
            {running ? 'Updating…' : 'Update the analysis'}
          </Button>
          {running ? (
            <span role="status" className="text-[12px] text-muted">
              Reading the pictures. This takes a minute or two.
            </span>
          ) : (
            wait && (
              <span className="text-[12px] text-muted">
                Ready again at{' '}
                {new Date(wait).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.
              </span>
            )
          )}
        </div>
      ) : (
        <p className="m-0 mt-2 text-[12px] text-muted">
          The owner can update the analysis on the Competitors page.
        </p>
      )}
    </div>
  )
}

/** A post of theirs next to one of yours, and what your brand can learn from it: what their
 * post does, what yours focuses on, how each did (only when both can be measured the same
 * way), what works for your brand, and one way to try the idea your way, ready as a draft.
 * Photos and carousels only, never reels: the pair is their best that shows a product like
 * yours, as the analysis matched it (lipstick with lipstick), or else one of the same kind (a
 * photo with a photo); two pickers change either post, and a pair you pick gets its own AI
 * reading (asked for once, then saved). Under it, your next step: what to do in your next
 * post, and why. */
function PostVsPost({
  them,
  you,
  c,
  y,
  hasOwn,
  connected,
  canCreate,
  analysedAt,
}: {
  them: Account
  you: Account
  c: CompetitorInsight
  y: AccountStats | null
  hasOwn: boolean
  connected: boolean
  canCreate: boolean
  analysedAt: string | null | undefined
}) {
  const theirs = postsOf(c.stats).filter(isStill)
  const mine = y ? postsOf(y).filter(isStill) : []
  const vs = c.vs_you ?? null
  const aiT = vs ? theirs.find((p) => p.n === vs.their_post) : undefined
  const aiM = vs?.your_post != null ? mine.find((p) => p.n === vs.your_post) : undefined
  const [pick, setPick] = useState<{ t?: number; m?: number }>({})
  const [dt, dm] = aiT && aiM ? [aiT, aiM] : matchStills(theirs, mine, aiT)
  const t = theirs.find((p) => p.n === pick.t) ?? dt
  // Yours: the one picked; else, once theirs is changed, one of the same kind.
  const m = !t
    ? undefined
    : pick.m != null
      ? mine.find((p) => p.n === pick.m)
      : pick.t != null
        ? t === aiT && aiM
          ? aiM
          : matchStills([t], mine)[1]
        : dm
  // The analysis's reading of the pair: shown for the pair it matched only (with none of
  // yours matched, until you pick one of yours).
  const lively = !!vs && !!t && t === aiT && (aiM ? m === aiM : pick.m == null)
  // A pair you picked: the AI reads that one (once; the server saves it). Never just for
  // opening the page.
  const chosen = pick.t != null || pick.m != null
  const { brand } = useActiveBrand()
  const picked = useComparePair(
    brand?.id,
    c.competitor_id,
    t?.n ?? 0,
    m?.n,
    analysedAt,
    !!t && !!m && !lively && chosen,
  )
  if (!t) {
    return (
      <Later>
        {c.stats.posts
          ? `${them.name} posted no photos or carousels lately, so there’s no picture to put next to yours.`
          : `${them.name}’s posts show here after the next analysis.`}
      </Later>
    )
  }
  const ai = !!vs && !!aiM && t === aiT && m === aiM
  // The words for the pair on show: the analysis's, or the AI's reading of the pair picked.
  const read = lively ? vs : picked.data
  const readM = lively ? aiM : m
  const kt = kindOf(t.format)
  const reason = !m
    ? ''
    : ai && vs.product
      ? `Both show ${vs.product}`
      : !lively && picked.data?.product
        ? picked.data.same_product === false
          ? 'Different products'
          : `Both show ${picked.data.product}`
        : kindGroup(t.format)?.id === kindGroup(m.format)?.id
          ? `Both are ${kindGroup(t.format)!.label.toLowerCase()}`
          : `A ${kt.label.toLowerCase()} next to a ${kindOf(m.format).label.toLowerCase()}`
  const rt = postRate(t, c.stats.followers)
  const rm = m ? postRate(m, y?.followers) : null
  const lead: Side = rm ? ahead(rt.value, rm.value) : null

  const option = (p: TopPost) => {
    const when = postedOn(p.timestamp)
    const words = firstWords(p.caption, 7)
    return [kindOf(p.format).label, when, words].filter(Boolean).join(' · ')
  }
  const byDate = (xs: TopPost[]) =>
    [...xs].sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))

  // With none of yours to show: why, and what to do.
  const none = !hasOwn
    ? connected
      ? {
          title: 'Your posts aren’t here yet',
          text: 'They show after the next analysis.',
          link: { to: '/competitors', label: 'Go to Competitors' },
        }
      : {
          title: 'Connect your account',
          text: 'We read your posts through your Instagram account.',
          link: { to: '/settings#connected', label: 'Connect Instagram' },
        }
    : !mine.length
      ? {
          title: 'No posts of yours to compare yet',
          text: 'We couldn’t read any posts on your Instagram. Once you post, update the analysis.',
          link: canCreate ? { to: '/studio', label: 'Create a post' } : null,
        }
      : {
          title: `No ${kt.label.toLowerCase()} of yours yet`,
          text: `You haven’t posted a ${kt.label.toLowerCase()} we could compare. Pick another of your posts below, or make one.`,
          link: canCreate ? { to: '/studio', label: `Create a ${kt.label.toLowerCase()}` } : null,
        }

  return (
    <div className="@container">
      {(reason || (vs?.product && !aiM)) && (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {reason && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-soft px-3 py-1 text-[12.5px] font-semibold text-amber-ink">
              <Package aria-hidden className="size-3.5" />
              {reason}
            </span>
          )}
          {vs?.product && !aiM && (
            <span className="text-[12.5px] text-muted">
              No post of yours shows {vs.product} yet.
            </span>
          )}
        </div>
      )}
      <div className="grid gap-5 @3xl:grid-cols-[minmax(0,480px)_minmax(0,1fr)]">
        <div className="grid content-start gap-3">
          <div className="relative grid grid-cols-2 gap-3">
            <PostCard who="them" a={them} p={t} rate={rt} lead={lead === 'them'} />
            {m && rm ? (
              <PostCard who="you" a={you} p={m} rate={rm} lead={lead === 'you'} />
            ) : (
              <div className="grid place-content-center justify-items-center gap-2 rounded-[16px] border border-dashed border-sage/60 bg-sage-soft/40 p-4 text-center">
                <Package aria-hidden className="size-7 text-sage-ink opacity-70" />
                <b className="text-[13.5px]">{none.title}</b>
                <p className="m-0 text-[12.5px] text-ink-soft">{none.text}</p>
                {none.link && (
                  <Link to={none.link.to} className={buttonClass('light', 'sm')}>
                    {none.link.label}
                  </Link>
                )}
              </div>
            )}
            <span
              aria-hidden
              className="absolute top-[38%] left-1/2 grid size-9 -translate-1/2 place-items-center rounded-full bg-linear-135 from-primary-hi to-sage text-[11px] font-black text-on-primary shadow-btn ring-4 ring-paper"
            >
              VS
            </span>
          </div>
        </div>
        <div className="grid content-start gap-3">
          {read && (read.why_it_works || read.their_shows) && (
            <Learn who="them" title="What they did">
              {read.why_it_works || read.their_shows}
            </Learn>
          )}
          {read && readM && read.your_shows && (
            <Learn who="you" title="Your post">
              {read.your_shows}
            </Learn>
          )}
          {read?.tip && (
            <Learn who="next" title="Your next step">
              {read.tip}
              {readM && read.difference && (
                <span className="mt-1 block text-[12.5px] font-normal text-ink-soft">
                  <b className="font-semibold">Why: </b>
                  {read.difference}
                </span>
              )}
            </Learn>
          )}
          {!lively && m && picked.isFetching && !picked.data && (
            <p
              role="status"
              className="m-0 flex items-center gap-2 rounded-[14px] bg-subtle/70 px-3.5 py-3 text-[13px] text-ink-soft"
            >
              <Sparkles aria-hidden className="size-4 shrink-0 animate-pulse text-primary" />
              Comparing these two posts…
            </p>
          )}
          {!lively && m && picked.error && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[14px] bg-red-soft/60 px-3.5 py-3 text-[13px] text-red-ink"
            >
              {picked.error.message}
              <button
                type="button"
                onClick={() => void picked.refetch()}
                className="cursor-pointer font-semibold underline-offset-2 hover:underline"
              >
                Try again
              </button>
            </div>
          )}
          {/* Read before the lively read came in: update it right here. */}
          {lively && !vs.why_it_works && !vs.fun_ideas?.length && <GetFunIdeas />}
          {!lively &&
            (vs ? (
              <button
                type="button"
                onClick={() => setPick({})}
                className="flex cursor-pointer items-center gap-1 justify-self-start rounded-full bg-subtle/70 px-3 py-1.5 text-[12.5px] font-semibold text-primary-ink hover:underline"
              >
                Show the pair we matched
                <ArrowRight aria-hidden className="size-3.5" />
              </button>
            ) : (
              !(m && chosen) && (
                <p className="m-0 text-[12.5px] text-muted">
                  What they did shows after the next analysis.
                </p>
              )
            ))}
          {m && rm && <HowTheyDid them={them} t={t} m={m} rt={rt} rm={rm} lead={lead} />}
          <div className="grid grid-cols-2 gap-3">
            <label className="grid min-w-0 gap-1 text-[12px] font-medium text-muted">
              Their post
              <Select
                aria-label="Their post"
                value={t.n}
                onChange={(e) => setPick({ t: Number(e.target.value) })}
                className="h-9 text-[12.5px]"
              >
                {byDate(theirs).map((p) => (
                  <option key={p.n} value={p.n}>
                    {option(p)}
                  </option>
                ))}
              </Select>
            </label>
            <label className="grid min-w-0 gap-1 text-[12px] font-medium text-muted">
              Your post
              <Select
                aria-label="Your post"
                value={m?.n ?? ''}
                disabled={!mine.length}
                onChange={(e) =>
                  setPick((x) => ({
                    t: x.t ?? t.n,
                    m: e.target.value === '' ? undefined : Number(e.target.value),
                  }))
                }
                className="h-9 text-[12.5px]"
              >
                {!m && <option value="">{mine.length ? 'Pick one of yours' : 'None yet'}</option>}
                {byDate(mine).map((p) => (
                  <option key={p.n} value={p.n}>
                    {option(p)}
                  </option>
                ))}
              </Select>
            </label>
          </div>
        </div>
      </div>
    </div>
  )
}

/** One line we learn from the pair, in their colour or yours; your next step stands out. */
function Learn({
  who,
  title,
  children,
}: {
  who: Who | 'next'
  title: string
  children: ReactNode
}) {
  return (
    <section
      aria-label={title}
      className={cn(
        'rounded-[14px] px-3.5 py-3',
        who === 'them'
          ? 'bg-primary-soft/60'
          : who === 'next'
            ? 'bg-amber-soft ring-1 ring-amber-ink/25'
            : 'bg-sage-soft/60',
      )}
    >
      <h3
        className={cn(
          'm-0 text-[11px] font-semibold tracking-[0.06em] uppercase',
          who === 'them' ? 'text-primary-ink' : who === 'next' ? 'text-amber-ink' : 'text-sage-ink',
        )}
      >
        {title}
      </h3>
      <div className="mt-1 text-[14px] leading-snug font-medium text-ink">{children}</div>
    </section>
  )
}

/** How the two posts did, compared only when both can be measured the same way: the share of
 * each account's followers who liked or commented. Otherwise why not; never a zero. */
function HowTheyDid({
  them,
  t,
  m,
  rt,
  rm,
  lead,
}: {
  them: Account
  t: TopPost
  m: TopPost
  rt: { value: number | null; why: string }
  rm: { value: number | null; why: string }
  lead: Side
}) {
  let text: string
  if (rt.value != null && rm.value != null) {
    const a = per100(rt.value)
    const b = per100(rm.value)
    text =
      lead === 'them'
        ? `More of ${them.name}’s followers reacted: ${a}, against ${b} for yours.`
        : lead === 'you'
          ? `More of your followers reacted: ${b}, against ${a} for theirs.`
          : `About the same share of followers reacted to each: ${a} and ${b}.`
    const gap = daysApart(t.timestamp, m.timestamp)
    if (gap != null && gap > 31) {
      text += ` They went out about ${Math.round(gap / 30.4)} month${gap < 46 ? '' : 's'} apart, so take it as a rough guide.`
    }
  } else {
    const [whose, why] = rm.value == null ? ['your post', rm.why] : [`${them.name}’s post`, rt.why]
    text = `Not compared: for ${whose}, ${lowerFirst(why)}.`
  }
  return (
    <p className="m-0 flex items-start gap-1.5 rounded-[12px] bg-subtle/70 px-3 py-2 text-[12.5px] leading-snug text-ink-soft">
      <TrendingUp aria-hidden className="mt-px size-3.5 shrink-0 text-ink-soft" />
      <span>
        <b className="font-semibold text-ink">How they did: </b>
        {text}
      </span>
    </p>
  )
}

/** Days between two of Instagram's times; null if either can't be read. */
function daysApart(a: string | null | undefined, b: string | null | undefined) {
  const read = (ts: string | null | undefined) =>
    ts ? new Date(ts.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')).getTime() : NaN
  const d = Math.abs(read(a) - read(b)) / 86_400_000
  return Number.isNaN(d) ? null : d
}

/** One post in the side by side: whose it is, the picture, its kind and date, and likes,
 * comments and how many fans reacted (or why that isn't available). */
function PostCard({
  who,
  a,
  p,
  rate,
  lead,
}: {
  who: Who
  a: Account
  p: TopPost
  rate: { value: number | null; why: string }
  lead: boolean
}) {
  const when = postedOn(p.timestamp)
  const label = who === 'you' ? 'Your post' : `${a.name}’s post`
  return (
    <article
      aria-label={label}
      className={cn(
        'flex min-w-0 flex-col overflow-hidden rounded-[16px] border bg-paper shadow-card',
        who === 'them' ? 'border-primary/30' : 'border-sage/50',
      )}
    >
      <div className={cn('flex min-w-0 items-center gap-2 px-2.5 py-2', SOFT[who])}>
        <BrandPicture name={a.name} src={a.picture} small />
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold">
          {who === 'you' ? 'You' : a.name}
          <span className="font-normal opacity-80"> {a.handle}</span>
        </span>
        {lead && (
          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-amber-soft ring-2 ring-paper">
            <Crown aria-label="more fans reacted" className="size-3 text-amber-ink" />
          </span>
        )}
      </div>
      <Picture p={p} label={label} ratio="aspect-square" className="rounded-none" />
      <div className="flex flex-1 flex-col gap-1.5 p-2.5">
        <div className="text-[11.5px] text-muted">
          {kindOf(p.format).label}
          {when && ` · ${when}`}
        </div>
        <dl className="m-0 mt-auto grid grid-cols-3 gap-1 pt-1 text-center">
          <Stat label="Likes" value={p.likes == null ? 'Hidden' : formatCompact(p.likes)} />
          <Stat label="Comments" value={formatCompact(p.comments)} />
          <Stat
            label="Fans who react"
            value={rate.value == null ? 'Not available' : per100(rate.value)}
          />
        </dl>
      </div>
    </article>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-[10px] bg-subtle/70 px-1 py-1.5">
      <dt className="truncate text-[10.5px] text-muted">{label}</dt>
      <dd
        className={cn(
          'm-0 leading-tight font-bold tabular-nums',
          value.length > 9 ? 'text-[11.5px]' : 'text-[14px]',
        )}
      >
        {value}
      </dd>
    </div>
  )
}

// ---------------- 2. what works for them ----------------
type Tint = 'amber' | 'primary' | 'rose'
const BADGE: Record<Tint, string> = {
  amber: 'bg-amber-soft',
  primary: 'bg-primary-soft',
  rose: 'bg-rose-soft',
}
const GRADIENT_TEXT = 'bg-linear-to-r from-primary to-rose bg-clip-text text-transparent'

/** A section's title on the board: its number, its emoji in a soft square, and a plain name. */
function BoardTitle({
  n,
  emoji,
  title,
  tint,
}: {
  n: string
  emoji: string
  title: string
  tint: Tint
}) {
  return (
    <h4 className="m-0 flex items-center gap-2.5">
      <span aria-hidden className="font-display text-[12px] font-bold text-muted tabular-nums">
        {n}
      </span>
      <span
        aria-hidden
        className={cn(
          'grid size-7 shrink-0 place-items-center rounded-[9px] text-[15px]',
          BADGE[tint],
        )}
      >
        {emoji}
      </span>
      <span className="text-[14px] font-semibold text-ink">{title}</span>
    </h4>
  )
}

/** One cell of the board, split from the others by a hairline. */
function BoardCell({
  n,
  emoji,
  title,
  tint,
  children,
}: {
  n: string
  emoji: string
  title: string
  tint: Tint
  children: ReactNode
}) {
  return (
    <section aria-label={title} className="min-w-0 p-4 @2xl:p-5">
      <BoardTitle n={n} emoji={emoji} title={title} tint={tint} />
      <div className="mt-3 text-[13.5px] leading-snug text-ink">{children}</div>
    </section>
  )
}

const posts = (n: number) => `${n} post${n === 1 ? '' : 's'}`

/** 01 on the board: the kind of post that wins, as a big number and a podium of every kind
 * they post. Tap a bar to see their best recent post of that kind beside it (under it when
 * the card is narrow); the winner's at first. */
function BestKindHero({
  t,
  them,
  notes,
}: {
  t: AccountStats
  them: Account
  notes: Map<number, Note>
}) {
  const best = bestKind(t)
  const T = best.flat ? null : best.row
  const rows = best.flat ? [] : kindRows(t)
  const most = Math.max(...rows.map((r) => r.relative), 0.01)
  const [picked, setPicked] = useState<KindId | null>(null)
  const shown = rows.find((r) => r.id === picked) ?? rows.find((r) => r.id === T?.id) ?? rows[0]
  const p = shown ? bestOfKind(t, shown.id) : undefined
  const big = T ? likesVs(T.relative).short : ''
  return (
    <section
      aria-label="Best kind of post"
      className="@container/hero relative min-w-0 overflow-hidden bg-linear-to-br from-primary-wash via-paper to-amber-soft/60 p-4 @2xl:p-5"
    >
      <span
        aria-hidden
        className="pointer-events-none absolute -top-20 -right-16 size-56 rounded-full bg-glow-1/25 blur-3xl"
      />
      <div className="relative">
        <BoardTitle n="01" emoji="🏆" title="Best kind of post" tint="amber" />
        <div className="grid gap-x-6 @[30rem]/hero:grid-cols-[minmax(256px,1fr)_minmax(0,1fr)] @[30rem]/hero:items-center">
          <div className="min-w-0">
            {T ? (
              <p className="m-0 mt-3 text-[13.5px] leading-snug text-ink-soft">
                <b className="font-semibold text-ink">{T.label}</b> get{' '}
                <span
                  className={cn(
                    'block py-0.5 font-display text-[38px] leading-none font-bold',
                    GRADIENT_TEXT,
                  )}
                >
                  {big}
                </span>{' '}
                {big.endsWith('×')
                  ? 'the likes of their average post'
                  : 'likes than their average post'}
              </p>
            ) : (
              <>
                <p className="m-0 mt-3 font-display text-[20px] font-bold">None stands out yet</p>
                <p className="m-0 mt-1 text-[12.5px] text-muted">{best.why}</p>
              </>
            )}

            {shown && (
              <>
                <ul
                  aria-label="How each kind of post does"
                  className="m-0 mt-5 flex list-none items-end gap-2.5 p-0 [--bar:84px] @[30rem]/hero:mt-6 @[30rem]/hero:[--bar:190px]"
                >
                  {rows.map((r) => {
                    const win = T?.id === r.id
                    const on = shown.id === r.id
                    const short = likesVs(r.relative).short
                    return (
                      <li
                        key={r.id}
                        className="flex max-w-20 min-w-0 flex-1 @[30rem]/hero:max-w-24"
                      >
                        <button
                          type="button"
                          aria-pressed={on}
                          aria-label={`${r.label}, ${short} likes${win ? ', works best' : ''}`}
                          onClick={() => setPicked(r.id)}
                          className="group flex w-full cursor-pointer flex-col items-center gap-1.5 rounded-[10px] text-center focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
                        >
                          {win && (
                            <span aria-hidden className="text-[18px] leading-none">
                              👑
                            </span>
                          )}
                          <span
                            className={cn(
                              'text-[12px] leading-none tabular-nums',
                              on ? 'font-bold text-primary-ink' : 'text-muted',
                            )}
                          >
                            {short}
                          </span>
                          <span
                            aria-hidden
                            className={cn(
                              'block w-full rounded-t-[8px] transition-colors duration-200',
                              on
                                ? 'bg-linear-to-t from-primary to-rose shadow-card'
                                : 'bg-primary-soft ring-1 ring-primary/10 group-hover:bg-primary/25',
                            )}
                            style={{
                              height: `calc(24px + ${(r.relative / most).toFixed(3)} * var(--bar))`,
                            }}
                          />
                          <span
                            className={cn(
                              'flex items-center gap-1 border-b-2 pb-0.5 text-[12px]',
                              on
                                ? 'border-primary font-semibold text-ink'
                                : 'border-transparent text-ink-soft',
                            )}
                          >
                            <span aria-hidden>{KIND_EMOJI[r.id]}</span>
                            {r.label}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
                <p className="m-0 mt-2.5 flex flex-wrap justify-between gap-x-3 gap-y-0.5 text-[11.5px] text-muted">
                  <span>
                    {shown.count} {shown.label.toLowerCase()} of their {posts(t.posts)}
                  </span>
                  <span>Tap a bar to see their best one</span>
                </p>
              </>
            )}
          </div>

          {shown && (
            <div aria-live="polite" className="mt-4 min-w-0 @[30rem]/hero:mt-0">
              {p ? (
                <figure
                  aria-label={`Their best ${shown.one}`}
                  className="m-0 grid grid-cols-[88px_minmax(0,1fr)] gap-3 rounded-[14px] border border-line bg-paper/90 p-2.5 shadow-card @[30rem]/hero:grid-cols-1 @[30rem]/hero:p-3"
                >
                  <BestKindThumb
                    p={p}
                    label={`${them.name}’s best ${shown.one}`}
                    className="@[30rem]/hero:aspect-[4/3]"
                  />
                  <figcaption className="min-w-0 self-center">
                    <span className="block text-[11.5px] text-muted">
                      Their best {shown.one}
                      {postedAgo(p.timestamp) && ` · ${postedAgo(p.timestamp)}`}
                    </span>
                    <b className="mt-0.5 line-clamp-2 text-[13.5px] leading-snug font-semibold">
                      {notes.get(p.n)?.summary || firstWords(p.caption) || kindOf(p.format).label}
                    </b>
                    <span className="mt-1 flex items-start gap-1 text-[12px] leading-snug font-semibold text-sage-ink">
                      <TrendingUp aria-hidden className="mt-px size-3.5 shrink-0" />
                      {capFirst(likesVs(p.relative).full)}
                    </span>
                    <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-ink-soft">
                      <Reactions p={p} />
                    </span>
                  </figcaption>
                </figure>
              ) : (
                <p className="m-0 rounded-[14px] border border-dashed border-line bg-paper/70 px-3 py-2.5 text-[12.5px] text-muted">
                  We didn’t save a {shown.one} of theirs to show.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

/** A small square of their post, linked to Instagram; its kind's icon when no picture was
 * saved, and a play sign on a reel. */
function BestKindThumb({ p, label, className }: { p: TopPost; label: string; className?: string }) {
  const f = p.format as Format
  const Icon = FORMAT_ICON[f] ?? FORMAT_ICON.photo
  return (
    <a
      href={p.permalink}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Open ${label} on Instagram`}
      className={cn(
        'group relative block aspect-square overflow-hidden rounded-[10px] bg-subtle',
        className,
      )}
    >
      {p.image_url ? (
        <img
          src={p.image_url}
          alt=""
          loading="lazy"
          className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
        />
      ) : (
        <span className="grid size-full place-items-center bg-linear-to-br from-primary/20 via-amber-soft to-sage/30">
          <Icon aria-hidden className="size-7 opacity-60" />
        </span>
      )}
      {(f === 'reel' || f === 'video') && (
        <span
          aria-hidden
          className="absolute right-1.5 bottom-1.5 grid size-6 place-items-center rounded-full bg-black/45 text-white"
        >
          <Play className="size-3 translate-x-px fill-current" />
        </span>
      )}
    </a>
  )
}

/** What works for them across their posts, as an insight board of its own, unlike the cards
 * on the rest of the page: a hero for the kind of post that wins (a big number and a podium
 * you can tap for their best post of each kind), next to what they post about (ranked, with
 * bars) and their look (their best pictures), split by hairlines. What works for you, and
 * what to try, sit with the side by side above, so nothing here repeats them. Only what the
 * analysis says: nothing is guessed. */
function WhatWorks({
  them,
  c,
  notes,
}: {
  them: Account
  c: CompetitorInsight
  notes: Map<number, Note>
}) {
  const t = c.stats
  const themes = [...(c.themes ?? [])]
    .filter((x) => x.text)
    .sort((a, b) => b.posts.length - a.posts.length)
    .slice(0, 4)
  const often = Math.max(1, ...themes.map((x) => x.posts.length))
  const pictures = t.top.filter((p) => p.image_url).slice(0, 4)
  const look = !!c.visual_style || pictures.length > 0
  return (
    <article
      aria-label={`What works for ${them.name}`}
      className="-mx-5 -my-5 overflow-hidden sm:-mx-6 sm:-my-6"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-3.5 @2xl:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <BrandPicture name={them.name} src={them.picture} small />
          <h3 className="m-0 truncate font-display text-[17px] font-bold">
            What works for {them.name}
          </h3>
        </div>
        <span className="rounded-full bg-subtle px-2.5 py-1 text-[11.5px] text-muted">
          From their last {posts(t.posts)}
        </span>
      </header>

      <div className="grid border-t border-line @5xl:grid-cols-2">
        <BestKindHero t={t} them={them} notes={notes} />
        {(themes.length > 0 || look) && (
          <div className="grid content-start border-t border-line @2xl:grid-cols-2 @5xl:grid-cols-1 @5xl:border-t-0 @5xl:border-l [&>*+*]:border-t [&>*+*]:border-line @2xl:[&>*+*]:border-t-0 @2xl:[&>*+*]:border-l @5xl:[&>*+*]:border-t @5xl:[&>*+*]:border-l-0">
            {themes.length > 0 && (
              <BoardCell n="02" emoji="📌" title="They post about" tint="primary">
                <ol aria-label="Topics" className="m-0 grid list-none gap-3 p-0">
                  {themes.map((x) => (
                    <li
                      key={x.text}
                      className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-start gap-x-2.5 gap-y-1.5"
                    >
                      <span aria-hidden className="text-center text-[16px] leading-5">
                        {topicEmoji(x.text)}
                      </span>
                      <span className="line-clamp-2 leading-5 font-medium">{capFirst(x.text)}</span>
                      <span className="text-[12px] leading-5 text-muted tabular-nums">
                        {posts(x.posts.length)}
                      </span>
                      <span
                        aria-hidden
                        className="col-span-2 col-start-2 block h-1.5 overflow-hidden rounded-full bg-subtle"
                      >
                        <span
                          className="block h-full rounded-full bg-linear-to-r from-primary to-rose"
                          style={{
                            width: `${Math.max(8, Math.round((x.posts.length / often) * 100))}%`,
                          }}
                        />
                      </span>
                    </li>
                  ))}
                </ol>
              </BoardCell>
            )}
            {look && (
              <BoardCell
                n={themes.length > 0 ? '03' : '02'}
                emoji="📷"
                title="Their look"
                tint="rose"
              >
                {c.visual_style && (
                  <p className="m-0 line-clamp-3 text-ink-soft">{c.visual_style}</p>
                )}
                {pictures.length > 0 && (
                  <ul
                    aria-label="Their best pictures"
                    className={cn(
                      'm-0 grid list-none grid-cols-4 gap-2 p-0',
                      c.visual_style && 'mt-3',
                    )}
                  >
                    {pictures.map((p) => (
                      <li key={p.n}>
                        <a
                          href={p.permalink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group block aspect-square overflow-hidden rounded-[10px] bg-subtle"
                        >
                          <img
                            src={p.image_url!}
                            alt={
                              notes.get(p.n)?.summary || firstWords(p.caption, 8) || 'Their post'
                            }
                            loading="lazy"
                            className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </BoardCell>
            )}
          </div>
        )}
      </div>
    </article>
  )
}

// ---------------- 3. their best content ----------------
/** Their strongest posts, every kind or one kind at a time: up to three cards, each with
 * how it did against their average post and, where the analysis said, why it may have
 * worked. A crown marks the kind that works best for them. `skip`: their post already in the
 * side by side, not shown twice. */
function BestContent({
  them,
  c,
  notes,
  tab,
  onTab,
  skip,
}: {
  them: Account
  c: CompetitorInsight
  notes: Map<number, Note>
  tab: BestTab
  onTab: (t: BestTab) => void
  skip?: number
}) {
  const ids = useId()
  const kept = postsOf(c.stats)
  const all = kept.filter((p) => p.n !== skip)
  if (!kept.length) {
    return <Later>{them.name}’s best posts show here after the next analysis.</Later>
  }
  if (!all.length) {
    return <Later>The only post of theirs we kept is the one compared above.</Later>
  }
  const tabs: { id: BestTab; label: string }[] = [
    { id: 'all', label: 'All posts' },
    ...KINDS.filter((k) => all.some((p) => kindGroup(p.format)?.id === k.id)).map((k) => ({
      id: k.id,
      label: k.label,
    })),
  ]
  const on = tabs.find((x) => x.id === tab) ?? tabs[0]!
  const posts = all
    .filter((p) => on.id === 'all' || kindGroup(p.format)?.id === on.id)
    .sort((a, b) => b.relative - a.relative)
    .slice(0, 3)
  const winner = bestKind(c.stats).row
  return (
    <div className="grid gap-3">
      <div role="tablist" aria-label="Kind of post" className="flex flex-wrap gap-2">
        {tabs.map((x) => {
          const sel = x.id === on.id
          return (
            <button
              key={x.id}
              type="button"
              role="tab"
              id={`${ids}-${x.id}`}
              aria-selected={sel}
              aria-controls={`${ids}-panel`}
              onClick={() => onTab(x.id)}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[13px] transition-[background-color,border-color,color]',
                sel
                  ? 'border-ink bg-ink font-semibold text-paper'
                  : 'border-line bg-paper text-ink-soft hover:border-ink/30',
              )}
            >
              {x.label}
              {winner?.id === x.id && (
                <>
                  <Crown
                    aria-hidden
                    className={cn('size-3.5', sel ? 'text-amber-soft' : 'text-amber-ink')}
                  />{' '}
                  <span className="sr-only">(works best)</span>
                </>
              )}
            </button>
          )
        })}
      </div>
      <div
        key={on.id}
        role="tabpanel"
        id={`${ids}-panel`}
        aria-labelledby={`${ids}-${on.id}`}
        className="grid animate-fade gap-3"
      >
        <ul
          aria-label={`${them.name}’s best ${on.id === 'all' ? 'posts' : on.label.toLowerCase()}`}
          className="m-0 grid list-none gap-4 p-0 @2xl:grid-cols-2 @4xl:grid-cols-3"
        >
          {posts.map((p, i) => (
            <BestCard key={p.n} p={p} rank={i + 1} note={notes.get(p.n)} them={them} />
          ))}
        </ul>
      </div>
    </div>
  )
}

function BestCard({
  p,
  rank,
  note,
  them,
}: {
  p: TopPost
  rank: number
  note?: Note
  them: Account
}) {
  const when = postedOn(p.timestamp)
  const title = note?.summary || firstWords(p.caption) || kindOf(p.format).label
  return (
    <li
      aria-label={title}
      className="flex flex-col overflow-hidden rounded-[18px] border border-line bg-paper shadow-card"
    >
      <Picture
        p={p}
        label={`${them.name}’s ${kindOf(p.format).label.toLowerCase()}`}
        ratio="aspect-[4/3]"
        className="rounded-none"
        badge={
          <span className="absolute bottom-2 left-2 rounded-full bg-ink/85 px-2 py-0.5 text-[11.5px] font-bold text-paper">
            #{rank}
          </span>
        }
      />
      <div className="flex flex-1 flex-col gap-1.5 p-3.5">
        <b className="line-clamp-2 text-[14px] leading-snug">{title}</b>
        <div className="text-[11.5px] text-muted">
          {kindOf(p.format).label}
          {when && ` · ${when}`}
        </div>
        <p className="m-0 flex items-start gap-1.5 text-[12.5px] leading-snug font-semibold text-sage-ink">
          <TrendingUp aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {capFirst(likesVs(p.relative).full)}
        </p>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-ink-soft">
          <Reactions p={p} />
        </div>
        {note?.why && (
          <div className="mt-auto rounded-[12px] bg-amber-soft px-3 py-2">
            <Label className="text-amber-ink">Why it may have worked</Label>
            <p className="m-0 mt-0.5 text-[12.5px] leading-snug">{note.why}</p>
          </div>
        )}
      </div>
    </li>
  )
}

// ---------------- 4. your next posts ----------------
/** Up to three next posts, the ones learned from this brand first: each a card with its
 * picture as it could look, what to show, the caption and a draft to create. */
function NextPosts({
  them,
  ideas,
  onCreate,
}: {
  them: Account
  ideas: Idea[]
  onCreate?: (i: Idea, caption: string, look: string) => void
}) {
  const { hex, accent } = useBrandStyle()
  const [shown, setShown] = useState<string | null>(null)
  if (!ideas.length) {
    return <Later>Your next posts show after the next analysis.</Later>
  }
  const at = ideas.findIndex((i) => i.id === shown)
  const open = at >= 0 ? ideas[at]! : null
  return (
    <div className="grid gap-4">
      {/* One row of cards that slides sideways; a card opens the whole idea. */}
      <ScrollRow
        label="Post ideas"
        head={
          <p className="m-0 text-[12.5px] text-muted">
            {ideas.length} idea{ideas.length === 1 ? '' : 's'} for your brand. Tap one to see it as
            a post and make a draft.
          </p>
        }
      >
        {ideas.map((i, n) => {
          const reel = i.format === 'reel'
          const carousel = i.format === 'carousel_outline'
          const source =
            i.evidence.find((e) => e.username === them.handle.slice(1)) ?? i.evidence[0]
          return (
            <RowCard
              key={i.id}
              label={i.title}
              title={i.title}
              line={[reel ? 'Reel' : carousel ? 'Carousel' : 'Photo', i.product_name]
                .filter(Boolean)
                .join(' · ')}
              onOpen={() => setShown(i.id)}
              picture={reel ? null : i.picture_url}
              background={
                reel
                  ? 'linear-gradient(160deg, #2b2433, #4f4359)'
                  : `linear-gradient(140deg, ${hex}, ${accent})`
              }
              words={reel ? i.title : i.hook || i.title}
              icon={FORMAT_ICON[reel ? 'reel' : carousel ? 'carousel' : 'photo']}
              corner={n + 1}
              chip={source && `Learned from @${source.username}`}
            />
          )
        })}
      </ScrollRow>
      <Modal
        open={!!open}
        onOpenChange={(v) => !v && setShown(null)}
        title={open?.title ?? ''}
        className="max-w-3xl"
      >
        {open &&
          (open.format === 'reel' ? (
            <ReelIdeaCard i={open} n={at} them={them} canCreate={!!onCreate} />
          ) : (
            <NextPostCard i={open} n={at} them={them} onCreate={onCreate} />
          ))}
      </Modal>
      <p className="m-0 flex items-start gap-1.5 text-[12px] text-muted">
        <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        Written and drawn by AI in your voice. Check what it says about your product before you
        post.
      </p>
    </div>
  )
}

/** A next reel: only the idea, because the owner films and edits it. What to film, where
 * (the setting, background and light), and the style (camera, pace, music mood), beside a
 * phone-shaped card with its name. No hook, caption or picture is made for it. */
function ReelIdeaCard({
  i,
  n,
  them,
  canCreate,
}: {
  i: Idea
  n: number
  them: Account
  canCreate: boolean
}) {
  const Reel = FORMAT_ICON.reel
  const shots = i.shots ?? []
  const where = i.look?.scene ?? ''
  const vibe = i.look?.vibe ?? ''
  const source = i.evidence.find((e) => e.username === them.handle.slice(1)) ?? i.evidence[0]
  return (
    <div className="@container">
      <div className="grid h-full gap-4 @lg:grid-cols-[minmax(0,150px)_minmax(0,1fr)] @2xl:grid-cols-[minmax(0,190px)_minmax(0,1fr)]">
        <div
          aria-hidden
          className="relative mx-auto grid aspect-[9/16] w-full max-w-[190px] content-between overflow-hidden rounded-[18px] bg-linear-to-b from-ink to-ink-soft p-3 text-paper shadow-card"
        >
          <span className="inline-flex items-center gap-1 justify-self-start rounded-full bg-white/15 px-2 py-0.5 text-[10.5px] font-semibold tracking-wide uppercase">
            <Reel className="size-3" />
            Reel idea
          </span>
          <span className="grid justify-items-center gap-2 text-center">
            <span className="grid size-11 place-items-center rounded-full bg-white/15">
              <Play className="size-5 translate-x-px fill-current" />
            </span>
            <span className="line-clamp-4 font-display text-[15px] leading-snug font-semibold">
              {i.title}
            </span>
          </span>
          <span className="text-center text-[10.5px] text-paper/70">
            {shots.length ? `${shots.length} shots to film` : 'You film it'}
          </span>
        </div>
        <div className="grid min-w-0 content-start gap-3.5">
          <div className="flex items-start gap-3">
            <span
              aria-hidden
              className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-sage-ink text-[14px] font-bold text-paper shadow-btn"
            >
              {n + 1}
            </span>
            <div className="min-w-0 flex-1 self-center">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-full bg-sage-soft px-2.5 py-0.5 text-[12px] font-semibold text-sage-ink">
                  <Reel aria-hidden className="size-3.5" />
                  Reel
                </span>
                {i.product_name && <Tag tone="amber">{i.product_name}</Tag>}
                {source && (
                  <a
                    href={source.permalink || undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2.5 py-0.5 text-[12px] font-medium text-primary-ink hover:underline"
                  >
                    Learned from @{source.username}
                    <ExternalLink aria-hidden className="size-3" />
                  </a>
                )}
              </div>
            </div>
          </div>

          {i.brief && <p className="m-0 text-[13.5px] leading-snug text-ink-soft">{i.brief}</p>}

          {!!shots.length && (
            <div className="grid gap-1.5">
              <Label>What to film</Label>
              <ol aria-label="What to film" className="m-0 grid list-none gap-1.5 p-0">
                {shots.map((x, k) => (
                  <li key={k} className="flex gap-2 text-[13.5px] leading-snug">
                    <span className="grid size-5 shrink-0 place-items-center rounded-full bg-subtle text-[11px] font-bold text-ink-soft">
                      {k + 1}
                    </span>
                    {x}
                  </li>
                ))}
              </ol>
            </div>
          )}

          {(where || vibe) && (
            <dl className="m-0 grid gap-2 @md:grid-cols-2">
              {where && (
                <div className="rounded-[12px] bg-subtle/70 px-3 py-2">
                  <dt className="text-[11px] font-semibold tracking-wide text-muted uppercase">
                    Where and background
                  </dt>
                  <dd className="m-0 mt-0.5 text-[13px] leading-snug">{where}</dd>
                </div>
              )}
              {vibe && (
                <div className="rounded-[12px] bg-subtle/70 px-3 py-2">
                  <dt className="text-[11px] font-semibold tracking-wide text-muted uppercase">
                    Style that works
                  </dt>
                  <dd className="m-0 mt-0.5 text-[13px] leading-snug">{vibe}</dd>
                </div>
              )}
            </dl>
          )}

          {(i.fits_brand || i.why) && (
            <p className="m-0 flex items-start gap-1.5 rounded-[12px] bg-amber-soft/50 px-3 py-2 text-[13px] leading-snug">
              <Lightbulb aria-hidden className="mt-0.5 size-3.5 shrink-0 text-amber-ink" />
              <span>
                {[i.why, i.fits_brand]
                  .filter(Boolean)
                  .map((x) => (/[.!?]$/.test(x.trim()) ? x.trim() : `${x.trim()}.`))
                  .join(' ')}
              </span>
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            {canCreate ? (
              <Link to="/studio/reel" className={buttonClass('primary', 'sm')}>
                <Reel aria-hidden />
                Make this reel
              </Link>
            ) : (
              <span className="text-[12px] text-muted">An owner or editor can make the reel.</span>
            )}
            {canCreate && (
              <span className="text-[12px] text-muted">Film the shots, then upload them.</span>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

/** One next post, shown as it would look on Instagram (the frame the Studio uses): the AI's
 * picture with its words and stickers, and the caption. Beside it the idea, where it was
 * learned, what to show, why it fits (folded), and a draft to create and review. */
function NextPostCard({
  i,
  n,
  them,
  onCreate,
}: {
  i: Idea
  n: number
  them: Account
  onCreate?: (i: Idea, caption: string, look: string) => void
}) {
  const { brand } = useActiveBrand()
  const { hex, accent, handle } = useBrandStyle()
  const look = lookOf(i.look, i.hook || i.title)
  const shots = i.shots ?? []
  const tags = i.hashtags ?? []
  const carousel = i.format === 'carousel_outline'
  const Icon = FORMAT_ICON[carousel ? 'carousel' : 'photo']
  const source = i.evidence.find((e) => e.username === them.handle.slice(1)) ?? i.evidence[0]
  const caption = i.caption || i.hook
  const post = [caption, tags.join(' ')].filter(Boolean).join('\n\n')
  return (
    <div className="@container">
      <div className="grid h-full gap-4 @lg:grid-cols-[minmax(0,190px)_minmax(0,1fr)] @2xl:grid-cols-[minmax(0,250px)_minmax(0,1fr)]">
        <figure aria-label="Post preview" className="m-0 w-full max-w-[280px] justify-self-center">
          <InstagramFrame
            brandId={brand?.id ?? ''}
            caption={post}
            media={
              <IdeaPicture
                look={look.look}
                has={look.has}
                words={look.words}
                picture={i.picture_url ?? null}
                accent={accent}
                handle={handle}
                product={i.product_name || 'Our product'}
                slides={carousel ? Math.max(shots.length, 2) : 1}
              />
            }
          />
          <figcaption className="mt-1.5 text-center text-[11.5px] text-muted">
            {i.picture_url ? 'Picture by AI' : 'The picture comes with the next analysis'}
          </figcaption>
        </figure>
        <div className="grid min-w-0 content-start gap-4">
          <div className="flex items-start gap-3">
            <span
              aria-hidden
              className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-sage-ink text-[14px] font-bold text-paper shadow-btn"
            >
              {n + 1}
            </span>
            <div className="min-w-0 flex-1 self-center">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-full bg-sage-soft px-2.5 py-0.5 text-[12px] font-semibold text-sage-ink">
                  <Icon aria-hidden className="size-3.5" />
                  {carousel ? 'Carousel' : 'Photo'}
                </span>
                {i.product_name && <Tag tone="amber">{i.product_name}</Tag>}
                {source && (
                  <a
                    href={source.permalink || undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-full bg-primary-soft px-2.5 py-0.5 text-[12px] font-medium text-primary-ink hover:underline"
                  >
                    Learned from @{source.username}
                    <ExternalLink aria-hidden className="size-3" />
                  </a>
                )}
              </div>
            </div>
          </div>

          {shots.length ? (
            <div className="grid gap-1.5">
              <Label>{carousel ? 'Slides' : 'What to show'}</Label>
              <ol
                aria-label={carousel ? 'Slides' : 'What to show'}
                className="m-0 grid list-none gap-1.5 p-0"
              >
                {shots.map((x, k) => (
                  <li key={k} className="flex gap-2 text-[13.5px] leading-snug">
                    <span className="grid size-5 shrink-0 place-items-center rounded-full bg-subtle text-[11px] font-bold text-ink-soft">
                      {k + 1}
                    </span>
                    {x}
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <p className="m-0 text-[13.5px] leading-snug text-ink-soft">{i.brief}</p>
          )}

          {(i.fits_brand || i.why) && (
            <details className="group rounded-[12px] bg-amber-soft/50 px-3 py-2">
              <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[12.5px] font-semibold text-amber-ink [&::-webkit-details-marker]:hidden">
                <Lightbulb aria-hidden className="size-3.5" />
                Why this idea
                <ChevronDown
                  aria-hidden
                  className="ml-auto size-4 transition-transform group-open:rotate-180"
                />
              </summary>
              <div className="mt-1.5 grid gap-1.5 text-[13px] leading-snug">
                {i.fits_brand && (
                  <p className="m-0">
                    <b className="font-semibold">
                      <BadgeCheck aria-hidden className="mr-1 inline size-3.5 align-[-2px]" />
                      Why it fits your brand:{' '}
                    </b>
                    {i.fits_brand}
                  </p>
                )}
                {i.why && (
                  <p className="m-0">
                    <b className="font-semibold">What worked for them: </b>
                    {i.why}
                  </p>
                )}
              </div>
            </details>
          )}

          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            {onCreate ? (
              <Button size="sm" onClick={() => onCreate(i, caption, lookBrief(look, hex))}>
                <FilePenLine aria-hidden />
                Create draft
              </Button>
            ) : (
              <span className="text-[12px] text-muted">An owner or editor can make a draft.</span>
            )}
            {post && <CopyButton text={post} label="Copy caption" />}
            {onCreate && (
              <span className="text-[12px] text-muted">You review it before posting.</span>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// ---------------- more details: every number ----------------
function Contender({ who, a }: { who: Who; a: Account }) {
  return (
    <div className="relative flex min-w-0 flex-col items-center text-center">
      <span
        className={cn(
          'rounded-full p-[3px] shadow-card',
          who === 'them'
            ? 'bg-linear-to-br from-primary to-primary-hi'
            : 'bg-linear-to-br from-sage to-sage-ink',
        )}
      >
        <span className="block rounded-full bg-paper p-[2px]">
          <BrandPicture name={a.name} src={a.picture} size="size-14 text-[20px]" />
        </span>
      </span>
      <b className="mt-2 max-w-full truncate text-[15px]">{a.name}</b>
      <span
        className={cn('mt-1 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold', SOFT[who])}
      >
        {who === 'you' ? 'You' : a.handle}
      </span>
    </div>
  )
}

function Header({
  them,
  you,
  t,
  y,
  analysedAt,
}: {
  them: Account
  you: Account
  t: AccountStats
  y: AccountStats | null
  analysedAt: string | null
}) {
  const s = score(t, y)
  const lead = leadWords(t, y, them.name)
  return (
    <section
      aria-label={`${them.name} vs you`}
      className="overflow-hidden rounded-[18px] border border-line bg-paper"
    >
      <div className="relative grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 overflow-hidden bg-linear-to-br from-primary-soft via-paper to-sage-soft px-4 pt-5 pb-4">
        <Contender who="them" a={them} />
        <span
          aria-hidden
          className="relative grid size-11 place-items-center rounded-full bg-ink text-[13px] font-black tracking-wide text-paper shadow-card ring-4 ring-paper"
        >
          VS
        </span>
        <Contender who="you" a={you} />
      </div>
      {lead && (
        <div className="border-t border-line px-4 py-3">
          <p className="m-0 flex items-center justify-center gap-2 text-center text-[14px]">
            <Crown aria-hidden className="size-4 shrink-0 text-amber-ink" />
            <span>{lead}</span>
          </p>
          {s.them !== s.you && (
            <div
              aria-hidden
              className="mx-auto mt-2 flex h-2 max-w-[320px] overflow-hidden rounded-full bg-subtle"
            >
              <span className="bg-primary" style={{ width: `${(s.them / s.of) * 100}%` }} />
              <span className="flex-1" />
              <span className="bg-sage" style={{ width: `${(s.you / s.of) * 100}%` }} />
            </div>
          )}
        </div>
      )}
      <ul
        aria-label="The numbers"
        className="m-0 grid list-none grid-cols-1 gap-2.5 border-t border-line bg-subtle/40 p-3 min-[560px]:grid-cols-3"
      >
        {METRICS.map((m) => (
          <TugRow key={m.id} m={m} t={t} y={y} name={them.name} />
        ))}
      </ul>
      <p className="m-0 border-t border-line px-4 py-2 text-center text-[12px] text-muted">
        {fromLine(t, analysedAt)}
        {!y && ' · Your numbers show after the next analysis.'}
      </p>
    </section>
  )
}

/** One number, them against you, as a tug of war: the bar is split by each side's share and
 * the one ahead is crowned. A number we can't read for a side leaves the bar empty. */
function TugRow({
  m,
  t,
  y,
  name,
}: {
  m: (typeof METRICS)[number]
  t: AccountStats
  y: AccountStats | null
  name: string
}) {
  const tn = m.get(t)
  const yn = y ? m.get(y) : null
  const lead = y ? ahead(tn, yn) : null
  const sum = (tn ?? 0) + (yn ?? 0)
  const known = tn != null && yn != null && sum > 0
  const Icon = METRIC_ICON[m.id]
  const side = (who: Who, n: number | null, label: string) => (
    <div className={cn('min-w-0', who === 'you' && 'text-right')}>
      <div
        className={cn(
          'flex items-center gap-1 text-[22px] leading-none font-bold tabular-nums',
          who === 'you' && 'justify-end',
        )}
      >
        {lead === who && <Crown aria-label="ahead" className="size-4 shrink-0 text-amber-ink" />}
        {n == null ? (
          <span className="text-[13px] font-semibold text-muted">Not available</span>
        ) : (
          m.show(n)
        )}
      </div>
      <div title={label} className="mt-1 truncate text-[11.5px] text-muted">
        {label}
      </div>
    </div>
  )
  return (
    <li aria-label={m.label} className="rounded-[16px] border border-line bg-paper p-3.5">
      <div className="flex items-center gap-2">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-amber-soft text-amber-ink">
          <Icon aria-hidden className="size-4" />
        </span>
        <div className="min-w-0">
          <div className="text-[13.5px] leading-tight font-semibold">{m.label}</div>
          <div className="text-[11.5px] leading-snug text-muted">{m.meaning}</div>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        {side('them', tn, name)}
        {side('you', yn, 'You')}
      </div>
      <div
        aria-hidden
        className="mt-2.5 flex h-2.5 gap-[2px] overflow-hidden rounded-full bg-subtle"
      >
        {known && tn > 0 && (
          <span
            className="rounded-full bg-primary"
            style={{ width: `${Math.max((tn / sum) * 100, 3)}%` }}
          />
        )}
        {known && yn > 0 && <span className="flex-1 rounded-full bg-sage" />}
      </div>
    </li>
  )
}

/** "43% more likes", "Usual likes": how a kind of post does against the usual post. */
function likesWord(rel: number) {
  const w = likesVs(rel).short
  return w === 'the same' ? 'Usual likes' : `${capFirst(w)} likes`
}

/** What an account posts, out of every 10 posts: an icon per post, grouped by kind. Each kind
 * says how its posts do against the account's usual post, the best one crowned; while its
 * posts have had no likes or comments, only what it posts. */
function PostMix({ who, name, s }: { who: Who; name: string; s: AccountStats | null }) {
  const you = who === 'you'
  const rows = s ? [...kindRows(s)].sort((a, b) => b.count - a.count) : []
  const best = bestKind(s, you)
  const tens = outOfTen(rows.map((r) => r.count))
  const whose = you ? 'your' : 'their'
  const title = you ? 'What you post' : `What ${name} posts`
  return (
    <section aria-label={title} className="rounded-[16px] border border-line bg-paper p-3.5">
      <h4 className="m-0 text-[14px] font-semibold">{title}</h4>
      {!rows.length ? (
        <p className="m-0 mt-2 text-[12.5px] text-muted">{best.why}</p>
      ) : (
        <>
          <p className="m-0 text-[11.5px] text-muted">Out of every 10 posts</p>
          <div
            role="img"
            aria-label={`Out of every 10 posts: ${rows
              .map((r, i) => `${tens[i]} ${tens[i] === 1 ? r.one : r.label.toLowerCase()}`)
              .join(', ')}`}
            className="mt-2.5 grid grid-cols-10 gap-1"
          >
            {rows.flatMap((r, i) => {
              const Icon = FORMAT_ICON[r.formats[0]!]
              return Array.from({ length: tens[i] ?? 0 }, (_, k) => (
                <span
                  key={`${r.id}-${k}`}
                  className={cn('grid aspect-square place-items-center rounded-[8px]', SOFT[who])}
                >
                  <Icon className="size-[55%]" />
                </span>
              ))
            })}
          </div>
          <ul
            aria-label={`Kinds of post for ${name}`}
            className="m-0 mt-3 grid list-none gap-1.5 p-0"
          >
            {rows.map((r) => {
              const Icon = FORMAT_ICON[r.formats[0]!]
              const top = !best.flat && best.row?.id === r.id
              return (
                <li key={r.id} className="flex items-center gap-2 text-[13px]">
                  <Icon aria-hidden className="size-4 shrink-0 text-ink-soft" />
                  <b>{r.label}</b>
                  <span className="text-[12px] text-muted">
                    {r.count} of {whose} {s!.posts} posts
                  </span>
                  {!best.flat && (
                    <span
                      title={capFirst(likesVs(r.relative, `${whose} average post`).full)}
                      className={cn(
                        'ml-auto inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold',
                        top ? 'bg-amber-soft text-amber-ink' : 'bg-subtle text-ink-soft',
                      )}
                    >
                      {top && <Crown aria-hidden className="size-3" />}
                      {likesWord(r.relative)}
                      {top && <span className="sr-only"> (works best)</span>}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
          {!best.flat && (
            <p className="m-0 mt-2 text-[11.5px] text-muted">
              Likes and comments, against {whose} usual post.
            </p>
          )}
        </>
      )}
    </section>
  )
}

// ---------------- more details: their news, and your move back ----------------
const BAND: Record<MoveTone, string> = {
  amber: 'from-amber-soft to-paper text-amber-ink',
  wine: 'from-primary-soft to-paper text-primary-ink',
  sage: 'from-sage-soft to-paper text-sage-ink',
  red: 'from-red-soft to-paper text-red-ink',
  plain: 'from-subtle to-paper text-ink-soft',
}

/** Their news as a timeline, newest first: what they did, and your move back beside it. */
function Moves({ them, moves }: { them: Account; moves: CompetitorMove[] }) {
  if (!moves.length) {
    return <Later>No news about {them.name} lately. We look again at the next analysis.</Later>
  }
  return (
    <ol aria-label={`${them.name}’s recent moves`} className="m-0 grid list-none gap-5 p-0">
      {moves.map((m, i) => {
        const { icon: Icon, label, tone } = MOVE[m.kind]
        const tip = m.for_you && m.for_you !== '-' ? m.for_you : ''
        const link = m.post?.permalink ?? m.sources[0]?.url
        return (
          <li
            key={`${m.headline}-${i}`}
            aria-label={m.headline}
            className="relative grid gap-3 pl-13 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]"
          >
            {i < moves.length - 1 && (
              <span aria-hidden className="absolute top-11 -bottom-5 left-[19px] w-0.5 bg-line" />
            )}
            <span
              aria-hidden
              className={cn(
                'absolute top-0 left-0 grid size-10 place-items-center rounded-full bg-linear-to-br shadow-card ring-4 ring-paper',
                BAND[tone],
              )}
            >
              <Icon className="size-[18px]" />
            </span>
            <div className="rounded-[16px] border border-line bg-paper p-3.5">
              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                <span
                  className={cn(
                    'rounded-full bg-linear-to-br px-2.5 py-0.5 font-semibold',
                    BAND[tone],
                  )}
                >
                  {label}
                </span>
                {m.date && <span className="text-muted">{moveDate(m.date)}</span>}
              </div>
              <Label className="mt-2.5 text-muted">What they did</Label>
              <b className="mt-0.5 block text-[15px] leading-snug">{m.headline}</b>
              {m.detail && m.detail !== m.headline && (
                <p className="m-0 mt-1 line-clamp-3 text-[12.5px] leading-snug text-ink-soft">
                  {m.detail}
                </p>
              )}
              {link && (
                <a
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1.5 inline-flex w-fit items-center gap-1 text-[12px] font-medium text-primary-ink"
                >
                  <ExternalLink aria-hidden className="size-3" />
                  {m.post ? 'See their post' : 'Read the news'}
                </a>
              )}
            </div>
            {tip && (
              <div className="rounded-[16px] bg-sage-soft p-3.5 text-sage-ink">
                <Label className="text-sage-ink">
                  <ArrowRight aria-hidden className="size-3.5" />
                  Your move
                </Label>
                <p className="m-0 mt-1 text-[14px] leading-snug font-semibold">{tip}</p>
              </div>
            )}
          </li>
        )
      })}
    </ol>
  )
}
