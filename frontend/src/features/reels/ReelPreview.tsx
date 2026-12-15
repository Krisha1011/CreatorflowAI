import { Pause, Play } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { cn } from '@/lib/cn'
import { clock, locate, pieceStarts, reelLength } from './editList'
import { hookFrames, hookTextStyle, lineChars, wrapHook } from './hookStyles'
import { cssFilter } from './looks'
import type { Clip, EditList } from './types'

/**
 * The 9:16 live preview, all in the browser: one <video> plays the timeline's pieces in
 * order (trims and speed while playing), CSS filters give the colour, CSS framing gives
 * the crop, and the hook is an overlay. Nothing is rendered on the server while editing.
 */
export function ReelPreview({
  edit,
  clips,
  seek,
  onTime,
  onChange,
  dragCrop,
  replay = 0,
}: {
  edit: EditList
  clips: Clip[]
  /** Change `n` to jump to `t` (seconds into the reel). */
  seek: { t: number; n: number }
  onTime: (t: number) => void
  onChange: (edit: EditList) => void
  /** Frame section open: dragging the picture moves the frame. */
  dragCrop: boolean
  /** Change it to play the start again (to show a new hook look). */
  replay?: number
}) {
  const video = useRef<HTMLVideoElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const index = useRef(0)
  const timeRef = useRef(0)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const byId = useMemo(() => new Map(clips.map((c) => [c.id, c])), [clips])
  const starts = useMemo(() => pieceStarts(edit), [edit])
  const total = reelLength(edit)
  const empty = edit.segments.length === 0

  function report(t: number) {
    timeRef.current = t
    setTime(t)
    onTime(t)
  }

  /** Show piece `i` at clip time `clipTime` (switching clips when needed). */
  function load(i: number, clipTime: number, play: boolean) {
    const v = video.current
    const seg = edit.segments[i]
    const clip = seg && byId.get(seg.clip_id)
    if (!v || !seg || !clip?.preview_url) return
    index.current = i
    if (v.dataset.clip !== clip.id) {
      v.dataset.clip = clip.id
      v.src = clip.preview_url
    }
    const apply = () => {
      v.currentTime = clipTime
      v.playbackRate = seg.speed
      if (play) void v.play().catch(() => setPlaying(false))
    }
    if (v.readyState >= 1) apply()
    else v.addEventListener('loadedmetadata', apply, { once: true })
  }

  // Jump when asked (timeline click, a best moment), or when the timeline changed.
  useEffect(() => {
    if (empty) return
    const at = locate(edit, Math.min(seek.t, total))
    if (at) {
      load(at.index, at.clipTime, playing)
      report(
        starts[at.index]! +
          (at.clipTime - edit.segments[at.index]!.start) / edit.segments[at.index]!.speed,
      )
    }
  }, [seek.n])

  useEffect(() => {
    if (empty) return
    const at = locate(edit, Math.min(timeRef.current, total))
    if (at) load(at.index, at.clipTime, playing)
  }, [edit.segments])

  useEffect(() => {
    const v = video.current
    if (v) v.volume = Math.min(1, edit.audio.volume / 100)
  }, [edit.audio.volume])

  // While playing: move to the next piece at each piece's end; report the time ~10x/s.
  useEffect(() => {
    if (!playing) return
    let raf = 0
    let last = 0
    const tick = (now: number) => {
      const v = video.current
      const i = index.current
      const seg = edit.segments[i]
      if (v && seg) {
        if (v.currentTime >= seg.end - 0.03) {
          if (i + 1 < edit.segments.length) {
            load(i + 1, edit.segments[i + 1]!.start, true)
          } else {
            v.pause()
            setPlaying(false)
            report(total)
            return
          }
        }
        if (now - last > 100) {
          last = now
          report(starts[i]! + Math.max(0, v.currentTime - seg.start) / seg.speed)
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, edit.segments, starts, total])

  function toggle() {
    const v = video.current
    if (!v || empty) return
    if (playing) {
      v.pause()
      setPlaying(false)
      return
    }
    const from = timeRef.current >= total - 0.05 ? 0 : timeRef.current
    const at = locate(edit, from)
    if (!at) return
    setPlaying(true)
    load(at.index, at.clipTime, true)
  }

  // Dragging: the hook text up and down, or (Crop tab) the picture inside the frame.
  function drag(
    e: ReactPointerEvent,
    move: (dx: number, dy: number, w: number, h: number) => void,
  ) {
    const box = frame.current?.getBoundingClientRect()
    if (!box) return
    e.preventDefault()
    e.stopPropagation()
    const x0 = e.clientX
    const y0 = e.clientY
    const onMove = (ev: PointerEvent) =>
      move(ev.clientX - x0, ev.clientY - y0, box.width, box.height)
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const crop = edit.crop
  const showHook = Boolean(edit.hook.on && edit.hook.text.trim() && time < edit.hook.seconds)
  const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

  // The hook's entry animation and fade-out, kept in step with the reel's clock.
  const hookText = useRef<HTMLSpanElement>(null)
  const hookAnim = useRef<Animation | null>(null)
  useEffect(() => {
    // A new hook look was picked: play the start again to show it.
    if (!replay || empty) return
    const at = locate(edit, 0)
    if (!at) return
    report(0)
    setPlaying(true)
    load(at.index, at.clipTime, true)
  }, [replay])
  useEffect(() => {
    const el = hookText.current
    if (!showHook || !el || typeof el.animate !== 'function') return
    const a = el.animate(hookFrames(edit.hook.anim, edit.hook.seconds), {
      duration: edit.hook.seconds * 1000,
      fill: 'both',
    })
    a.currentTime = timeRef.current * 1000
    if (!playing) a.pause()
    hookAnim.current = a
    return () => {
      a.cancel()
      hookAnim.current = null
    }
  }, [showHook, edit.hook.anim, edit.hook.seconds, playing, replay])
  useEffect(() => {
    // Paused: show the frame at the playhead (timeline clicks, the replay button).
    if (!playing && hookAnim.current) hookAnim.current.currentTime = time * 1000
  }, [time, playing])

  return (
    <div className="mx-auto w-full max-w-[300px]">
      <div
        ref={frame}
        aria-label="Reel preview"
        className={cn(
          'relative aspect-[9/16] w-full overflow-hidden rounded-[18px] bg-black shadow-card [container-type:inline-size]',
          dragCrop && crop.mode === 'fill' && 'cursor-move',
        )}
        onPointerDown={(e) => {
          if (!dragCrop || crop.mode !== 'fill') return
          const { x, y } = crop
          drag(e, (dx, dy, w, h) =>
            onChange({
              ...edit,
              crop: {
                ...crop,
                // Moving the picture right shows more of its left side.
                x: Math.round(clamp(x - dx / w, 0, 1) * 100) / 100,
                y: Math.round(clamp(y - dy / h, 0, 1) * 100) / 100,
              },
            }),
          )
        }}
      >
        {empty ? (
          <div className="grid size-full place-items-center p-6 text-center text-[12.5px] text-white/70">
            The timeline is empty. Add a clip back to see the preview.
          </div>
        ) : (
          <video
            ref={video}
            playsInline
            preload="auto"
            onPause={() => setPlaying(false)}
            className="pointer-events-none size-full"
            style={{
              objectFit: crop.mode === 'fill' ? 'cover' : 'contain',
              objectPosition: `${crop.x * 100}% ${crop.y * 100}%`,
              transform: crop.mode === 'fill' ? `scale(${crop.zoom})` : undefined,
              transformOrigin: `${crop.x * 100}% ${crop.y * 100}%`,
              filter: cssFilter(edit),
            }}
          />
        )}
        {showHook && (
          <div
            role="presentation"
            data-testid="hook-overlay"
            onPointerDown={(e) => {
              const y = edit.hook.y
              drag(e, (_dx, dy, _w, h) =>
                onChange({
                  ...edit,
                  hook: { ...edit.hook, y: Math.round(clamp(y + dy / h, 0.05, 0.95) * 100) / 100 },
                }),
              )
            }}
            style={{ top: `${edit.hook.y * 100}%` }}
            className="absolute inset-x-0 flex -translate-y-1/2 cursor-ns-resize justify-center select-none"
          >
            <span ref={hookText} className="inline-block" style={hookTextStyle(edit.hook)}>
              {wrapHook(edit.hook.text, lineChars(edit.hook)).join('\n')}
            </span>
          </div>
        )}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          onClick={toggle}
          disabled={empty}
          aria-label={playing ? 'Pause' : 'Play'}
          className="grid size-9 place-items-center rounded-full bg-ink text-paper transition-transform hover:scale-105 disabled:opacity-40"
        >
          {playing ? (
            <Pause aria-hidden className="size-4" />
          ) : (
            <Play aria-hidden className="size-4" />
          )}
        </button>
        <span className="text-[12.5px] text-muted tabular-nums">
          {clock(time, true)} / {clock(total, true)}
        </span>
      </div>
    </div>
  )
}
