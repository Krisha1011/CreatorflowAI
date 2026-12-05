/** Two charts: how often each account posts (you included), and which formats work for
 * each competitor (engagement compared with their usual, 1× = usual). */
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Card, CardTitle } from '@/components/ui'
import type { CompetitorInsights } from '@/lib/types'
import { BarChart3, CalendarDays } from 'lucide-react'
import { FORMAT_NAME } from './takeaways'

const tick = { fill: 'var(--color-muted)', fontSize: 11.5 }
const tooltipStyle = {
  borderRadius: 12,
  border: '1px solid var(--color-line)',
  background: 'var(--color-paper)',
  color: 'var(--color-ink)',
  boxShadow: 'var(--cf-shadow-pop)',
  fontSize: 12.5,
}
const labelStyle = { fill: 'var(--color-ink)', fontSize: 11.5 }
// Fixed order: a format always keeps its colour.
const FORMATS = [
  { key: 'reel', color: 'var(--viz-1)' },
  { key: 'carousel', color: 'var(--viz-2)' },
  { key: 'photo', color: 'var(--viz-3)' },
] as const

export function PostingChart({ data }: { data: CompetitorInsights }) {
  const rows = [
    ...(data.own ? [{ name: 'You', value: data.own.stats.posts_per_week ?? 0, you: true }] : []),
    ...data.competitors.map((c) => ({
      name: `@${c.username}`,
      value: c.stats.posts_per_week ?? 0,
      you: false,
    })),
  ]
  if (rows.length < 2) return null
  return (
    <Card>
      <CardTitle icon={<CalendarDays />} title="How often they post" subtitle="Posts a week" />
      <div style={{ height: rows.length * 38 + 24 }} className="mt-2">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 40 }}>
            <CartesianGrid stroke="var(--color-line)" horizontal={false} />
            <XAxis type="number" tick={tick} tickLine={false} axisLine={false} />
            <YAxis
              type="category"
              dataKey="name"
              width={120}
              tick={tick}
              tickLine={false}
              axisLine={false}
            />
            <Tooltip
              cursor={{ fill: 'var(--color-subtle)' }}
              contentStyle={tooltipStyle}
              formatter={(v) => [`${v} a week`, 'Posts']}
            />
            <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={18} isAnimationActive={false}>
              {rows.map((r) => (
                <Cell key={r.name} fill={r.you ? 'var(--color-primary)' : 'var(--viz-1)'} />
              ))}
              <LabelList dataKey="value" position="right" style={labelStyle} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <ChartTable
        caption="Posts a week"
        head={['Account', 'Posts a week']}
        rows={rows.map((r) => [r.name, String(r.value)])}
      />
    </Card>
  )
}

export function FormatChart({ data }: { data: CompetitorInsights }) {
  const rows = data.competitors
    .filter((c) => c.stats.posts > 0)
    .map((c) => ({
      name: `@${c.username}`,
      ...Object.fromEntries(FORMATS.map((f) => [f.key, c.stats.formats[f.key]?.relative ?? null])),
    })) as Record<string, string | number | null>[]
  const shown = FORMATS.filter((f) => rows.some((r) => r[f.key] !== null))
  if (!rows.length || !shown.length) return null
  const label = (v: unknown) => (typeof v === 'number' ? `${v.toFixed(1)}×` : '')
  return (
    <Card>
      <CardTitle
        icon={<BarChart3 />}
        title="What works for them"
        subtitle="Engagement by format, compared with each account's usual (1× = usual)"
      />
      <div style={{ height: 260 }} className="mt-2">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} barGap={2} margin={{ top: 18, right: 8 }}>
            <CartesianGrid stroke="var(--color-line)" vertical={false} />
            <XAxis dataKey="name" tick={tick} tickLine={false} axisLine={false} />
            <YAxis tick={tick} tickLine={false} axisLine={false} tickFormatter={(v) => `${v}×`} />
            <ReferenceLine y={1} stroke="var(--color-muted)" strokeDasharray="4 4" />
            <Tooltip
              cursor={{ fill: 'var(--color-subtle)' }}
              contentStyle={tooltipStyle}
              formatter={(v, name) => [label(v), name]}
            />
            <Legend wrapperStyle={{ fontSize: 12.5 }} />
            {shown.map((f) => (
              <Bar
                key={f.key}
                dataKey={f.key}
                name={FORMAT_NAME[f.key]}
                fill={f.color}
                radius={[4, 4, 0, 0]}
                maxBarSize={22}
                isAnimationActive={false}
              >
                <LabelList dataKey={f.key} position="top" formatter={label} style={labelStyle} />
              </Bar>
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <ChartTable
        caption="Engagement by format, compared with each account's usual"
        head={['Account', ...shown.map((f) => FORMAT_NAME[f.key]!)]}
        rows={rows.map((r) => [String(r.name), ...shown.map((f) => label(r[f.key]) || '—')])}
      />
    </Card>
  )
}

/** The same numbers as a table, for screen readers and anyone who prefers it. */
function ChartTable({
  caption,
  head,
  rows,
}: {
  caption: string
  head: string[]
  rows: string[][]
}) {
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-[12px] text-muted select-none">
        Show as a table
      </summary>
      <table className="mt-2 w-full text-left text-[12.5px]">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col" className="py-1 pr-3 font-semibold text-muted">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r[0]} className="border-t border-line">
              {r.map((c, i) => (
                <td key={i} className="py-1 pr-3">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  )
}
