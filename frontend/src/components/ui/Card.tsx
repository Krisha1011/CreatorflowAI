import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { IconTile, type IconTone } from './IconTile'

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** Lifts on hover, for cards that open something. */
  interactive?: boolean
}

export function Card({ className, interactive, ...rest }: CardProps) {
  return (
    <div
      className={cn(
        'rounded-lg border border-line bg-paper/90 p-4 shadow-card',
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
  icon,
  tone = 'primary',
  subtitle,
  className,
}: {
  title: ReactNode
  action?: ReactNode
  /** A Lucide icon shown in a coloured tile before the title. */
  icon?: ReactNode
  tone?: IconTone
  /** One short line under the title saying what the card is for. */
  subtitle?: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn('mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2', className)}
    >
      <div className="flex min-w-0 flex-1 basis-[9rem] items-center gap-3">
        {icon && <IconTile tone={tone}>{icon}</IconTile>}
        <div className="min-w-0">
          <h3 className="m-0 text-[16px] leading-tight font-semibold">{title}</h3>
          {subtitle && <p className="m-0 mt-0.5 text-[12.5px] text-muted">{subtitle}</p>}
        </div>
      </div>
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
