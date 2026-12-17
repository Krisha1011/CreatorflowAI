import { zodResolver } from '@hookform/resolvers/zod'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { Button, DocumentsSwitch, Field, Input, Select, Textarea } from '@/components/ui'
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
  // Empty on purpose: a filled-in example gets generated as-is by people who just press Generate.
  brief: '',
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
  /** How many brand documents are uploaded; 0 swaps the switch for an upload hint. */
  documentCount?: number
}

/** One-tap starting points for an empty brief; each is a sentence the person then edits. */
const BRIEF_STARTERS = [
  'Introduce our best-selling product and who it is for',
  '3 tips our customers often ask us about',
  'A behind-the-scenes look at how we make it',
  'Answer a common question about our product',
]

export function BriefForm({
  onSubmit,
  submitting,
  disabled,
  defaultValues,
  products = [],
  documentCount,
}: BriefFormProps) {
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    setFocus,
    formState: { errors },
  } = useForm<BriefValues>({
    resolver: zodResolver(briefSchema),
    defaultValues: { ...DEFAULT_BRIEF, ...defaultValues },
  })

  const format = watch('format')
  const useDocuments = watch('use_documents')
  const brief = watch('brief')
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
          rows={3}
          placeholder="e.g. Launching our new handmade skincare range..."
          {...register('brief')}
        />
      </Field>
      {!brief?.trim() && (
        <div className="-mt-1 mb-2 flex flex-wrap gap-1.5" aria-label="Ideas to start from">
          {BRIEF_STARTERS.map((idea) => (
            <button
              key={idea}
              type="button"
              className="rounded-full border border-line bg-subtle/60 px-2.5 py-1 text-[12px] text-ink-soft transition-colors hover:border-primary/40 hover:text-ink"
              onClick={() => {
                setValue('brief', idea)
                setFocus('brief')
              }}
            >
              {idea}
            </button>
          ))}
        </div>
      )}
      {/* Container query, not viewport: this form sits in a narrow card beside the preview. */}
      <div className="@container">
        <div className="grid grid-cols-1 gap-x-4 @[26rem]:grid-cols-2">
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
        </div>
      </div>
      <DocumentsSwitch
        className="mb-3"
        on={useDocuments}
        what="post"
        documentCount={documentCount}
        {...register('use_documents')}
      />
      <Button type="submit" loading={submitting} disabled={disabled}>
        <Spark />
        Generate content
      </Button>
    </form>
  )
}
