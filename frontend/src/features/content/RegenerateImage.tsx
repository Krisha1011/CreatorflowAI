import { ImagePlus, Wand2 } from 'lucide-react'
import { useState } from 'react'
import { Button, Field, Modal, Textarea, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useRegenerateImages } from '@/lib/queries'
import type { ContentItem } from '@/lib/types'

const MAX = 300

/** Quick picks: each adds a ready-made note (click again to take it out). */
const QUICK: { label: string; text: string }[] = [
  { label: 'Brighter', text: 'make it brighter' },
  { label: 'Darker', text: 'make it darker and moodier' },
  { label: 'Different background', text: 'use a different background' },
  { label: 'Product bigger', text: 'make the product bigger in the frame' },
  { label: 'More festive', text: 'make it more festive' },
  { label: 'Simpler', text: 'keep it simpler with fewer props' },
  { label: 'Closer shot', text: 'show a closer shot of the product' },
]

type Mode = 'edit' | 'new'

function addNote(notes: string, text: string): string {
  const parts = notes
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
  const has = parts.some((p) => p.toLowerCase() === text)
  const next = has ? parts.filter((p) => p.toLowerCase() !== text) : [...parts, text]
  return next.join(', ').slice(0, MAX)
}

/**
 * "Regenerate image" with the team's notes: say what should change, then either change
 * the current picture or make a fresh scene that follows the notes. `slot` is one
 * carousel slide; leave it out for every image of the post.
 */
export function RegenerateImageDialog({
  item,
  slot,
  open,
  onOpenChange,
}: {
  item: ContentItem
  slot?: number
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const regen = useRegenerateImages()
  const images = item.images ?? []
  const current = slot === undefined ? images[0] : images.find((i) => i.slot === slot)
  const targets = slot === undefined ? images : current ? [current] : []
  // "Change this image" needs the clean copy saved since that option arrived.
  const older = targets.length > 0 && targets.some((i) => !i.editable)
  const canEdit = targets.length > 0 && !older
  const [notes, setNotes] = useState('')
  const [picked, setMode] = useState<Mode>('edit')
  // With no image yet there is nothing to change: a new scene it is.
  const mode: Mode = canEdit ? picked : 'new'
  const slides = item.current.slides?.length ?? 0
  const count = slot === undefined ? Math.max(images.length, Math.min(slides, 10), 1) : 1
  const what =
    slot !== undefined ? `slide ${slot + 1}` : count > 1 ? `all ${count} slides` : 'the image'
  const needsNotes = mode === 'edit' && !notes.trim()

  function close(next: boolean) {
    if (!next) {
      setNotes('')
      setMode('edit')
    }
    onOpenChange(next)
  }

  async function submit() {
    try {
      await regen.mutateAsync({ id: item.id, slot, feedback: notes, mode })
      toast.success(mode === 'edit' ? `Changing ${what}…` : `Making a new scene for ${what}…`, {
        description:
          item.status === 'approved'
            ? 'The post goes back to review with the new image.'
            : 'The current image is kept, so you can bring it back.',
      })
      close(false)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not start a new image')
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={close}
      title={slot === undefined ? 'Regenerate image' : `Regenerate slide ${slot + 1}`}
      description="Tell the AI what to change. Your product photo, logo and text stay the same."
      footer={
        <>
          <Button variant="ghost" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => void submit()}
            loading={regen.isPending}
            disabled={needsNotes}
            title={needsNotes ? 'Write what should change first' : undefined}
          >
            <Wand2 aria-hidden />
            Regenerate
          </Button>
        </>
      }
    >
      <div className="flex gap-4">
        {current && (
          <img
            src={current.url}
            alt={slot === undefined ? 'Current image' : `Current slide ${slot + 1}`}
            className="hidden w-[92px] shrink-0 self-start rounded-md border border-line object-cover sm:block"
            style={{ aspectRatio: `${current.width} / ${current.height}` }}
          />
        )}
        <div className="min-w-0 flex-1">
          <Field
            label="What should change in this image?"
            hint={`${notes.length}/${MAX}${mode === 'new' ? ' · optional for a new scene' : ''}`}
          >
            <Textarea
              value={notes}
              maxLength={MAX}
              rows={3}
              className="min-h-[84px]"
              placeholder="e.g. Make the background more festive, add lit diyas, and make the kit a bit bigger"
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
          <div role="group" aria-label="Quick picks" className="mt-2 flex flex-wrap gap-1.5">
            {QUICK.map((q) => {
              const on = notes.toLowerCase().includes(q.text)
              return (
                <button
                  key={q.label}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setNotes((n) => addNote(n, q.text))}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors',
                    on
                      ? 'border-primary/40 bg-primary-soft text-primary-ink'
                      : 'border-line bg-paper text-ink-soft hover:border-ink/25',
                  )}
                >
                  {q.label}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      <fieldset className="mt-4 grid gap-2 border-0 p-0 sm:grid-cols-2">
        <legend className="mb-1.5 text-[12.5px] font-semibold text-ink-soft">How</legend>
        {(
          [
            {
              value: 'edit',
              title: 'Change this image',
              text: older
                ? 'Not for images made before this option: use New scene'
                : 'Keep the scene, only apply your notes',
              icon: <Wand2 aria-hidden className="size-4" />,
              disabled: !canEdit,
            },
            {
              value: 'new',
              title: 'New scene',
              text: 'Start fresh, following your notes',
              icon: <ImagePlus aria-hidden className="size-4" />,
              disabled: false,
            },
          ] as const
        ).map((o) => (
          <label
            key={o.value}
            className={cn(
              'flex cursor-pointer items-start gap-2.5 rounded-md border p-3 transition-colors',
              mode === o.value ? 'border-primary/40 bg-primary-wash' : 'border-line bg-paper',
              o.disabled && 'cursor-not-allowed opacity-55',
            )}
          >
            <input
              type="radio"
              name="regen-mode"
              value={o.value}
              checked={mode === o.value}
              disabled={o.disabled}
              onChange={() => setMode(o.value)}
              className="mt-0.5 accent-[var(--color-primary)]"
            />
            <span className="min-w-0">
              <b className="flex items-center gap-1.5 text-[13.5px] font-semibold">
                {o.icon}
                {o.title}
              </b>
              <span className="block text-[12px] text-muted">{o.text}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <p className="mt-3 mb-0 text-[12px] text-muted">
        Uses {count} image{count === 1 ? '' : 's'} from this month's limit.
        {item.status === 'approved' && ' The post goes back to review with the new image.'}
      </p>
    </Modal>
  )
}
