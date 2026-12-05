import type { AccountStats, CompetitorInsights } from '@/lib/types'

export const FORMAT_NAME: Record<string, string> = {
  reel: 'Reels',
  carousel: 'Carousels',
  photo: 'Photos',
  video: 'Videos',
}

export interface Takeaway {
  id: string
  value: string
  label: string
}

function mean(xs: number[]) {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null
}

function pct(n: number) {
  return `${(n * 100).toFixed(1)}%`
}

/** The headline numbers at the top of the page, worked out from the analysis. */
export function takeaways(d: CompetitorInsights): Takeaway[] {
  const stats = d.competitors.map((c) => c.stats).filter((s) => s.posts > 0)
  const own: AccountStats | null = d.own && d.own.stats.posts > 0 ? d.own.stats : null
  const out: Takeaway[] = []

  const best = stats.map((s) => s.best_format).filter((f): f is NonNullable<typeof f> => !!f)
  if (best.length) {
    const top = [...new Set(best)].sort(
      (a, b) => best.filter((f) => f === b).length - best.filter((f) => f === a).length,
    )[0]!
    const k = best.filter((f) => f === top).length
    const rel = mean(stats.map((s) => s.formats[top]?.relative ?? 0).filter((r) => r > 0))
    out.push({
      id: 'format',
      value: FORMAT_NAME[top] ?? top,
      label: `do best for ${k} of ${stats.length}${rel ? ` · ${rel.toFixed(1)}× their usual` : ''}`,
    })
  }

  const weekly = mean(stats.map((s) => s.posts_per_week).filter((n): n is number => n !== null))
  if (weekly !== null) {
    out.push({
      id: 'rhythm',
      value: `${weekly.toFixed(1)} a week`,
      label: `how often they post · you ${own?.posts_per_week ?? 0}`,
    })
  }

  const rate = mean(stats.map((s) => s.engagement_rate).filter((n): n is number => n !== null))
  if (rate !== null) {
    out.push({
      id: 'engagement',
      value: pct(rate),
      label: `their engagement${own?.engagement_rate != null ? ` · you ${pct(own.engagement_rate)}` : ''}`,
    })
  }

  if (d.moves.length) {
    out.push({
      id: 'moves',
      value: `${d.moves.length} move${d.moves.length === 1 ? '' : 's'}`,
      label: 'signings, launches and campaigns',
    })
  }
  return out
}
