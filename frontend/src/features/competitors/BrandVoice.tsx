/** Our brand's voice, from the brand kit: every idea and caption here is written in it. */
import { BadgeCheck } from 'lucide-react'
import { cn } from '@/lib/cn'
import { useActiveBrand, useGuidelines } from '@/lib/queries'

/** "In your brand’s voice: Professional and authoritative". Nothing while the brand has no
 * tone set. */
export function VoiceChip({ className }: { className?: string }) {
  const { brand } = useActiveBrand()
  const { data } = useGuidelines(brand?.id)
  const tone = data?.voice.tone.trim()
  if (!tone) return null
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 rounded-full bg-primary-soft px-2.5 py-1 text-[12px] text-primary-ink',
        className,
      )}
    >
      <BadgeCheck aria-hidden className="size-3.5 shrink-0" />
      <span className="truncate">
        In your brand’s voice: <b className="font-semibold">{tone}</b>
      </span>
    </span>
  )
}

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
