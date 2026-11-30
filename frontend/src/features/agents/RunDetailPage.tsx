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

const STEP_ICON: Record<WorkflowStep['status'], { icon: string; cls: string; label: string }> = {
  completed: { icon: '✓', cls: 'bg-green-soft text-green-ink', label: 'Completed' },
  failed: { icon: '✕', cls: 'bg-red-soft text-red-ink', label: 'Failed' },
  running: { icon: '●', cls: 'bg-violet-soft text-violet-ink', label: 'Running' },
  skipped: { icon: '–', cls: 'bg-[#f0eff5] text-muted', label: 'Skipped' },
}

function BackLink() {
  return (
    <Link to="/agents" className="text-[12px] font-bold text-violet-ink no-underline">
      ← All agents and runs
    </Link>
  )
}

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] text-muted">{label}</dt>
      <dd className="m-0 truncate text-[12px] font-bold">{children}</dd>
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
          icon="🧭"
          title="Run not found"
          description="This run doesn't exist or belongs to another workspace."
          action={
            <Link to="/agents" className="text-[12px] font-bold text-violet-ink">
              Back to AI Agents →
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
                <span className="font-mono text-[11px]">{run.trace_id}</span>
              </Meta>
              <Meta label="Started">{formatDateTime(run.started_at, ws?.timezone)}</Meta>
              <Meta label="Duration">{formatDuration(run.duration_ms)}</Meta>
              <Meta label="Total tokens">{formatNumber(run.total_tokens)}</Meta>
              <Meta label="Estimated cost">{formatCost(run.cost_usd)}</Meta>
            </dl>
          </Card>
          {run.error && (
            <p
              role="alert"
              className="mt-4 mb-0 rounded-md bg-red-soft px-3 py-2 text-[12px] text-red-ink"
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
              action={<span className="text-[10px] text-muted">{run.steps.length} steps</span>}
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
                        'z-[1] grid size-8 shrink-0 place-items-center rounded-full text-[13px] font-bold',
                        st.cls,
                      )}
                    >
                      {st.icon}
                    </span>
                    <div className="min-w-0 flex-1 rounded-md border border-line p-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                        <b className="text-[12px]">{NODE_LABEL[s.node] ?? s.node}</b>
                        <span className="text-[10px] text-muted">
                          {s.latency_ms} ms · {formatNumber(s.tokens_in)} in /{' '}
                          {formatNumber(s.tokens_out)} out
                        </span>
                      </div>
                      <p className="mt-1.5 mb-0 text-[11px] break-words text-muted">
                        <span className="text-ink">{s.input_summary}</span> → {s.output_summary}
                      </p>
                      {s.error && (
                        <p
                          role="alert"
                          className="mt-1.5 mb-0 rounded-sm bg-red-soft px-2 py-1 text-[11px] text-red-ink"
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
