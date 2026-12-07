/** The Competitors page's insights: headline numbers, ready-made posts to pick from, what
 * competitors are doing (signings, launches...), charts and their best posts. The long
 * details stay folded away. A ready-made post only goes to Content when someone picks it. */
import {
  CalendarDays,
  ExternalLink,
  Handshake,
  Images,
  Lightbulb,
  Megaphone,
  RefreshCw,
  Rocket,
  ShoppingBag,
  Sparkles,
  Star,
  Store,
  Tag as TagIcon,
  Trophy,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import { Button, Card, CardTitle, SkeletonCard, Tag, toast } from '@/components/ui'
import { ContentDrawer } from '@/features/content/ContentDrawer'
import { ApiError } from '@/lib/api'
import { formatCompact, formatDateTime, formatRelative } from '@/lib/format'
import { can } from '@/lib/permissions'
import {
  useAnalyseCompetitors,
  useBrandAssets,
  useCompetitorInsights,
  useUpdateIdea,
  useUseIdea,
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
import { FORMAT_NAME, takeaways } from './takeaways'

const IDEA_FORMAT: Record<ContentIdea['format'], string> = {
  social_caption: 'Post',
  carousel_outline: 'Carousel',
}

function errorText(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.message : fallback
}

export function InsightsSection({ brandId, owner }: { brandId: string; owner: boolean }) {
  const { data, isPending } = useCompetitorInsights(brandId)
  // The picked post opens here, so it stays open when it leaves the ready-made list.
  const [open, setOpen] = useState<string | null>(null)
  if (isPending) return <SkeletonCard lines={3} />
  if (!data) return null
  const running = data.run?.status === 'queued' || data.run?.status === 'running'
  const ready = data.ideas.filter((i) => i.draft && i.status === 'new')
  const more = data.ideas.filter((i) => !ready.includes(i))
  return (
    <>
      <AnalyseCard data={data} brandId={brandId} owner={owner} running={running} />
      {data.analysed_at && <Takeaways data={data} />}
      {!!ready.length && <ReadyPosts ideas={ready} brandId={brandId} onOpen={setOpen} />}
      <ContentDrawer contentId={open} onClose={() => setOpen(null)} />
      {!!data.moves.length && <Moves moves={data.moves} suggestions={data.search_suggestions} />}
      {!!data.competitors.length && (
        <div className="grid gap-4 min-[900px]:grid-cols-2">
          <FormatChart data={data} />
          <PostingChart data={data} />
        </div>
      )}
      {!!data.competitors.length && <BestPosts data={data} />}
      {!!more.length && <MoreIdeas ideas={more} brandId={brandId} onOpen={setOpen} />}
      {!!data.gaps.length && <Gaps data={data} />}
      {!!data.competitors.length && (
        <section aria-label="What each competitor posts">
          <h2 className="m-0 mb-2 text-[14px] font-semibold">All the details</h2>
          <div className="grid gap-2">
            {data.own && (
              <AccountDetails title={`You (@${data.own.username})`} stats={data.own.stats} />
            )}
            {data.competitors.map((c) => (
              <CompetitorDetails key={c.competitor_id} c={c} />
            ))}
          </div>
        </section>
      )}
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
  if (running)
    line =
      'Reading their latest posts and news, and writing posts for you. This takes a minute or two.'
  else if (!data.analysed_at)
    line = owner
      ? 'See what works for your competitors and what they are up to, and get ready-made posts for your brand.'
      : 'The owner can analyse the competitors you follow to get ready-made posts.'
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

function Takeaways({ data }: { data: CompetitorInsights }) {
  const tiles = takeaways(data)
  if (!tiles.length) return null
  return (
    <ul
      aria-label="Takeaways"
      className="m-0 grid list-none grid-cols-2 gap-2.5 p-0 min-[760px]:grid-cols-4"
    >
      {tiles.map((t) => (
        <li key={t.id} className="rounded-[14px] border border-line bg-paper p-3.5">
          <div className="font-display text-[22px] leading-tight font-semibold">{t.value}</div>
          <div className="mt-1 text-[12.5px] text-muted">{t.label}</div>
        </li>
      ))}
    </ul>
  )
}

// ---------------- ready-made posts ----------------
function ReadyPosts({
  ideas,
  brandId,
  onOpen,
}: {
  ideas: ContentIdea[]
  brandId: string
  onOpen: (contentId: string) => void
}) {
  const photos = Object.fromEntries(
    (useBrandAssets(brandId).data ?? []).map((a) => [a.id, a.thumb_url]),
  )
  return (
    <section id="ready" aria-label="Ready-made posts">
      <h2 className="m-0 mb-1 flex items-center gap-2 text-[14px] font-semibold">
        <Sparkles aria-hidden className="size-4 text-amber-ink" />
        Ready-made posts for you
      </h2>
      <p className="m-0 mb-2.5 text-[12.5px] text-muted">
        Written in your voice from what works for your competitors. Pick one and it goes to Content,
        where its image is made and you send it for approval.
      </p>
      <ul className="m-0 grid list-none gap-3 p-0 min-[760px]:grid-cols-3">
        {ideas.map((i) => (
          <ReadyCard
            key={i.id}
            idea={i}
            brandId={brandId}
            photo={i.product_id ? photos[i.product_id] : undefined}
            onOpen={onOpen}
          />
        ))}
      </ul>
    </section>
  )
}

function ReadyCard({
  idea,
  brandId,
  photo,
  onOpen,
}: {
  idea: ContentIdea
  brandId: string
  photo: string | undefined
  onOpen: (contentId: string) => void
}) {
  const ws = useActiveWorkspace()
  const canCreate = can(ws?.role, 'content.create')
  const use = useUseIdea(brandId)
  const update = useUpdateIdea(brandId)
  const post = idea.draft!.payload
  const problems = idea.draft!.validation.errors
  const slides = post.slides?.length ?? 0

  function pick() {
    use.mutate(idea.id, {
      onSuccess: ({ content_id }) => {
        toast.success('Added to Content. Its image is being made.')
        onOpen(content_id)
      },
      onError: (e) => toast.error(errorText(e, 'Could not use this post')),
    })
  }

  function hide() {
    update.mutate(
      { id: idea.id, status: 'dismissed' },
      {
        onSuccess: () => toast.success('Post hidden'),
        onError: (e) => toast.error(errorText(e, 'Could not hide that post')),
      },
    )
  }

  return (
    <li
      aria-label={idea.title}
      className="flex flex-col overflow-hidden rounded-[14px] border border-line bg-paper"
    >
      <div className="relative aspect-[4/3] overflow-hidden bg-[radial-gradient(120%_90%_at_20%_15%,var(--color-glow-3),transparent_60%),radial-gradient(90%_80%_at_85%_90%,var(--color-glow-1),transparent_60%),var(--color-glow-2)]">
        {photo && <img src={photo} alt="" className="size-full object-cover" />}
        <div className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/60 to-transparent p-3 pt-8">
          <p className="m-0 line-clamp-2 text-[14px] leading-snug font-semibold text-white">
            {post.hook}
          </p>
        </div>
        <span className="absolute top-2 left-2 flex gap-1">
          <Tag tone="ink">
            {IDEA_FORMAT[idea.format]}
            {slides ? ` · ${slides} slides` : ''}
          </Tag>
          {problems.length > 0 && (
            <Tag tone="red" title={problems.map((p) => p.message).join(' ')}>
              Needs a fix
            </Tag>
          )}
        </span>
      </div>
      <div className="flex flex-1 flex-col p-3">
        <p className="m-0 line-clamp-3 text-[13px]">{post.body || post.slides?.[0]?.text}</p>
        {!!post.hashtags.length && (
          <p className="m-0 mt-1 line-clamp-1 text-[12px] text-muted">{post.hashtags.join(' ')}</p>
        )}
        <details className="mt-1.5">
          <summary className="cursor-pointer text-[12px] text-muted select-none">
            Read it all · why this post
          </summary>
          <div className="mt-1.5 grid gap-1.5 text-[12.5px]">
            {post.body && <p className="m-0 whitespace-pre-line">{post.body}</p>}
            {post.slides?.map((s, n) => (
              <p key={n} className="m-0">
                <b>
                  {n + 1}. {s.heading}
                </b>{' '}
                {s.text}
              </p>
            ))}
            {post.cta && <p className="m-0 font-medium">{post.cta}</p>}
            {idea.why && idea.why !== '-' && (
              <p className="m-0 text-muted">
                <span className="font-medium">Why:</span> {idea.why}
              </p>
            )}
            <Evidence idea={idea} />
          </div>
        </details>
        {canCreate && (
          <div className="mt-auto flex flex-wrap gap-2 pt-3">
            <Button size="sm" loading={use.isPending} onClick={pick}>
              Use this post
            </Button>
            <Button size="sm" variant="ghost" disabled={update.isPending} onClick={hide}>
              Not for us
            </Button>
          </div>
        )}
      </div>
    </li>
  )
}

function Evidence({ idea }: { idea: ContentIdea }) {
  if (!idea.evidence.length) return null
  return (
    <p className="m-0 text-muted">
      <span className="font-medium">Based on:</span>{' '}
      {idea.evidence.map((e, n) => (
        <span key={e.permalink}>
          {n > 0 && ' · '}
          <a href={e.permalink} target="_blank" rel="noopener noreferrer" className="underline">
            {e.text}
          </a>
        </span>
      ))}
    </p>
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

function Moves({ moves, suggestions }: { moves: CompetitorMove[]; suggestions?: string }) {
  return (
    <section aria-label="What they are doing">
      <h2 className="m-0 mb-1 text-[14px] font-semibold">What they are doing</h2>
      <p className="m-0 mb-2.5 text-[12.5px] text-muted">
        Signings, sponsorships, launches and campaigns from the news and their posts, with what you
        could do.
      </p>
      <ul className="m-0 grid list-none gap-2.5 p-0 min-[760px]:grid-cols-2">
        {moves.map((m) => {
          const { icon: Icon, label } = MOVE[m.kind]
          return (
            <li
              key={`${m.username}-${m.headline}`}
              aria-label={m.headline}
              className="flex gap-3 rounded-[14px] border border-line bg-paper p-3.5"
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft text-primary-ink">
                <Icon aria-hidden className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[12px] text-muted">
                  @{m.username} · {label}
                  {m.date && ` · ${moveDate(m.date)}`}
                </div>
                <b className="text-[14px]">{m.headline}</b>
                {m.detail && <p className="m-0 mt-0.5 text-[12.5px] text-muted">{m.detail}</p>}
                {m.for_you && m.for_you !== '-' && (
                  <p className="m-0 mt-2 rounded-[10px] bg-sage-soft px-2.5 py-1.5 text-[12.5px] text-sage-ink">
                    <span className="font-semibold">Your move:</span> {m.for_you}
                  </p>
                )}
                <p className="m-0 mt-1.5 flex flex-wrap gap-x-3 text-[12px]">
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
              </div>
            </li>
          )
        })}
      </ul>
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
        subtitle="The number is engagement compared with the account's usual"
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

// ---------------- more ideas (no ready-made post) ----------------
function MoreIdeas({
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
    <section id="ideas" aria-label="More post ideas">
      <h2 className="m-0 mb-2 flex items-center gap-2 text-[14px] font-semibold">
        <Lightbulb aria-hidden className="size-4 text-amber-ink" />
        More ideas
      </h2>
      <ul className="m-0 grid list-none gap-2 p-0">
        {ideas.map((i) => {
          const used = i.status === 'used'
          return (
            <li
              key={i.id}
              aria-label={i.title}
              className="flex flex-wrap items-center gap-2 rounded-[12px] border border-line bg-paper px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <b className="text-[13.5px]">{i.title}</b>{' '}
                <Tag tone="teal">{IDEA_FORMAT[i.format]}</Tag> {used && <Tag tone="gray">Used</Tag>}
                {i.hook && <p className="m-0 mt-0.5 text-[12.5px] text-muted">“{i.hook}”</p>}
              </div>
              {used && i.content_id && (
                <Button size="sm" variant="light" onClick={() => onOpen(i.content_id!)}>
                  Open post
                </Button>
              )}
              {canCreate && !used && (
                <Button
                  size="sm"
                  variant="light"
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
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Gaps({ data }: { data: CompetitorInsights }) {
  return (
    <Card>
      <CardTitle
        icon={<Sparkles />}
        tone="amber"
        title="What they do that you don’t"
        subtitle={data.own ? `Compared with @${data.own.username}` : undefined}
        className="mb-2"
      />
      <ul aria-label="Gaps" className="m-0 grid gap-1.5 pl-5 text-[13px]">
        {data.gaps.map((g) => (
          <li key={g.text}>
            {g.text}
            {!!g.usernames.length && (
              <span className="text-muted"> · {g.usernames.map((u) => `@${u}`).join(', ')}</span>
            )}
          </li>
        ))}
      </ul>
    </Card>
  )
}

// ---------------- folded details ----------------
function pct(n: number | null | undefined) {
  return n === null || n === undefined ? '—' : `${Math.round(n * 100)}%`
}

function summary(s: AccountStats) {
  const parts = []
  if (s.posts_per_week !== null) parts.push(`${s.posts_per_week} posts a week`)
  if (s.best_format) {
    const rel = s.formats[s.best_format]?.relative
    parts.push(`best: ${FORMAT_NAME[s.best_format]}${rel ? ` (${rel.toFixed(1)}×)` : ''}`)
  }
  if (s.engagement_rate !== null) parts.push(`${pct(s.engagement_rate)} engagement`)
  return parts.join(' · ')
}

function Stats({ s }: { s: AccountStats }) {
  const formats = Object.entries(s.formats).sort((a, b) => b[1].count - a[1].count)
  return (
    <dl className="m-0 grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-[12.5px]">
      <dt className="text-muted">Formats</dt>
      <dd className="m-0">
        {formats.length
          ? formats
              .map(
                ([f, v]) =>
                  `${FORMAT_NAME[f] ?? f} ${pct(v.share)} (${v.relative.toFixed(1)}× usual)`,
              )
              .join(' · ')
          : '—'}
      </dd>
      {!!s.top_days.length && (
        <>
          <dt className="text-muted">Busiest days</dt>
          <dd className="m-0">{s.top_days.join(', ')}</dd>
        </>
      )}
      <dt className="text-muted">Captions</dt>
      <dd className="m-0">
        {s.caption_words ?? '—'} words, {pct(s.question_share)} ask a question,{' '}
        {s.hashtags_per_post ?? 0} hashtags a post
        {!!s.top_hashtags.length && ` (${s.top_hashtags.slice(0, 5).join(' ')})`}
      </dd>
    </dl>
  )
}

function AccountDetails({ title, stats }: { title: string; stats: AccountStats }) {
  return (
    <details className="rounded-[12px] border border-line bg-paper px-3.5 py-2.5">
      <summary className="cursor-pointer text-[13px] select-none">
        <b>{title}</b>{' '}
        <span className="text-muted">· {summary(stats) || `${stats.posts} posts`}</span>
      </summary>
      <div className="mt-2.5">
        <Stats s={stats} />
      </div>
    </details>
  )
}

function Points({ label, items }: { label: string; items: InsightPoint[] }) {
  if (!items.length) return null
  return (
    <div>
      <div className="text-[12px] font-semibold text-ink-soft">{label}</div>
      <ul className="m-0 mt-0.5 grid gap-0.5 pl-5 text-[13px]">
        {items.map((p) => (
          <li key={p.text}>
            {p.text} <span className="text-muted">(posts {p.posts.join(', ')})</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function CompetitorDetails({ c }: { c: CompetitorInsight }) {
  const s = c.stats
  return (
    <details className="rounded-[12px] border border-line bg-paper px-3.5 py-2.5">
      <summary className="cursor-pointer text-[13px] select-none">
        <b>@{c.username}</b>{' '}
        <span className="text-muted">
          · {formatCompact(s.followers)} followers
          {summary(s) && ` · ${summary(s)}`}
        </span>
      </summary>
      <div className="mt-2.5 grid gap-2.5">
        <Stats s={s} />
        <Points label="Themes" items={c.themes} />
        <Points label="Hooks" items={c.hooks} />
        <Points label="Offers" items={c.offers} />
        {(c.tone || c.visual_style) && (
          <p className="m-0 text-[13px]">
            {c.tone && (
              <>
                <span className="font-medium">Tone:</span> {c.tone}{' '}
              </>
            )}
            {c.visual_style && (
              <>
                <span className="font-medium">Look:</span> {c.visual_style}
              </>
            )}
          </p>
        )}
      </div>
    </details>
  )
}
