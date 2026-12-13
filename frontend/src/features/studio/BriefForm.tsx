import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { Button, Field, FormGrid, Input, Select, Textarea } from '@/components/ui'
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
import { Spark } from '@/components/ui/Arrow'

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
  // '' = let the app pick the product named in the brief (or the brand's only one).
  product_id: z.string().optional(),
  // Off: this one post is written from the brand profile only, without the uploaded documents.
  use_documents: z.boolean(),
})

export type BriefValues = z.infer<typeof briefSchema>

export const DEFAULT_BRIEF: BriefValues = {
  brief: '5 practical tips to make product photography look more professional',
  format: 'social_caption',
  platform: 'instagram',
  tone: TONES[0],
  goal: GOALS[0],
  use_documents: true,
}

export interface BriefFormProps {
  onSubmit: (values: BriefValues) => void | Promise<void>
  submitting?: boolean
  disabled?: boolean
  defaultValues?: Partial<BriefValues>
  /** The brand's product photos: the image is built around the chosen one. */
  products?: { id: string; name: string }[]
}

export function BriefForm({
  onSubmit,
  submitting,
  disabled,
  defaultValues,
  products = [],
}: BriefFormProps) {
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
  const useDocuments = watch('use_documents')
  // Big catalogs: type to narrow the list; the chosen product always stays in it.
  const [productQuery, setProductQuery] = useState('')
  const chosen = watch('product_id')
  const q = productQuery.trim().toLowerCase()
  const shownProducts = q
    ? products.filter((p) => p.id === chosen || p.name.toLowerCase().includes(q))
    : products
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
        {products.length > 0 && (
          <div className="grid content-start gap-1.5">
            <Field
              label="Product"
              hint="The image is built around this product's photo. With no photo, the AI draws it from your brief."
            >
              <Select {...register('product_id')}>
                <option value="">Pick from the brief automatically</option>
                {shownProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            {products.length > 8 && (
              <Input
                type="search"
                aria-label="Search products"
                placeholder={`Search ${products.length} products`}
                value={productQuery}
                onChange={(e) => setProductQuery(e.target.value)}
              />
            )}
          </div>
        )}
      </FormGrid>
      <label className="mb-5 flex cursor-pointer items-start gap-3 rounded-[14px] border border-line bg-subtle/50 p-3.5">
        <input
          type="checkbox"
          role="switch"
          aria-labelledby="use-documents-label"
          aria-describedby="use-documents-hint"
          className="peer sr-only"
          {...register('use_documents')}
        />
        <span
          aria-hidden
          className="relative mt-0.5 h-6 w-10 shrink-0 rounded-full bg-field transition-colors peer-checked:bg-sage peer-focus-visible:ring-2 peer-focus-visible:ring-primary/40 after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-paper after:shadow-card after:transition-transform peer-checked:after:translate-x-4"
        />
        <span className="min-w-0">
          <span id="use-documents-label" className="block text-[13.5px] font-semibold text-ink">
            Use my brand documents
          </span>
          <span id="use-documents-hint" className="block text-[12.5px] text-muted">
            {useDocuments
              ? 'The AI reads the files you uploaded for facts about your brand.'
              : 'Off for this post: written fresh from your brand profile only.'}
          </span>
        </span>
      </label>
      <Button type="submit" loading={submitting} disabled={disabled}>
        <Spark />
        Generate content
      </Button>
    </form>
  )
}
