import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/cn'
import { STATUS_LABEL } from '@/lib/format'
import type { ContentStatus } from '@/lib/types'

export type TagTone = 'primary' | 'rose' | 'sage' | 'amber' | 'teal' | 'ink' | 'red' | 'gray'

const tones: Record<TagTone, string> = {
  primary: 'bg-primary-soft text-primary-ink',
  rose: 'bg-rose-soft text-rose-ink',
  sage: 'bg-sage-soft text-sage-ink',
  amber: 'bg-amber-soft text-amber-ink',
  teal: 'bg-teal-soft text-teal-ink',
  ink: 'bg-ink text-paper',
  red: 'bg-red-soft text-red-ink',
  gray: 'bg-subtle text-muted ring-1 ring-line ring-inset',
}

export interface TagProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: TagTone
  /** A small dot before the label (used for statuses). */
  dot?: boolean
}

export function Tag({ tone = 'primary', dot, className, children, ...rest }: TagProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-[5px] text-[11.5px] leading-none font-semibold whitespace-nowrap',
        tones[tone],
        className,
      )}
      {...rest}
    >
      {dot && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />}
      {children}
    </span>
  )
}

/** Status colours: draft neutral, in review amber, approved sage, scheduled burgundy,
 * published teal, failed red. Used everywhere a status is shown. */
export const STATUS_TONE: Record<ContentStatus, TagTone> = {
  draft: 'gray',
  in_review: 'amber',
  approved: 'sage',
  scheduled: 'primary',
  published: 'teal',
  failed: 'red',
}

export function StatusBadge({ status, className }: { status: ContentStatus; className?: string }) {
  return (
    <Tag tone={STATUS_TONE[status]} dot className={className}>
      {STATUS_LABEL[status]}
    </Tag>
  )
}
