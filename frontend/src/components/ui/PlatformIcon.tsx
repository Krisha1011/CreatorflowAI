import { cn } from '@/lib/cn'
import type { Platform } from '@/lib/types'

/*
 * Simple marks for the social platforms (Lucide no longer ships brand logos). Each sits
 * on a muted version of the platform's colour so it reads at a glance and still fits the palette.
 */
const TILE: Record<Platform, string> = {
  instagram: 'bg-linear-135 from-[#b4587a] to-[#c98a4f] text-white',
  linkedin: 'bg-[#3f6f9a] text-white',
  facebook: 'bg-[#4b6aa8] text-white',
  youtube: 'bg-[#b5473f] text-white',
}

function Mark({ platform }: { platform: Platform }) {
  switch (platform) {
    case 'instagram':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="4" y="4" width="16" height="16" rx="5" />
          <circle cx="12" cy="12" r="3.6" />
          <circle cx="17" cy="7" r="1" fill="currentColor" stroke="none" />
        </svg>
      )
    case 'linkedin':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor">
          <rect x="5" y="9.5" width="3" height="9.5" rx="0.6" />
          <circle cx="6.5" cy="6.2" r="1.8" />
          <path d="M10.5 9.5h2.9v1.4c.5-.9 1.6-1.7 3.2-1.7 2.6 0 3.4 1.6 3.4 4.2V19h-3v-5c0-1.3-.4-2.1-1.6-2.1s-1.9.9-1.9 2.2V19h-3z" />
        </svg>
      )
    case 'facebook':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M13.4 20v-6.6h2.3l.4-2.7h-2.7V9c0-.8.3-1.3 1.4-1.3h1.4V5.3c-.3 0-1.1-.1-2.1-.1-2.1 0-3.5 1.3-3.5 3.6v1.9H8.3v2.7h2.3V20z" />
        </svg>
      )
    case 'youtube':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M10 8.8v6.4l5.6-3.2z" />
        </svg>
      )
  }
}

export function PlatformIcon({
  platform,
  size = 28,
  className,
}: {
  platform: Platform
  size?: number
  className?: string
}) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className={cn(
        'grid shrink-0 place-items-center rounded-[9px] [&_svg]:size-[62%]',
        TILE[platform],
        className,
      )}
    >
      <Mark platform={platform} />
    </span>
  )
}
