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
        <div className="mt-3.5 mb-1.5 flex items-baseline justify-between gap-3 text-[12.5px]">
          <span className="shrink-0 font-medium text-ink">{label}</span>
          <span className="text-right text-muted tabular-nums">
            {valueLabel ?? `${Math.round(pct)}%`}
          </span>
        </div>
      )}
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2 overflow-hidden rounded-full bg-ink/[0.07]"
      >
        <span
          className={cn(
            'block h-full rounded-full bg-linear-to-r from-sage to-primary transition-[width] duration-700 ease-out-soft',
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  )
}
