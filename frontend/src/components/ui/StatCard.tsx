import { TrendingDown, TrendingUp } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Card } from './Card'
import { Skeleton } from './Skeleton'

export interface StatCardProps {
  label: string
  value: ReactNode
  foot?: ReactNode
  /** Colour of the footer: positive (sage), negative (rose) or neutral (muted). */
  trend?: 'up' | 'down' | 'neutral'
  loading?: boolean
  /** Optional icon shown in the corner. */
  icon?: ReactNode
}

export function StatCard({ label, value, foot, trend = 'up', loading, icon }: StatCardProps) {
  return (
    <Card interactive className="relative overflow-hidden">
      {icon && (
        <span
          aria-hidden
          className="absolute top-4 right-4 grid size-8 place-items-center rounded-[10px] bg-sage-soft text-sage-ink [&_svg]:size-4"
        >
          {icon}
        </span>
      )}
      <div className="pr-10 text-[13px] font-medium text-muted">{label}</div>
      {loading ? (
        <Skeleton className="my-2.5 h-8 w-20" />
      ) : (
        <div className="font-display my-1.5 text-[32px] leading-tight font-semibold tracking-[-0.02em] tabular-nums">
          {value}
        </div>
      )}
      {foot && !loading && (
        <div
          className={cn(
            'flex items-center gap-1 text-[12px] font-medium',
            trend === 'up' && 'text-sage-ink',
            trend === 'down' && 'text-rose-ink',
            trend === 'neutral' && 'text-muted',
          )}
        >
          {trend === 'up' && <TrendingUp aria-hidden className="size-3.5" />}
          {trend === 'down' && <TrendingDown aria-hidden className="size-3.5" />}
          {foot}
        </div>
      )}
    </Card>
  )
}
