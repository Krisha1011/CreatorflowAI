import { cn } from '@/lib/cn'

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('animate-pulse rounded-sm bg-[#eceaf4]', className)} />
}

/** A card-shaped loading placeholder with n text lines. */
export function SkeletonCard({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div
      role="status"
      aria-label="Loading"
      className={cn('rounded-lg border border-line bg-paper p-[18px] shadow-card', className)}
    >
      <Skeleton className="mb-4 h-4 w-1/3" />
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className="mb-2.5 h-3" />
      ))}
    </div>
  )
}
