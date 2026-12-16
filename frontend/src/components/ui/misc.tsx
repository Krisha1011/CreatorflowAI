import { AlertTriangle, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { ApiError } from '@/lib/api'
import { Button } from './Button'
import { Eyebrow } from './Card'

/** List row: icon tile + title/subtitle + optional trailing element. */
export function RowItem({
  icon,
  title,
  subtitle,
  trailing,
  className,
}: {
  icon: ReactNode
  title: ReactNode
  subtitle?: ReactNode
  trailing?: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn('flex items-start gap-3 border-b border-line py-3 last:border-0', className)}
    >
      <div
        aria-hidden
        className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-primary-soft text-primary-ink [&_svg]:size-[18px]"
      >
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <b className="block text-[13.5px] font-medium">{title}</b>
        {subtitle && <p className="mt-0.5 mb-0 text-[12px] text-muted">{subtitle}</p>}
      </div>
      {trailing}
    </div>
  )
}

/** A note from the AI: a soft burgundy wash with a sparkle. */
export function AIHighlight({
  title,
  children,
  className,
}: {
  title?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        'my-2 flex gap-2.5 rounded-[12px] border border-primary/15 bg-primary-wash px-3.5 py-2.5 text-[12.5px] text-ink-soft',
        className,
      )}
    >
      <Sparkles aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" strokeWidth={1.8} />
      <div className="min-w-0">
        {title && <b className="font-semibold text-primary-ink">{title} </b>}
        {children}
      </div>
    </div>
  )
}

/** Eyebrow + h1 + subtitle on the left, an action on the right. */
export function PageHeader({
  eyebrow,
  title,
  subtitle,
  action,
  icon,
}: {
  eyebrow?: ReactNode
  title: ReactNode
  subtitle?: ReactNode
  action?: ReactNode
  /** A Lucide icon (or a logo) shown in a large gradient tile beside the title. */
  icon?: ReactNode
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div className="flex min-w-0 flex-1 basis-[16rem] items-center gap-3">
        {icon && (
          <span
            aria-hidden
            className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-[11px] bg-linear-135 from-primary-hi to-sage text-on-primary [&_svg]:size-[18px] [&_svg]:stroke-[1.8]"
          >
            {icon}
          </span>
        )}
        <div className="min-w-0">
          {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
          <h1 className="m-0 text-[22px] leading-tight font-semibold tracking-[-0.02em] sm:text-[24px]">
            {title}
          </h1>
          {subtitle && (
            <p className="m-0 mt-0.5 max-w-[80ch] text-[13.5px] text-muted">{subtitle}</p>
          )}
        </div>
      </div>
      {action && <div className="flex flex-wrap gap-2">{action}</div>}
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center rounded-lg border border-dashed border-field bg-paper/50 px-5 py-6 text-center',
        className,
      )}
    >
      <div
        aria-hidden
        className="mb-2 grid size-10 place-items-center rounded-[12px] bg-linear-135 from-primary-soft to-sage-soft text-primary-ink [&_svg]:size-[22px]"
      >
        {icon ?? <Sparkles strokeWidth={1.7} />}
      </div>
      <b className="font-display text-[16px] font-semibold">{title}</b>
      {description && <p className="mt-1 max-w-sm text-[13px] text-muted">{description}</p>}
      {action && <div className="mt-3.5">{action}</div>}
    </div>
  )
}

export function ErrorState({
  error,
  onRetry,
  className,
}: {
  error: unknown
  onRetry?: () => void
  className?: string
}) {
  const message = error instanceof Error ? error.message : 'Something went wrong.'
  const traceId = error instanceof ApiError ? error.traceId : null
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center rounded-lg border border-red-ink/20 bg-red-soft/50 px-5 py-6 text-center',
        className,
      )}
    >
      <AlertTriangle aria-hidden className="mb-2 size-6 text-red-ink" strokeWidth={1.8} />
      <b className="text-[14px] font-semibold text-red-ink">Couldn't load this</b>
      <p className="mt-1 text-[12.5px] text-muted">{message}</p>
      {traceId && <p className="mt-1 font-mono text-[11.5px] text-muted">trace {traceId}</p>}
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  )
}

export function Note({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('mt-4 text-[12px] text-muted', className)}>{children}</p>
}
