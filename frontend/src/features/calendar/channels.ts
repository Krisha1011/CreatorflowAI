import type { TagTone } from '@/components/ui'
import type { Platform } from '@/lib/types'

/** Channel colour map for calendar events (prototype .event colours). */
export const CHANNEL_STYLE: Record<Platform, string> = {
  instagram: 'bg-primary-soft text-primary-ink',
  linkedin: 'bg-sage-soft text-sage-ink',
  youtube: 'bg-rose-soft text-rose-ink',
  facebook: 'bg-amber-soft text-amber-ink',
}

export const CHANNEL_TAG: Record<Platform, TagTone> = {
  instagram: 'primary',
  linkedin: 'sage',
  youtube: 'rose',
  facebook: 'amber',
}
