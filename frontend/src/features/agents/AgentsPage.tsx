import { Link } from 'react-router'
import { Bot, ChartLine, History } from 'lucide-react'
import { Card, CardTitle, EmptyState, ErrorState, PageHeader, SkeletonCard } from '@/components/ui'
import { useActiveWorkspace } from '@/app/auth'
import { can } from '@/lib/permissions'
import { cn } from '@/lib/cn'
import { formatDateTime, formatNumber } from '@/lib/format'
import { useRuns } from '@/lib/queries'
import { InsightsTabs } from '@/features/analytics/AnalyticsPage'
import { AiCostCard } from './AiCostCard'
import { RunStatusTag } from './RunStatusTag'
import { INTENT_LABEL, formatCost, formatDuration } from './runStatus'
import { Arrow } from '@/components/ui/Arrow'

// With and without the two cost columns (only the owner sees costs).
const COLS = {
  cost: 'md:grid-cols-[2fr_1fr_1.2fr_1.4fr_0.7fr_0.8fr_0.7fr_0.7fr]',
  plain: 'md:grid-cols-[2fr_1fr_1.2fr_1.4fr_0.7fr_0.8fr]',
}

function RunHistory() {
  const ws = useActiveWorkspace()
  const costs = can(ws?.role, 'costs.view')
  const cols = costs ? COLS.cost : COLS.plain
  const { data, isPending, error, refetch } = useRuns()
  return (
    <Card>
      <CardTitle
        title="Run history"
        subtitle={
          costs
            ? 'Every AI run, with its time and what each model cost'
            : 'Every AI run, with its steps and time'
        }
        icon={<History />}
        tone="teal"
      />
      {isPending && <SkeletonCard lines={4} className="border-0 p-0 shadow-none" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {data && !data.length && (
        <EmptyState
          icon={<Bot />}
          title="No runs yet"
          description="Create a post or a campaign and the AI's work shows up here."
          action={
            <Link to="/studio" className="text-[13px] font-semibold text-primary-ink">
              Open studio <Arrow />
            </Link>
          }
        />
      )}
      {data && data.length > 0 && (
        <div role="table" aria-label="Agent runs" className="text-[12.5px]">
          <div
            role="row"
            className={cn('hidden gap-3 pb-2 text-[11.5px] font-semibold text-muted md:grid', cols)}
          >
            {[
              'Run',
              'Intent',
              'Status',
              'Started',
              'Duration',
              'Tokens',
              ...(costs ? ['Text cost', 'Image cost'] : []),
            ].map((h) => (
              <span key={h} role="columnheader">
                {h}
              </span>
            ))}
          </div>
          {data.map((r) => (
            <Link
              key={r.id}
              to={`/agents/runs/${r.id}`}
              role="row"
              className={cn(
                'grid grid-cols-2 gap-x-3 gap-y-1 border-t border-line py-2.5 text-ink no-underline hover:bg-primary-wash md:items-center md:gap-y-0',
                cols,
              )}
            >
              <span role="cell" className="col-span-2 truncate font-bold md:col-span-1">
                {r.title}
              </span>
              <span role="cell" className="text-muted">
                {INTENT_LABEL[r.intent]}
              </span>
              <span role="cell" className="justify-self-end md:justify-self-start">
                <RunStatusTag status={r.status} />
              </span>
              <span role="cell" className="text-muted">
                {formatDateTime(r.started_at, ws?.timezone)}
              </span>
              <span role="cell" className="justify-self-end md:justify-self-start">
                {formatDuration(r.duration_ms)}
              </span>
              <span role="cell" className="text-muted">
                {formatNumber(r.total_tokens)} tokens
              </span>
              {costs && (
                <>
                  <span role="cell" className="justify-self-end md:justify-self-start">
                    <span className="text-muted md:hidden">Text </span>
                    {formatCost(r.text_cost_usd ?? 0)}
                  </span>
                  <span role="cell" className="md:justify-self-start">
                    <span className="text-muted md:hidden">Images </span>
                    {formatCost(r.image_cost_usd ?? 0)}
                  </span>
                </>
              )}
            </Link>
          ))}
        </div>
      )}
    </Card>
  )
}

export function AgentsPage() {
  const ws = useActiveWorkspace()
  return (
    <>
      <PageHeader title="Insights" icon={<ChartLine />} />
      <InsightsTabs />
      {can(ws?.role, 'costs.view') && <AiCostCard />}
      <RunHistory />
    </>
  )
}
