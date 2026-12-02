import { Link } from 'react-router'
import { Bot, History, Megaphone, ShieldCheck } from 'lucide-react'
import {
  Card,
  CardTitle,
  EmptyState,
  ErrorState,
  PageHeader,
  SkeletonCard,
  Tag,
  buttonClass,
} from '@/components/ui'
import { useActiveWorkspace } from '@/app/auth'
import { formatDateTime, formatNumber } from '@/lib/format'
import { can } from '@/lib/permissions'
import { useRuns } from '@/lib/queries'
import { RunStatusTag } from './RunStatusTag'
import { INTENT_LABEL, formatCost, formatDuration } from './runStatus'
import { Arrow } from '@/components/ui/Arrow'

function RunHistory() {
  const ws = useActiveWorkspace()
  const { data, isPending, error, refetch } = useRuns()
  return (
    <Card>
      <CardTitle
        title="Run history"
        subtitle="Every run, with its steps, time and cost"
        icon={<History />}
        tone="teal"
      />
      {isPending && <SkeletonCard lines={4} className="border-0 p-0 shadow-none" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {data && !data.length && (
        <EmptyState
          icon={<Bot />}
          title="No runs yet"
          description="Create a campaign in Campaign Manager, or a post in the AI Content Studio, and the agents' work shows up here."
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
            className="hidden grid-cols-[2fr_1fr_1.2fr_1.4fr_0.7fr_0.8fr_0.7fr] gap-3 pb-2 text-[11.5px] font-semibold text-muted md:grid"
          >
            {['Run', 'Intent', 'Status', 'Started', 'Duration', 'Tokens', 'Cost'].map((h) => (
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
              className="grid grid-cols-2 gap-x-3 gap-y-1 border-t border-line py-2.5 text-ink no-underline hover:bg-primary-wash md:grid-cols-[2fr_1fr_1.2fr_1.4fr_0.7fr_0.8fr_0.7fr] md:items-center md:gap-y-0"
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
              <span role="cell" className="justify-self-end md:justify-self-start">
                {formatCost(r.cost_usd)}
              </span>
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
      <PageHeader
        eyebrow="What the AI has been doing"
        title="Activity logs"
        subtitle="Every time the agents plan a campaign or write a post, the run shows up here with its steps, time and cost. Nothing is published without a person's approval."
        icon={<Bot />}
        action={
          can(ws?.role, 'content.create') ? (
            <Link to="/campaigns?new=1" className={buttonClass('primary')}>
              <Megaphone aria-hidden />
              New campaign
            </Link>
          ) : (
            <Tag tone="sage">
              <ShieldCheck aria-hidden className="size-3.5" />
              Human approval built in
            </Tag>
          )
        }
      />
      <RunHistory />
    </>
  )
}
