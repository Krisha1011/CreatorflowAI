import { zodResolver } from '@hookform/resolvers/zod'
import { Ban, Check, Hash, ShieldAlert, ShieldCheck, Store, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import {
  AIHighlight,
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
import {
  VOICE_OPTIONS,
  brandSchema as schema,
  splitList,
  toFormValues,
  type BrandFormValues,
} from './helpers'

/** A field label with a small coloured icon, so each guardrail reads at a glance. */
function IconLabel({
  icon: Icon,
  className,
  children,
}: {
  icon: LucideIcon
  className: string
  children: ReactNode
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Icon aria-hidden className={`size-3.5 ${className}`} strokeWidth={2.2} />
      {children}
    </span>
  )
}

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
    handleSubmit,
    formState: { errors, isSubmitting, isDirty },
    reset,
  } = useForm<BrandFormValues>({
    resolver: zodResolver(schema),
    defaultValues: toFormValues(brand, guidelines),
  })

  const voices = VOICE_OPTIONS.includes(guidelines.voice.tone)
    ? VOICE_OPTIONS
    : [guidelines.voice.tone, ...VOICE_OPTIONS]

  const onSubmit = handleSubmit(async (v) => {
    try {
      const b = await updateBrand.mutateAsync({
        name: v.name.trim(),
        description: v.description.trim(),
        primary_platform: v.primary_platform,
      })
      const body: GuidelinesInput = {
        voice: { ...guidelines.voice, tone: v.voice },
        audience: { ...guidelines.audience, segments: splitList(v.audience) },
        words_to_use: splitList(v.words_to_use),
        words_to_avoid: splitList(v.words_to_avoid),
        claims_to_avoid: splitList(v.claims_to_avoid),
        platforms: guidelines.platforms,
        cta_style: v.cta_style.trim(),
        emoji_policy: v.emoji_policy,
        hashtag_policy: v.hashtag_policy.trim(),
        notes: v.notes.trim(),
      }
      const g = await saveGuidelines.mutateAsync(body)
      reset(toFormValues(b, g))
      toast.success(`Saved · guidelines v${g.version}`)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not save the brand profile')
    }
  })

  return (
    <form onSubmit={onSubmit} noValidate aria-label="Brand profile">
      <fieldset disabled={readOnly} className="m-0 min-w-0 border-0 p-0">
        <div className="grid grid-cols-1 gap-4 min-[950px]:grid-cols-[1.25fr_1fr]">
          <Card>
            <CardTitle
              title="Brand identity"
              subtitle="Who you are, who you talk to and how you sound"
              icon={<Store />}
            />
            <Field label="Brand / business name" error={errors.name?.message}>
              <Input {...register('name')} />
            </Field>
            <Field label="What does your brand do?" error={errors.description?.message}>
              <Textarea {...register('description')} />
            </Field>
            <FormGrid>
              <Field label="Primary audience" hint="Comma-separated segments">
                <Input {...register('audience')} />
              </Field>
              <Field label="Primary platform">
                <Select {...register('primary_platform')}>
                  {PLATFORMS.map((p) => (
                    <option key={p} value={p}>
                      {PLATFORM_LABEL[p]}
                    </option>
                  ))}
                </Select>
              </Field>
            </FormGrid>
            <Field label="Brand voice" error={errors.voice?.message}>
              <Select {...register('voice')}>
                {voices.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </Select>
            </Field>
            <FormGrid>
              <Field label="Call-to-action style">
                <Input {...register('cta_style')} />
              </Field>
              <Field label="Emoji policy">
                <Select {...register('emoji_policy')}>
                  <option value="none">None</option>
                  <option value="light">Light</option>
                  <option value="expressive">Expressive</option>
                </Select>
              </Field>
            </FormGrid>
          </Card>

          <Card>
            <CardTitle
              title="Brand knowledge & guardrails"
              subtitle="What the AI must say, and must never say"
              icon={<ShieldCheck />}
              tone="sage"
            />
            <Field
              label={
                <IconLabel icon={Check} className="text-sage-ink">
                  Words and phrases to use
                </IconLabel>
              }
              hint="Comma-separated"
            >
              <Input {...register('words_to_use')} />
            </Field>
            <Field
              label={
                <IconLabel icon={Ban} className="text-red-ink">
                  Words to avoid
                </IconLabel>
              }
              hint="Comma-separated; drafts containing these are blocked"
            >
              <Input {...register('words_to_avoid')} />
            </Field>
            <Field
              label={
                <IconLabel icon={ShieldAlert} className="text-amber-ink">
                  Claims to avoid
                </IconLabel>
              }
              hint="Comma-separated"
            >
              <Input {...register('claims_to_avoid')} />
            </Field>
            <Field
              label={
                <IconLabel icon={Hash} className="text-teal-ink">
                  Hashtag policy
                </IconLabel>
              }
            >
              <Input {...register('hashtag_policy')} />
            </Field>
            <Field label="Brand guidelines / knowledge notes" error={errors.notes?.message}>
              <Textarea {...register('notes')} />
            </Field>
            <AIHighlight title="Brand memory:">
              Before every generation the Brand Intelligence Agent retrieves these guidelines plus
              the documents in the Knowledge tab, filtered to this brand only.
            </AIHighlight>
          </Card>
        </div>
      </fieldset>

      <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
        <span className="text-[12.5px] text-muted">
          Guidelines v{guidelines.version} · saved {formatDate(guidelines.created_at)}
        </span>
        {readOnly ? (
          <span className="text-[12.5px] text-muted">
            Only the workspace owner can change the brand profile.
          </span>
        ) : (
          <Button type="submit" loading={isSubmitting} disabled={!isDirty}>
            Save brand profile
          </Button>
        )}
      </div>
    </form>
  )
}
