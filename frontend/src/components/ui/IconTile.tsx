import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

export type IconTone = 'primary' | 'sage' | 'amber' | 'rose' | 'teal' | 'ink'

const TONE: Record<IconTone, string> = {
  primary: 'bg-primary-soft text-primary-ink',
  sage: 'bg-sage-soft text-sage-ink',
  amber: 'bg-amber-soft text-amber-ink',
  rose: 'bg-rose-soft text-rose-ink',
  teal: 'bg-teal-soft text-teal-ink',
  ink: 'bg-ink/[0.06] text-ink-soft',
}

const SIZE = {
  sm: 'size-8 rounded-[10px] [&_svg]:size-4',
  md: 'size-10 rounded-[12px] [&_svg]:size-5',
  lg: 'size-14 rounded-[16px] [&_svg]:size-7',
}

/** A soft coloured square holding an icon: the visual anchor for a card or section. */
export function IconTile({
  children,
  tone = 'primary',
  size = 'sm',
  className,
}: {
  children: ReactNode
  tone?: IconTone
  size?: keyof typeof SIZE
  className?: string
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'grid shrink-0 place-items-center [&_svg]:stroke-[1.8]',
        TONE[tone],
        SIZE[size],
        className,
      )}
    >
      {children}
    </span>
  )
}
