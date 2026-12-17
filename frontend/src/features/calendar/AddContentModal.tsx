import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { Button, Field, FormGrid, Input, Modal, Select, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { FORMAT_LABEL, PLATFORM_LABEL } from '@/lib/format'
import { useActiveBrand, useAddCalendarItem, useCampaigns } from '@/lib/queries'
import { MVP_FORMATS, PLATFORMS, type ContentFormat, type Platform } from '@/lib/types'
import { DAY_MS, civilDayOf, civilDayToInput, inputsToUtcIso } from './tz'

const schema = z.object({
  title: z.string().trim().min(1, 'Enter a title').max(120, 'Keep the title under 120 characters'),
  platform: z.enum(PLATFORMS),
  format: z.enum(MVP_FORMATS as [ContentFormat, ...ContentFormat[]]),
  date: z.string().min(1, 'Pick a date'),
  time: z.string().min(1, 'Pick a time'),
  campaign_id: z.string(),
})
type Values = z.infer<typeof schema>

export interface AddContentModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  tz: string
  /** Civil day (ms) to pre-fill, e.g. from the + on an empty day. Defaults to tomorrow. */
  day?: number | null
}

export function AddContentModal({ open, onOpenChange, tz, day }: AddContentModalProps) {
  const { brand } = useActiveBrand()
  const campaigns = useCampaigns()
  const add = useAddCalendarItem()
  const [tomorrow] = useState(() => civilDayToInput(civilDayOf(Date.now(), tz) + DAY_MS))
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: '',
      platform: (brand?.primary_platform ?? 'instagram') as Platform,
      format: 'social_caption',
      date: tomorrow,
      time: '10:00',
      campaign_id: '',
    },
  })

  // Opening from a day cell picks that day.
  useEffect(() => {
    if (open) setValue('date', day != null ? civilDayToInput(day) : tomorrow)
  }, [open, day, tomorrow, setValue])

  const onSubmit = handleSubmit(async (v) => {
    if (!brand) return
    const scheduled_at = inputsToUtcIso(v.date, v.time, tz)
    if (new Date(scheduled_at).getTime() <= Date.now()) {
      setError('date', { message: 'Pick a time in the future' })
      return
    }
    try {
      await add.mutateAsync({
        brand_id: brand.id,
        title: v.title.trim(),
        platform: v.platform,
        format: v.format,
        scheduled_at,
        campaign_id: v.campaign_id || null,
      })
      toast.success('Added to the calendar as a draft')
      reset()
      onOpenChange(false)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not add the item')
    }
  })

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Plan a post"
      description={`Hold a slot in the calendar and write the post later. Times are in ${tz}.`}
    >
      <form onSubmit={onSubmit} noValidate>
        <Field label="Title" error={errors.title?.message}>
          <Input placeholder="e.g. Behind the scenes: packing orders" {...register('title')} />
        </Field>
        <FormGrid>
          <Field label="Platform" error={errors.platform?.message}>
            <Select {...register('platform')}>
              {PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {PLATFORM_LABEL[p]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Format" error={errors.format?.message}>
            <Select {...register('format')}>
              {MVP_FORMATS.map((f) => (
                <option key={f} value={f}>
                  {FORMAT_LABEL[f]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Date" error={errors.date?.message}>
            <Input type="date" {...register('date')} />
          </Field>
          <Field label="Time" error={errors.time?.message}>
            <Input type="time" {...register('time')} />
          </Field>
        </FormGrid>
        <Field label="Campaign (optional)">
          <Select {...register('campaign_id')}>
            <option value="">No campaign</option>
            {campaigns.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" loading={isSubmitting} disabled={!brand}>
            Add to calendar
          </Button>
        </div>
      </form>
    </Modal>
  )
}
