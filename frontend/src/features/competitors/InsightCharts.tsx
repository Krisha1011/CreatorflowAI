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
import { useState } from 'react'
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

interface Cell {
  key: string
  relative: number
  count: number
}
interface Row {
  name: string
  you: boolean
  posts: number
  cells: Record<string, Cell>
  /** The format that clearly does best (5% over average, and more than one tried). */
  best: string | null
}

/** Which kind of post works best for each account, as a grid of bubbles: one line per
 * account, one column per kind of post. A bigger bubble gets more likes and comments; the
 * winner is green. Tapping a bubble says it in words underneath. */
export function FormatChart({ data }: { data: CompetitorInsights }) {
  const [picked, setPicked] = useState<{ row: string; key: string } | null>(null)
  const toRow = (name: string, s: AccountStats, you: boolean): Row => {
    const cells: Record<string, Cell> = {}
    for (const f of FORMATS) {
      const v = s.formats[f.key]
      if (v && v.count > 0) cells[f.key] = { key: f.key, relative: v.relative, count: v.count }
    }
    const sorted = Object.values(cells).sort((x, y) => y.relative - x.relative)
    const best = sorted.length > 1 && sorted[0]!.relative >= 1.05 ? sorted[0]!.key : null
    return { name, you, posts: s.posts, cells, best }
  }
  const rows = [
    ...data.competitors
      .filter((c) => c.stats.posts > 0)
      .map((c) => toRow(`@${c.username}`, c.stats, false)),
    ...(data.own && data.own.stats.posts > 0 ? [toRow('You', data.own.stats, true)] : []),
  ].filter((r) => Object.keys(r.cells).length)
  const first = rows.find((r) => !r.you)
  if (!first) return null

  const cols = FORMATS.map((f) => f.key as string).filter((k) => rows.some((r) => r.cells[k]))
  const grid = { gridTemplateColumns: `minmax(0,1fr) repeat(${cols.length}, 56px)` }
  const max = Math.max(...rows.flatMap((r) => Object.values(r.cells).map((c) => c.relative)), 1)
  const theirs = rows.filter((r) => !r.you)
  const wins = new Map<string, number>()
  for (const r of theirs) if (r.best) wins.set(r.best, (wins.get(r.best) ?? 0) + 1)
  const [topKey, topWins] = [...wins.entries()].sort((a, b) => b[1] - a[1])[0] ?? []
  const show = picked ?? { row: first.name, key: first.best ?? Object.keys(first.cells)[0]! }
  const shownRow = rows.find((r) => r.name === show.row)
  const shownCell = shownRow?.cells[show.key]

  return (
    <Card>
      <CardTitle
        icon={<BarChart3 />}
        title="What works for them"
        subtitle="From last 25 posts · bigger bubble = more likes & comments"
      />
      {topKey && (
        <p className="m-0 mb-2.5 inline-flex animate-fade items-center gap-1.5 rounded-full bg-sage-soft px-2.5 py-1 text-[12.5px] font-semibold text-sage-ink">
          <Trophy aria-hidden className="size-3.5" />
          {`${FORMAT_NAME[topKey]} win for ${topWins} of ${theirs.length} competitor${theirs.length === 1 ? '' : 's'}`}
        </p>
      )}
      <div aria-hidden className="grid items-end gap-1 pb-1 text-[11.5px] text-muted" style={grid}>
        <span />
        {cols.map((k) => {
          const Icon = FORMAT_ICON[k] ?? Camera
          return (
            <span key={k} className="flex flex-col items-center gap-0.5">
              <Icon className="size-3.5" />
              {FORMAT_NAME[k]}
            </span>
          )
        })}
      </div>
      <ul className="m-0 list-none p-0">
        {rows.map((r, ri) => (
          <li
            key={r.name}
            aria-label={r.name}
            className={cn(
              'grid items-center gap-1 border-t border-line py-0.5',
              r.you && 'border-dashed',
            )}
            style={grid}
          >
            <span
              className={cn(
                'truncate text-[12.5px] font-semibold',
                r.you ? 'text-primary-ink' : 'text-ink',
              )}
              title={r.name}
            >
              {r.name}
            </span>
            {cols.map((k, ci) => {
              const c = r.cells[k]
              if (!c) {
                return (
                  <span key={k} className="text-center text-[12px] text-muted">
                    –
                  </span>
                )
              }
              const won = r.best === k
              const size = Math.round(24 + Math.min(c.relative / max, 1) * 20)
              const on = show.row === r.name && show.key === k
              const pick = () => setPicked({ row: r.name, key: k })
              const posts = `${c.count} post${c.count === 1 ? '' : 's'}`
              return (
                <span key={k} className="grid h-11 place-items-center">
                  <button
                    type="button"
                    aria-label={`${FORMAT_NAME[k]}: ${vsAverage(c.relative, r.you)} · ${posts}`}
                    aria-pressed={on}
                    onClick={pick}
                    onMouseEnter={pick}
                    onFocus={pick}
                    className={cn(
                      'relative grid animate-pop cursor-pointer place-items-center rounded-full border text-[11px] font-semibold tabular-nums transition-transform hover:scale-110',
                      won
                        ? 'border-sage bg-sage text-white'
                        : c.relative >= 1.05
                          ? 'border-sage/40 bg-sage-soft text-sage-ink'
                          : c.relative <= 0.95
                            ? 'border-line bg-transparent text-muted'
                            : 'border-line bg-subtle text-ink-soft',
                      on && 'ring-2 ring-primary ring-offset-1 ring-offset-paper',
                    )}
                    style={{
                      width: size,
                      height: size,
                      animationDelay: `${(ri * cols.length + ci) * 55}ms`,
                    }}
                  >
                    {c.relative.toFixed(1)}×
                    {won && (
                      <Trophy
                        aria-hidden
                        className="absolute -top-1.5 -right-1.5 size-4 rounded-full bg-paper p-0.5 text-sage-ink"
                      />
                    )}
                  </button>
                </span>
              )
            })}
          </li>
        ))}
      </ul>
      {shownRow && shownCell && (
        <p
          key={`${show.row}-${show.key}`}
          aria-live="polite"
          className="m-0 mt-2 animate-fade rounded-[10px] bg-subtle px-3 py-2 text-[12.5px] text-ink-soft"
        >
          <b className="text-ink">{shownRow.name}</b>
          {` · ${FORMAT_NAME[show.key]}: ${vsAverage(shownCell.relative, shownRow.you)}`}
          <span className="text-muted">{` (${shownCell.count} of ${shownRow.posts} posts)`}</span>
        </p>
      )}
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
