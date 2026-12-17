import { History, MessageSquareText, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { Button, Modal, Tag, buttonClass, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { useBrandAssets, useRestoreImage } from '@/lib/queries'
import type { ContentItem, PostImage } from '@/lib/types'
import { FormatIcon } from '@/components/ui/FormatIcon'
import { formatDateTime } from '@/lib/format'
import { RegenerateImageDialog } from './RegenerateImage'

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

/** Earlier versions of one image, with "Use this one" to bring it back. */
function EarlierVersions({
  item,
  image,
  label,
  onClose,
}: {
  item: ContentItem
  image: PostImage | null
  label: string
  onClose: () => void
}) {
  const restore = useRestoreImage()
  const earlier = image?.previous ?? []
  async function use(id: string) {
    try {
      await restore.mutateAsync({ id: item.id, imageId: id })
      toast.success('Earlier image brought back', {
        description:
          item.status === 'approved'
            ? 'The post goes back to review with this image.'
            : 'The one you replaced is kept too.',
      })
      onClose()
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not bring the image back')
    }
  }
  return (
    <Modal
      open={!!image}
      onOpenChange={(o) => !o && onClose()}
      title={`Earlier versions of ${label}`}
      description="The last two versions are kept. Bringing one back keeps the current one too."
    >
      <ul aria-label="Earlier versions" className="m-0 grid list-none grid-cols-2 gap-3 p-0">
        {earlier.map((v, n) => (
          <li key={v.id} className="min-w-0">
            <img
              src={v.url}
              alt={`Earlier version ${n + 1}`}
              className="block w-full rounded-md border border-line object-cover"
              style={image ? { aspectRatio: `${image.width} / ${image.height}` } : undefined}
            />
            <span className="mt-1 block text-[11.5px] text-muted">
              {formatDateTime(v.created_at)}
            </span>
            {v.feedback && (
              <span className="block truncate text-[11.5px] text-ink-soft" title={v.feedback}>
                “{v.feedback}”
              </span>
            )}
            <Button
              size="sm"
              variant="light"
              className="mt-1.5 w-full"
              loading={restore.isPending && restore.variables?.imageId === v.id}
              onClick={() => void use(v.id)}
            >
              Use this one
            </Button>
          </li>
        ))}
      </ul>
    </Modal>
  )
}

/**
 * The post's images in the editor: thumbnails labelled "AI draft", what's happening
 * (being made / failed), Regenerate with the team's notes for the whole post or one
 * carousel slide, and earlier versions to bring back.
 */
/** A reel has a video instead of images: it is changed in the Reel editor. */
function ReelVideo({ item, canChange }: { item: ContentItem; canChange: boolean }) {
  const project = item.reel?.project_id
  return (
    <section aria-label="Video" className="mb-3 rounded-md border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-[13px]">Video</b>
        {item.reel?.duration != null && <Tag tone="gray">{Math.round(item.reel.duration)} s</Tag>}
        <span className="ml-auto flex gap-2">
          {item.reel && (
            <a href={item.reel.video_url} download className={buttonClass('ghost', 'sm')}>
              Download video
            </a>
          )}
          {canChange && project && item.status !== 'published' && (
            <Link to={`/studio/reel/${project}`} className={buttonClass('light', 'sm')}>
              Edit the video
            </Link>
          )}
        </span>
      </div>
      {!item.reel && (
        <p className="mt-1.5 mb-0 text-[12.5px] text-amber-ink">
          No video yet. Open it in the Reel editor and press Create reel.
        </p>
      )}
    </section>
  )
}

export function PostImages({ item, canChange }: { item: ContentItem; canChange: boolean }) {
  if (item.format === 'reel') return <ReelVideo item={item} canChange={canChange} />
  return <ImagesCard item={item} canChange={canChange} />
}

function ImagesCard({ item, canChange }: { item: ContentItem; canChange: boolean }) {
  // null = closed; `slot` undefined = every image of the post.
  const [regen, setRegen] = useState<{ slot?: number } | null>(null)
  const [history, setHistory] = useState<PostImage | null>(null)
  const images = item.images ?? []
  const allowed = canChange && CHANGEABLE.includes(item.status) && !item.image_pending
  const carousel = images.length > 1
  const notes = !carousel ? images[0]?.feedback : null
  // Say only what really happened: a product photo and a logo are used only when they exist.
  const usedProduct = images.some((im) => !!im.product_id)
  const hasLogo = (useBrandAssets(item.brand_id).data ?? []).some((a) => a.kind === 'logo')

  return (
    <section aria-label="Images" className="mb-3 rounded-md border border-line p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <b className="text-[13px]">{carousel ? `Slides (${images.length})` : 'Image'}</b>
        {images.length > 0 && <Tag tone="rose">AI draft</Tag>}
        {item.image_pending && <Tag tone="primary">Making new image…</Tag>}
        {allowed && (
          <Button size="sm" variant="light" className="ml-auto" onClick={() => setRegen({})}>
            <RefreshCw aria-hidden />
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
              <a
                href={im.url}
                target="_blank"
                rel="noreferrer"
                aria-label={
                  carousel ? `Open slide ${im.slot + 1} full size` : 'Open the image full size'
                }
              >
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
                  onClick={() => setRegen({ slot: im.slot })}
                >
                  <RefreshCw aria-hidden className="size-3.5" />
                  Slide {im.slot + 1}
                </button>
              )}
              {allowed && (im.previous?.length ?? 0) > 0 && (
                <button
                  type="button"
                  className="mt-1 flex items-center gap-1 text-[12px] font-medium text-muted hover:text-ink"
                  aria-label={`Earlier versions of ${carousel ? `slide ${im.slot + 1}` : 'the image'}`}
                  onClick={() => setHistory(im)}
                >
                  <History aria-hidden className="size-3.5" />
                  Earlier ({im.previous.length})
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        !item.image_pending &&
        !item.image_error && <p className="m-0 text-[12.5px] text-muted">No image yet.</p>
      )}
      {notes && (
        <p className="mt-1.5 mb-0 flex items-start gap-1.5 text-[12px] text-ink-soft">
          <MessageSquareText aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted" />
          <span>
            Made from your notes: <q>{notes}</q>
          </span>
        </p>
      )}
      {images.length > 0 && (
        <p className="mt-2 mb-0 text-[11.5px] text-muted">
          {usedProduct ? 'Made by AI around your real product photo' : 'An AI-made scene'}
          {hasLogo ? '; the app adds your logo' : ''}
          {carousel ? ' and the slide text' : ''}. A person approves it with the post.
          {(!usedProduct || !hasLogo) && (
            <>
              {' '}
              <Link to="/brands?tab=visual" className="font-semibold text-primary-ink">
                {!usedProduct && !hasLogo
                  ? 'Add product photos and your logo'
                  : !usedProduct
                    ? 'Add product photos'
                    : 'Add your logo'}
              </Link>{' '}
              so images show your real brand.
            </>
          )}
        </p>
      )}
      {regen && (
        <RegenerateImageDialog
          item={item}
          slot={regen.slot}
          open
          onOpenChange={(o) => !o && setRegen(null)}
        />
      )}
      <EarlierVersions
        item={item}
        image={history}
        label={history && carousel ? `slide ${history.slot + 1}` : 'the image'}
        onClose={() => setHistory(null)}
      />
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
