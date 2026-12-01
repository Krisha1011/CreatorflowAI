import { RefreshCw } from 'lucide-react'
import { Button, Tag, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { useRegenerateImages } from '@/lib/queries'
import type { ContentItem } from '@/lib/types'
import { FormatIcon } from '@/components/ui/FormatIcon'

const CHANGEABLE = ['draft', 'in_review', 'approved']

/** Save every image of the post (each carousel slide as its own file). */
export async function downloadImages(item: ContentItem): Promise<void> {
  const safe = item.title.replace(/[^\w-]+/g, '-').slice(0, 40) || 'post'
  for (const im of item.images ?? []) {
    const blob = await fetch(im.url).then((r) => {
      if (!r.ok) throw new Error('download failed')
      return r.blob()
    })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${safe}-${im.slot + 1}.jpg`
    a.click()
    URL.revokeObjectURL(a.href)
  }
}

/**
 * The post's images in the editor: thumbnails labelled "AI draft", what's happening
 * (being made / failed), and Regenerate for the whole post or one carousel slide.
 */
export function PostImages({ item, canChange }: { item: ContentItem; canChange: boolean }) {
  const regen = useRegenerateImages()
  const images = item.images ?? []
  const allowed = canChange && CHANGEABLE.includes(item.status) && !item.image_pending
  const carousel = images.length > 1

  async function run(slot?: number) {
    try {
      await regen.mutateAsync({ id: item.id, slot })
      toast.success(
        slot === undefined ? 'Making new images…' : `Making a new image for slide ${slot + 1}…`,
        {
          description:
            item.status === 'approved'
              ? 'The post goes back to review with the new image.'
              : undefined,
        },
      )
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not start a new image')
    }
  }

  return (
    <section aria-label="Images" className="mb-3 rounded-md border border-line p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <b className="text-[13px]">{carousel ? `Slides (${images.length})` : 'Image'}</b>
        {images.length > 0 && <Tag tone="rose">AI draft</Tag>}
        {item.image_pending && <Tag tone="primary">Making new image…</Tag>}
        {allowed && (
          <Button
            size="sm"
            variant="light"
            className="ml-auto"
            loading={regen.isPending && regen.variables?.slot === undefined}
            onClick={() => void run()}
          >
            {images.length ? 'Regenerate image' + (carousel ? 's' : '') : 'Make image'}
          </Button>
        )}
      </div>
      {item.image_error && !item.image_pending && (
        <p
          role="alert"
          className="mt-0 mb-2 rounded-sm bg-amber-soft px-2 py-1.5 text-[12.5px] text-amber-ink"
        >
          {item.image_error}
        </p>
      )}
      {images.length > 0 ? (
        <ul aria-label="Post images" className="m-0 flex list-none gap-2 overflow-x-auto p-0 pb-1">
          {images.map((im) => (
            <li key={im.id} className="w-[96px] shrink-0">
              <a href={im.url} target="_blank" rel="noreferrer">
                <img
                  src={im.url}
                  alt={carousel ? `Slide ${im.slot + 1}` : 'Post image'}
                  className="block w-full rounded-sm border border-line object-cover"
                  style={{ aspectRatio: `${im.width} / ${im.height}` }}
                />
              </a>
              {carousel && allowed && (
                <button
                  type="button"
                  className="mt-1 inline-flex items-center gap-1 text-[12px] font-semibold text-primary-ink"
                  aria-label={`Regenerate slide ${im.slot + 1}`}
                  onClick={() => void run(im.slot)}
                >
                  <RefreshCw aria-hidden className="size-3.5" />
                  Slide {im.slot + 1}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        !item.image_pending &&
        !item.image_error && <p className="m-0 text-[12.5px] text-muted">No image yet.</p>
      )}
      <p className="mt-2 mb-0 text-[11.5px] text-muted">
        Made by AI around your real product photo; the app adds your logo
        {carousel ? ' and the slide text' : ''}. A person approves it with the post.
      </p>
    </section>
  )
}

/** A list thumbnail: the post's first image, or its format icon when it has none. */
export function PostThumb({ item, size = 40 }: { item: ContentItem; size?: number }) {
  const first = item.images?.[0]
  return first ? (
    <img
      src={first.url}
      alt=""
      style={{ width: size, height: size }}
      className="shrink-0 rounded-[10px] border border-line object-cover"
    />
  ) : (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className="grid shrink-0 place-items-center rounded-[10px] bg-primary-soft text-primary-ink"
    >
      <FormatIcon format={item.format} />
    </span>
  )
}
