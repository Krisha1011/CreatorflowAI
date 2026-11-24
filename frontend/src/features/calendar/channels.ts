import type { TagTone } from '@/components/ui'
import type { Platform } from '@/lib/types'

/** Channel colour map for calendar events (prototype .event colours). */
export const CHANNEL_STYLE: Record<Platform, string> = {
  instagram: 'bg-[#eee9ff] text-[#6146c5]',
  linkedin: 'bg-[#e7f7f2] text-[#21816c]',
  youtube: 'bg-[#ffedf3] text-[#b24f79]',
  facebook: 'bg-[#fff4e5] text-[#8a5512]',
}

export const CHANNEL_TAG: Record<Platform, TagTone> = {
  instagram: 'violet',
  linkedin: 'green',
  youtube: 'pink',
  facebook: 'orange',
}
