/** Two charts: how often each account posts (you included), and which kind of post works
 * best for each account, in plain words. */
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  BarChart3,
  CalendarDays,
  Camera,
  Clapperboard,
  GalleryHorizontal,
  Trophy,
  type LucideIcon,
} from 'lucide-react'
import { Card, CardTitle } from '@/components/ui'
import { cn } from '@/lib/cn'
import type { AccountStats, CompetitorInsights } from '@/lib/types'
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

const FORMAT_ICON: Record<string, LucideIcon> = {
  reel: Clapperboard,
  carousel: GalleryHorizontal,
  photo: Camera,
  video: Clapperboard,
}

/** In words, against the account's own average post: "1.6× the likes & comments of their
 * average post", "40% fewer ..." or "About as many ...". */
function vsAverage(r: number, you: boolean) {
  const avg = `${you ? 'your' : 'their'} average post`
  if (r >= 1.05) return `${r.toFixed(1)}× the likes & comments of ${avg}`
  if (r <= 0.95) return `${Math.round((1 - r) * 100)}% fewer likes & comments than ${avg}`
  return `About as many likes & comments as ${avg}`
}

interface Row {
  name: string
  you: boolean
  posts: number
  formats: { key: string; relative: number; count: number }[]
}

/** Which kind of post gets each account the most likes and comments, in plain words: one
 * row per account, the winner first, each bar labelled. */
export function FormatChart({ data }: { data: CompetitorInsights }) {
  const toRow = (name: string, s: AccountStats, you: boolean): Row => ({
    name,
    you,
    posts: s.posts,
    formats: FORMATS.flatMap((f) => {
      const v = s.formats[f.key]
      return v && v.count > 0 ? [{ key: f.key, relative: v.relative, count: v.count }] : []
    }).sort((x, y) => y.relative - x.relative),
  })
  const rows = [
    ...data.competitors
      .filter((c) => c.stats.posts > 0)
      .map((c) => toRow(`@${c.username}`, c.stats, false)),
    ...(data.own && data.own.stats.posts > 0 ? [toRow('You', data.own.stats, true)] : []),
  ].filter((r) => r.formats.length)
  if (!rows.some((r) => !r.you)) return null
  const max = Math.max(...rows.flatMap((r) => r.formats.map((f) => f.relative)), 1)
  return (
    <Card>
      <CardTitle
        icon={<BarChart3 />}
        title="What works for them"
        subtitle="From last 25 posts: likes & comments on each kind of post, compared with the same account's average post"
      />
      <ul className="m-0 grid list-none gap-4 p-0">
        {rows.map((r) => {
          const [best] = r.formats
          const wins = r.formats.length > 1 && best!.relative >= 1.05
          return (
            <li key={r.name} aria-label={r.name}>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-semibold">
                  {r.name}
                  <span className="font-normal text-muted">
                    {' '}
                    · last {r.posts} post{r.posts === 1 ? '' : 's'}
                  </span>
                </span>
                {wins && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-sage-soft px-2 py-0.5 text-[12px] font-semibold text-sage-ink">
                    <Trophy aria-hidden className="size-3.5" />
                    {FORMAT_NAME[best!.key]} work best
                  </span>
                )}
              </div>
              <ul className="m-0 grid list-none gap-1 p-0">
                {r.formats.map((f, i) => {
                  const Icon = FORMAT_ICON[f.key] ?? Camera
                  const top = wins && i === 0
                  return (
                    <li
                      key={f.key}
                      className="grid grid-cols-[92px_1fr] items-center gap-x-2 gap-y-0.5 text-[12.5px]"
                    >
                      <span className="inline-flex items-center gap-1.5 text-ink-soft">
                        <Icon aria-hidden className="size-3.5" />
                        {FORMAT_NAME[f.key]}
                      </span>
                      <span className="h-2.5 overflow-hidden rounded-full bg-subtle" aria-hidden>
                        <span
                          className="block h-full rounded-full"
                          style={{
                            width: `${Math.max((f.relative / max) * 100, 4)}%`,
                            background: top ? 'var(--color-sage)' : 'var(--color-muted)',
                            opacity: top ? 1 : 0.45,
                          }}
                        />
                      </span>
                      <span
                        className={cn(
                          'col-start-2',
                          top ? 'font-semibold text-sage-ink' : 'text-muted',
                        )}
                      >
                        {vsAverage(f.relative, r.you)}
                        <span className="font-normal text-muted">
                          {' '}
                          · {f.count} post{f.count === 1 ? '' : 's'}
                        </span>
                      </span>
                    </li>
                  )
                })}
              </ul>
            </li>
          )
        })}
      </ul>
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
