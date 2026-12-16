/**
 * Hook fonts, looks and entry animations. The same numbers as the server render
 * (backend/app/video/render.py), so the preview wraps and moves the text like the
 * finished reel does. The font files are in src/assets/fonts/reel (index.css @font-face).
 */
import type { CSSProperties } from 'react'
import type { HookAnim, HookFont, HookSettings, HookSize, HookStyle, TextLook } from './types'

export const HOOK_FONT_PX = 72 // on the 1080-wide frame, size "m"
export const HOOK_SIZES: Record<HookSize, number> = { s: 0.8, m: 1, l: 1.25 }

export const HOOK_FONTS: Record<
  HookFont,
  { label: string; family: string; chars: number; scale: number }
> = {
  clean: {
    label: 'Clean',
    family: '"DejaVu Sans", "Verdana", system-ui, sans-serif',
    chars: 20,
    scale: 1,
  },
  marker: { label: 'Marker', family: '"Reel Marker", cursive', chars: 19, scale: 1 },
  brush: { label: 'Brush', family: '"Reel Brush", cursive', chars: 26, scale: 1.35 },
  scribble: { label: 'Scribble', family: '"Reel Scribble", cursive', chars: 19, scale: 1 },
  doodle: { label: 'Doodle', family: '"Reel Doodle", cursive', chars: 17, scale: 1.05 },
  comic: { label: 'Comic', family: '"Reel Comic", cursive', chars: 24, scale: 1.3 },
  bold: { label: 'Poster', family: '"Reel Bold", Impact, sans-serif', chars: 24, scale: 1.15 },
  tall: { label: 'Tall', family: '"Reel Tall", Impact, sans-serif', chars: 30, scale: 1.4 },
  script: { label: 'Script', family: '"Reel Script", cursive', chars: 18, scale: 1.05 },
}
export const HOOK_FONT_NAMES = Object.keys(HOOK_FONTS) as HookFont[]

export const HOOK_STYLE_LABEL: Record<HookStyle, string> = {
  box: 'Dark box',
  pop: 'Colour box',
  outline: 'Outline',
  shadow: 'Shadow',
  neon: 'Neon',
  plain: 'Just text',
}
export const HOOK_STYLE_NAMES = Object.keys(HOOK_STYLE_LABEL) as HookStyle[]

export const HOOK_ANIM_LABEL: Record<HookAnim, string> = {
  none: 'Still',
  fade: 'Fade in',
  slide: 'Slide up',
  bounce: 'Bounce',
}
export const HOOK_ANIM_NAMES = Object.keys(HOOK_ANIM_LABEL) as HookAnim[]

export const HOOK_COLORS: { hex: string; label: string }[] = [
  { hex: '#ffffff', label: 'White' },
  { hex: '#ffd60a', label: 'Yellow' },
  { hex: '#ff4d8d', label: 'Pink' },
  { hex: '#3ddc97', label: 'Mint' },
  { hex: '#4cc9f0', label: 'Sky' },
  { hex: '#111111', label: 'Black' },
]

export const DEFAULT_HOOK_LOOK = {
  font: 'clean',
  style: 'box',
  color: '#ffffff',
  size: 'm',
  anim: 'fade',
} as const satisfies Partial<HookSettings>

export function hookScale(h: Pick<HookSettings, 'font' | 'size'>): number {
  return HOOK_SIZES[h.size] * HOOK_FONTS[h.font].scale
}

/** Characters per line for this font and size (wide fonts get fewer). */
export function lineChars(h: Pick<HookSettings, 'font' | 'size'>): number {
  return Math.max(8, Math.round(HOOK_FONTS[h.font].chars / hookScale(h)))
}

/** Greedy word wrap like Python's textwrap.wrap, at most 3 lines. */
export function wrapHook(text: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  const join = (a: string, b: string) => (a ? `${a} ${b}` : b)
  for (let word of text.split(/\s+/).filter(Boolean)) {
    for (;;) {
      const used = line ? line.length + 1 : 0
      if (used + word.length <= width) {
        line = join(line, word)
        break
      }
      // A word longer than a whole line fills what is left of this one, then goes on.
      if (word.length > width && width - used >= 1) {
        line = join(line, word.slice(0, width - used))
        word = word.slice(width - used)
      }
      lines.push(line)
      line = ''
    }
  }
  if (line) lines.push(line)
  return lines.slice(0, 3)
}

/** Black or white, whichever reads better on this colour. */
export function contrastColor(hex: string): string {
  const n = parseInt(hex.slice(1), 16)
  const lum = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)
  return lum > 150 ? '#111111' : '#ffffff'
}

/** Opacity and y offset (px on the 1920-tall frame) at `t` seconds; like hook_motion. */
export function motionAt(
  anim: HookAnim,
  t: number,
  seconds: number,
): { alpha: number; dy: number } {
  const out = (seconds - t) / 0.3
  const clamp = (n: number) => Math.max(0, Math.min(1, n))
  if (anim === 'none') return { alpha: clamp(out), dy: 0 }
  const fadeIn = anim === 'fade' ? t / 0.35 : t / 0.2
  const alpha = Math.max(0, Math.min(Math.min(1, fadeIn), out))
  if (anim === 'slide') return { alpha, dy: 90 * Math.max(0, 1 - t / 0.45) ** 2 }
  if (anim === 'bounce') return { alpha, dy: -110 * Math.exp(-5 * t) * Math.cos(13 * t) }
  return { alpha, dy: 0 }
}

/** px on the 1080-wide frame -> a CSS length in the preview (a size container). */
const cq = (px: number) => `${(px / 1080) * 100}cqw`

/** Web Animations keyframes for the whole time the hook shows (entry and fade-out). */
export function hookFrames(
  anim: HookAnim,
  seconds: number,
  unit: (px: number) => string = cq,
): Keyframe[] {
  const steps = Math.max(12, Math.round(seconds * 30))
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = (i / steps) * seconds
    const { alpha, dy } = motionAt(anim, t, seconds)
    return { offset: i / steps, opacity: alpha, transform: `translateY(${unit(dy)})` }
  })
}

/**
 * The look of the hook text. Sizes are relative to the preview's width, or, with
 * `px`, in pixels at that fraction of the real frame (for the small samples).
 */
export function hookTextStyle(h: TextLook, px?: number): CSSProperties {
  const cq = px ? (n: number) => `${n * px}px` : hookLength
  const k = HOOK_SIZES[h.size]
  const ink = contrastColor(h.color)
  const base: CSSProperties = {
    fontFamily: HOOK_FONTS[h.font].family,
    fontSize: cq(HOOK_FONT_PX * hookScale(h)),
    lineHeight: 1.18,
    color: h.color,
    whiteSpace: 'pre',
    textAlign: 'center',
  }
  const pad = cq(28 * k)
  switch (h.style) {
    case 'box':
      return { ...base, background: 'rgb(0 0 0 / 0.55)', padding: pad }
    case 'pop':
      return { ...base, color: ink, background: h.color, padding: pad }
    case 'outline':
      return {
        ...base,
        WebkitTextStroke: `${cq(12 * k)} ${ink}`,
        paintOrder: 'stroke fill',
      }
    case 'shadow':
      return { ...base, textShadow: `${cq(7 * k)} ${cq(7 * k)} 0 rgb(0 0 0 / 0.8)` }
    case 'neon':
      return {
        ...base,
        color: '#ffffff',
        WebkitTextStroke: `${cq(5 * k)} ${h.color}`,
        paintOrder: 'stroke fill',
        textShadow: `0 0 ${cq(10 * k)} ${h.color}, 0 0 ${cq(28 * k)} ${h.color}, 0 0 ${cq(48 * k)} ${h.color}`,
      }
    default:
      return { ...base, textShadow: `0 ${cq(4 * k)} ${cq(6 * k)} rgb(0 0 0 / 0.45)` }
  }
}

export const hookLength = cq
