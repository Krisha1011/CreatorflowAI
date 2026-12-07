import type { AccountStats, CompetitorInsights } from '@/lib/types'

export const FORMAT_NAME: Record<string, string> = {
  reel: 'Reels',
  carousel: 'Carousels',
  photo: 'Photos',
  video: 'Videos',
}

/** Our own numbers are only compared once there are enough posts to measure a pace. */
export const MIN_OWN_POSTS = 3

export interface Takeaway {
  id: 'format' | 'rhythm' | 'engagement' | 'moves'
  /** What the box answers, in a few words: "What works best". */
  question: string
  /** The answer, big: "Reels", "About 4 a week". */
  value: string
  /** One plain sentence saying what the answer means. */
  text: string
  /** How we compare, when there's enough to say: good (on par or better) or behind. */
  you?: { text: string; tone: 'good' | 'behind' }
}

/** The middle value: a typical competitor, so one unusual account doesn't skew it. */
function median(xs: number[]) {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

/** "20% more", or "2.4× the" when it's well over double. */
function more(rel: number) {
  return rel >= 2 ? `${rel.toFixed(1)}× the` : `${Math.round((rel - 1) * 100)}% more`
}

/** Likes and comments per follower, as "3 in 100" or "1 in 1,000" people. */
export function reach(rate: number) {
  if (rate >= 0.01) return `${Math.round(rate * 100)} in 100`
  const n = Math.round(rate * 1000)
  return n >= 1 ? `${n} in 1,000` : 'Under 1 in 1,000'
}

function weekly(n: number) {
  const r = n >= 10 ? Math.round(n) : Math.round(n * 2) / 2
  return `${r} a week`
}

/** The headline boxes at the top of the page, each a question with a plain answer. */
export function takeaways(d: CompetitorInsights): Takeaway[] {
  const stats = d.competitors.map((c) => c.stats).filter((s) => s.posts > 0)
  const own: AccountStats | null = d.own && d.own.stats.posts >= MIN_OWN_POSTS ? d.own.stats : null
  const out: Takeaway[] = []

  const best = stats.map((s) => s.best_format).filter((f): f is NonNullable<typeof f> => !!f)
  if (best.length) {
    const top = [...new Set(best)].sort(
      (a, b) => best.filter((f) => f === b).length - best.filter((f) => f === a).length,
    )[0]!
    const k = best.filter((f) => f === top).length
    const rel = median(stats.map((s) => s.formats[top]?.relative ?? 0).filter((r) => r > 0))
    const name = FORMAT_NAME[top] ?? top
    const lift =
      rel && rel >= 1.05 ? ` get ${more(rel)} likes & comments than their average post` : ' do best'
    out.push({
      id: 'format',
      question: 'What works best',
      value: name,
      text: `For ${k} of ${stats.length} competitors, ${name.toLowerCase()}${lift}.`,
      you: own
        ? own.best_format === top
          ? { text: `You: ${name.toLowerCase()} work best for you too`, tone: 'good' }
          : {
              text: own.best_format
                ? `You: ${FORMAT_NAME[own.best_format]?.toLowerCase()} do best for you. Try more ${name.toLowerCase()}`
                : `You: try more ${name.toLowerCase()}`,
              tone: 'behind',
            }
        : undefined,
    })
  }

  const rate = median(stats.map((s) => s.posts_per_week).filter((n): n is number => n !== null))
  if (rate !== null) {
    const mine = own?.posts_per_week ?? null
    out.push({
      id: 'rhythm',
      question: 'How often to post',
      value: `About ${weekly(rate)}`,
      text: 'A typical competitor puts up this many posts every week.',
      you:
        mine === null
          ? undefined
          : mine >= rate * 0.75
            ? { text: `You: ${weekly(mine)}. You keep up`, tone: 'good' }
            : { text: `You: ${weekly(mine)}. Post more often`, tone: 'behind' },
    })
  }

  const eng = median(stats.map((s) => s.engagement_rate).filter((n): n is number => n !== null))
  if (eng !== null) {
    const mine = own?.engagement_rate ?? null
    out.push({
      id: 'engagement',
      question: 'How many followers react',
      value: reach(eng),
      text: 'Followers like or comment on a typical competitor post.',
      you:
        mine === null
          ? undefined
          : mine >= eng * 0.75
            ? { text: `You: ${reach(mine).toLowerCase()}. As good or better`, tone: 'good' }
            : { text: `You: ${reach(mine).toLowerCase()}. Fewer react to yours`, tone: 'behind' },
    })
  }

  if (d.moves.length) {
    const n = d.moves.length
    out.push({
      id: 'moves',
      question: 'What they did lately',
      value: `${n} move${n === 1 ? '' : 's'}`,
      text: 'New launches, ambassadors, campaigns and offers, each with an idea for you.',
    })
  }
  return out
}
