import { Tag, type TagTone } from '@/components/ui'
import type { RunStatus } from '@/lib/types'

const TONE: Record<RunStatus, TagTone> = {
  completed: 'sage',
  running: 'primary',
  queued: 'primary',
  awaiting_approval: 'amber',
  awaiting_input: 'amber',
  failed: 'red',
}

const LABEL: Record<RunStatus, string> = {
  completed: 'Completed',
  running: 'Running',
  queued: 'Queued',
  awaiting_approval: 'Awaiting approval',
  awaiting_input: 'Waiting for you',
  failed: 'Failed',
}

export function RunStatusTag({ status }: { status: RunStatus }) {
  return <Tag tone={TONE[status]}>{LABEL[status]}</Tag>
}
