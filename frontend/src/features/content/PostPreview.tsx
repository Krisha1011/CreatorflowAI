import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Globe,
  Heart,
  MessageCircle,
  MoreHorizontal,
  Play,
  Repeat2,
  Send,
  Share2,
  ThumbsUp,
  Volume2,
  VolumeX,
  type LucideIcon,
} from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { useBrandAssets, useBrands } from '@/lib/queries'
import type { ContentItem, PostImage } from '@/lib/types'

/**
 * How the post will look on its platform: our own simplified frames (not screenshots),
 * built from the post's text, its finished images, the brand logo and handle.
 */
interface Identity {
  name: string
  handle: string
  logo: string | null
}

function useIdentity(brandId: string): Identity {
  const brand = useBrands().data?.find((b) => b.id === brandId)
  const logo = useBrandAssets(brandId).data?.find((a) => a.kind === 'logo')
  const name = brand?.name ?? 'Your brand'
  const handle =
    brand?.visual.handle?.replace(/^@/, '') || name.toLowerCase().replace(/[^a-z0-9_.]+/g, '_')
  return { name, handle, logo: logo?.thumb_url ?? null }
}

function Avatar({ who, size = 32 }: { who: Identity; size?: number }) {
  return who.logo ? (
    <img
      src={who.logo}
      alt=""
      style={{ width: size, height: size }}
      className="shrink-0 rounded-full border border-[#e4e6eb] bg-white object-contain"
    />
  ) : (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className="grid shrink-0 place-items-center rounded-full bg-[#f1e1e0] text-[13px] font-bold text-[#7a2b39]"
    >
      {who.name.slice(0, 1).toUpperCase()}
    </span>
  )
}

/** The image area: the finished image, a carousel, or what's happening instead. */
function Media({ item, ratio }: { item: ContentItem; ratio: string }) {
  if (item.format === 'reel') return <ReelMedia item={item} />
  return <Images item={item} ratio={ratio} />
}

/** A reel: its finished video (9:16), with the cover as the poster. */
function ReelMedia({ item }: { item: ContentItem }) {
  if (!item.reel) {
    return (
      <div
        style={{ aspectRatio: '9 / 16' }}
        className="grid w-full place-items-center bg-[#f2efea] p-6 text-center text-[12.5px] text-[#65676b]"
      >
        No video yet. Open it in the Reel editor and press Create reel.
      </div>
    )
  }
  return (
    <ReelVideo
      key={item.reel.video_url}
      src={item.reel.video_url}
      poster={item.reel.cover_url}
      label={item.current.alt_text || item.title}
    />
  )
}

/**
 * Plays like a reel on Instagram: starts by itself without sound and loops, with no play
 * bar or timeline. Tap to pause or play; the small button turns the sound on or off.
 */
function ReelVideo({ src, poster, label }: { src: string; poster: string; label: string }) {
  const video = useRef<HTMLVideoElement>(null)
  const [paused, setPaused] = useState(false)
  const [muted, setMuted] = useState(true)

  function toggle() {
    const v = video.current
    if (!v) return
    if (v.paused) void v.play().catch(() => setPaused(true))
    else v.pause()
  }

  return (
    <div style={{ aspectRatio: '9 / 16' }} className="relative w-full overflow-hidden bg-black">
      <video
        ref={video}
        src={src}
        poster={poster}
        autoPlay
        muted={muted}
        loop
        playsInline
        preload="metadata"
        aria-label={label}
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
        onClick={toggle}
        className="block size-full cursor-pointer object-contain"
      />
      {paused && (
        <button
          type="button"
          aria-label="Play"
          onClick={toggle}
          className="absolute inset-0 m-auto grid size-16 place-items-center rounded-full bg-black/40 text-white backdrop-blur-sm"
        >
          <Play aria-hidden className="ml-1 size-7 fill-white" />
        </button>
      )}
      <button
        type="button"
        aria-label={muted ? 'Sound on' : 'Sound off'}
        onClick={() => setMuted((m) => !m)}
        className="absolute right-3 bottom-3 grid size-7 place-items-center rounded-full bg-black/55 text-white"
      >
        {muted ? (
          <VolumeX aria-hidden className="size-3.5" />
        ) : (
          <Volume2 aria-hidden className="size-3.5" />
        )}
      </button>
    </div>
  )
}

function Images({ item, ratio }: { item: ContentItem; ratio: string }) {
  const [index, setIndex] = useState(0)
  const images: PostImage[] = item.images ?? []
  const total = images.length
  if (!total) {
    return (
      <div
        style={{ aspectRatio: ratio }}
        className="grid w-full place-items-center bg-[#f2efea] p-6 text-center text-[12.5px] text-[#65676b]"
      >
        {item.image_pending
          ? 'Making the image…'
          : (item.image_error ?? 'No image yet. Use Regenerate image to make one.')}
      </div>
    )
  }
  const current = images[Math.min(index, total - 1)]!
  return (
    <div className="relative" style={{ aspectRatio: ratio }}>
      <img
        src={current.url}
        alt={item.current.alt_text || item.title}
        className="block size-full object-cover"
      />
      {total > 1 && (
        <>
          <span className="absolute top-2 right-2 rounded-full bg-black/60 px-2 py-0.5 text-[11.5px] text-white">
            {index + 1}/{total}
          </span>
          {index > 0 && (
            <button
              type="button"
              aria-label="Previous slide"
              onClick={() => setIndex(index - 1)}
              className="absolute top-1/2 left-2 grid size-7 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-[#111] shadow transition-transform hover:scale-110"
            >
              <ChevronLeft aria-hidden className="size-4" />
            </button>
          )}
          {index < total - 1 && (
            <button
              type="button"
              aria-label="Next slide"
              onClick={() => setIndex(index + 1)}
              className="absolute top-1/2 right-2 grid size-7 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-[#111] shadow transition-transform hover:scale-110"
            >
              <ChevronRight aria-hidden className="size-4" />
            </button>
          )}
          <div aria-hidden className="absolute bottom-2 left-1/2 flex -translate-x-1/2 gap-1">
            {images.map((im, i) => (
              <span
                key={im.id}
                className={cn(
                  'size-1.5 rounded-full',
                  i === index ? 'bg-[#3897f0]' : 'bg-white/70',
                )}
              />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

/** Caption cut like the apps do, with a "more" toggle. */
function Caption({ text, limit, more }: { text: string; limit: number; more: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > limit
  return (
    <span className="whitespace-pre-line">
      {open || !long ? text : `${text.slice(0, limit).trimEnd()}`}
      {long && !open && (
        <>
          …{' '}
          <button type="button" onClick={() => setOpen(true)} className="text-[#737373]">
            {more}
          </button>
        </>
      )}
    </span>
  )
}

function captionOf(item: ContentItem) {
  const p = item.current
  return [p.hook, p.body, p.cta, p.hashtags.join(' ')]
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n\n')
}

/** Instagram's post frame: the brand's picture and handle, the media, the action icons and
 * the caption. Studio's preview uses it, and so do the post ideas on Compare. */
export function InstagramFrame({
  brandId,
  media,
  caption,
}: {
  brandId: string
  media: ReactNode
  caption: string
}) {
  const who = useIdentity(brandId)
  return (
    <div className="overflow-hidden rounded-[14px] border border-line bg-white text-[13px] text-[#111] shadow-card">
      <div className="flex items-center gap-2 px-3 py-2">
        <Avatar who={who} />
        <b className="flex-1">{who.handle}</b>
        <MoreHorizontal aria-hidden className="size-5" />
      </div>
      {media}
      <div aria-hidden className="flex items-center gap-3.5 px-3 pt-2.5 [&_svg]:size-[22px]">
        <Heart strokeWidth={1.8} />
        <MessageCircle strokeWidth={1.8} />
        <Send strokeWidth={1.8} />
        <Bookmark strokeWidth={1.8} className="ml-auto" />
      </div>
      <p className="m-0 px-3 pt-1 pb-3 leading-snug">
        <b>{who.handle}</b> <Caption text={caption} limit={125} more="more" />
      </p>
    </div>
  )
}

function Feed({
  item,
  who,
  actions,
  meta,
}: {
  item: ContentItem
  who: Identity
  actions: { icon: LucideIcon; label: string }[]
  meta: string
}) {
  return (
    <div className="overflow-hidden rounded-[14px] border border-line bg-white text-[13px] text-[#111] shadow-card">
      <div className="flex items-center gap-2 px-3 pt-3">
        <Avatar who={who} size={40} />
        <div className="min-w-0">
          <b className="block truncate">{who.name}</b>
          <span className="flex items-center gap-1 text-[11.5px] text-[#65676b]">
            {meta} · <Globe aria-hidden className="size-3" />
          </span>
        </div>
      </div>
      <p className="m-0 px-3 py-2 leading-snug">
        <Caption text={captionOf(item)} limit={210} more="see more" />
      </p>
      <Media item={item} ratio="1 / 1" />
      <div
        aria-hidden
        className="flex justify-around border-t border-[#e4e6eb] px-2 py-2 text-[12.5px] font-semibold text-[#65676b]"
      >
        {actions.map(({ icon: Icon, label }) => (
          <span key={label} className="flex items-center gap-1.5">
            <Icon className="size-4" strokeWidth={1.8} />
            {label}
          </span>
        ))}
      </div>
    </div>
  )
}

const LABEL: Record<string, string> = {
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  facebook: 'Facebook',
}

export function PostPreview({ item, className }: { item: ContentItem; className?: string }) {
  const who = useIdentity(item.brand_id)
  const platform = LABEL[item.platform] ?? item.platform
  return (
    <section
      aria-label={`${platform} preview`}
      className={cn('mx-auto w-full max-w-[380px]', className)}
    >
      {item.platform === 'linkedin' ? (
        <Feed
          item={item}
          who={who}
          meta="Now"
          actions={[
            { icon: ThumbsUp, label: 'Like' },
            { icon: MessageCircle, label: 'Comment' },
            { icon: Repeat2, label: 'Repost' },
            { icon: Send, label: 'Send' },
          ]}
        />
      ) : item.platform === 'facebook' ? (
        <Feed
          item={item}
          who={who}
          meta="Just now"
          actions={[
            { icon: ThumbsUp, label: 'Like' },
            { icon: MessageCircle, label: 'Comment' },
            { icon: Share2, label: 'Share' },
          ]}
        />
      ) : (
        <InstagramFrame
          brandId={item.brand_id}
          media={<Media item={item} ratio="4 / 5" />}
          caption={captionOf(item)}
        />
      )}
      <p className="mt-2 mb-0 text-center text-[11.5px] text-muted">
        A preview of how it will look on {platform}; the real app may differ slightly.
      </p>
    </section>
  )
}
