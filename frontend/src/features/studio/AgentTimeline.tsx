import { Check, X } from 'lucide-react'
import { cn } from '@/lib/cn'
import { ONBOARDING_NODES } from '@/features/agents/runStatus'
import type { JobEvent } from '@/lib/types'

export const NODE_LABEL: Record<string, string> = {
  supervisor: 'Reading your brief',
  brand_intelligence: 'Checking your brand',
  content_strategy: 'Planning the content',
  content_creation: 'Writing',
  creative_asset: 'Making the image',
  validation: 'Checking the rules',
  save_drafts: 'Saving drafts',
  human_approval: 'Ready for a person to approve',
  calendar: 'Planning the calendar',
  ...ONBOARDING_NODES,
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
    if (e.status === 'done' || e.status === 'awaiting_approval' || e.status === 'awaiting_input')
      continue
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
          className="flex animate-rise items-start gap-3 border-b border-line py-2.5 last:border-0"
        >
          <span
            aria-hidden
            className={cn(
              'mt-0.5 grid size-[22px] shrink-0 place-items-center rounded-full text-[11.5px] font-bold',
              s.status === 'completed' && 'bg-sage-soft text-sage-ink',
              s.status === 'failed' && 'bg-red-soft text-red-ink',
              s.status === 'started' && 'text-primary',
            )}
          >
            {s.status === 'completed' ? (
              <Check className="size-3" strokeWidth={2.6} />
            ) : s.status === 'failed' ? (
              <X className="size-3" strokeWidth={2.6} />
            ) : (
              <span className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
            )}
          </span>
          <div className="min-w-0">
            <b className="block text-[13px] font-medium">{NODE_LABEL[s.node] ?? s.node}</b>
            <p className="m-0 text-[12px] text-muted">{s.message}</p>
            {s.status === 'started' && (
              <span
                aria-hidden
                className="mt-1.5 block h-1 w-40 max-w-full animate-shimmer rounded-full bg-linear-to-r from-line via-primary/40 to-line bg-size-[200%_100%]"
              />
            )}
          </div>
          <span className="sr-only">{s.status === 'started' ? 'in progress' : s.status}</span>
        </li>
      ))}
      {!steps.length && !finished && (
        <li className="py-2 text-[12.5px] text-muted">Starting agent run…</li>
      )}
    </ol>
  )
}
