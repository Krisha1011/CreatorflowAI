import { Camera, FileText, Film, GalleryHorizontal, type LucideIcon } from 'lucide-react'
import type { ContentFormat } from '@/lib/types'

const ICON: Record<ContentFormat, LucideIcon> = {
  social_caption: Camera,
  carousel_outline: GalleryHorizontal,
  reel: Film,
}

/** Line icon for a content format. */
export function FormatIcon({ format, className }: { format: ContentFormat; className?: string }) {
  const Icon = ICON[format] ?? FileText
  return <Icon aria-hidden className={className ?? 'size-[18px]'} strokeWidth={1.8} />
}
