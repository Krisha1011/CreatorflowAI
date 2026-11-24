import { useState } from 'react'
import { useNavigate } from 'react-router'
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
import {
  Button,
  Card,
  CardTitle,
  EmptyState,
  ErrorState,
  Field,
  Note,
  PageHeader,
  ProgressBar,
  Select,
  SkeletonCard,
  StatCard,
  Tag,
  type TagTone,
} from '@/components/ui'
import { PLATFORM_LABEL, formatChange, formatCompact, formatNumber, formatPct } from '@/lib/format'
import {
  useAnalyticsByChannel,
  useAnalyticsByFormat,
  useAnalyticsOverview,
  useInsights,
  useTimeseries,
  useTopContent,
} from '@/lib/queries'
import type { Insight, Kpi } from '@/lib/types'

const VIOLET = '#7657e8'
const PINK = '#e96b9c'
const MUTED = '#6b6c80'
const tick = { fill: MUTED, fontSize: 10 }

function kpiValue(k: Kpi) {
  if (k.unit === '%') return formatPct(k.value)
  return k.key === 'reach' ? formatCompact(k.value) : formatNumber(k.value)
}

function Kpis() {
  const { data, isPending, error, refetch } = useAnalyticsOverview()
  if (error)
    return <ErrorState error={error} onRetry={() => void refetch()} className="my-[18px]" />
  const kpis = data?.kpis ?? Array.from({ length: 4 }, () => null)
  return (
    <div className="my-[18px] grid grid-cols-2 gap-4 min-[950px]:grid-cols-4">
      {kpis.map((k, i) =>
        k ? (
          <StatCard
            key={k.key}
            label={k.label}
            value={kpiValue(k)}
            foot={`${formatChange(k.change_pct)} period-over-period`}
            trend={k.change_pct === null ? 'neutral' : k.change_pct >= 0 ? 'up' : 'down'}
          />
        ) : (
          <StatCard key={i} label="Loading" value="" loading={isPending} />
        ),
      )}
    </div>
  )
}

function shortDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
}

function TrendChart({ days }: { days: number }) {
  const { data, isPending, error, refetch } = useTimeseries(days)
  return (
    <Card>
      <CardTitle
        title="Reach and interactions over time"
        action={<Tag tone="gray">Last {days} days</Tag>}
      />
      {isPending && <SkeletonCard lines={5} className="border-0 p-0 shadow-none" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {data && data.length > 0 && (
        <>
          <div
            role="img"
            aria-label={`Area chart of daily reach and interactions over the last ${days} days. Reach ranges from ${formatNumber(
              Math.min(...data.map((d) => d.reach)),
            )} to ${formatNumber(Math.max(...data.map((d) => d.reach)))}.`}
            className="h-64 w-full"
          >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="reachFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={VIOLET} stopOpacity={0.25} />
                    <stop offset="100%" stopColor={VIOLET} stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="interFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={PINK} stopOpacity={0.25} />
                    <stop offset="100%" stopColor={PINK} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#ececf3" vertical={false} />
                <XAxis
                  dataKey="date"
                  tickFormatter={shortDate}
                  tick={tick}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={24}
                />
                <YAxis
                  tickFormatter={(v: number) => formatCompact(v)}
                  tick={tick}
                  tickLine={false}
                  axisLine={false}
                  width={48}
                />
                <Tooltip
                  labelFormatter={(l) => shortDate(String(l))}
                  formatter={(v) => formatNumber(Number(v))}
                  contentStyle={{ borderRadius: 9, border: '1px solid #ececf3', fontSize: 11 }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Area
                  type="monotone"
                  dataKey="reach"
                  name="Reach"
                  stroke={VIOLET}
                  strokeWidth={2}
                  fill="url(#reachFill)"
                />
                <Area
                  type="monotone"
                  dataKey="interactions"
                  name="Interactions"
                  stroke={PINK}
                  strokeWidth={2}
                  fill="url(#interFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <table className="sr-only">
            <caption>Daily reach and interactions</caption>
            <thead>
              <tr>
                <th>Date</th>
                <th>Reach</th>
                <th>Interactions</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.date}>
                  <td>{d.date}</td>
                  <td>{d.reach}</td>
                  <td>{d.interactions}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <Note>Correlation, not causation — insights use “associated with” wording.</Note>
    </Card>
  )
}

function FormatPerformance() {
  const { data, isPending, error, refetch } = useAnalyticsByFormat()
  return (
    <Card>
      <CardTitle title="Content format performance" />
      {isPending && <SkeletonCard lines={4} className="border-0 p-0 shadow-none" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {data?.map((f) => (
        <ProgressBar
          key={f.format}
          label={f.format}
          valueLabel={`${formatPct(f.engagement_rate)} engagement`}
          value={f.engagement_rate * 10}
        />
      ))}
      {data && !data.length && <EmptyState title="No format data yet" />}
      <Note>Seeded sample metrics, not connected platform analytics.</Note>
    </Card>
  )
}

function ChannelChart() {
  const { data, isPending, error, refetch } = useAnalyticsByChannel()
  const rows = data?.map((c) => ({ ...c, name: PLATFORM_LABEL[c.platform] })) ?? []
  return (
    <Card>
      <CardTitle title="Channel performance" />
      {isPending && <SkeletonCard lines={4} className="border-0 p-0 shadow-none" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {data && data.length > 0 && (
        <>
          <div
            role="img"
            aria-label={`Bar chart of engagement rate by channel: ${rows
              .map((r) => `${r.name} ${formatPct(r.engagement_rate)}`)
              .join(', ')}.`}
            className="h-56 w-full"
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid stroke="#ececf3" vertical={false} />
                <XAxis dataKey="name" tick={tick} tickLine={false} axisLine={false} />
                <YAxis
                  yAxisId="rate"
                  tick={tick}
                  tickLine={false}
                  axisLine={false}
                  unit="%"
                  width={40}
                />
                <YAxis
                  yAxisId="posts"
                  orientation="right"
                  tick={tick}
                  tickLine={false}
                  axisLine={false}
                  width={30}
                />
                <Tooltip
                  contentStyle={{ borderRadius: 9, border: '1px solid #ececf3', fontSize: 11 }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar
                  yAxisId="rate"
                  dataKey="engagement_rate"
                  name="Engagement %"
                  fill={VIOLET}
                  radius={[5, 5, 0, 0]}
                />
                <Bar
                  yAxisId="posts"
                  dataKey="posts"
                  name="Posts"
                  fill={PINK}
                  radius={[5, 5, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <ul className="sr-only">
            {rows.map((r) => (
              <li key={r.platform}>
                {r.name}: {formatPct(r.engagement_rate)} engagement, {r.posts} posts
              </li>
            ))}
          </ul>
        </>
      )}
      {data && !data.length && <EmptyState title="No channel data yet" />}
    </Card>
  )
}

function TopContent() {
  const { data, isPending, error, refetch } = useTopContent()
  return (
    <Card>
      <CardTitle title="Top content" />
      {isPending && <SkeletonCard lines={3} className="border-0 p-0 shadow-none" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {data && !data.length && (
        <EmptyState
          title="Nothing published yet"
          description="Published posts appear here with their reach."
        />
      )}
      {data && data.length > 0 && (
        <table className="w-full table-fixed border-collapse text-[11px]">
          <thead>
            <tr className="text-left text-[10px] text-muted">
              <th className="w-1/2 pb-2 font-semibold">Content</th>
              <th className="hidden pb-2 font-semibold sm:table-cell">Platform</th>
              <th className="pb-2 text-right font-semibold">Reach</th>
              <th className="pb-2 text-right font-semibold">Eng.</th>
            </tr>
          </thead>
          <tbody>
            {data.map((r) => (
              <tr key={r.content.id} className="border-t border-line">
                <td className="truncate py-2 pr-2 font-semibold">
                  {r.content.title}
                  <span className="block font-normal text-muted sm:hidden">
                    {PLATFORM_LABEL[r.content.platform]}
                  </span>
                </td>
                <td className="hidden py-2 sm:table-cell">{PLATFORM_LABEL[r.content.platform]}</td>
                <td className="py-2 text-right">{formatNumber(r.reach)}</td>
                <td className="py-2 text-right">{formatPct(r.engagement_rate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  )
}

const CONFIDENCE_TONE: Record<Insight['confidence'], TagTone> = {
  high: 'green',
  medium: 'orange',
  low: 'gray',
}

const INSIGHT_ICON = ['💡', '⏱️', '🎯']

function InsightCard({ insight, icon }: { insight: Insight; icon: string }) {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const evidenceId = `evidence-${insight.id}`
  const exp = insight.experiment
  return (
    <article className="border-b border-line py-3 last:border-0">
      <div className="flex items-start gap-[11px]">
        <div
          aria-hidden
          className="grid size-[34px] shrink-0 place-items-center rounded-[10px] bg-[#f1efff] text-base"
        >
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Tag tone={CONFIDENCE_TONE[insight.confidence]}>{insight.confidence} confidence</Tag>
            {insight.source === 'seeded' && <Tag tone="gray">seeded</Tag>}
          </div>
          <b className="mt-1.5 block text-[12px]">{insight.finding}</b>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={evidenceId}
            onClick={() => setOpen((o) => !o)}
            className="mt-1.5 text-[11px] font-bold text-violet-ink"
          >
            {open ? '▾' : '▸'} Based on {insight.evidence.length} metric
            {insight.evidence.length === 1 ? '' : 's'}
          </button>
          {open && (
            <ul id={evidenceId} className="mt-1.5 mb-0 grid gap-1 pl-4 text-[11px] text-muted">
              {insight.evidence.map((e) => (
                <li key={e.metric}>
                  {e.metric}: <b className="text-ink">{e.value}</b>
                </li>
              ))}
            </ul>
          )}
          {exp ? (
            <div className="mt-2 rounded-r-lg border-l-3 border-violet bg-violet-wash px-[11px] py-[9px] text-[11px] text-[#5d5873]">
              <b className="text-violet-ink">Suggested experiment: </b>
              {exp.hypothesis}
              <dl className="mt-1.5 mb-0 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
                <dt className="text-muted">A vs B</dt>
                <dd className="m-0">
                  {exp.variant_a} vs {exp.variant_b}
                </dd>
                <dt className="text-muted">Metric</dt>
                <dd className="m-0">{exp.metric}</dd>
                <dt className="text-muted">Run for</dt>
                <dd className="m-0">
                  {exp.duration_days} days · min {exp.min_posts} posts
                </dd>
              </dl>
              <Button
                size="sm"
                variant="light"
                className="mt-2"
                onClick={() => void navigate('/campaigns', { state: { prefill: exp.hypothesis } })}
              >
                Create experiment
              </Button>
            </div>
          ) : (
            <p className="mt-1.5 mb-0 text-[11px] text-muted">
              Not enough data to suggest an experiment yet.
            </p>
          )}
        </div>
      </div>
    </article>
  )
}

function Insights() {
  const { data, isPending, error, refetch } = useInsights()
  return (
    <Card>
      <CardTitle title="AI-generated insights" action={<Tag tone="pink">Insights Agent</Tag>} />
      {isPending && <SkeletonCard lines={4} className="border-0 p-0 shadow-none" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {data && !data.length && (
        <EmptyState title="No insights yet" description="Insights appear after the weekly run." />
      )}
      {data?.map((ins, i) => (
        <InsightCard key={ins.id} insight={ins} icon={INSIGHT_ICON[i % INSIGHT_ICON.length]!} />
      ))}
    </Card>
  )
}

export function AnalyticsPage() {
  const [days, setDays] = useState(30)
  const overview = useAnalyticsOverview()
  const seeded = overview.data?.source !== 'api'
  return (
    <>
      <PageHeader
        eyebrow="Learn from every post"
        title="AI Content Analytics"
        subtitle="Understand performance patterns and turn them into experiments."
        action={
          seeded ? (
            <Tag tone="orange">Seeded demo data</Tag>
          ) : (
            <Tag tone="green">Live platform data</Tag>
          )
        }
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
      <Kpis />
      <div className="grid grid-cols-1 gap-4 min-[950px]:grid-cols-[1.25fr_1fr]">
        <TrendChart days={days} />
        <FormatPerformance />
        <ChannelChart />
        <Insights />
      </div>
      <div className="mt-4">
        <TopContent />
      </div>
    </>
  )
}
