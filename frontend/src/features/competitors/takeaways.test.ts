import { describe, expect, it } from 'vitest'
import type { AccountStats, CompetitorInsights } from '@/lib/types'
import { reach, takeaways } from './takeaways'

const stats = (posts_per_week: number, engagement_rate: number, posts = 25) =>
  ({
    posts,
    posts_per_week,
    engagement_rate,
    best_format: 'reel',
    formats: { reel: { count: 10, share: 0.4, relative: 1.2 } },
  }) as unknown as AccountStats

const insights = (own: AccountStats | null) =>
  ({
    competitors: [
      stats(3.6, 0.0115),
      stats(5.3, 0.0005),
      stats(2.6, 0.0008),
      stats(16.4, 0.0006), // posts far more than the rest
      stats(3.7, 0.0358),
    ].map((s, i) => ({ username: `c${i}`, stats: s })),
    own: own ? { username: 'me', stats: own } : null,
    moves: [],
  }) as unknown as CompetitorInsights

describe('takeaways', () => {
  it('uses a typical competitor, so one unusual account does not skew it', () => {
    const t = takeaways(insights(null))
    expect(t.find((x) => x.id === 'rhythm')?.value).toBe('About 3.5 a week')
    expect(t.find((x) => x.id === 'engagement')?.value).toBe('1 in 1,000')
    expect(t.find((x) => x.id === 'format')?.text).toBe(
      'For 5 of 5 competitors, reels get 20% more likes & comments than their average post.',
    )
  })

  it('does not compare our numbers from one post', () => {
    const t = takeaways(insights(stats(1, 0, 1)))
    expect(t.every((x) => x.you === undefined)).toBe(true)
  })

  it('says when we post less', () => {
    const t = takeaways(insights(stats(1, 0.002)))
    expect(t.find((x) => x.id === 'rhythm')?.you).toEqual({
      text: 'You: 1 a week. Post more often',
      tone: 'behind',
    })
    expect(t.find((x) => x.id === 'engagement')?.you?.tone).toBe('good')
  })

  it('puts reactions in people', () => {
    expect(reach(0.031)).toBe('3 in 100')
    expect(reach(0.0012)).toBe('1 in 1,000')
    expect(reach(0.0002)).toBe('Under 1 in 1,000')
  })
})
