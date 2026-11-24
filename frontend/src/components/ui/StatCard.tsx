import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Card } from './Card'
import { Skeleton } from './Skeleton'

export interface StatCardProps {
  label: string
  value: ReactNode
  foot?: ReactNode
  /** Colour of the footer: positive (teal), negative (pink) or neutral (muted). */
  trend?: 'up' | 'down' | 'neutral'
  loading?: boolean
}

export function StatCard({ label, value, foot, trend = 'up', loading }: StatCardProps) {
  return (
    <Card>
      <div className="text-[11px] text-muted">{label}</div>
      {loading ? (
        <Skeleton className="my-2 h-8 w-20" />
      ) : (
        <div className="my-1.5 text-[27px] font-extrabold tracking-[-1px]">{value}</div>
      )}
      {foot && !loading && (
        <div
          className={cn(
            'text-[10px]',
            trend === 'up' && 'text-green-ink',
            trend === 'down' && 'text-pink-ink',
            trend === 'neutral' && 'text-muted',
          )}
        >
          {foot}
        </div>
      )}
    </Card>
  )
}
