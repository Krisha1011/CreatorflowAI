import { ArrowLeft, ArrowRight, Blend, Plus, Scissors, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Button } from '@/components/ui'
import { cn } from '@/lib/cn'
import {
  clock,
  move,
  newId,
  pieceLength,
  pieceStarts,
  placeInsert,
  reelLength,
  reelTime,
  remove,
  splitAt,
  trim,
  updateCutaway,
  updateText,
} from './editList'
import type { BestMoment, Clip, EditList, Segment } from './types'

/** The thumbnails of a clip that fall inside [start, end] (thumbs are evenly spaced). */
function thumbsFor(clip: Clip | undefined, s: Segment): string[] {
  if (!clip || !clip.thumb_urls.length) return []
  const n = clip.thumb_urls.length
  const every = clip.duration / n
  const first = Math.max(0, Math.min(n - 1, Math.floor(s.start / every)))
  const last = Math.max(first, Math.min(n - 1, Math.floor((s.end - 0.01) / every)))
  return clip.thumb_urls.slice(first, last + 1)
}

/** A cutaway or a text item picked on the timeline (its settings open in the panel). */
export type InsertPick = { kind: 'cutaway' | 'text'; id: string }

interface TrackItem {
  id: string
  at: number
  length: number
  label: string
  /** The longest it may be (a cutaway can't run past the end of its clip). */
  max?: number
  thumb?: string
}

/**
 * A row of cutaways or text items under the pieces: drag a block to move it, drag its
 * right edge to make it longer or shorter, click it to open its settings.
 */
function InsertTrack({
  kind,
  title,
  items,
  pps,
  total,
  picked,
  onPick,
  onPlace,
  onSeek,
}: {
  kind: InsertPick['kind']
  title: string
  items: TrackItem[]
  pps: number
  total: number
  picked: InsertPick | null
  onPick: (p: InsertPick) => void
  onPlace: (id: string, at: number, length: number) => void
  onSeek: (t: number) => void
}) {
  function drag(e: ReactPointerEvent, it: TrackItem, edge: boolean) {
    e.preventDefault()
    e.stopPropagation()
    onPick({ kind, id: it.id })
    const x0 = e.clientX
    let moved = false
    const onMove = (ev: PointerEvent) => {
      const d = (ev.clientX - x0) / pps
      if (Math.abs(ev.clientX - x0) > 3) moved = true
      const p = edge
        ? placeInsert(total, it.at, it.length + d, it.max)
        : placeInsert(total, it.at + d, it.length, it.max)
      onPlace(it.id, p.at, p.length)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      if (!moved && !edge) onSeek(it.at)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }
  return (
    <div
      role="list"
      aria-label={title}
      className="relative mt-1 h-7 rounded-md bg-subtle/70"
      style={{ width: Math.max(total * pps, 40) }}
    >
      {items.length === 0 && (
        <span className="pointer-events-none absolute inset-y-0 left-2 flex items-center text-[11px] text-muted">
          {title}
        </span>
      )}
      {items.map((it) => {
        const on = picked?.kind === kind && picked.id === it.id
        return (
          <div
            key={it.id}
            role="listitem"
            aria-label={`${kind === 'cutaway' ? 'Cutaway' : 'Text'} ${it.label}, ${clock(it.at, true)}`}
            aria-selected={on}
            onPointerDown={(e) => drag(e, it, false)}
            className={cn(
              'absolute inset-y-0.5 flex cursor-grab items-center overflow-hidden rounded border-2 text-[11px] font-medium text-white active:cursor-grabbing',
              kind === 'cutaway' ? 'bg-teal-ink/90' : 'bg-rose-ink/90',
              on ? 'z-10 border-primary' : 'border-paper',
            )}
            style={{ left: it.at * pps, width: Math.max(it.length * pps, 12) }}
          >
            {it.thumb && (
              <img
                src={it.thumb}
                alt=""
                draggable={false}
                className="pointer-events-none h-full w-7 shrink-0 object-cover"
              />
            )}
            <span className="pointer-events-none truncate px-1.5">{it.label}</span>
            <span
              role="separator"
              aria-label={`Change the length of ${it.label}`}
              onPointerDown={(e) => drag(e, it, true)}
              className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-white/70 hover:bg-white"
            />
          </div>
        )
      })}
    </div>
  )
}

/**
 * The timeline: one block per piece (with its pictures), trim handles on both edges,
 * drag a block to reorder, a playhead, and the AI's best moments as amber bars above.
 * Below: the cutaways and the timed text, each on its own row.
 */
export function ReelTimeline({
  edit,
  clips,
  moments,
  time,
  selected,
  onSelect,
  onChange,
  onSeek,
  picked = null,
  onPick = () => undefined,
}: {
  edit: EditList
  clips: Clip[]
  moments: BestMoment[]
  time: number
  selected: string | null
  onSelect: (id: string | null) => void
  onChange: (edit: EditList) => void
  onSeek: (t: number) => void
  picked?: InsertPick | null
  onPick?: (p: InsertPick) => void
}) {
  const track = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(640)
  const [dragging, setDragging] = useState<number | null>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)
  const byId = useMemo(() => new Map(clips.map((c) => [c.id, c])), [clips])
  const total = reelLength(edit)
  const starts = pieceStarts(edit)
  // Fill the width; very long reels scroll sideways.
  const pps = Math.max(28, (width - 4) / Math.max(total, 1))
  const index = edit.segments.findIndex((s) => s.id === selected)
  const piece = index >= 0 ? edit.segments[index] : undefined
  const unused = clips.filter((c) => c.ready && !edit.segments.some((s) => s.clip_id === c.id))

  useEffect(() => {
    const el = track.current?.parentElement
    if (!el) return
    const measure = () => setWidth(el.clientWidth || 640)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  function startTrim(e: ReactPointerEvent, s: Segment, side: 'start' | 'end') {
    e.preventDefault()
    e.stopPropagation()
    onSelect(s.id)
    const clip = byId.get(s.clip_id)
    if (!clip) return
    const x0 = e.clientX
    const from = s[side]
    // Pieces move while dragging; keep the edit we started from and re-apply each move.
    const base = edit
    const onMove = (ev: PointerEvent) =>
      onChange(trim(base, s.id, side, from + ((ev.clientX - x0) / pps) * s.speed, clip.duration))
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  function seekFrom(clientX: number) {
    const box = track.current?.getBoundingClientRect()
    if (!box) return
    onSeek(Math.max(0, Math.min(total, (clientX - box.left) / pps)))
  }

  const bars = moments
    .map((m) => {
      const a = reelTime(edit, m.clip_id, m.start)
      const b = reelTime(edit, m.clip_id, m.end)
      return a !== null && b !== null && b > a ? { ...m, a, b } : null
    })
    .filter((m) => m !== null)

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          variant="outline"
          onClick={() => onChange(splitAt(edit, time))}
          disabled={!edit.segments.length}
        >
          <Scissors aria-hidden /> Split at playhead
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Move left"
          disabled={index <= 0}
          onClick={() => onChange(move(edit, index, index - 1))}
        >
          <ArrowLeft aria-hidden />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Move right"
          disabled={index < 0 || index >= edit.segments.length - 1}
          onClick={() => onChange(move(edit, index, index + 1))}
        >
          <ArrowRight aria-hidden />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={!piece}
          onClick={() => {
            if (!piece) return
            onChange(remove(edit, piece.id))
            onSelect(null)
          }}
        >
          <Trash2 aria-hidden /> Delete
        </Button>
        {unused.map((c) => (
          <Button
            key={c.id}
            size="sm"
            variant="light"
            onClick={() =>
              onChange({
                ...edit,
                segments: [
                  ...edit.segments,
                  { id: newId(), clip_id: c.id, start: 0, end: c.duration, speed: 1 },
                ],
              })
            }
          >
            <Plus aria-hidden /> Add back {c.name}
          </Button>
        ))}
        <span className="ml-auto text-[12px] text-muted tabular-nums">
          {edit.segments.length} {edit.segments.length === 1 ? 'piece' : 'pieces'} ·{' '}
          {clock(total, true)}
        </span>
      </div>

      <div className="overflow-x-auto pb-1">
        <div
          ref={track}
          className="relative select-none"
          style={{ width: Math.max(total * pps, 40) }}
        >
          {/* Best moments, from the AI. */}
          <div
            className="relative mb-1 h-2.5 cursor-pointer"
            onClick={(e) => seekFrom(e.clientX)}
            aria-hidden
          >
            {bars.map((m, i) => (
              <span
                key={i}
                title={`Best moment: ${m.why}`}
                className="absolute inset-y-0 rounded-full bg-amber-ink/70"
                style={{ left: m.a * pps, width: (m.b - m.a) * pps }}
              />
            ))}
          </div>

          <ol
            aria-label="Timeline"
            className="m-0 flex h-16 list-none p-0"
            onDragOver={(e) => e.preventDefault()}
          >
            {edit.segments.map((s, i) => {
              const thumbs = thumbsFor(byId.get(s.clip_id), s)
              const on = s.id === selected
              const join =
                i > 0 && s.transition && s.transition !== 'none'
                  ? s.transition.replace('_', ' ')
                  : null
              return (
                <li
                  key={s.id}
                  aria-label={`Piece ${i + 1}, ${clock(pieceLength(s), true)}${join ? `, transition: ${join}` : ''}`}
                  aria-selected={on}
                  draggable
                  onDragStart={(e) => {
                    setDragging(i)
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData('text/plain', String(i))
                  }}
                  onDragOver={(e) => {
                    e.preventDefault()
                    const box = e.currentTarget.getBoundingClientRect()
                    setDropAt(e.clientX < box.left + box.width / 2 ? i : i + 1)
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    if (dragging !== null && dropAt !== null) {
                      onChange(move(edit, dragging, dropAt > dragging ? dropAt - 1 : dropAt))
                    }
                    setDragging(null)
                    setDropAt(null)
                  }}
                  onDragEnd={() => {
                    setDragging(null)
                    setDropAt(null)
                  }}
                  onClick={(e) => {
                    onSelect(s.id)
                    seekFrom(e.clientX)
                  }}
                  className={cn(
                    'relative flex h-full shrink-0 cursor-grab overflow-hidden rounded-md border-2 bg-ink/80',
                    on ? 'z-10 border-primary' : 'border-paper',
                    dragging === i && 'opacity-40',
                    dropAt === i && 'shadow-[inset_3px_0_0_var(--color-primary)]',
                    dropAt === i + 1 && 'shadow-[inset_-3px_0_0_var(--color-primary)]',
                  )}
                  style={{ width: pieceLength(s) * pps }}
                >
                  {thumbs.map((u, j) => (
                    <img
                      key={j}
                      src={u}
                      alt=""
                      draggable={false}
                      className="pointer-events-none h-full min-w-0 flex-1 object-cover"
                    />
                  ))}
                  {s.speed !== 1 && (
                    <span className="absolute top-1 left-2 rounded bg-black/60 px-1 text-[10.5px] font-semibold text-white">
                      {s.speed}×
                    </span>
                  )}
                  {join && (
                    <span
                      aria-hidden
                      title={`Transition: ${join}`}
                      className="absolute bottom-1 left-3.5 grid size-4 place-items-center rounded-full bg-primary text-paper shadow-sm"
                    >
                      <Blend className="size-2.5" />
                    </span>
                  )}
                  <span
                    role="separator"
                    aria-label={`Trim the start of piece ${i + 1}`}
                    onPointerDown={(e) => startTrim(e, s, 'start')}
                    className="absolute inset-y-0 left-0 w-2.5 cursor-ew-resize bg-white/70 hover:bg-white"
                  />
                  <span
                    role="separator"
                    aria-label={`Trim the end of piece ${i + 1}`}
                    onPointerDown={(e) => startTrim(e, s, 'end')}
                    className="absolute inset-y-0 right-0 w-2.5 cursor-ew-resize bg-white/70 hover:bg-white"
                  />
                </li>
              )
            })}
          </ol>

          <InsertTrack
            kind="cutaway"
            title="Cutaways: other clips shown over the video (its sound carries on)"
            pps={pps}
            total={total}
            picked={picked}
            onPick={onPick}
            onSeek={onSeek}
            onPlace={(id, at, length) => onChange(updateCutaway(edit, id, { at, length }))}
            items={edit.cutaways.map((c) => {
              const clip = byId.get(c.clip_id)
              return {
                id: c.id,
                at: c.at,
                length: c.length,
                label: clip?.name ?? 'Clip',
                max: clip ? clip.duration - c.start : undefined,
                thumb: clip?.thumb_urls[0],
              }
            })}
          />
          <InsertTrack
            kind="text"
            title="Text: words shown at a moment of the reel"
            pps={pps}
            total={total}
            picked={picked}
            onPick={onPick}
            onSeek={onSeek}
            onPlace={(id, at, length) => onChange(updateText(edit, id, { at, length }))}
            items={edit.texts.map((x) => ({
              id: x.id,
              at: x.at,
              length: x.length,
              label: x.text.trim() || 'Text',
            }))}
          />

          {edit.segments.length > 0 && (
            <span
              aria-hidden
              data-testid="playhead"
              className="pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 bg-red-ink"
              style={{ left: Math.min(time, total) * pps }}
            />
          )}
          <span className="sr-only">
            {starts.length ? `Playhead at ${clock(time, true)}` : 'The timeline is empty'}
          </span>
        </div>
      </div>
      {bars.length > 0 && (
        <p className="mt-1 mb-0 flex items-center gap-1.5 text-[12px] text-muted">
          <span aria-hidden className="inline-block h-2 w-4 rounded-full bg-amber-ink/70" />
          Best moments, picked by the AI. Click one to jump there.
        </p>
      )}
    </div>
  )
}
