import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { useNavigate } from 'react-router'
import { z } from 'zod'
import { Button, Card, CardTitle, Field, Note, Select, Textarea, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { PLATFORM_LABEL } from '@/lib/format'
import { useActiveBrand, useStartCampaign } from '@/lib/queries'
import { Spark } from '@/components/ui/Arrow'

const CHANNELS = ['instagram', 'linkedin', 'facebook'] as const

const schema = z.object({
  objective: z.string().trim().min(10, 'Describe the campaign in at least 10 characters').max(2000),
  channels: z.array(z.enum(CHANNELS)).min(1, 'Pick at least one channel'),
  posts: z.coerce.number().int().min(2).max(5),
  tone: z.string().max(60),
  goal: z.string().max(60),
})
type Values = z.input<typeof schema>
type Parsed = z.output<typeof schema>

const TONES = ['Friendly and engaging', 'Storytelling', 'Professional', 'Playful', 'Educational']
const GOALS = ['Brand awareness', 'Product promotion', 'Engagement', 'Education']

/** Start a campaign run: Brand -> Strategy -> parallel drafts -> validation -> approval. */
export function StartCampaign() {
  const { brand } = useActiveBrand()
  const start = useStartCampaign()
  const navigate = useNavigate()
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<Values, unknown, Parsed>({
    resolver: zodResolver(schema),
    defaultValues: {
      objective: '',
      channels: ['instagram', 'linkedin'],
      posts: 3,
      tone: 'Friendly and engaging',
      goal: 'Brand awareness',
    },
  })

  const onSubmit = handleSubmit(async (v) => {
    if (!brand) return
    try {
      const run = await start.mutateAsync({
        intent: 'campaign',
        brand_id: brand.id,
        objective: v.objective.trim(),
        channels: v.channels,
        posts: v.posts,
        tone: v.tone,
        goal: v.goal,
      })
      toast.success('Campaign run started')
      void navigate(`/agents/runs/${run.id}`)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not start the run')
    }
  })

  return (
    <Card className="mt-4">
      <CardTitle
        title="Start a campaign run"
        action={<span className="text-[11.5px] text-muted">{brand ? brand.name : 'No brand'}</span>}
      />
      <form onSubmit={onSubmit} noValidate aria-label="Start a campaign run">
        <Field label="Campaign objective" error={errors.objective?.message}>
          <Textarea
            rows={3}
            placeholder="e.g. Launch our Monsoon Petrichor candle for the rainy season"
            {...register('objective')}
          />
        </Field>
        <div className="grid grid-cols-1 gap-x-3 sm:grid-cols-4">
          <fieldset className="my-2 min-w-0 border-0 p-0 sm:col-span-2">
            <legend className="mb-1.5 text-[11.5px] font-bold text-ink-soft">Channels</legend>
            <div className="flex flex-wrap gap-3">
              {CHANNELS.map((c) => (
                <label key={c} className="flex items-center gap-1.5 text-[13px]">
                  <input type="checkbox" value={c} {...register('channels')} />
                  {PLATFORM_LABEL[c]}
                </label>
              ))}
            </div>
            {errors.channels && (
              <p role="alert" className="mt-1 mb-0 text-[12.5px] text-red-ink">
                {errors.channels.message}
              </p>
            )}
          </fieldset>
          <Field label="Posts">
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
        </div>
        <Field label="Goal">
          <Select {...register('goal')}>
            {GOALS.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </Select>
        </Field>
        <Button type="submit" loading={isSubmitting} disabled={!brand}>
          <Spark />
          Run the agents
        </Button>
      </form>
      <Note>
        The Strategy agent plans one angle per post, the Content Creation agent drafts them in
        parallel and validation checks every draft. The run also creates a campaign in Campaign
        Manager: check its drafts, then send the whole campaign for review.
      </Note>
    </Card>
  )
}
