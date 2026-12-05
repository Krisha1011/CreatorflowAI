/** Phase 2 of the Competitors page: what the followed competitors post, what they do that
 * we don't, and post ideas for our brand. Every point links back to the posts behind it. */
import { BarChart3, Lightbulb, RefreshCw, Sparkles } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import { Button, Card, CardTitle, SkeletonCard, Tag, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { formatCompact, formatDateTime, formatRelative } from '@/lib/format'
import { can } from '@/lib/permissions'
import { useAnalyseCompetitors, useCompetitorInsights, useUpdateIdea } from '@/lib/queries'
import type {
  AccountStats,
  CompetitorInsight,
  CompetitorInsights,
  ContentIdea,
  InsightPoint,
} from '@/lib/types'
import { ideaToStudio } from './ideas'

const FORMAT_NAME: Record<string, string> = {
  reel: 'Reels',
  carousel: 'Carousels',
  photo: 'Photos',
  video: 'Videos',
}
const IDEA_FORMAT: Record<ContentIdea['format'], string> = {
  social_caption: 'Post',
  carousel_outline: 'Carousel',
}

function errorText(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.message : fallback
}

export function InsightsSection({ brandId, owner }: { brandId: string; owner: boolean }) {
  const { data, isPending } = useCompetitorInsights(brandId)
  if (isPending) return <SkeletonCard lines={3} />
  if (!data) return null
  const running = data.run?.status === 'queued' || data.run?.status === 'running'
  const ideas = data.ideas
  return (
    <>
      <AnalyseCard data={data} brandId={brandId} owner={owner} running={running} />
      {!!data.gaps.length && <Gaps data={data} />}
      {!!ideas.length && <Ideas ideas={ideas} brandId={brandId} />}
      {!!data.competitors.length && (
        <section aria-label="What each competitor posts">
          <h2 className="m-0 mb-2 text-[14px] font-semibold">What each competitor posts</h2>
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
  const wait = data.next_analysis_at
  const failed = data.run?.status === 'failed' ? data.run.error : null

  function start() {
    analyse.mutate(undefined, {
      onError: (e) => toast.error(errorText(e, 'Could not start the analysis')),
    })
  }

  let line: string
  if (running)
    line = 'Reading their latest posts and looking for what works. This takes about a minute.'
  else if (!data.analysed_at)
    line = owner
      ? 'See what your competitors post, what works for them, and get post ideas for your brand.'
      : 'The owner can analyse the competitors you follow to get post ideas.'
  else if (data.stale)
    line = `You follow different competitors now. Analyse again to update (last time ${formatRelative(data.analysed_at)}).`
  else line = `Last analysed ${formatRelative(data.analysed_at)}, from their last 25 posts each.`

  return (
    <Card>
      <CardTitle
        icon={<BarChart3 />}
        tone="sage"
        title="Learn from their posts"
        subtitle="We count what works for each competitor, then suggest ideas in your own voice."
        className="mb-3"
      />
      <p role={running ? 'status' : undefined} className="m-0 mb-3 text-[13px]">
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
      {owner && wait && !running && (
        <p className="m-0 mt-1.5 text-[12.5px] text-muted">
          Again after {formatDateTime(wait)}, or sooner if you follow someone else.
        </p>
      )}
      {failed && !running && (
        <p role="alert" className="m-0 mt-3 text-[13px] text-red-ink">
          The last analysis stopped: {failed}
        </p>
      )}
    </Card>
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

function Ideas({ ideas, brandId }: { ideas: ContentIdea[]; brandId: string }) {
  const fresh = ideas.filter((i) => i.status === 'new').length
  return (
    <section id="ideas" aria-label="Post ideas">
      <h2 className="m-0 mb-2 flex items-center gap-2 text-[14px] font-semibold">
        <Lightbulb aria-hidden className="size-4 text-amber-ink" />
        Post ideas for you {fresh > 0 && <Tag tone="amber">{fresh} new</Tag>}
      </h2>
      <ul className="m-0 grid list-none gap-2.5 p-0">
        {ideas.map((i) => (
          <IdeaCard key={i.id} idea={i} brandId={brandId} />
        ))}
      </ul>
    </section>
  )
}

function IdeaCard({ idea, brandId }: { idea: ContentIdea; brandId: string }) {
  const ws = useActiveWorkspace()
  const navigate = useNavigate()
  const update = useUpdateIdea(brandId)
  const canCreate = can(ws?.role, 'content.create')
  const used = idea.status === 'used'

  function hide() {
    update.mutate(
      { id: idea.id, status: 'dismissed' },
      {
        onSuccess: () => toast.success('Idea hidden'),
        onError: (e) => toast.error(errorText(e, 'Could not hide that idea')),
      },
    )
  }

  return (
    <li
      aria-label={idea.title}
      className={`rounded-[14px] border border-line bg-paper p-3.5 ${used ? 'opacity-75' : ''}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-[14px]">{idea.title}</b>
        <Tag tone="teal">{IDEA_FORMAT[idea.format]}</Tag>
        {idea.product_name && <Tag tone="primary">{idea.product_name}</Tag>}
        {used && <Tag tone="gray">Used</Tag>}
      </div>
      {idea.hook && <p className="m-0 mt-1.5 text-[13px] font-medium">“{idea.hook}”</p>}
      <p className="m-0 mt-1 text-[13px]">{idea.brief}</p>
      {idea.why && idea.why !== '-' && (
        <p className="m-0 mt-1.5 text-[12.5px] text-muted">
          <span className="font-medium">Why:</span> {idea.why}
        </p>
      )}
      {!!idea.evidence.length && (
        <p className="m-0 mt-1 text-[12.5px] text-muted">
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
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {canCreate && (
          <Button
            size="sm"
            variant={used ? 'light' : 'primary'}
            onClick={() => void navigate('/studio', { state: { idea: ideaToStudio(idea) } })}
          >
            {used ? 'Create another' : 'Create post'}
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={update.isPending} onClick={hide}>
          Not for us
        </Button>
      </div>
    </li>
  )
}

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
        {!!s.top.length && (
          <div>
            <div className="text-[12px] font-semibold text-ink-soft">Their best recent posts</div>
            <ol className="m-0 mt-0.5 grid list-none gap-1 p-0 text-[12.5px]">
              {s.top.map((p) => (
                <li key={p.permalink} className="flex gap-2">
                  <span className="w-12 shrink-0 text-muted">post {p.n}</span>
                  <a
                    href={p.permalink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-w-0 flex-1 truncate underline"
                  >
                    {FORMAT_NAME[p.format]?.replace(/s$/, '')} · {p.relative.toFixed(1)}× usual
                    {p.caption && ` · ${p.caption}`}
                  </a>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </details>
  )
}
