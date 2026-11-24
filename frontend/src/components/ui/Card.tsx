import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('rounded-lg border border-line bg-paper p-[18px] shadow-card', className)}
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
    <div className={cn('mb-3.5 flex items-center justify-between gap-3', className)}>
      <h3 className="m-0 text-[14px] font-bold">{title}</h3>
      {action}
    </div>
  )
}

export function Eyebrow({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('text-[10px] font-extrabold tracking-[1.7px] text-violet uppercase', className)}
      {...rest}
    />
  )
}
