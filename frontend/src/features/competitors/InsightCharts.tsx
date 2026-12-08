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
  Crown,
  GalleryHorizontal,
  Medal,
  Trophy,
  type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { Card, CardTitle, buttonClass } from '@/components/ui'
import { Arrow } from '@/components/ui/Arrow'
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

/** In words, against the account's own average post: "60% more likes & comments than their
 * average post", "40% fewer ..." or "About as many ...". */
function vsAverage(r: number, you: boolean) {
  const avg = `${you ? 'your' : 'their'} average post`
  if (r >= 1.05) return `${Math.round((r - 1) * 100)}% more likes & comments than ${avg}`
  if (r <= 0.95) return `${Math.round((1 - r) * 100)}% fewer likes & comments than ${avg}`
  return `About as many likes & comments as ${avg}`
}

/** The same comparison in short: "+60%", "−40%" or "Same". */
function vsAverageShort(r: number) {
  if (r >= 1.05) return `+${Math.round((r - 1) * 100)}%`
  if (r <= 0.95) return `−${Math.round((1 - r) * 100)}%`
  return 'Same'
}

/** The kind of post that clearly does best for an account: 5% over its average post, and
 * only when it tried more than one kind. */
function bestFormat(s: AccountStats): string | null {
  const tried = FORMATS.flatMap((f) => {
    const v = s.formats[f.key]
    return v && v.count > 0 ? [{ key: f.key as string, relative: v.relative }] : []
  }).sort((a, b) => b.relative - a.relative)
  return tried.length > 1 && tried[0]!.relative >= 1.05 ? tried[0]!.key : null
}

function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

interface AccountCell {
  name: string
  relative: number
  count: number
  posts: number
}
interface FormatRow {
  key: string
  /** The middle competitor's result for this kind of post (1 = their average post). */
  typical: number
  wins: number
  accounts: AccountCell[]
  you: AccountCell | null
}

/** One kind of post, brand by brand, as a scoreboard: a short bar from the middle line
 * (their average post) to the right in green when it gets more likes & comments, to the
 * left in red when fewer, and the score beside it. Best first; you are marked. The
 * sentence and post count stay in the label and tooltip, not on screen. */
function Scoreboard({ name, scores }: { name: string; scores: AccountCell[] }) {
  const sorted = [...scores].sort((a, b) => b.relative - a.relative)
  const reach = Math.max(0.5, ...sorted.map((a) => Math.abs(a.relative - 1)))
  return (
    <div className="mt-3 animate-fade rounded-[12px] bg-subtle px-3 py-2.5">
      <p className="m-0 mb-1.5 flex items-center justify-between text-[11.5px] text-muted">
        <span className="font-semibold text-ink">{name}</span>
        <span>vs their average post</span>
      </p>
      <ul aria-label={`${name} for each account`} className="m-0 list-none space-y-1 p-0">
        {sorted.map((a) => {
          const you = a.name === 'You'
          const d = a.relative - 1
          const up = a.relative >= 1.05
          const down = a.relative <= 0.95
          const w = (Math.min(Math.abs(d), reach) / reach) * 50
          return (
            <li
              key={a.name}
              aria-label={`${a.name}: ${vsAverage(a.relative, you)} (${a.count} of ${a.posts} posts)`}
              title={`${a.count} of ${a.posts} posts`}
              className="grid grid-cols-[minmax(0,120px)_minmax(0,1fr)_48px] items-center gap-2.5"
            >
              <span
                className={cn(
                  'truncate text-[12.5px] font-semibold',
                  you ? 'text-primary-ink' : 'text-ink',
                )}
              >
                {a.name}
              </span>
              <span aria-hidden className="relative block h-2.5 rounded-full bg-paper">
                <span className="absolute top-[-3px] left-1/2 h-4 w-px bg-ink-soft/30" />
                {(up || down) && (
                  <span
                    className={cn(
                      'absolute top-0 h-full',
                      up ? 'left-1/2 rounded-r-full bg-sage' : 'right-1/2 rounded-l-full bg-rose',
                      you && 'opacity-80',
                    )}
                    style={{ width: `${w}%` }}
                  />
                )}
              </span>
              <span
                aria-hidden
                className={cn(
                  'text-right text-[13px] font-bold tabular-nums',
                  up ? 'text-sage-ink' : down ? 'text-rose-ink' : 'text-muted',
                )}
              >
                {vsAverageShort(a.relative)}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** The podium's steps, by place: first is gold, second silver, third bronze. The height is
 * the place, not the number, so the winner always stands tallest. */
const PLACES = [
  { step: 'h-32', tone: 'bg-amber-soft text-amber-ink border-amber-ink/25', medal: Crown },
  { step: 'h-24', tone: 'bg-subtle text-ink-soft border-line', medal: Medal },
  { step: 'h-[72px]', tone: 'bg-rose-soft text-rose-ink border-rose-ink/20', medal: Medal },
] as const

/** Which kind of post wins, as a podium: reels, carousels and photos on gold, silver and
 * bronze steps, ranked by how the middle competitor's posts of that kind do against their
 * average post. Picking a step lists each competitor's own result underneath, and the
 * winner leads to the post ideas. */
export function FormatChart({ data }: { data: CompetitorInsights }) {
  const [picked, setPicked] = useState<string | null>(null)
  const rivals = data.competitors.filter((c) => c.stats.posts > 0)
  const own = data.own && data.own.stats.posts > 0 ? data.own.stats : null
  const rows: FormatRow[] = FORMATS.map((f) => {
    const accounts = rivals.flatMap((c) => {
      const v = c.stats.formats[f.key]
      return v && v.count > 0
        ? [{ name: `@${c.username}`, relative: v.relative, count: v.count, posts: c.stats.posts }]
        : []
    })
    const mine = own?.formats[f.key]
    return {
      key: f.key as string,
      typical: accounts.length ? median(accounts.map((a) => a.relative)) : 1,
      wins: rivals.filter((c) => bestFormat(c.stats) === f.key).length,
      accounts,
      you:
        own && mine && mine.count > 0
          ? { name: 'You', relative: mine.relative, count: mine.count, posts: own.posts }
          : null,
    }
  })
    .filter((r) => r.accounts.length)
    .sort((a, b) => b.typical - a.typical)
  if (!rows.length) return null

  const top = rows[0]!
  const winner = top.wins > 0 && top.typical >= 1.05 ? top : null
  const shown = rows.find((r) => r.key === picked) ?? top
  const n = rivals.length
  // Second, first, third: the winner in the middle.
  const podium = [rows[1], rows[0], rows[2]].filter((r): r is FormatRow => !!r)
  const hasIdeas = data.ideas.some((i) => i.status === 'new')
  const one = (key: string) => (FORMAT_NAME[key] ?? key).toLowerCase().replace(/s$/, '')

  return (
    <Card>
      <CardTitle
        icon={<BarChart3 />}
        title="What works for them"
        subtitle="Which kind of post gets the most likes & comments · their last 25 posts"
      />
      {winner && (
        <p className="m-0 mb-1 inline-flex animate-fade items-center gap-1.5 rounded-full bg-sage-soft px-2.5 py-1 text-[12.5px] font-semibold text-sage-ink">
          <Trophy aria-hidden className="size-3.5" />
          {`${FORMAT_NAME[winner.key]} win for ${winner.wins} of ${n} competitor${n === 1 ? '' : 's'}`}
        </p>
      )}
      <ul
        aria-label="Kinds of post on the podium"
        className="mx-auto mt-3 grid max-w-[440px] list-none items-end gap-2 p-0"
        style={{ gridTemplateColumns: `repeat(${podium.length}, minmax(0, 1fr))` }}
      >
        {podium.map((r) => {
          const place = rows.indexOf(r)
          const look = PLACES[place] ?? PLACES[2]
          const Icon = FORMAT_ICON[r.key] ?? Camera
          const MedalIcon = look.medal
          const name = FORMAT_NAME[r.key] ?? r.key
          const on = shown.key === r.key
          return (
            <li key={r.key}>
              <button
                type="button"
                aria-pressed={on}
                aria-label={`${name}, place ${place + 1}: ${vsAverage(r.typical, false)} for a typical competitor · best for ${r.wins} of ${n}${r.you ? ` · you: ${vsAverageShort(r.you.relative)}` : ''}`}
                onClick={() => setPicked(r.key)}
                className="group flex w-full cursor-pointer flex-col items-center text-center"
              >
                <span
                  className={cn(
                    'relative grid size-11 place-items-center rounded-full border-2 bg-paper transition-transform group-hover:-translate-y-0.5',
                    on ? 'border-primary' : 'border-line',
                  )}
                >
                  <Icon aria-hidden className="size-5 text-ink-soft" />
                  <MedalIcon
                    aria-hidden
                    className={cn(
                      'absolute -top-2 -right-2 size-5 rounded-full bg-paper p-0.5',
                      place === 0 ? 'text-amber-ink' : 'text-muted',
                    )}
                  />
                </span>
                <span className="mt-1 text-[13px] font-semibold text-ink">{name}</span>
                <span className="h-4 text-[11px] text-primary-ink">
                  {r.you ? `You ${vsAverageShort(r.you.relative)}` : ''}
                </span>
                <span
                  className={cn(
                    'mt-1 flex w-full animate-pop flex-col items-center justify-center rounded-t-[14px] border border-b-0 transition-[filter] group-hover:brightness-95',
                    look.step,
                    look.tone,
                    on && 'ring-2 ring-primary ring-offset-1 ring-offset-paper',
                  )}
                  style={{ animationDelay: `${place * 120}ms` }}
                >
                  <span className="text-[24px] leading-none font-bold">{place + 1}</span>
                  <span className="mt-1 text-[14px] font-bold tabular-nums">
                    {vsAverageShort(r.typical)}
                  </span>
                  {place === 0 && (
                    <span className="mt-0.5 px-1 text-[11px] leading-tight">
                      {`likes · best for ${r.wins} of ${n}`}
                    </span>
                  )}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <div aria-hidden className="mx-auto h-1 max-w-[460px] rounded-full bg-line" />
      <Scoreboard
        key={shown.key}
        name={FORMAT_NAME[shown.key] ?? shown.key}
        scores={[...shown.accounts, ...(shown.you ? [shown.you] : [])]}
      />
      {winner && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <span className="text-[13px] text-ink-soft">
            {`Your next ${one(winner.key)} could be your best post`}
          </span>
          {hasIdeas ? (
            <Link to={{ hash: 'ideas' }} className={buttonClass('primary', 'sm')}>
              See post ideas <Arrow />
            </Link>
          ) : (
            <Link to="/studio" className={buttonClass('primary', 'sm')}>
              {`Create a ${one(winner.key)}`} <Arrow />
            </Link>
          )}
        </div>
      )}
      <ChartTable
        caption="Likes & comments on each kind of post, against the account's average post"
        head={['Account', ...rows.map((r) => FORMAT_NAME[r.key] ?? r.key)]}
        rows={[
          ...rivals.map((c) => [
            `@${c.username}`,
            ...rows.map((r) => {
              const a = r.accounts.find((x) => x.name === `@${c.username}`)
              return a ? vsAverageShort(a.relative) : '–'
            }),
          ]),
          ...(own
            ? [['You', ...rows.map((r) => (r.you ? vsAverageShort(r.you.relative) : '–'))]]
            : []),
        ]}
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
