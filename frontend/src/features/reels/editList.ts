import type {
  Clip,
  Cutaway,
  EditList,
  Segment,
  Speed,
  SubLine,
  Subtitles,
  TextItem,
  Transition,
} from './types'

/** Shortest piece the timeline allows (the server refuses shorter ones). */
export const MIN_PIECE = 0.3

/** How long a piece plays in the reel, after its speed. */
export const pieceLength = (s: Segment) => (s.end - s.start) / s.speed

export const reelLength = (edit: EditList) =>
  edit.segments.reduce((sum, s) => sum + pieceLength(s), 0)

/** Where each piece starts in the reel. */
export function pieceStarts(edit: EditList): number[] {
  const out: number[] = []
  let at = 0
  for (const s of edit.segments) {
    out.push(at)
    at += pieceLength(s)
  }
  return out
}

/** The piece playing at reel time `t`, and the clip time there. */
export function locate(edit: EditList, t: number): { index: number; clipTime: number } | null {
  let at = 0
  for (let i = 0; i < edit.segments.length; i++) {
    const s = edit.segments[i]!
    const len = pieceLength(s)
    if (t < at + len || i === edit.segments.length - 1) {
      const into = Math.max(0, Math.min(len, t - at))
      return { index: i, clipTime: s.start + into * s.speed }
    }
    at += len
  }
  return null
}

/** Where a moment of a clip lands in the reel (null if it was cut out). */
export function reelTime(edit: EditList, clipId: string, clipTime: number): number | null {
  let at = 0
  for (const s of edit.segments) {
    if (s.clip_id === clipId && clipTime >= s.start && clipTime <= s.end) {
      return at + (clipTime - s.start) / s.speed
    }
    at += pieceLength(s)
  }
  return null
}

let counter = 0
export const newId = () => `s${Date.now().toString(36)}${(counter++).toString(36)}`

const withSegments = (edit: EditList, segments: Segment[]): EditList => ({ ...edit, segments })

/** Cut the piece under reel time `t` in two. Too close to an edge: unchanged. */
export function splitAt(edit: EditList, t: number): EditList {
  const at = locate(edit, t)
  if (!at) return edit
  const s = edit.segments[at.index]!
  if (at.clipTime - s.start < MIN_PIECE || s.end - at.clipTime < MIN_PIECE) return edit
  const cut = Math.round(at.clipTime * 100) / 100
  const next = [...edit.segments]
  // The transition into the piece stays on its first half; the new join is a straight cut.
  next.splice(
    at.index,
    1,
    { ...s, end: cut },
    { ...s, id: newId(), start: cut, transition: 'none' },
  )
  return withSegments(edit, next)
}

/** Move a piece's start or end (clip seconds), kept inside the clip and not too short. */
export function trim(
  edit: EditList,
  id: string,
  side: 'start' | 'end',
  value: number,
  clipDuration: number,
): EditList {
  return withSegments(
    edit,
    edit.segments.map((s) => {
      if (s.id !== id) return s
      const v = Math.round(value * 100) / 100
      return side === 'start'
        ? { ...s, start: Math.max(0, Math.min(v, s.end - MIN_PIECE)) }
        : { ...s, end: Math.min(clipDuration, Math.max(v, s.start + MIN_PIECE)) }
    }),
  )
}

/** Move the piece at `from` so it sits at `to`. */
export function move(edit: EditList, from: number, to: number): EditList {
  if (from === to || from < 0 || from >= edit.segments.length) return edit
  const next = [...edit.segments]
  const [piece] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(to, next.length)), 0, piece!)
  return withSegments(edit, next)
}

export function remove(edit: EditList, id: string): EditList {
  return withSegments(
    edit,
    edit.segments.filter((s) => s.id !== id),
  )
}

export function setSpeed(edit: EditList, id: string, speed: Speed): EditList {
  return withSegments(
    edit,
    edit.segments.map((s) => (s.id === id ? { ...s, speed } : s)),
  )
}

// ---------------- cutaways and timed text ----------------

/** Shortest cutaway or text item (the server refuses shorter ones). */
export const MIN_INSERT = 0.3
const FPS = 30
const onFrame = (x: number) => Math.round(x * FPS) / FPS
const round2 = (x: number) => Math.round(x * 100) / 100

/**
 * Where each cutaway shows (reel seconds), in time order: the same rules as the server
 * (edit.cutaway_windows), so the preview shows what the finished reel will.
 */
export function cutawayWindows(edit: EditList): { a: number; b: number; cutaway: Cutaway }[] {
  const total = onFrame(reelLength(edit))
  const out: { a: number; b: number; cutaway: Cutaway }[] = []
  for (const c of [...edit.cutaways].sort((x, y) => x.at - y.at)) {
    const a = onFrame(Math.max(c.at, out.at(-1)?.b ?? 0))
    const b = Math.min(onFrame(c.at + c.length), total)
    if (b - a >= 0.2) out.push({ a, b, cutaway: c })
  }
  return out
}

/** The cutaway showing at reel time `t`, and the time in its clip there. */
export function cutawayAt(
  edit: EditList,
  t: number,
): { cutaway: Cutaway; clipTime: number } | null {
  const w = cutawayWindows(edit).find((x) => t >= x.a && t < x.b)
  return w ? { cutaway: w.cutaway, clipTime: w.cutaway.start + (t - w.a) } : null
}

// ---------------- transitions between pieces (wipes, zooms) ----------------

export const TRANSITION_SECONDS = 0.5
export type Moving = Exclude<Transition, 'none'>

/** How long the transition into `s` lasts (shorter on a very short piece), as the server. */
export const transitionLength = (s: Segment) =>
  onFrame(Math.min(TRANSITION_SECONDS, pieceLength(s) - 1 / FPS))

/**
 * Piece index -> where it starts and how long its transition lasts, for each one that
 * plays: the same rules as the server (edit.transitions). None on the first piece, and
 * none where a cutaway shows at (or right up to) the join.
 */
export function transitions(edit: EditList): Map<number, { at: number; length: number }> {
  const windows = cutawayWindows(edit)
  const out = new Map<number, { at: number; length: number }>()
  let t = 0
  edit.segments.forEach((s, i) => {
    const kind = s.transition ?? 'none'
    if (i > 0 && kind !== 'none') {
      const d = transitionLength(s)
      const near = windows.some((w) => w.a < t + d && w.b > t - 0.5 / FPS)
      if (d >= 0.1 && !near) out.set(i, { at: t, length: d })
    }
    t += pieceLength(s)
  })
  return out
}

/**
 * The transition playing at reel time `t`: its kind, how far it is (0..1), and the piece
 * before with the time in its clip (it plays on past its cut while it gives way).
 */
export function transitionAt(
  edit: EditList,
  t: number,
): { kind: Moving; progress: number; from: Segment; clipTime: number } | null {
  for (const [i, w] of transitions(edit)) {
    if (t >= w.at && t < w.at + w.length) {
      const from = edit.segments[i - 1]!
      return {
        kind: edit.segments[i]!.transition as Moving,
        progress: (t - w.at) / w.length,
        from,
        clipTime: from.end + (t - w.at) * from.speed,
      }
    }
  }
  return null
}

/**
 * The CSS clip-path for the outgoing picture, `progress` (0..1) into a wipe: what is
 * left of it, on the side the edge moves towards.
 */
export function wipeClip(kind: Moving, progress: number): string {
  const p = `${Math.round(clamp01(progress) * 1000) / 10}%`
  if (kind === 'wipe_left') return `inset(0 ${p} 0 0)`
  if (kind === 'wipe_right') return `inset(0 0 0 ${p})`
  if (kind === 'wipe_up') return `inset(0 0 ${p} 0)`
  return `inset(${p} 0 0 0)`
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x))
/** GLSL / ffmpeg smoothstep. */
const smoothstep = (e0: number, e1: number, x: number) => {
  const k = clamp01((x - e0) / (e1 - e0))
  return k * k * (3 - 2 * k)
}
/** The most a zoom enlarges the picture (ffmpeg goes to a single pixel at the middle). */
export const MAX_ZOOM = 50

/**
 * How both pictures look `progress` (0..1) into a transition, as ffmpeg's xfade draws it
 * (its progress runs from 1 down to 0). The outgoing picture sits on top: `clip` (wipes),
 * or `opacity` and `scale` from the centre (zoom in: it zooms in over the first half,
 * then dissolves away). Zoom out is zoom in played backwards with the roles swapped: the
 * outgoing picture dissolves away over the first half while the new one, under it, waits
 * close up, then settles back to normal (`scale` of the new piece).
 */
export interface TransitionLook {
  /** CSS clip-path of the outgoing picture (wipes). */
  clip?: string
  opacity: number
  scale: number
  incomingScale: number
  /** CSS translate of each picture, in % of the frame (slides). */
  shift?: string
  incomingShift?: string
  /** How bright each picture is, 0..1 (fade to black). */
  brightness?: number
  incomingBrightness?: number
}

/** The new piece pushes the one before out: [outgoing, incoming] CSS translate. */
function slide(kind: Moving, q: number): [string, string] {
  const out = Math.round(q * 1000) / 10
  const inn = Math.round((1 - q) * 1000) / 10
  if (kind === 'slide_left') return [`-${out}% 0`, `${inn}% 0`]
  if (kind === 'slide_right') return [`${out}% 0`, `-${inn}% 0`]
  if (kind === 'slide_up') return [`0 -${out}%`, `0 ${inn}%`]
  return [`0 ${out}%`, `0 -${inn}%`]
}

export function transitionLook(kind: Moving, progress: number): TransitionLook {
  const q = clamp01(progress)
  if (kind === 'dissolve') return { opacity: 1 - q, scale: 1, incomingScale: 1 }
  if (kind === 'fade_black') {
    // xfade's fadeblack: a cross-fade where the outgoing picture darkens early and the
    // new one only brightens late, so the middle is black.
    const p = 1 - q
    return {
      opacity: p,
      scale: 1,
      incomingScale: 1,
      brightness: smoothstep(0.8, 1, p),
      incomingBrightness: 1 - smoothstep(0.2, 1, p),
    }
  }
  if (kind.startsWith('slide_')) {
    const [shift, incomingShift] = slide(kind, q)
    return { opacity: 1, scale: 1, incomingScale: 1, shift, incomingShift }
  }
  const zoom = (zf: number) => Math.min(MAX_ZOOM, 1 / Math.max(zf, 1 / MAX_ZOOM))
  if (kind === 'zoom_in') {
    const p = 1 - q
    return { opacity: smoothstep(0, 0.5, p), scale: zoom(smoothstep(0.5, 1, p)), incomingScale: 1 }
  }
  if (kind === 'zoom_out') {
    return {
      opacity: 1 - smoothstep(0, 0.5, q),
      scale: 1,
      incomingScale: zoom(smoothstep(0.5, 1, q)),
    }
  }
  return { clip: wipeClip(kind, q), opacity: 1, scale: 1, incomingScale: 1 }
}
/** Set how piece `id` comes in after the one before. */
export function setTransition(edit: EditList, id: string, transition: Transition): EditList {
  return withSegments(
    edit,
    edit.segments.map((s) => (s.id === id ? { ...s, transition } : s)),
  )
}

/** The same transition at every join (the first piece has none). */
export function setAllTransitions(edit: EditList, transition: Transition): EditList {
  return withSegments(
    edit,
    edit.segments.map((s, i) => ({ ...s, transition: i === 0 ? 'none' : transition })),
  )
}

/** How long a new item at `at` can last before the reel ends or the next one begins. */
function room(edit: EditList, at: number, others: { at: number }[]): number {
  const next = others.filter((o) => o.at > at + 0.01).map((o) => o.at)
  return Math.min(reelLength(edit), ...next) - at
}

/** A cutaway of `clip` at reel time `at` (2 s, or less if that is all there is room for). */
export function addCutaway(edit: EditList, clip: Clip, at: number): EditList | null {
  const start = round2(Math.max(0, at))
  const length = round2(Math.min(2, clip.duration, room(edit, start, edit.cutaways)))
  if (length < MIN_INSERT || cutawayAt(edit, start)) return null
  const c: Cutaway = { id: newId(), clip_id: clip.id, start: 0, at: start, length }
  return { ...edit, cutaways: [...edit.cutaways, c].sort((x, y) => x.at - y.at) }
}

export function updateCutaway(edit: EditList, id: string, patch: Partial<Cutaway>): EditList {
  return {
    ...edit,
    cutaways: edit.cutaways
      .map((c) => (c.id === id ? { ...c, ...patch } : c))
      .sort((x, y) => x.at - y.at),
  }
}

export const removeCutaway = (edit: EditList, id: string): EditList => ({
  ...edit,
  cutaways: edit.cutaways.filter((c) => c.id !== id),
})

/** Words at reel time `at`, 2 s long, in the hook's font, look and colour, near the bottom. */
export function addText(edit: EditList, at: number): EditList | null {
  const start = round2(Math.max(0, at))
  const length = round2(Math.min(2, reelLength(edit) - start))
  if (length < MIN_INSERT) return null
  const { font, style, color, size, anim } = edit.hook
  const item: TextItem = {
    id: newId(),
    text: 'Your text',
    at: start,
    length,
    y: 0.75,
    font,
    style,
    color,
    size,
    anim,
  }
  return { ...edit, texts: [...edit.texts, item].sort((x, y) => x.at - y.at) }
}

export function updateText(edit: EditList, id: string, patch: Partial<TextItem>): EditList {
  return {
    ...edit,
    texts: edit.texts
      .map((x) => (x.id === id ? { ...x, ...patch } : x))
      .sort((x, y) => x.at - y.at),
  }
}

export const removeText = (edit: EditList, id: string): EditList => ({
  ...edit,
  texts: edit.texts.filter((x) => x.id !== id),
})

/** Move an item to `at` / give it `length`, kept inside the reel and not too short. */
export function placeInsert(
  total: number,
  at: number,
  length: number,
  maxLength = Infinity,
): { at: number; length: number } {
  const len = Math.max(MIN_INSERT, Math.min(length, maxLength, total))
  return { at: round2(Math.max(0, Math.min(at, total - len))), length: round2(len) }
}

/** "1:05" / "0:07.5" for the timeline. */
export function clock(seconds: number, tenths = false): string {
  const s = Math.max(0, seconds)
  const m = Math.floor(s / 60)
  const rest = s - m * 60
  const sec = tenths ? rest.toFixed(1).padStart(4, '0') : String(Math.floor(rest)).padStart(2, '0')
  return `${m}:${sec}`
}

// ---------------- subtitles ----------------
/** Subtitles as a reel saved before they existed has them: off, small, low on screen. */
export const DEFAULT_SUBTITLES: Subtitles = {
  on: false,
  text: '',
  y: 0.78,
  font: 'clean',
  style: 'box',
  color: '#ffffff',
  size: 's',
  anim: 'none',
  shift: 0,
  lines: [],
}

/** A subtitle squeezed shorter than this is left out (as edit.MIN_WINDOW). */
const MIN_SUB = 0.2

export interface SubWindow {
  a: number
  b: number
  text: string
  line: SubLine
}

/**
 * Where each subtitle line shows (reel seconds), in time order: the same placing as the
 * server (app/video/edit.py subtitle_windows), so the preview matches the finished reel.
 */
export function subtitleWindows(edit: EditList): SubWindow[] {
  const subs = edit.subtitles
  if (!subs?.on) return []
  const starts = pieceStarts(edit)
  const total = onFrame(reelLength(edit))
  const found: SubWindow[] = []
  for (const line of subs.lines) {
    if (!line.text.trim()) continue
    const lo0 = line.start + subs.shift
    const hi0 = line.end + subs.shift
    edit.segments.forEach((seg, i) => {
      if (seg.clip_id !== line.clip_id) return
      const lo = Math.max(lo0, seg.start)
      const hi = Math.min(hi0, seg.end)
      if (hi - lo <= 0) return
      const at = starts[i]!
      found.push({
        a: onFrame(at + (lo - seg.start) / seg.speed),
        b: Math.min(onFrame(at + (hi - seg.start) / seg.speed), total),
        text: line.text,
        line,
      })
    })
  }
  found.sort((x, y) => x.a - y.a || x.b - y.b)
  const out: SubWindow[] = []
  for (const w of found) {
    const prev = out[out.length - 1]
    if (prev && prev.b > w.a) {
      prev.b = w.a
      if (prev.b - prev.a < MIN_SUB) out.pop()
    }
    if (w.b - w.a >= MIN_SUB) out.push({ ...w })
  }
  return out
}

/** The subtitle showing at reel time `t`, if any. */
export function subtitleAt(edit: EditList, t: number): SubWindow | null {
  return subtitleWindows(edit).find((w) => t >= w.a && t < w.b) ?? null
}

export function updateSubtitles(edit: EditList, patch: Partial<Subtitles>): EditList {
  return { ...edit, subtitles: { ...edit.subtitles, ...patch } }
}

export function updateSubLine(edit: EditList, id: string, text: string): EditList {
  return updateSubtitles(edit, {
    lines: edit.subtitles.lines.map((l) => (l.id === id ? { ...l, text } : l)),
  })
}

export const removeSubLine = (edit: EditList, id: string): EditList =>
  updateSubtitles(edit, { lines: edit.subtitles.lines.filter((l) => l.id !== id) })
