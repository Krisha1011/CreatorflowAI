import { Children, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

/** Grid rows are this tall: each card spans as many as its height needs. */
const ROW = 4
/** Space between cards, both ways (matches gap-3). */
const GAP = 12

/**
 * Cards in two columns, each card put into whichever column is shorter so far (like a
 * Pinterest board), so neither column ends far above the other, whatever the cards hold.
 * The page keeps its reading order: only the columns the cards land in change.
 * Narrower than `minWidth`, the cards stack in one column.
 */
export function Masonry({
  children,
  minWidth = 1100,
  className,
}: {
  children: ReactNode
  minWidth?: number
  className?: string
}) {
  const root = useRef<HTMLDivElement>(null)
  const [wide, setWide] = useState(false)
  const [spans, setSpans] = useState<number[]>([])
  const items = Children.toArray(children).filter(Boolean)

  useLayoutEffect(() => {
    const el = root.current
    if (!el) return
    const measure = () => {
      const isWide = el.clientWidth >= minWidth
      setWide(isWide)
      const next = [...el.children].map((c) =>
        Math.ceil(
          ((c.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0) / ROW + GAP / ROW,
        ),
      )
      setSpans((cur) =>
        cur.length === next.length && cur.every((s, i) => s === next[i]) ? cur : next,
      )
    }
    measure()
    // Cards grow and shrink (folding, images loading): place them again each time.
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    for (const c of el.children) if (c.firstElementChild) ro.observe(c.firstElementChild)
    return () => ro.disconnect()
  }, [minWidth, items.length])

  return (
    <div
      ref={root}
      className={cn('grid', wide ? 'grid-cols-2 gap-x-3' : 'gap-3', className)}
      style={wide ? { gridAutoRows: `${ROW}px`, gridAutoFlow: 'row dense' } : undefined}
    >
      {items.map((child, i) => (
        <div
          key={(child as { key?: string }).key ?? i}
          className="min-w-0"
          style={wide && spans[i] ? { gridRowEnd: `span ${spans[i]}` } : undefined}
        >
          {child}
        </div>
      ))}
    </div>
  )
}
