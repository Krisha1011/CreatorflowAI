import { Pause, Play } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { cn } from '@/lib/cn'
import {
  clock,
  cutawayAt,
  locate,
  pieceStarts,
  reelLength,
  subtitleAt,
  updateSubtitles,
  updateText,
  transitionAt,
  transitionLook,
} from './editList'
import { hookFrames, hookTextStyle, lineChars, wrapHook } from './hookStyles'
import { cssFilter } from './looks'
import {
  DUCK_LEVEL,
  MUSIC_FADE_IN,
  MUSIC_FADE_OUT,
  type Clip,
  type EditList,
  type MusicFile,
  type TextItem,
  type VoiceFile,
} from './types'

/** Is a voiceover speaking at reel time `t`? (Then the rest is lowered, if edit.audio.duck.) */
export function voiceSpeaking(edit: EditList, voices: VoiceFile[], t: number): boolean {
  const byId = new Map(voices.map((v) => [v.id, v]))
  return edit.voiceovers.some((vo) => {
    const v = byId.get(vo.id)
    return !!v && t >= vo.at && t < vo.at + v.duration
  })
}

/** Play or pause the preview from outside (recording a voiceover), muted or not. */
export interface PreviewControl {
  /** Change it to act. */
  n: number
  play: boolean
  t: number
  muted: boolean
}

/**
 * Where the song is (seconds into it) and how loud (0..1) at reel time `t`: from
 * music.start, looping back to the song's beginning, with the fades (as the render mixes).
 */
export function musicAt(
  music: EditList['music'],
  duration: number,
  total: number,
  t: number,
): { time: number; volume: number } {
  let gain = music.volume / 100
  if (music.fade_in) gain *= Math.min(1, t / Math.min(MUSIC_FADE_IN, total / 3))
  if (music.fade_out) {
    gain *= Math.min(1, Math.max(0, (total - t) / Math.min(MUSIC_FADE_OUT, total / 3)))
  }
  return {
    time: duration > 0 ? (music.start + t) % duration : 0,
    volume: Math.max(0, Math.min(1, gain)),
  }
}

/**
 * The picture's CSS transform: the crop's zoom (from the point the crop keeps in view),
 * then a transition's zoom `k` from the frame's centre, as ffmpeg zooms the framed picture.
 */
function pictureTransform(crop: EditList['crop'], k: number): string | undefined {
  const own = crop.mode === 'fill' && crop.zoom !== 1 ? `scale(${crop.zoom})` : ''
  if (k === 1) return own || undefined
  const dx = 50 - crop.x * 100
  const dy = 50 - crop.y * 100
  return `translate(${dx}%, ${dy}%) scale(${k}) translate(${-dx}%, ${-dy}%) ${own}`.trim()
}

/** The look's CSS filter, darkened to `k` (0..1) during a fade to black. */
function withBrightness(filter: string | undefined, k: number | undefined): string {
  if (k === undefined || k >= 1) return filter ?? ''
  return `${filter && filter !== 'none' ? filter : ''} brightness(${Math.round(k * 1000) / 1000})`.trim()
}

/**
 * One timed text item while the playhead is inside it: the same entry animation and
 * fade-out as the hook, kept in step with the reel's clock. Drag it to move it up or down.
 */
function TimedText({
  item,
  time,
  playing,
  onDrag,
}: {
  item: TextItem
  time: number
  playing: boolean
  onDrag: (e: ReactPointerEvent) => void
}) {
  const el = useRef<HTMLSpanElement>(null)
  const anim = useRef<Animation | null>(null)
  const into = () => Math.max(0, time - item.at) * 1000
  useEffect(() => {
    const node = el.current
    if (!node || typeof node.animate !== 'function') return
    const a = node.animate(hookFrames(item.anim, item.length), {
      duration: item.length * 1000,
      fill: 'both',
    })
    a.currentTime = into()
    if (!playing) a.pause()
    anim.current = a
    return () => {
      a.cancel()
      anim.current = null
    }
  }, [item.anim, item.length, item.at, playing])
  useEffect(() => {
    if (!playing && anim.current) anim.current.currentTime = into()
  }, [time, playing])
  return (
    <div
      role="presentation"
      data-testid="timed-text"
      onPointerDown={onDrag}
      style={{ top: `${item.y * 100}%` }}
      className="absolute inset-x-0 flex -translate-y-1/2 cursor-ns-resize justify-center select-none"
    >
      <span ref={el} className="inline-block" style={hookTextStyle(item)}>
        {wrapHook(item.text, lineChars(item)).join('\n')}
      </span>
    </div>
  )
}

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
  music = null,
  voices = [],
  control,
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
  /** The reel's background song, played under the video when edit.music is on. */
  music?: MusicFile | null
  /** The recordings edit.voiceovers point at. */
  voices?: VoiceFile[]
  control?: PreviewControl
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

  // Cutaways: a second, muted <video> over the main one while the playhead is inside a
  // cutaway's window. The main video keeps playing underneath, so its sound carries on.
  const cut = useRef<HTMLVideoElement>(null)
  const [cutShown, setCutShown] = useState<string | null>(null)
  function syncCutaway(t: number, play: boolean) {
    const v = cut.current
    const at = cutawayAt(edit, t)
    const clip = at && byId.get(at.cutaway.clip_id)
    if (!v || !at || !clip?.preview_url) {
      if (v && !v.paused) v.pause()
      setCutShown(null)
      return
    }
    setCutShown(at.cutaway.id)
    if (v.dataset.clip !== clip.id) {
      v.dataset.clip = clip.id
      v.src = clip.preview_url
    }
    const apply = () => {
      // Playing: only correct a real drift (seeking every frame would stutter).
      if (!play || Math.abs(v.currentTime - at.clipTime) > 0.25) v.currentTime = at.clipTime
      if (play && v.paused) void v.play().catch(() => undefined)
      if (!play && !v.paused) v.pause()
    }
    if (v.readyState >= 1) apply()
    else v.addEventListener('loadedmetadata', apply, { once: true })
  }

  // Transitions: over the first moments of a piece that comes in with a wipe or a zoom,
  // a third muted <video> on top plays the piece before on past its cut, and both are
  // clipped, faded or zoomed frame by frame (transitionLook, the same maths as ffmpeg).
  const tail = useRef<HTMLVideoElement>(null)
  const [joining, setJoining] = useState<string | null>(null)
  function syncTransition(t: number, play: boolean) {
    const v = tail.current
    const at = transitionAt(edit, t)
    const clip = at && byId.get(at.from.clip_id)
    const main = video.current
    if (!v || !at || !clip?.preview_url) {
      if (main) {
        main.style.transform = pictureTransform(edit.crop, 1) ?? ''
        main.style.translate = ''
        main.style.filter = cssFilter(edit)
      }
      if (v && !v.paused) v.pause()
      setJoining(null)
      return
    }
    setJoining(at.kind)
    const look = transitionLook(at.kind, at.progress)
    v.style.clipPath = look.clip ?? 'none'
    v.style.opacity = String(look.opacity)
    v.style.transform = pictureTransform(edit.crop, look.scale) ?? ''
    v.style.translate = look.shift ?? ''
    v.style.filter = withBrightness(cssFilter(edit), look.brightness)
    if (main) {
      main.style.transform = pictureTransform(edit.crop, look.incomingScale) ?? ''
      main.style.translate = look.incomingShift ?? ''
      main.style.filter = withBrightness(cssFilter(edit), look.incomingBrightness)
    }
    if (v.dataset.clip !== clip.id) {
      v.dataset.clip = clip.id
      v.src = clip.preview_url
    }
    const apply = () => {
      // Past the clip's end the video holds its last frame, as the finished reel does.
      const want = Math.min(at.clipTime, Math.max(0, (v.duration || Infinity) - 0.05))
      v.playbackRate = at.from.speed
      if (!play || Math.abs(v.currentTime - want) > 0.15) v.currentTime = want
      if (play && v.paused && want < (v.duration || Infinity) - 0.05) {
        void v.play().catch(() => undefined)
      }
      if (!play && !v.paused) v.pause()
    }
    if (v.readyState >= 1) apply()
    else v.addEventListener('loadedmetadata', apply, { once: true })
  }
  // Background music: an <audio> kept at the song's place for the reel's time.
  const song = useRef<HTMLAudioElement>(null)
  function syncMusic(t: number, play: boolean, duck = 1) {
    const a = song.current
    if (!a) return
    if (!music || !edit.music.on) {
      if (!a.paused) a.pause()
      return
    }
    if (a.dataset.src !== music.url) {
      a.dataset.src = music.url
      a.src = music.url
    }
    const at = musicAt(edit.music, music.duration, total, t)
    a.volume = at.volume * duck
    const apply = () => {
      if (!play || Math.abs(a.currentTime - at.time) > 0.3) a.currentTime = at.time
      if (play && a.paused) void a.play().catch(() => undefined)
      if (!play && !a.paused) a.pause()
    }
    if (a.readyState >= 1) apply()
    else a.addEventListener('loadedmetadata', apply, { once: true })
  }

  // Voiceovers: one <audio> each, playing while the playhead is inside it. Returns how
  // loud the rest should be (DUCK_LEVEL while one speaks, if edit.audio.duck).
  const voiceEls = useRef(new Map<string, HTMLAudioElement>())
  const voiceById = useMemo(() => new Map(voices.map((v) => [v.id, v])), [voices])
  function syncVoices(t: number, play: boolean): number {
    for (const vo of edit.voiceovers) {
      const a = voiceEls.current.get(vo.id)
      const v = voiceById.get(vo.id)
      if (!a || !v) continue
      const inside = t >= vo.at && t < vo.at + v.duration
      if (!inside) {
        if (!a.paused) a.pause()
        continue
      }
      a.volume = Math.min(1, vo.volume / 100)
      const want = t - vo.at
      const apply = () => {
        if (!play || Math.abs(a.currentTime - want) > 0.3) a.currentTime = want
        if (play && a.paused) void a.play().catch(() => undefined)
        if (!play && !a.paused) a.pause()
      }
      if (a.readyState >= 1) apply()
      else a.addEventListener('loadedmetadata', apply, { once: true })
    }
    return edit.audio.duck && voiceSpeaking(edit, voices, t) ? DUCK_LEVEL : 1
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
        const t = starts[i]! + Math.max(0, v.currentTime - seg.start) / seg.speed
        syncCutaway(t, true)
        syncTransition(t, true)
        const duck = syncVoices(t, true)
        syncMusic(t, true, duck)
        v.volume = Math.min(1, edit.audio.volume / 100) * duck
        if (now - last > 100) {
          last = now
          report(t)
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [
    playing,
    edit.segments,
    edit.cutaways,
    edit.music,
    edit.voiceovers,
    edit.audio,
    music,
    voices,
    starts,
    total,
  ])

  // Paused (a timeline click, a drag, a new cutaway or transition): show that frame, if any.
  useEffect(() => {
    if (playing || empty) return
    syncCutaway(time, false)
    syncTransition(time, false)
    syncVoices(time, false)
    syncMusic(time, false)
  }, [time, playing, edit.cutaways, edit.segments, edit.music, music])

  // Driven from outside: recording a voiceover plays the reel (muted, so the microphone
  // only hears the voice) from the playhead, then stops it.
  useEffect(() => {
    if (!control?.n || empty) return
    const muted = control.muted
    if (video.current) video.current.muted = muted
    if (song.current) song.current.muted = muted
    for (const a of voiceEls.current.values()) a.muted = muted
    if (!control.play) {
      video.current?.pause()
      setPlaying(false)
      return
    }
    const at = locate(edit, Math.min(control.t, total))
    if (!at) return
    report(control.t)
    setPlaying(true)
    load(at.index, at.clipTime, true)
  }, [control?.n])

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
  // The same framing and colour for the main video and a cutaway (as in the render).
  const picture = {
    objectFit: crop.mode === 'fill' ? 'cover' : 'contain',
    objectPosition: `${crop.x * 100}% ${crop.y * 100}%`,
    transform: pictureTransform(crop, 1),
    transformOrigin: `${crop.x * 100}% ${crop.y * 100}%`,
    filter: cssFilter(edit),
  } as const
  const subtitle = empty ? null : subtitleAt(edit, time)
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
          <>
            <video
              ref={video}
              playsInline
              preload="auto"
              onPause={() => setPlaying(false)}
              className="pointer-events-none size-full"
              style={picture}
            />
            {/* Muted: the sound cuts straight to the new piece, as in the finished reel. */}
            <video
              ref={tail}
              muted
              playsInline
              preload="auto"
              aria-hidden
              data-testid="transition-video"
              data-transition={joining ?? undefined}
              className={cn(
                'pointer-events-none absolute inset-0 size-full',
                !joining && 'invisible',
              )}
              style={picture}
            />
            {/* Muted: under a cutaway the main video's sound carries on. */}
            <video
              ref={cut}
              muted
              playsInline
              preload="auto"
              aria-hidden
              data-testid="cutaway-video"
              data-showing={cutShown ?? undefined}
              className={cn(
                'pointer-events-none absolute inset-0 size-full',
                !cutShown && 'invisible',
              )}
              style={picture}
            />
          </>
        )}
        {/* Under the timed text and the hook, as in the finished reel. Still: no motion. */}
        {subtitle && (
          <div
            role="presentation"
            data-testid="subtitle-overlay"
            onPointerDown={(e) => {
              const y = edit.subtitles.y
              drag(e, (_dx, dy, _w, h) =>
                onChange(
                  updateSubtitles(edit, {
                    y: Math.round(clamp(y + dy / h, 0.05, 0.95) * 100) / 100,
                  }),
                ),
              )
            }}
            style={{ top: `${edit.subtitles.y * 100}%` }}
            className="absolute inset-x-0 flex -translate-y-1/2 cursor-ns-resize justify-center select-none"
          >
            <span className="inline-block" style={hookTextStyle(edit.subtitles)}>
              {wrapHook(subtitle.text, lineChars(edit.subtitles)).join('\n')}
            </span>
          </div>
        )}
        {!empty &&
          edit.texts
            .filter((x) => x.text.trim() && time >= x.at && time < x.at + x.length)
            .map((x) => (
              <TimedText
                key={x.id}
                item={x}
                time={time}
                playing={playing}
                onDrag={(e) =>
                  drag(e, (_dx, dy, _w, h) =>
                    onChange(
                      updateText(edit, x.id, {
                        y: Math.round(clamp(x.y + dy / h, 0.05, 0.95) * 100) / 100,
                      }),
                    ),
                  )
                }
              />
            ))}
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
      {/* The song plays apart from the picture; loop: a short song starts again. */}
      <audio ref={song} loop preload="auto" data-testid="music-audio" hidden />
      {edit.voiceovers.map((vo) => {
        const v = voiceById.get(vo.id)
        if (!v) return null
        return (
          <audio
            key={vo.id}
            ref={(el) => {
              if (el) voiceEls.current.set(vo.id, el)
              else voiceEls.current.delete(vo.id)
            }}
            src={v.url}
            preload="auto"
            data-testid={`voice-audio-${vo.id}`}
            hidden
          />
        )
      })}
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
