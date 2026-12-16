import { zodResolver } from '@hookform/resolvers/zod'
import { ChevronDown } from 'lucide-react'
import { Controller, useForm, type Control } from 'react-hook-form'
import {
  Button,
  Card,
  CardTitle,
  Field,
  FormGrid,
  Input,
  Select,
  Textarea,
  toast,
} from '@/components/ui'
import { ApiError } from '@/lib/api'
import { PLATFORM_LABEL, formatDate } from '@/lib/format'
import { useSaveGuidelines, useUpdateBrand, type GuidelinesInput } from '@/lib/queries'
import { PLATFORMS, type Brand, type BrandGuidelines } from '@/lib/types'
import { VOICE_OPTIONS, brandSchema as schema, toFormValues, type BrandFormValues } from './helpers'
import { ChoiceChips, TagInput } from './Pickers'

const EMOJI = [
  { value: 'none' as const, label: 'No emoji' },
  { value: 'light' as const, label: 'A few' },
  { value: 'expressive' as const, label: 'Lots' },
]

type TermField = 'audience' | 'words_to_use' | 'words_to_avoid' | 'claims_to_avoid'

/** A TagInput bound to the form. Field hands it the id, so its label points at it. */
function ControlledTags({
  control,
  name,
  disabled,
  ...aria
}: {
  control: Control<BrandFormValues>
  name: TermField
  disabled: boolean
  id?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
}) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <TagInput value={field.value} onChange={field.onChange} disabled={disabled} {...aria} />
      )}
    />
  )
}

/** The essentials up front; every other rule is optional, folded away. */
export function BrandProfileForm({
  brand,
  guidelines,
  readOnly,
}: {
  brand: Brand
  guidelines: BrandGuidelines
  readOnly: boolean
}) {
  const updateBrand = useUpdateBrand(brand.id)
  const saveGuidelines = useSaveGuidelines(brand.id)
  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting, isDirty },
    reset,
  } = useForm<BrandFormValues>({
    resolver: zodResolver(schema),
    defaultValues: toFormValues(brand, guidelines),
  })

  const voices = (
    VOICE_OPTIONS.includes(guidelines.voice.tone)
      ? VOICE_OPTIONS
      : [guidelines.voice.tone, ...VOICE_OPTIONS]
  ).filter(Boolean)

  const onSubmit = handleSubmit(async (v) => {
    try {
      const b = await updateBrand.mutateAsync({
        name: v.name.trim(),
        description: v.description.trim(),
        primary_platform: v.primary_platform,
      })
      const body: GuidelinesInput = {
        voice: { ...guidelines.voice, tone: v.voice },
        audience: { ...guidelines.audience, segments: v.audience },
        words_to_use: v.words_to_use,
        words_to_avoid: v.words_to_avoid,
        claims_to_avoid: v.claims_to_avoid,
        platforms: guidelines.platforms,
        cta_style: v.cta_style.trim(),
        emoji_policy: v.emoji_policy,
        hashtag_policy: v.hashtag_policy.trim(),
        notes: v.notes.trim(),
      }
      const g = await saveGuidelines.mutateAsync(body)
      reset(toFormValues(b, g))
      toast.success('Brand saved')
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not save the brand profile')
    }
  })

  const tags = (name: TermField) => (
    <ControlledTags control={control} name={name} disabled={readOnly} />
  )

  return (
    <form onSubmit={onSubmit} noValidate aria-label="Brand profile">
      <fieldset disabled={readOnly} className="m-0 min-w-0 border-0 p-0">
        <Card>
          <CardTitle title="Profile" />
          {/* Two columns on wide screens: who you are on the left, how you sound on the right. */}
          <div className="grid gap-x-6 min-[1100px]:grid-cols-2">
            <div className="min-w-0">
              <Field label="Brand / business name" error={errors.name?.message} className="mt-0">
                <Input {...register('name')} />
              </Field>
              <Field label="What do you sell?" error={errors.description?.message}>
                <Textarea rows={3} {...register('description')} />
              </Field>
            </div>
            <div className="min-w-0">
              <Field label="Who is it for?" className="mt-0">
                {tags('audience')}
              </Field>
              <Controller
                control={control}
                name="voice"
                render={({ field }) => (
                  <ChoiceChips
                    label="Brand voice"
                    options={voices.map((v) => ({ value: v, label: v }))}
                    value={field.value}
                    onChange={field.onChange}
                    disabled={readOnly}
                  />
                )}
              />
              <Controller
                control={control}
                name="emoji_policy"
                render={({ field }) => (
                  <ChoiceChips
                    label="Emoji"
                    options={EMOJI}
                    value={field.value}
                    onChange={field.onChange}
                    disabled={readOnly}
                  />
                )}
              />
            </div>
          </div>

          <details className="group mt-2 border-t border-line pt-3">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[13px] font-semibold text-ink-soft select-none">
              <ChevronDown
                aria-hidden
                className="size-4 transition-transform group-open:rotate-180"
              />
              More rules (optional)
            </summary>
            <FormGrid className="min-[1100px]:grid-cols-3">
              <Field label="Words to use">{tags('words_to_use')}</Field>
              <Field label="Words to avoid">{tags('words_to_avoid')}</Field>
              <Field label="Claims to avoid">{tags('claims_to_avoid')}</Field>
              <Field label="Hashtags">
                <Input placeholder="e.g. 3-5, such as #handmade" {...register('hashtag_policy')} />
              </Field>
              <Field label="Call to action">
                <Input placeholder="e.g. DM to order" {...register('cta_style')} />
              </Field>
              <Field label="Main platform">
                <Select {...register('primary_platform')}>
                  {PLATFORMS.map((p) => (
                    <option key={p} value={p}>
                      {PLATFORM_LABEL[p]}
                    </option>
                  ))}
                </Select>
              </Field>
            </FormGrid>
            <Field label="Anything else the AI should know" error={errors.notes?.message}>
              <Textarea rows={3} {...register('notes')} />
            </Field>
          </details>
        </Card>
      </fieldset>

      <div className="sticky bottom-0 z-[5] -mx-1 mt-3 flex flex-wrap items-center justify-end gap-3 rounded-[14px] bg-bg/85 px-1 py-2 backdrop-blur">
        <span className="text-[12.5px] text-muted">
          Version {guidelines.version} · {formatDate(guidelines.created_at)}
        </span>
        {readOnly ? (
          <span className="text-[12.5px] text-muted">Only the owner can change the brand.</span>
        ) : (
          <Button type="submit" loading={isSubmitting} disabled={!isDirty}>
            Save brand profile
          </Button>
        )}
      </div>
    </form>
  )
}
