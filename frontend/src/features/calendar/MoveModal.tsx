import { useState } from 'react'
import { Button, Field, FormGrid, Input, Modal, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { useReschedule } from '@/lib/queries'
import type { ContentItem } from '@/lib/types'
import { civilDayOf, civilDayToInput, inputsToUtcIso, timeInputOf } from './tz'

/** Keyboard-accessible alternative to drag-to-reschedule. */
export function MoveModal({
  item,
  tz,
  onClose,
}: {
  item: ContentItem | null
  tz: string
  onClose: () => void
}) {
  return (
    <Modal
      open={!!item}
      onOpenChange={(o) => !o && onClose()}
      title={item ? `Move “${item.title}”` : 'Move'}
      description={`Pick a new date and time (${tz}).`}
    >
      {item && <MoveForm key={item.id} item={item} tz={tz} onClose={onClose} />}
    </Modal>
  )
}

function MoveForm({ item, tz, onClose }: { item: ContentItem; tz: string; onClose: () => void }) {
  const reschedule = useReschedule()
  const [date, setDate] = useState(civilDayToInput(civilDayOf(item.scheduled_at!, tz)))
  const [time, setTime] = useState(timeInputOf(item.scheduled_at!, tz))
  const [error, setError] = useState<string | undefined>()

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!date || !time) return setError('Pick a date and time')
    try {
      await reschedule.mutateAsync({ id: item.id, scheduled_at: inputsToUtcIso(date, time, tz) })
      toast.success('Rescheduled')
      onClose()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reschedule')
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <FormGrid>
        <Field label="New date" error={error}>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="New time">
          <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </Field>
      </FormGrid>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={reschedule.isPending}>
          Move
        </Button>
      </div>
    </form>
  )
}
