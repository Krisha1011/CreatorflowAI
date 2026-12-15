import { useQuery } from '@tanstack/react-query'
import { CircleCheck, Share2, Smartphone } from 'lucide-react'
import { useState } from 'react'
import { Button, Field, Input, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { PLATFORM_LABEL } from '@/lib/format'
import { copyText, postText } from '@/lib/postText'
import { useMarkPosted } from '@/lib/queries'
import type { ContentDetail } from '@/lib/types'

/** The post's images (in slide order) or a reel's video, as files for the share menu. */
async function imageFiles(item: ContentDetail): Promise<File[]> {
  const safe = item.title.replace(/[^\w-]+/g, '-').slice(0, 40) || 'post'
  if (item.format === 'reel') {
    if (!item.reel) return []
    const res = await fetch(item.reel.video_url)
    if (!res.ok) throw new Error('video download failed')
    return [new File([await res.blob()], `${safe}.mp4`, { type: 'video/mp4' })]
  }
  const images = [...(item.images ?? [])].sort((a, b) => a.slot - b.slot)
  return Promise.all(
    images.map(async (im) => {
      const res = await fetch(im.url)
      if (!res.ok) throw new Error('image download failed')
      const blob = await res.blob()
      return new File([blob], `${safe}-${im.slot + 1}.jpg`, { type: blob.type || 'image/jpeg' })
    }),
  )
}

/** True where the browser can hand image files to other apps (phones, over HTTPS). */
function canShareFiles(files: File[]): boolean {
  try {
    return typeof navigator.canShare === 'function' && navigator.canShare({ files })
  } catch {
    return false
  }
}

/**
 * Hand-off publishing: the caption is copied and the phone's share menu opens with the
 * images, so the user posts in the Instagram app (or schedules it there), then taps
 * "I posted it". Nothing is posted to Instagram by CreatorFlow itself.
 */
export function PostOnPhone({ item, dirty = false }: { item: ContentDetail; dirty?: boolean }) {
  const where = PLATFORM_LABEL[item.platform]
  const instagram = item.platform === 'instagram'
  const caption = postText(item.current)
  const reel = item.format === 'reel'
  const hasImages = reel ? !!item.reel : (item.images?.length ?? 0) > 0
  // Fetched ahead of the tap: phones only open the share menu straight from a tap.
  const files = useQuery({
    queryKey: ['share-files', item.id, item.updated_at],
    queryFn: () => imageFiles(item),
    enabled: hasImages,
    staleTime: Infinity,
    retry: 1,
  })
  const shareable = !!files.data && canShareFiles(files.data)
  const markPosted = useMarkPosted()
  const [shared, setShared] = useState(false)
  const [link, setLink] = useState('')
  const [linkError, setLinkError] = useState<string | undefined>()

  function copyCaption() {
    void copyText(caption).then((ok) =>
      ok
        ? toast.success(`Caption copied: paste it in ${where}`)
        : toast.error('Your browser blocked copying'),
    )
  }

  function share() {
    copyCaption()
    if (!files.data || !shareable) return
    navigator
      .share({ files: files.data })
      .then(() => setShared(true))
      .catch((e: unknown) => {
        if (e instanceof DOMException && e.name === 'AbortError') return // closed the menu
        toast.error('Your phone could not open the share menu. Use Download images instead.')
      })
  }

  async function posted() {
    setLinkError(undefined)
    const url = link.trim()
    if (url && !url.startsWith('https://')) {
      return setLinkError("Paste the post's link, starting with https://")
    }
    try {
      await markPosted.mutateAsync({ id: item.id, url: url || undefined })
      toast.success(`Marked as posted on ${where}`)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not save')
    }
  }

  return (
    <section aria-label={`Post to ${where}`} className="mb-3 rounded-md border border-line p-3">
      <b className="flex items-center gap-1.5 text-[13px]">
        <Smartphone aria-hidden className="size-4" />
        Post it from your phone
      </b>
      <ol className="mt-1.5 mb-2.5 list-decimal space-y-0.5 pl-5 text-[12.5px] text-muted">
        <li>
          Tap <b>Post to {where}</b>: the caption is copied and your share menu opens.
        </li>
        <li>
          Choose {where}
          {instagram ? (reel ? ' → Reels' : ' → Feed') : ''}, paste the caption, then tap Share
          {instagram ? ' (or Advanced settings → Schedule this post)' : ''}.
        </li>
        <li>
          Come back here and tap <b>I posted it</b>, so the Overview counts it.
        </li>
      </ol>

      {dirty && (
        <p className="mt-0 mb-2 text-[12.5px] text-amber-ink">
          Save your edits first: the share uses the saved post.
        </p>
      )}
      {!hasImages && (
        <p className="mt-0 mb-2 text-[12.5px] text-amber-ink">
          {reel
            ? 'This reel has no video yet. Make it in the Reel editor first.'
            : 'This post has no image yet. Use Regenerate image first.'}
        </p>
      )}
      {files.isError && (
        <p role="alert" className="mt-0 mb-2 text-[12.5px] text-red-ink">
          The {reel ? 'video' : 'images'} could not be loaded. Reload the page and try again.
        </p>
      )}

      {shared && (
        <div
          role="status"
          className="mb-2.5 rounded-md bg-sage-soft px-3 py-2.5 text-[13px] text-sage-ink"
        >
          <b className="block">Did it post on {where}?</b>
          <span className="text-[12.5px]">
            Once it&apos;s up, mark it here so the Overview and Analytics count it.
          </span>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void posted()} loading={markPosted.isPending}>
              <CircleCheck aria-hidden className="size-4" />
              Yes, mark as posted
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setShared(false)}>
              Not yet
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {hasImages && (files.isPending || shareable) && (
          <Button size="sm" onClick={share} loading={files.isPending} disabled={dirty}>
            <Share2 aria-hidden className="size-4" />
            Post to {where}
          </Button>
        )}
        <Button
          size="sm"
          variant="light"
          onClick={() => void posted()}
          loading={markPosted.isPending && !shared}
        >
          <CircleCheck aria-hidden className="size-4" />I posted it
        </Button>
        <Button size="sm" variant="ghost" onClick={copyCaption} disabled={dirty}>
          Copy caption
        </Button>
      </div>
      {hasImages && files.isSuccess && !shareable && (
        <p className="mt-2 mb-0 text-[12.5px] text-muted">
          This browser can&apos;t hand {reel ? 'videos' : 'images'} to other apps. Open this post on
          your phone to share it straight to {where}, or use Copy caption and Download images.
        </p>
      )}

      <details className="mt-3 border-t border-line pt-2 text-[12.5px]" open={!!linkError}>
        <summary className="cursor-pointer text-muted">
          Add the link to the {where} post (optional)
        </summary>
        <div className="mt-2">
          <Field label={`Link to the ${where} post (optional)`} error={linkError}>
            <Input
              value={link}
              onChange={(e) => setLink(e.target.value)}
              inputMode="url"
              placeholder={instagram ? 'https://www.instagram.com/p/…' : 'https://…'}
            />
          </Field>
          <span className="text-muted">Saved when you tap I posted it.</span>
        </div>
      </details>
    </section>
  )
}
