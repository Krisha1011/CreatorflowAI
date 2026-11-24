import { cn } from '@/lib/cn'

export interface ProgressBarProps {
  /** 0–100 */
  value: number
  label?: string
  valueLabel?: string
  className?: string
}

export function ProgressBar({ value, label, valueLabel, className }: ProgressBarProps) {
  const pct = Math.max(0, Math.min(100, value))
  return (
    <div className={className}>
      {label && (
        <div className="mt-[11px] mb-1.5 flex justify-between text-[11px]">
          <span>{label}</span>
          <b>{valueLabel ?? `${Math.round(pct)}%`}</b>
        </div>
      )}
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-[7px] overflow-hidden rounded-[10px] bg-[#f0eff5]"
      >
        <span
          className={cn(
            'block h-full rounded-[10px] bg-linear-to-r from-violet to-pink transition-[width] duration-500',
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  )
}
