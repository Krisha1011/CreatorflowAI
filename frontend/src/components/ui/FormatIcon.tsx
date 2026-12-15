import {
  Camera,
  Clapperboard,
  FileText,
  Film,
  GalleryHorizontal,
  Lightbulb,
  PenLine,
  type LucideIcon,
} from 'lucide-react'
import type { ContentFormat } from '@/lib/types'

const ICON: Record<ContentFormat, LucideIcon> = {
  social_caption: Camera,
  carousel_outline: GalleryHorizontal,
  linkedin_post: PenLine,
  video_script: Clapperboard,
  blog_outline: FileText,
  campaign_ideas: Lightbulb,
  reel: Film,
}

/** Line icon for a content format. */
export function FormatIcon({ format, className }: { format: ContentFormat; className?: string }) {
  const Icon = ICON[format] ?? FileText
  return <Icon aria-hidden className={className ?? 'size-[18px]'} strokeWidth={1.8} />
}
