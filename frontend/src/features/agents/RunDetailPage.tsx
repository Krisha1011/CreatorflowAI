import { ArrowRight, Check, Compass, Minus, X } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { Card, CardTitle, EmptyState, ErrorState, PageHeader, SkeletonCard } from '@/components/ui'
import { useActiveWorkspace } from '@/app/auth'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatDateTime, formatNumber } from '@/lib/format'
import { useRun } from '@/lib/queries'
import type { WorkflowStep } from '@/lib/types'
import { ApprovalPanel, DraftsCard, ScheduleCard, StrategyCard } from './RunPanels'
import { RunStatusTag } from './RunStatusTag'
import { INTENT_LABEL, NODE_LABEL, formatCost, formatDuration } from './runStatus'
import { Arrow, ArrowBack } from '@/components/ui/Arrow'

const STEP_ICON: Record<
  WorkflowStep['status'],
  { icon: React.ReactNode; cls: string; label: string }
> = {
  completed: {
    icon: <Check className="size-4" strokeWidth={2.4} />,
    cls: 'bg-sage-soft text-sage-ink',
    label: 'Completed',
  },
  failed: {
    icon: <X className="size-4" strokeWidth={2.4} />,
    cls: 'bg-red-soft text-red-ink',
    label: 'Failed',
  },
  running: {
    icon: (
      <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
    ),
    cls: 'bg-primary-soft text-primary-ink',
    label: 'Running',
  },
  skipped: {
    icon: <Minus className="size-4" strokeWidth={2.4} />,
    cls: 'bg-subtle text-muted',
    label: 'Skipped',
  },
}

function BackLink() {
  return (
    <Link to="/agents" className="text-[13px] font-bold text-primary-ink no-underline">
      <ArrowBack /> Activity log
    </Link>
  )
}

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11.5px] text-muted">{label}</dt>
      <dd className="m-0 truncate text-[13px] font-bold">{children}</dd>
    </div>
  )
}

export function RunDetailPage() {
  const { id } = useParams()
  const ws = useActiveWorkspace()
  const { data: run, isPending, error, refetch } = useRun(id)

  if (error instanceof ApiError && error.status === 404) {
    return (
      <>
        <BackLink />
        <EmptyState
          className="mt-4"
          icon={<Compass />}
          title="Run not found"
          description="This run doesn't exist or belongs to another workspace."
          action={
            <Link to="/agents" className="text-[13px] font-bold text-primary-ink">
              Back to Activity log <Arrow />
            </Link>
          }
        />
      </>
    )
  }

  return (
    <>
      <BackLink />
      {isPending && <SkeletonCard lines={6} className="mt-4" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} className="mt-4" />}
      {run && (
        <>
          <PageHeader
            eyebrow={`${INTENT_LABEL[run.intent]} run`}
            title={run.title}
            action={<RunStatusTag status={run.status} />}
          />
          <Card>
            <dl className="m-0 grid grid-cols-2 gap-4 sm:grid-cols-3 min-[950px]:grid-cols-5">
              <Meta label="Trace id">
                <span className="font-mono text-[12.5px]">{run.trace_id}</span>
              </Meta>
              <Meta label="Started">{formatDateTime(run.started_at, ws?.timezone)}</Meta>
              <Meta label="Duration">{formatDuration(run.duration_ms)}</Meta>
              <Meta label="Total tokens">{formatNumber(run.total_tokens)}</Meta>
              {run.cost_usd !== null && (
                <Meta label="Estimated cost">
                  {formatCost(run.cost_usd)}
                  <span className="block text-[11.5px] font-normal text-muted">
                    Text {formatCost(run.text_cost_usd ?? 0)} · Images{' '}
                    {formatCost(run.image_cost_usd ?? 0)}
                  </span>
                </Meta>
              )}
            </dl>
          </Card>
          {run.error && (
            <p
              role="alert"
              className="mt-4 mb-0 rounded-md bg-red-soft px-3 py-2 text-[13px] text-red-ink"
            >
              {run.error}
            </p>
          )}
          <ApprovalPanel run={run} />
          <StrategyCard run={run} />
          <DraftsCard run={run} />
          <ScheduleCard run={run} />

          <Card className="mt-4">
            <CardTitle
              title="Step timeline"
              action={<span className="text-[11.5px] text-muted">{run.steps.length} steps</span>}
            />
            {!run.steps.length && <EmptyState title="No steps recorded yet" />}
            <ol className="relative m-0 list-none p-0">
              {run.steps.map((s, i) => {
                const st = STEP_ICON[s.status]
                const last = i === run.steps.length - 1
                return (
                  <li key={s.id} className="relative flex gap-3 pb-5 last:pb-0">
                    {!last && (
                      <span
                        aria-hidden
                        className="absolute top-8 bottom-0 left-[15px] w-px bg-line"
                      />
                    )}
                    <span
                      aria-label={st.label}
                      role="img"
                      className={cn(
                        'z-[1] grid size-8 shrink-0 place-items-center rounded-full text-[14px] font-bold',
                        st.cls,
                      )}
                    >
                      {st.icon}
                    </span>
                    <div className="min-w-0 flex-1 rounded-md border border-line p-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                        <b className="text-[13px]">{NODE_LABEL[s.node] ?? s.node}</b>
                        <span className="text-[11.5px] text-muted">
                          {s.latency_ms} ms · {formatNumber(s.tokens_in)} in /{' '}
                          {formatNumber(s.tokens_out)} out
                        </span>
                      </div>
                      <p className="mt-1.5 mb-0 text-[12.5px] break-words text-muted">
                        <span className="text-ink">{s.input_summary}</span>
                        <ArrowRight
                          aria-hidden
                          className="mx-1 inline size-3.5 align-[-0.15em] text-muted"
                        />
                        {s.output_summary}
                      </p>
                      {s.error && (
                        <p
                          role="alert"
                          className="mt-1.5 mb-0 rounded-sm bg-red-soft px-2 py-1 text-[12.5px] text-red-ink"
                        >
                          {s.error}
                        </p>
                      )}
                    </div>
                  </li>
                )
              })}
            </ol>
          </Card>
        </>
      )}
    </>
  )
}
