import { ChartLine, TrendingDown, TrendingUp } from 'lucide-react'
import { Link } from 'react-router'
import { Card, CardTitle, ErrorState, Skeleton, buttonClass } from '@/components/ui'
import { Arrow } from '@/components/ui/Arrow'
import { cn } from '@/lib/cn'
import { FORMAT_LABEL, PLATFORM_LABEL, formatChange, formatNumber } from '@/lib/format'
import { useAnalytics } from '@/lib/queries'
import type { Analytics, ContentFormat, Kpi } from '@/lib/types'

const DAYS = 7

function Tile({ k }: { k: Kpi }) {
  const empty = k.value === null
  const value = empty ? '—' : k.unit === 'h' ? `${k.value} h` : formatNumber(k.value!)
  // Faster approvals are better, so fewer hours counts as "up".
  const better =
    k.change_pct === null || k.change_pct === 0
      ? null
      : k.key === 'review_hours'
        ? k.change_pct < 0
        : k.change_pct > 0
  return (
    <div className="rounded-md bg-bg p-3">
      <dt className="text-[11.5px] text-muted">{k.label}</dt>
      <dd className="m-0">
        <span className="font-display block text-[22px] leading-tight font-semibold tabular-nums">
          {value}
        </span>
        <span
          className={cn(
            'mt-0.5 flex items-center gap-1 text-[11.5px] font-medium',
            better === null ? 'text-muted' : better ? 'text-sage-ink' : 'text-rose-ink',
          )}
        >
          {better === true && <TrendingUp aria-hidden className="size-3" />}
          {better === false && <TrendingDown aria-hidden className="size-3" />}
          {k.change_pct === null ? 'No earlier week' : `${formatChange(k.change_pct)} vs last week`}
        </span>
      </dd>
    </div>
  )
}

/** One plain sentence on what the week's numbers mean. */
function takeaway(data: Analytics): string {
  const kpi = (key: string) => data.kpis.find((k) => k.key === key)?.value ?? 0
  const created = kpi('created')
  const published = kpi('published')
  if (!created && !published) return 'Nothing made this week yet. Start with a post in Create.'
  const out = [
    `You made ${created} post${created === 1 ? '' : 's'} and published ${published} this week.`,
  ]
  const top = data.by_format[0]
  if (top?.created)
    out.push(`Top format: ${FORMAT_LABEL[top.format as ContentFormat] ?? top.format}.`)
  const channel = data.by_channel[0]
  if (channel?.created) out.push(`Top channel: ${PLATFORM_LABEL[channel.platform]}.`)
  return out.join(' ')
}

/** Home: the week at a glance, with the way into Insights. */
export function InsightsSnapshot() {
  const { data, isPending, error, refetch } = useAnalytics(DAYS)
  return (
    <Card>
      <section aria-label="Your week">
        <CardTitle
          title="Your week"
          subtitle={`Last ${DAYS} days, compared with the week before`}
          icon={<ChartLine />}
          tone="sage"
          action={
            <Link to="/analytics" className={buttonClass('outline', 'sm')}>
              See insights <Arrow />
            </Link>
          }
        />
        {error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : isPending ? (
          <div className="grid grid-cols-2 gap-3 @xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-[78px] rounded-md" />
            ))}
          </div>
        ) : (
          data && (
            <>
              <dl className="m-0 grid grid-cols-2 gap-3 @xl:grid-cols-4">
                {data.kpis.map((k) => (
                  <Tile key={k.key} k={k} />
                ))}
              </dl>
              <p className="m-0 mt-3 text-[13px] text-ink-soft">{takeaway(data)}</p>
            </>
          )
        )}
      </section>
    </Card>
  )
}
