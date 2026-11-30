import { cn } from '@/lib/cn'
import type { JobEvent } from '@/lib/types'

export const NODE_LABEL: Record<string, string> = {
  supervisor: 'Intake / Supervisor',
  brand_intelligence: 'Brand Intelligence',
  content_strategy: 'Content Strategy',
  content_creation: 'Content Creation',
  creative_asset: 'Creative Asset',
  validation: 'Validation',
  save_drafts: 'Save drafts',
  human_approval: 'Human approval',
  calendar: 'Calendar & Campaign',
  end: 'Result',
}

interface StepRow {
  node: string
  status: JobEvent['status']
  message: string
}

/** Collapse the event stream into one row per agent node (latest status wins). */
export function toSteps(events: JobEvent[]): StepRow[] {
  const rows: StepRow[] = []
  for (const e of events) {
    if (e.status === 'done' || e.status === 'awaiting_approval') continue
    // "progress" only updates the message of a step that is still running;
    // "waiting" (paused for approval) shows as an open step.
    const status = e.status === 'progress' || e.status === 'waiting' ? 'started' : e.status
    // A run-level failure stops whichever step was still running: mark it failed
    // with the reason instead of leaving its spinner going.
    if (e.node === 'end' && e.status === 'failed') {
      const running = rows.filter((r) => r.status === 'started')
      running.forEach((r) => {
        r.status = 'failed'
        r.message = e.message
      })
      if (running.length) continue
    }
    const row = rows.find((r) => r.node === e.node)
    if (row) {
      row.status = status
      row.message = e.message
    } else {
      rows.push({ node: e.node, status, message: e.message })
    }
  }
  return rows
}

export function AgentTimeline({ events, finished }: { events: JobEvent[]; finished: boolean }) {
  const steps = toSteps(events)
  return (
    <ol aria-label="Agent progress" aria-live="polite" className="m-0 grid list-none gap-0 p-0">
      {steps.map((s) => (
        <li
          key={s.node}
          className="flex items-start gap-2.5 border-b border-line py-2 last:border-0"
        >
          <span
            aria-hidden
            className={cn(
              'mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-bold',
              s.status === 'completed' && 'bg-green-soft text-green-ink',
              s.status === 'failed' && 'bg-red-soft text-red-ink',
              s.status === 'started' && 'text-violet',
            )}
          >
            {s.status === 'completed' ? (
              '✓'
            ) : s.status === 'failed' ? (
              '✕'
            ) : (
              <span className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
            )}
          </span>
          <div className="min-w-0">
            <b className="block text-[11px]">{NODE_LABEL[s.node] ?? s.node}</b>
            <p className="m-0 text-[10px] text-muted">{s.message}</p>
          </div>
          <span className="sr-only">{s.status === 'started' ? 'in progress' : s.status}</span>
        </li>
      ))}
      {!steps.length && !finished && (
        <li className="py-2 text-[11px] text-muted">Starting agent run…</li>
      )}
    </ol>
  )
}
