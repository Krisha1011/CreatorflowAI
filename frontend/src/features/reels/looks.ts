import type { Adjust, EditList, LookName } from './types'

/**
 * The colour looks, the same numbers as backend/app/video/edit.py LOOKS. Each look nudges
 * the sliders (-100..100); strength 100 = the full nudge. The live preview turns the
 * result into CSS filters; the server turns the same numbers into ffmpeg filters, so the
 * preview is a close match of the finished reel, not an exact one.
 */
export const LOOKS: Record<LookName, Partial<Adjust>> = {
  natural: {},
  warm: { brightness: 4, contrast: 6, saturation: 12, warmth: 40 },
  cool: { contrast: 5, saturation: -6, warmth: -40 },
  vivid: { contrast: 18, saturation: 45 },
  pastel: { brightness: 10, contrast: -22, saturation: -30, warmth: 8 },
  bw: { contrast: 12, saturation: -100 },
  film: { brightness: 3, contrast: -10, saturation: -20, warmth: 15 },
}

export const LOOK_LABEL: Record<LookName, string> = {
  natural: 'Natural',
  warm: 'Warm Glow',
  cool: 'Cool',
  vivid: 'Vivid',
  pastel: 'Soft Pastel',
  bw: 'B&W',
  film: 'Film',
}

export const LOOK_NAMES = Object.keys(LOOKS) as LookName[]

const clamp = (n: number) => Math.max(-100, Math.min(100, n))

/** The sliders plus the look at its strength. */
export function combined(edit: Pick<EditList, 'adjust' | 'look'>): Adjust {
  const nudge = LOOKS[edit.look.name] ?? {}
  const k = edit.look.strength / 100
  const a = edit.adjust
  return {
    brightness: clamp(a.brightness + (nudge.brightness ?? 0) * k),
    contrast: clamp(a.contrast + (nudge.contrast ?? 0) * k),
    saturation: clamp(a.saturation + (nudge.saturation ?? 0) * k),
    warmth: clamp(a.warmth + (nudge.warmth ?? 0) * k),
    sharpness: a.sharpness,
  }
}

const r = (n: number) => Math.round(n * 1000) / 1000

/** CSS filter for the live preview (approximates the server's eq / colorbalance). */
export function cssFilter(edit: Pick<EditList, 'adjust' | 'look' | 'auto_enhance'>): string {
  const a = combined(edit)
  const parts: string[] = []
  let brightness = 1 + (a.brightness / 100) * 0.3
  let contrast = 1 + (a.contrast / 100) * 0.5
  let saturate = 1 + a.saturation / 100
  if (edit.auto_enhance) {
    brightness *= 1.03
    contrast *= 1.08
    saturate *= 1.08
  }
  if (brightness !== 1) parts.push(`brightness(${r(brightness)})`)
  if (contrast !== 1) parts.push(`contrast(${r(contrast)})`)
  if (saturate !== 1) parts.push(`saturate(${r(Math.max(0, saturate))})`)
  if (a.warmth > 0) parts.push(`sepia(${r((a.warmth / 100) * 0.35)})`)
  if (a.warmth < 0) parts.push(`hue-rotate(${r((a.warmth / 100) * 12)}deg)`)
  return parts.join(' ') || 'none'
}
