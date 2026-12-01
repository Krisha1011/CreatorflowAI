import { useEffect, useRef, useState } from 'react'
import { Button, Field, Input, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { useInvalidateContent, useReviseWithAI } from '@/lib/queries'
import type { ContentItem } from '@/lib/types'
import { useJobEvents } from '@/lib/useJobEvents'
import { Spark } from '@/components/ui/Arrow'

/**
 * "Revise with AI": the Content Creation agent rewrites a sent-back draft from the
 * reviewer's comment (plus an optional editor note). The result is saved as a new
 * version and stays a draft, so the editor checks it before sending it for review.
 */
export function ReviseWithAI({
  item,
  withNote = false,
  onDone,
}: {
  item: ContentItem
  withNote?: boolean
  onDone?: (contentId: string) => void
}) {
  const revise = useReviseWithAI()
  const refresh = useInvalidateContent()
  const [runId, setRunId] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const stream = useJobEvents(runId)
  const handled = useRef<string | null>(null)

  const last = stream.events.at(-1)
  const failed = stream.events.find((e) => e.node === 'end' && e.status === 'failed')

  useEffect(() => {
    if (!runId || handled.current === runId) return
    if (stream.done) {
      handled.current = runId
      refresh()
      toast.success('AI revised the draft. Check it, then send it for review.')
      onDone?.(item.id)
    } else if (failed || stream.error) {
      handled.current = runId
      toast.error(failed?.message ?? 'The AI could not revise this draft')
    }
  }, [runId, stream.done, stream.error, failed, refresh, onDone, item.id])

  async function start() {
    try {
      const ref = await revise.mutateAsync({ id: item.id, note: note.trim() || undefined })
      handled.current = null
      setRunId(ref.run_id)
      setNote('')
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not start the AI revision')
    }
  }

  const finished = !!stream.done || !!failed || !!stream.error
  const working = revise.isPending || (!!runId && !finished)
  return (
    <div className="flex flex-col gap-1.5">
      {withNote && (
        <Field label="Extra note for the AI (optional)" className="my-0">
          <Input
            value={note}
            disabled={working}
            placeholder="e.g. keep it under 3 lines"
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => void start()} loading={working} disabled={working}>
          <Spark />
          Revise with AI
        </Button>
        {working && (
          <span role="status" className="text-[12.5px] text-muted">
            {last?.message ?? 'Starting the revision…'}
          </span>
        )}
      </div>
    </div>
  )
}
