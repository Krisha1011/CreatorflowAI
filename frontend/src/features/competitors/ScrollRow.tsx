/** A row of big cards that slides sideways on its own (the page never does), like the rows
 * in a travel app: a picture on top, a title and a short line under it, and the next card
 * peeking in at the edge. A card opens the whole thing; the arrows move the row a screenful
 * at a time for mouse users. */
import { ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react'
import { Children, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui'
import { cn } from '@/lib/cn'

export function ScrollRow({
  label,
  head,
  children,
  className,
}: {
  /** The list's name, for screen readers. */
  label: string
  /** The row's heading, with the arrows beside it. */
  head?: ReactNode
  children: ReactNode
  className?: string
}) {
  const row = useRef<HTMLUListElement>(null)
  const slide = (dir: 1 | -1) =>
    row.current?.scrollBy?.({ left: dir * row.current.clientWidth * 0.85, behavior: 'smooth' })
  const many = Children.count(children) > 1
  return (
    // The row's own width never stretches the page: it scrolls inside it.
    <div className={cn('min-w-0 [contain:inline-size]', className)}>
      {(head || many) && (
        <div className="mb-3 flex items-end gap-3">
          <div className="min-w-0 flex-1">{head}</div>
          {many && (
            <span className="hidden shrink-0 gap-1.5 sm:flex">
              <Button size="sm" variant="light" aria-label="Scroll back" onClick={() => slide(-1)}>
                <ChevronLeft aria-hidden />
              </Button>
              <Button size="sm" variant="light" aria-label="Scroll on" onClick={() => slide(1)}>
                <ChevronRight aria-hidden />
              </Button>
            </span>
          )}
        </div>
      )}
      <ul
        ref={row}
        aria-label={label}
        className="m-0 flex list-none snap-x snap-mandatory gap-4 overflow-x-auto overscroll-x-contain p-0 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </ul>
    </div>
  )
}

/** One card of a ScrollRow: the picture (an image, or words on a colour), its title and a
 * short line. Pressing it calls onOpen. */
export function RowCard({
  label,
  title,
  line,
  onOpen,
  picture,
  background,
  words,
  dark = false,
  icon: Icon,
  corner,
  chip,
}: {
  label: string
  title: string
  line: string
  onOpen: () => void
  /** An image to fill the picture; otherwise `words` on `background`. */
  picture?: string | null
  background: string
  words: string
  /** Dark words, for a light background. */
  dark?: boolean
  icon: LucideIcon
  /** A small label top right, such as the idea's number. */
  corner?: ReactNode
  /** A chip at the bottom of the picture, such as how well it did. */
  chip?: ReactNode
}) {
  // A picture that won't load falls back to the words on the colour.
  const [broken, setBroken] = useState(false)
  return (
    <li aria-label={label} className="w-[min(80%,19rem)] shrink-0 snap-start">
      <button
        type="button"
        onClick={onOpen}
        className="group block w-full cursor-pointer rounded-[16px] border-0 bg-transparent p-0 text-left text-ink"
      >
        <span
          className="relative grid aspect-[16/10] place-items-center overflow-hidden rounded-[16px] p-5 text-center shadow-sm transition-transform duration-200 group-hover:scale-[1.015]"
          style={{ background }}
        >
          {picture && !broken ? (
            <img
              src={picture}
              alt=""
              loading="lazy"
              className="absolute inset-0 size-full object-cover"
              onError={() => setBroken(true)}
            />
          ) : (
            <span
              className={cn(
                'line-clamp-3 font-display text-[17px] leading-snug font-semibold',
                dark ? 'text-[#1f1f1f]' : 'text-white drop-shadow-sm',
              )}
            >
              {words}
            </span>
          )}
          <span className="absolute top-2.5 left-2.5 grid size-7 place-items-center rounded-full bg-black/45 text-white">
            <Icon aria-hidden className="size-3.5" />
          </span>
          {corner && (
            <span className="absolute top-2.5 right-2.5 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-semibold text-white">
              {corner}
            </span>
          )}
          {chip && (
            <span className="absolute bottom-2.5 left-2.5 inline-flex max-w-[calc(100%-1.25rem)] items-center gap-1 truncate rounded-full bg-white/95 px-2.5 py-1 text-[11.5px] font-semibold text-[#1f1f1f]">
              {chip}
            </span>
          )}
        </span>
        <span className="mt-2.5 block truncate text-[15px] font-semibold group-hover:underline">
          {title}
        </span>
        <span className="mt-0.5 block truncate text-[12.5px] text-muted">{line}</span>
      </button>
    </li>
  )
}
