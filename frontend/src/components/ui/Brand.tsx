import { cn } from '@/lib/cn'

/** The CreatorFlow mark: a flowing line between two points, on burgundy-to-sage. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-9 shrink-0 place-items-center rounded-[11px] bg-linear-135 from-primary-hi to-sage text-on-primary shadow-btn',
        className,
      )}
    >
      <svg
        viewBox="0 0 24 24"
        className="size-[60%]"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      >
        <path d="M4 8c4 0 4 9 8 9s4-9 8-9" />
        <circle cx="4" cy="8" r="1.4" fill="currentColor" stroke="none" />
        <circle cx="20" cy="8" r="1.4" fill="currentColor" stroke="none" />
      </svg>
    </span>
  )
}

/** Slow drifting glows behind the app. Purely decorative; stilled by reduced motion. */
export function AmbientBackground() {
  return (
    <div aria-hidden className="cf-field">
      <div className="cf-glow cf-glow-1" />
      <div className="cf-glow cf-glow-2" />
      <div className="cf-glow cf-glow-3" />
      <div className="cf-grain" />
    </div>
  )
}
