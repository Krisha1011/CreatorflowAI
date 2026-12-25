import { cn } from '@/lib/cn'
import type { Platform } from '@/lib/types'

/*
 * Simple marks for the social platforms (Lucide no longer ships brand logos). Each sits
 * on a muted version of the platform's colour so it reads at a glance and still fits the palette.
 */
const TILE: Record<Platform, string> = {
  instagram: 'bg-linear-135 from-[#b4587a] to-[#c98a4f] text-white',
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
