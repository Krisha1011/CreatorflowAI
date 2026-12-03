import { useState } from 'react'
import { Button, Field, FormGrid, Input, toast } from '@/components/ui'
import {
  civilDayOf,
  civilDayToInput,
  DAY_MS,
  inputsToUtcIso,
  timeInputOf,
} from '@/features/calendar/tz'
import { ApiError } from '@/lib/api'
import { useContentAction, useReschedule } from '@/lib/queries'
import type { ContentDetail } from '@/lib/types'

/** Approved post: pick a slot and schedule it in one step (calendar slot + status). */
export function SchedulePanel({ item, tz }: { item: ContentDetail; tz: string }) {
  const reschedule = useReschedule()
  const act = useContentAction()
  const start = item.scheduled_at ?? new Date(Date.now() + DAY_MS).toISOString()
  const [date, setDate] = useState(civilDayToInput(civilDayOf(start, tz)))
  const [time, setTime] = useState(item.scheduled_at ? timeInputOf(start, tz) : '18:30')
  const [error, setError] = useState<string | undefined>()
  const busy = reschedule.isPending || act.isPending

  async function schedule() {
    setError(undefined)
    if (!date || !time) return setError('Pick a date and time')
    try {
      await reschedule.mutateAsync({ id: item.id, scheduled_at: inputsToUtcIso(date, time, tz) })
      await act.mutateAsync({ id: item.id, action: 'schedule' })
      toast.success('Scheduled: at that time the owner is reminded to post it from their phone')
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not schedule')
    }
  }

  return (
    <section aria-label="Schedule" className="mb-3 rounded-md border border-line p-3">
      <b className="text-[13px]">Schedule this post</b>
      <FormGrid>
        <Field label="Date" error={error}>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label={`Time (${tz})`}>
          <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </Field>
      </FormGrid>
      <Button size="sm" onClick={() => void schedule()} loading={busy}>
        Schedule post
      </Button>
    </section>
  )
}
