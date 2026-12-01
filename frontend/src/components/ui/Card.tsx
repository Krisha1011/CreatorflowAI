import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** Lifts on hover, for cards that open something. */
  interactive?: boolean
}

export function Card({ className, interactive, ...rest }: CardProps) {
  return (
    <div
      className={cn(
        'rounded-lg border border-line bg-paper/90 p-5 shadow-card',
        interactive &&
          'transition-[transform,box-shadow] duration-300 ease-out-soft hover:-translate-y-0.5 hover:shadow-lift',
        className,
      )}
      {...rest}
    />
  )
}

export function CardTitle({
  title,
  action,
  className,
}: {
  title: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('mb-4 flex items-center justify-between gap-3', className)}>
      <h3 className="m-0 text-[16px] font-semibold">{title}</h3>
      {action}
    </div>
  )
}

export function Eyebrow({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'text-[11.5px] font-semibold tracking-[0.08em] text-primary-ink uppercase',
        className,
      )}
      {...rest}
    />
  )
}
