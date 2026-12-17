import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useNavigate } from 'react-router'
import { z } from 'zod'
import { useActiveWorkspace } from '@/app/auth'
import {
  Button,
  DocumentsSwitch,
  Field,
  FormGrid,
  Input,
  Modal,
  Select,
  Textarea,
  toast,
} from '@/components/ui'
import {
  civilDayFromInput,
  civilDayOf,
  civilDayToInput,
  DAY_MS,
  zonedToUtc,
} from '@/features/calendar/tz'
import { ApiError } from '@/lib/api'
import { DEFAULT_TZ, PLATFORM_LABEL } from '@/lib/format'
import { useActiveBrand, useCreateCampaign, useKnowledge } from '@/lib/queries'
import { CAMPAIGN_OBJECTIVES, PLATFORMS, TONES } from '@/lib/types'
import { Arrow, ArrowBack } from '@/components/ui/Arrow'

const base = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Give the campaign a name')
    .max(100, 'Keep it under 100 characters'),
  objective: z.enum(CAMPAIGN_OBJECTIVES),
  start_date: z.string().min(1, 'Pick a start date'),
  end_date: z.string().min(1, 'Pick an end date'),
  channels: z
    .array(z.enum(PLATFORMS), 'Pick at least one channel')
    .min(1, 'Pick at least one channel'),
  audience_message: z
    .string()
    .trim()
    .min(10, 'Describe the audience and key message (at least 10 characters)')
    .max(2000, 'Keep it under 2,000 characters'),
  // Start the agents right away: strategy + drafts for this campaign.
  generate: z.boolean(),
  posts: z.coerce.number().int().min(2).max(5),
  tone: z.string().min(1).max(60),
  // Off: written from the brand profile only, without reading the uploaded files.
  use_documents: z.boolean(),
})
const dates = base.pick({ start_date: true, end_date: true })

const schema = base.refine((v) => v.end_date >= v.start_date, {
  message: 'End date must be on or after the start date',
  path: ['end_date'],
  // Run even when other fields (e.g. step 2) are still invalid.
  when: (payload) => dates.safeParse(payload.value).success,
})

export type CampaignWizardValues = z.input<typeof schema>
type Parsed = z.output<typeof schema>

const STEP1 = ['name', 'objective', 'start_date', 'end_date', 'channels'] as const

export function defaultWizardValues(
  tz: string,
  prefill: Partial<CampaignWizardValues> = {},
): CampaignWizardValues {
  const today = civilDayOf(Date.now(), tz)
  return {
    name: '',
    objective: 'Brand awareness',
    start_date: civilDayToInput(today),
    end_date: civilDayToInput(today + 30 * DAY_MS),
    channels: ['instagram'],
    audience_message: '',
    generate: true,
    posts: 5,
    tone: TONES[0],
    use_documents: true,
    ...prefill,
  }
}

export interface CampaignWizardProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  prefill?: Partial<CampaignWizardValues>
}

/** Two-step create wizard: basics, then audience & key message. */
export function CampaignWizard({ open, onOpenChange, prefill }: CampaignWizardProps) {
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="New campaign"
      description="The AI turns your brief into themes, a mix of posts and first drafts."
    >
      {open && <WizardForm prefill={prefill} onDone={() => onOpenChange(false)} />}
    </Modal>
  )
}

function WizardForm({
  prefill,
  onDone,
}: {
  prefill?: Partial<CampaignWizardValues>
  onDone: () => void
}) {
  const ws = useActiveWorkspace()
  const tz = ws?.timezone ?? DEFAULT_TZ
  const { brand } = useActiveBrand()
  const documentCount = useKnowledge(brand?.id).data?.length
  const create = useCreateCampaign()
  const navigate = useNavigate()
  const [step, setStep] = useState<1 | 2>(1)
  const {
    register,
    handleSubmit,
    trigger,
    formState: { errors, isSubmitting },
    watch,
  } = useForm<CampaignWizardValues, unknown, Parsed>({
    resolver: zodResolver(schema),
    defaultValues: defaultWizardValues(tz, prefill),
  })

  const onSubmit = handleSubmit(async (v) => {
    if (!brand) return
    try {
      const c = await create.mutateAsync({
        brand_id: brand.id,
        name: v.name.trim(),
        objective: v.objective,
        audience_message: v.audience_message.trim(),
        start_date: zonedToUtc(civilDayFromInput(v.start_date), 0, 0, tz).toISOString(),
        end_date: zonedToUtc(civilDayFromInput(v.end_date), 23, 59, tz).toISOString(),
        channels: v.channels,
        generate: v.generate,
        posts: v.posts,
        tone: v.tone,
        use_documents: v.use_documents,
      })
      toast.success(
        v.generate ? 'Campaign created: the agents are drafting its posts' : 'Campaign created',
      )
      onDone()
      void navigate(`/campaigns/${c.id}`)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not create the campaign')
    }
  })

  return (
    <form onSubmit={onSubmit} noValidate>
      <p className="mt-0 mb-2 text-[11.5px] font-bold tracking-wider text-primary uppercase">
        Step {step} of 2 · {step === 1 ? 'Basics' : 'Audience & message'}
      </p>

      <div hidden={step !== 1}>
        <Field label="Campaign name" error={errors.name?.message}>
          <Input placeholder="e.g. Summer collection launch" {...register('name')} />
        </Field>
        <Field label="Campaign objective" error={errors.objective?.message}>
          <Select {...register('objective')}>
            {CAMPAIGN_OBJECTIVES.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </Select>
        </Field>
        <FormGrid>
          <Field label="Start date" error={errors.start_date?.message}>
            <Input type="date" {...register('start_date')} />
          </Field>
          <Field label="End date" error={errors.end_date?.message}>
            <Input type="date" {...register('end_date')} />
          </Field>
        </FormGrid>
        <fieldset
          className="my-3 border-0 p-0"
          aria-describedby={errors.channels ? 'channels-error' : undefined}
        >
          <legend className="mb-1.5 text-[11.5px] font-bold text-ink-soft">Channels</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {PLATFORMS.map((p) => (
              <label key={p} className="flex items-center gap-1.5 text-[13px]">
                <input
                  type="checkbox"
                  value={p}
                  className="size-4 accent-primary"
                  {...register('channels')}
                />
                {PLATFORM_LABEL[p]}
              </label>
            ))}
          </div>
          {errors.channels && (
            <p id="channels-error" role="alert" className="mt-1 text-[11.5px] text-red-ink">
              {errors.channels.message}
            </p>
          )}
        </fieldset>
      </div>

      <div hidden={step !== 2}>
        <Field label="Audience and key message" error={errors.audience_message?.message}>
          <Textarea
            placeholder="Who is this for, and what should they remember?"
            {...register('audience_message')}
          />
        </Field>
        <label className="my-2 flex items-center gap-2 text-[13px]">
          <input type="checkbox" className="size-4 accent-primary" {...register('generate')} />
          Draft the posts and images with AI now (you check them before anything goes for review)
        </label>
        {watch('generate') && (
          <FormGrid>
            <Field label="Posts to draft">
              <Select {...register('posts')}>
                {[2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n} posts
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
          </FormGrid>
        )}
        {watch('generate') && (
          <DocumentsSwitch
            className="mt-2"
            on={watch('use_documents')}
            what="campaign"
            documentCount={documentCount}
            {...register('use_documents')}
          />
        )}
      </div>

      <div className="mt-5 flex flex-wrap justify-end gap-2">
        {step === 1 ? (
          <>
            <Button variant="ghost" onClick={onDone}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                if (await trigger([...STEP1])) setStep(2)
              }}
            >
              Next <Arrow />
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => setStep(1)}>
              <ArrowBack /> Back
            </Button>
            <Button type="submit" loading={isSubmitting} disabled={!brand}>
              {watch('generate') ? 'Create AI campaign outline' : 'Create campaign'}
            </Button>
          </>
        )}
      </div>
    </form>
  )
}
