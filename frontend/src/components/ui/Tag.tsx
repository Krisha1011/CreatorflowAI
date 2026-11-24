import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/cn'
import { STATUS_LABEL } from '@/lib/format'
import type { ContentStatus } from '@/lib/types'

export type TagTone = 'violet' | 'pink' | 'green' | 'orange' | 'teal' | 'ink' | 'red' | 'gray'

const tones: Record<TagTone, string> = {
  violet: 'bg-violet-soft text-violet-ink',
  pink: 'bg-pink-soft text-pink-ink',
  green: 'bg-green-soft text-green-ink',
  orange: 'bg-orange-soft text-orange-ink',
  teal: 'bg-[#e4f6f4] text-[#14776c]',
  ink: 'bg-ink text-white',
  red: 'bg-red-soft text-red-ink',
  gray: 'bg-[#f0eff5] text-muted',
}

export interface TagProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: TagTone
}

export function Tag({ tone = 'violet', className, ...rest }: TagProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-[9px] py-[5px] text-[9px] leading-none font-bold whitespace-nowrap',
        tones[tone],
        className,
      )}
      {...rest}
    />
  )
}

/** Status colour map from the plan: draft violet, in_review orange, approved green,
 * scheduled teal, published ink, failed red. Used everywhere a status is shown. */
export const STATUS_TONE: Record<ContentStatus, TagTone> = {
  draft: 'violet',
  in_review: 'orange',
  approved: 'green',
  scheduled: 'teal',
  published: 'ink',
  failed: 'red',
}

export function StatusBadge({ status, className }: { status: ContentStatus; className?: string }) {
  return (
    <Tag tone={STATUS_TONE[status]} className={className}>
      {STATUS_LABEL[status]}
    </Tag>
  )
}
