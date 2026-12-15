import type { EditList, Segment, Speed } from './types'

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
  next.splice(at.index, 1, { ...s, end: cut }, { ...s, id: newId(), start: cut })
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

/** "1:05" / "0:07.5" for the timeline. */
export function clock(seconds: number, tenths = false): string {
  const s = Math.max(0, seconds)
  const m = Math.floor(s / 60)
  const rest = s - m * 60
  const sec = tenths ? rest.toFixed(1).padStart(4, '0') : String(Math.floor(rest)).padStart(2, '0')
  return `${m}:${sec}`
}
