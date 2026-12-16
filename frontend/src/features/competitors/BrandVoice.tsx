/** Our brand's voice, from the brand kit: every idea and caption here is written in it. */
import { BadgeCheck } from 'lucide-react'
import { cn } from '@/lib/cn'

/** How an idea suits our brand's voice and customers, when the analysis said. */
export function FitsBrand({ text, className }: { text?: string; className?: string }) {
  if (!text) return null
  return (
    <p
      className={cn(
        'm-0 flex items-start gap-1.5 text-[12.5px] leading-snug text-ink-soft',
        className,
      )}
    >
      <BadgeCheck aria-hidden className="mt-0.5 size-3.5 shrink-0 text-primary-ink" />
      <span>
        <b className="font-semibold text-primary-ink">Made for your brand: </b>
        {text}
      </span>
    </p>
  )
}
