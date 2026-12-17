import { MessageCircleQuestion } from 'lucide-react'
import { useState } from 'react'
import { Button, Card, CardTitle, Field, Input, Textarea } from '@/components/ui'
import { cn } from '@/lib/cn'
import type { OnboardingPhoto, OnboardingQuestion, ProductPick } from '@/lib/types'

/** Photos the agent thinks are products: tick the ones you sell and name them. */
export function PhotoPicker({
  photos,
  picks,
  onChange,
  disabled,
}: {
  photos: OnboardingPhoto[]
  picks: Record<number, string | null>
  onChange: (next: Record<number, string | null>) => void
  disabled?: boolean
}) {
  return (
    <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-4">
      {photos.map((p) => {
        const name = picks[p.n]
        const on = name !== null && name !== undefined
        return (
          <li
            key={p.n}
            className={cn(
              'overflow-hidden rounded-[12px] border bg-paper',
              on ? 'border-primary ring-2 ring-primary/20' : 'border-line',
            )}
          >
            <label className="block cursor-pointer">
              <img
                src={p.image_url}
                alt={p.label || `Photo ${p.n}`}
                className="aspect-square w-full object-cover"
              />
              <span className="flex items-center gap-2 px-2.5 pt-2 text-[12.5px] font-medium">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={disabled}
                  onChange={(e) => onChange({ ...picks, [p.n]: e.target.checked ? p.label : null })}
                />
                I sell this
              </span>
            </label>
            <div className="px-2.5 pb-2.5">
              <Input
                aria-label={`Name for photo ${p.n}`}
                value={name ?? ''}
                placeholder={p.label || 'Product name'}
                disabled={disabled || !on}
                maxLength={120}
                onChange={(e) => onChange({ ...picks, [p.n]: e.target.value })}
                className="mt-1.5"
              />
            </div>
          </li>
        )
      })}
    </ul>
  )
}

export function toPicks(picks: Record<number, string | null>): ProductPick[] {
  return Object.entries(picks)
    .filter(([, name]) => name !== null && name.trim())
    .map(([n, name]) => ({ n: Number(n), name: (name ?? '').trim() }))
}

/** The agent's follow-up questions (at most two), asked only for what was missing. */
export function FollowUpStep({
  questions,
  busy,
  onSubmit,
}: {
  questions: OnboardingQuestion[]
  busy: boolean
  onSubmit: (answers: Record<string, string>, products: ProductPick[]) => void
}) {
  const [text, setText] = useState<Record<string, string>>({})
  const [picks, setPicks] = useState<Record<number, string | null>>({})

  return (
    <Card>
      <CardTitle
        icon={<MessageCircleQuestion />}
        tone="amber"
        title={questions.length === 1 ? 'One quick question' : 'Two quick questions'}
        subtitle="We couldn't tell this from what we read. Leave any box empty to skip it."
      />
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const answers = Object.fromEntries(
            Object.entries(text)
              .map(([k, v]) => [k, v.trim()])
              .filter(([, v]) => v),
          )
          onSubmit(answers, toPicks(picks))
        }}
      >
        {questions.map((q) =>
          q.kind === 'products' ? (
            <fieldset key={q.id} className="my-4 border-0 p-0">
              <legend className="mb-1 p-0 text-[13.5px] font-semibold">{q.text}</legend>
              <p className="m-0 mb-3 text-[12px] text-muted">{q.hint}</p>
              <PhotoPicker photos={q.photos} picks={picks} onChange={setPicks} disabled={busy} />
            </fieldset>
          ) : (
            <Field key={q.id} label={q.text} hint={q.hint}>
              <Textarea
                rows={3}
                maxLength={1500}
                value={text[q.id] ?? ''}
                disabled={busy}
                onChange={(e) => setText({ ...text, [q.id]: e.target.value })}
              />
            </Field>
          ),
        )}
        <div className="mt-5">
          <Button type="submit" disabled={busy}>
            {busy ? 'Sending…' : 'Continue'}
          </Button>
        </div>
      </form>
    </Card>
  )
}
