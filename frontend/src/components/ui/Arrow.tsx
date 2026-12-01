import { ArrowLeft, ArrowRight, Sparkles } from 'lucide-react'

/** Trailing arrow for "go somewhere" links; nudges right when its link is hovered. */
export function Arrow() {
  return (
    <ArrowRight
      aria-hidden
      className="cf-arrow inline size-[15px] shrink-0 align-[-0.18em]"
      strokeWidth={2}
    />
  )
}

/** Leading arrow for "back to" links. */
export function ArrowBack() {
  return (
    <ArrowLeft
      aria-hidden
      className="cf-arrow-back inline size-[15px] shrink-0 align-[-0.18em]"
      strokeWidth={2}
    />
  )
}

/** Marks an action the AI performs. */
export function Spark() {
  return (
    <Sparkles aria-hidden className="inline size-4 shrink-0 align-[-0.2em]" strokeWidth={1.9} />
  )
}
