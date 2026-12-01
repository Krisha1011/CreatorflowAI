import { ChartLine, Plug } from 'lucide-react'
import { useState } from 'react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { useActiveWorkspace } from '@/app/auth'
import {
  Card,
  CardTitle,
  EmptyState,
  ErrorState,
  Field,
  Note,
  PageHeader,
  ProgressBar,
  RowItem,
  Select,
  SkeletonCard,
  StatCard,
  StatusBadge,
  Tag,
} from '@/components/ui'
import {
  FORMAT_LABEL,
  PLATFORM_LABEL,
  STATUS_LABEL,
  formatChange,
  formatDateTime,
  formatNumber,
} from '@/lib/format'
import { useAnalytics } from '@/lib/queries'
import type { Analytics, ContentFormat, ContentStatus, Kpi } from '@/lib/types'
import { FormatIcon } from '@/components/ui/FormatIcon'

// Theme tokens, so the charts follow light and dark mode.
const CREATED = 'var(--color-primary)'
const PUBLISHED = 'var(--color-sage)'
const GRID = 'var(--color-line)'
const tick = { fill: 'var(--color-muted)', fontSize: 11.5 }
const tooltipStyle = {
  borderRadius: 12,
  border: '1px solid var(--color-line)',
  background: 'var(--color-paper)',
  color: 'var(--color-ink)',
  boxShadow: 'var(--cf-shadow-pop)',
  fontSize: 12.5,
}

const formatName = (f: string) => FORMAT_LABEL[f as ContentFormat] ?? f.replace(/_/g, ' ')

function shortDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
}

function KpiCard({ k, loading }: { k: Kpi | null; loading: boolean }) {
  if (!k) return <StatCard label="Loading" value="" loading={loading} />
  const empty = k.value === null
  const value = empty ? '—' : k.unit === 'h' ? `${k.value} h` : formatNumber(k.value!)
  // Faster approvals are better, so a drop in hours counts as "up".
  const better =
    k.change_pct === null ? null : k.key === 'review_hours' ? k.change_pct <= 0 : k.change_pct >= 0
  return (
    <StatCard
      label={k.label}
      value={value}
      foot={
        empty
          ? 'Nothing approved in this period'
          : k.change_pct === null
            ? 'No earlier period to compare'
            : `${formatChange(k.change_pct)} vs the period before`
      }
      trend={better === null ? 'neutral' : better ? 'up' : 'down'}
    />
  )
}

function ActivityChart({ data }: { data: Analytics }) {
  const rows = data.timeseries
  const created = rows.reduce((s, d) => s + d.created, 0)
  const published = rows.reduce((s, d) => s + d.published, 0)
  return (
    <Card>
      <CardTitle
        title="Posts created and published"
        action={<Tag tone="gray">Last {data.period_days} days</Tag>}
      />
      {created + published === 0 ? (
        <EmptyState
          icon={<ChartLine />}
          title="No activity in this period"
          description="Posts you create and publish appear here day by day."
        />
      ) : (
        <>
          <div
            role="img"
            aria-label={`Area chart of posts per day over the last ${data.period_days} days: ${created} created and ${published} published in total.`}
            className="h-64 w-full"
          >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={rows} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="createdFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={CREATED} stopOpacity={0.25} />
                    <stop offset="100%" stopColor={CREATED} stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="publishedFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={PUBLISHED} stopOpacity={0.25} />
                    <stop offset="100%" stopColor={PUBLISHED} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis
                  dataKey="date"
                  tickFormatter={shortDate}
                  tick={tick}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={24}
                />
                <YAxis allowDecimals={false} tick={tick} tickLine={false} axisLine={false} />
                <Tooltip labelFormatter={(l) => shortDate(String(l))} contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 12.5 }} />
                <Area
                  type="monotone"
                  dataKey="created"
                  name="Created"
                  stroke={CREATED}
                  strokeWidth={2}
                  fill="url(#createdFill)"
                />
                <Area
                  type="monotone"
                  dataKey="published"
                  name="Published"
                  stroke={PUBLISHED}
                  strokeWidth={2}
                  fill="url(#publishedFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <table className="sr-only">
            <caption>Posts created and published per day</caption>
            <thead>
              <tr>
                <th>Date</th>
                <th>Created</th>
                <th>Published</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.date}>
                  <td>{d.date}</td>
                  <td>{d.created}</td>
                  <td>{d.published}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Card>
  )
}

function FormatCard({ data }: { data: Analytics }) {
  const max = Math.max(1, ...data.by_format.map((f) => f.created))
  return (
    <Card>
      <CardTitle title="By content format" />
      {data.by_format.length ? (
        data.by_format.map((f) => (
          <ProgressBar
            key={f.format}
            label={formatName(f.format)}
            value={(f.created / max) * 100}
            valueLabel={`${f.created} created · ${f.published} published`}
          />
        ))
      ) : (
        <EmptyState title="No posts in this period" />
      )}
    </Card>
  )
}

function ChannelCard({ data }: { data: Analytics }) {
  const rows = data.by_channel.map((c) => ({
    name: PLATFORM_LABEL[c.platform],
    created: c.created,
    published: c.published,
  }))
  return (
    <Card>
      <CardTitle title="By channel" />
      {rows.length ? (
        <>
          <div
            role="img"
            aria-label={`Bar chart of posts by channel: ${rows
              .map((r) => `${r.name} ${r.created} created, ${r.published} published`)
              .join('; ')}.`}
            className="h-56 w-full"
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="name" tick={tick} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={tick} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 12.5 }} />
                <Bar dataKey="created" name="Created" fill={CREATED} radius={[6, 6, 0, 0]} />
                <Bar dataKey="published" name="Published" fill={PUBLISHED} radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <ul className="sr-only">
            {rows.map((r) => (
              <li key={r.name}>
                {r.name}: {r.created} created, {r.published} published
              </li>
            ))}
          </ul>
        </>
      ) : (
        <EmptyState title="No posts in this period" />
      )}
    </Card>
  )
}

function PipelineCard({ data }: { data: Analytics }) {
  return (
    <Card>
      <CardTitle title="Where every post is now" />
      <ul aria-label="Posts by status" className="m-0 grid list-none gap-2 p-0">
        {data.pipeline.map((p) => (
          <li key={p.status} className="flex items-center justify-between gap-2 text-[13px]">
            <StatusBadge status={p.status as ContentStatus} />
            <b>
              {p.count}
              <span className="sr-only"> {STATUS_LABEL[p.status as ContentStatus]}</span>
            </b>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function AiCard({ data }: { data: Analytics }) {
  const { ai } = data
  return (
    <Card>
      <CardTitle title="AI usage" action={<Tag tone="rose">Last {data.period_days} days</Tag>} />
      <dl className="m-0 grid grid-cols-2 gap-3">
        {[
          ['Agent runs', formatNumber(ai.agent_runs)],
          ['LLM calls', formatNumber(ai.llm_calls)],
          ['Tokens', formatNumber(ai.tokens)],
          ['Estimated cost', `$${ai.cost_usd.toFixed(3)}`],
        ].map(([k, v]) => (
          <div key={k} className="rounded-md bg-bg p-3">
            <dt className="text-[11.5px] text-muted">{k}</dt>
            <dd className="font-display m-0 text-[18px] font-semibold">{v}</dd>
          </div>
        ))}
      </dl>
      <Note>Cost is estimated from the model&apos;s published per-token prices.</Note>
    </Card>
  )
}

function RecentPublished({ data }: { data: Analytics }) {
  const ws = useActiveWorkspace()
  return (
    <Card>
      <CardTitle title="Recently published" />
      {data.recent_published.length ? (
        data.recent_published.map((c) => (
          <RowItem
            key={c.id}
            icon={<FormatIcon format={c.format} />}
            title={c.title}
            subtitle={`${PLATFORM_LABEL[c.platform]} · ${
              c.published_at ? formatDateTime(c.published_at, ws?.timezone) : ''
            }`}
            trailing={<StatusBadge status={c.status} />}
          />
        ))
      ) : (
        <EmptyState
          title="Nothing published yet"
          description="Scheduled posts appear here once the publisher posts them."
        />
      )}
    </Card>
  )
}

/** Reach, interactions and engagement need real platform data, which doesn't exist yet. */
function EngagementCard() {
  return (
    <Card>
      <CardTitle title="Reach and engagement" />
      <EmptyState
        icon={<Plug />}
        title="Connect your accounts to see this"
        description="Publishing is simulated for now, so nothing is measured on Instagram or LinkedIn yet. Reach, interactions and engagement appear here once real accounts are connected."
      />
    </Card>
  )
}

export function AnalyticsPage() {
  const [days, setDays] = useState(30)
  const { data, isPending, error, refetch } = useAnalytics(days)
  return (
    <>
      <PageHeader
        eyebrow="Learn from every post"
        title="AI Content Analytics"
        subtitle="Real activity from your workspace: what you create, how fast it's approved, what's published."
        action={<Tag tone="sage">Live workspace data</Tag>}
      />
      <div className="flex justify-end">
        <Field label="Period" className="my-0 w-40">
          <Select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </Select>
        </Field>
      </div>
      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} className="my-[18px]" />
      ) : (
        <div className="my-[18px] grid grid-cols-2 gap-4 min-[950px]:grid-cols-4">
          {(data?.kpis ?? [null, null, null, null]).map((k, i) => (
            <KpiCard key={k?.key ?? i} k={k} loading={isPending} />
          ))}
        </div>
      )}
      {isPending ? (
        <div className="grid grid-cols-1 gap-4 min-[950px]:grid-cols-[1.25fr_1fr]">
          <SkeletonCard lines={6} />
          <SkeletonCard lines={6} />
        </div>
      ) : (
        data && (
          <>
            <div className="grid grid-cols-1 gap-4 min-[950px]:grid-cols-[1.25fr_1fr]">
              <ActivityChart data={data} />
              <FormatCard data={data} />
              <ChannelCard data={data} />
              <PipelineCard data={data} />
              <AiCard data={data} />
              <EngagementCard />
            </div>
            <div className="mt-4">
              <RecentPublished data={data} />
            </div>
          </>
        )
      )}
    </>
  )
}
