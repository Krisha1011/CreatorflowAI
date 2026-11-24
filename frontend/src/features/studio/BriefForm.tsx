import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { Button, Field, FormGrid, Select, Textarea } from '@/components/ui'
import { FORMAT_LABEL, PLATFORM_LABEL } from '@/lib/format'
import {
  FORMATS,
  GOALS,
  MVP_FORMATS,
  PLATFORMS,
  TONES,
  type ContentFormat,
  type Platform,
} from '@/lib/types'

export const briefSchema = z.object({
  brief: z
    .string()
    .trim()
    .min(10, 'Describe what you want in at least 10 characters')
    .max(2000, 'Keep the brief under 2,000 characters'),
  format: z.enum(FORMATS),
  platform: z.enum(PLATFORMS),
  tone: z.string().min(1),
  goal: z.string().min(1),
})

export type BriefValues = z.infer<typeof briefSchema>

export const DEFAULT_BRIEF: BriefValues = {
  brief: '5 practical tips to make product photography look more professional',
  format: 'social_caption',
  platform: 'instagram',
  tone: TONES[0],
  goal: GOALS[0],
}

export interface BriefFormProps {
  onSubmit: (values: BriefValues) => void | Promise<void>
  submitting?: boolean
  disabled?: boolean
  defaultValues?: Partial<BriefValues>
}

export function BriefForm({ onSubmit, submitting, disabled, defaultValues }: BriefFormProps) {
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<BriefValues>({
    resolver: zodResolver(briefSchema),
    defaultValues: { ...DEFAULT_BRIEF, ...defaultValues },
  })

  const format = watch('format')
  useEffect(() => {
    if (format === 'linkedin_post') setValue('platform', 'linkedin')
  }, [format, setValue])

  return (
    <form onSubmit={handleSubmit((v) => onSubmit(v))} noValidate aria-label="Content brief">
      <Field label="What do you want to create?" error={errors.brief?.message}>
        <Textarea
          placeholder="Example: Launching our new handmade skincare range..."
          {...register('brief')}
        />
      </Field>
      <FormGrid>
        <Field label="Content format">
          <Select {...register('format')}>
            {FORMATS.map((f: ContentFormat) => {
              const mvp = MVP_FORMATS.includes(f)
              return (
                <option key={f} value={f} disabled={!mvp}>
                  {FORMAT_LABEL[f]}
                  {mvp ? '' : ' (soon)'}
                </option>
              )
            })}
          </Select>
        </Field>
        <Field
          label="Platform"
          hint={format === 'linkedin_post' ? 'LinkedIn posts publish to LinkedIn' : undefined}
        >
          <Select {...register('platform')}>
            {PLATFORMS.map((p: Platform) => (
              <option key={p} value={p}>
                {PLATFORM_LABEL[p]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Tone">
          <Select {...register('tone')}>
            {TONES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </Select>
        </Field>
        <Field label="Primary goal">
          <Select {...register('goal')}>
            {GOALS.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </Select>
        </Field>
      </FormGrid>
      <Button type="submit" loading={submitting} disabled={disabled}>
        Generate content ✦
      </Button>
    </form>
  )
}
