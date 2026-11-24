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
      className={cn(
        'flex items-start gap-[11px] border-b border-line py-3 last:border-0',
        className,
      )}
    >
      <div
        aria-hidden
        className="grid size-[34px] shrink-0 place-items-center rounded-[10px] bg-[#f1efff] text-base"
      >
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <b className="block text-[11px]">{title}</b>
        {subtitle && <p className="mt-[3px] mb-0 text-[10px] text-muted">{subtitle}</p>}
      </div>
      {trailing}
    </div>
  )
}

/** The prototype's `.aihl` box: violet left rule on a lavender wash. */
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
        'my-2 rounded-r-lg border-l-3 border-violet bg-violet-wash px-[11px] py-[9px] text-[11px] text-[#5d5873]',
        className,
      )}
    >
      {title && <b className="text-violet-ink">{title} </b>}
      {children}
    </div>
  )
}

/** Eyebrow + h1 + subtitle on the left, an action on the right. */
export function PageHeader({
  eyebrow,
  title,
  subtitle,
  action,
}: {
  eyebrow?: ReactNode
  title: ReactNode
  subtitle?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="mt-[5px] mb-[22px] flex flex-col items-start justify-between gap-[18px] sm:flex-row sm:items-end">
      <div>
        {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
        <h1 className="my-1 text-[27px] font-extrabold tracking-[-0.9px]">{title}</h1>
        {subtitle && <p className="m-0 text-muted">{subtitle}</p>}
      </div>
      {action && <div className="flex flex-wrap gap-2">{action}</div>}
    </div>
  )
}

export function EmptyState({
  icon = '✦',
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
        'flex flex-col items-center rounded-lg border border-dashed border-line px-6 py-10 text-center',
        className,
      )}
    >
      <div aria-hidden className="mb-2 text-3xl">
        {icon}
      </div>
      <b className="text-[13px]">{title}</b>
      {description && <p className="mt-1 max-w-sm text-[11px] text-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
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
        'flex flex-col items-center rounded-lg border border-red-soft bg-red-soft/40 px-6 py-8 text-center',
        className,
      )}
    >
      <b className="text-[13px] text-red-ink">Couldn't load this</b>
      <p className="mt-1 text-[11px] text-muted">{message}</p>
      {traceId && <p className="mt-1 font-mono text-[10px] text-muted">trace {traceId}</p>}
      {onRetry && (
        <Button variant="light" size="sm" className="mt-3" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  )
}

export function Note({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('mt-4 text-[10px] text-muted', className)}>{children}</p>
}
