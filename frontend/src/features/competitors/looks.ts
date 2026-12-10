/** The looks a post idea's picture can have on Compare (a font style, stickers, the brand's
 * colours), as the AI picked them. PostLook.tsx draws them. */
import { useActiveBrand } from '@/lib/queries'

export type LookId = 'bold' | 'doodle' | 'clean'
export type ExtraId =
  'block' | 'speed' | 'badge' | 'arrow' | 'circle' | 'sparkles' | 'frame' | 'tag' | 'handle'

interface Extra {
  id: ExtraId
  label: string
  /** How the Studio should draw it. */
  brief: string
}

export interface Look {
  id: LookId
  label: string
  /** A font on most computers that shows the style. */
  stack: string
  /** The font style, for the Studio. */
  brief: string
  extras: Extra[]
}

export const LOOKS: Look[] = [
  {
    id: 'bold',
    label: 'Bold & sporty',
    stack: "Impact, Haettenschweiler, 'Arial Narrow Bold', 'Arial Black', sans-serif",
    brief: 'a heavy, slanted, all-capitals sporty font (like Impact or Bebas Neue)',
    extras: [
      {
        id: 'block',
        label: 'Colour block',
        brief: 'a block of our accent colour behind the words',
      },
      { id: 'speed', label: 'Speed lines', brief: 'white speed lines for movement' },
      {
        id: 'badge',
        label: '“New” badge',
        brief: 'a starburst “NEW” sticker in our accent colour',
      },
    ],
  },
  {
    id: 'doodle',
    label: 'Hand-drawn',
    stack: "'Segoe Print', 'Ink Free', 'Bradley Hand', 'Marker Felt', 'Comic Sans MS', cursive",
    brief: 'a handwritten marker font, slightly tilted, with a squiggly underline',
    extras: [
      {
        id: 'arrow',
        label: 'Doodle arrow',
        brief: 'a hand-drawn arrow pointing at the product',
      },
      {
        id: 'circle',
        label: 'Scribble circle',
        brief: 'a scribbled circle around the product',
      },
      { id: 'sparkles', label: 'Sparkles', brief: 'small hand-drawn sparkles' },
    ],
  },
  {
    id: 'clean',
    label: 'Clean & premium',
    stack: "Georgia, Cambria, 'Times New Roman', serif",
    brief: 'an elegant serif font with plenty of space around it',
    extras: [
      {
        id: 'frame',
        label: 'Thin frame',
        brief: 'a thin white frame inset from the edges',
      },
      {
        id: 'tag',
        label: 'Product tag',
        brief: 'a small tag with the product’s name',
      },
      {
        id: 'handle',
        label: 'Your handle',
        brief: 'our Instagram handle, small, in a corner',
      },
    ],
  },
]

const HEX = /^#?[0-9a-f]{6}$/i

/** The brand's "#rrggbb" colours, and the boldest of them to draw stickers in. */
function brandPalette(colors: string[]) {
  const hex = colors
    .map((c) => c.trim())
    .filter((c) => HEX.test(c))
    .map((c) => (c.startsWith('#') ? c : `#${c}`))
  const vivid = (c: string) => {
    const n = parseInt(c.slice(1), 16)
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    const hi = Math.max(r, g, b)
    const lo = Math.min(r, g, b)
    // Colourful and neither near-white nor near-black.
    return hi === 0 ? 0 : ((hi - lo) / hi) * (hi > 40 && lo < 235 ? 1 : 0.2)
  }
  const accent = [...hex].sort((a, b) => vivid(b) - vivid(a))[0]
  return { hex, accent: accent && vivid(accent) > 0.25 ? accent : 'var(--color-primary)' }
}

/** The brand's colours, the boldest of them, and its Instagram handle. */
export function useBrandStyle() {
  const { brand } = useActiveBrand()
  const { hex, accent } = brandPalette(brand?.visual.colors ?? [])
  const handle = `@${(brand?.visual.handle ?? '').replace(/^@/, '') || 'yourbrand'}`
  return { hex, accent, handle }
}

export interface LookStart {
  style?: string
  words?: string
  stickers?: string[]
}

/** A post's look as the AI picked it: the style, its stickers and the words on the picture
 * (the post's opening line when the AI gave none, as for ideas from before looks). */
export function lookOf(start: LookStart | null | undefined, fallbackWords: string) {
  const look = LOOKS.find((l) => l.id === start?.style) ?? LOOKS[0]!
  const extras = start?.stickers
    ? look.extras.filter((e) => start.stickers!.includes(e.id))
    : look.extras
  return {
    look,
    words: (start?.words || fallbackWords).slice(0, 40),
    extras,
    has: (x: ExtraId) => extras.some((e) => e.id === x),
  }
}
export type LookState = ReturnType<typeof lookOf>

/** The look in words, for the Studio's brief. */
export function lookBrief(s: LookState, colors: string[]) {
  return [
    s.words.trim() && `Words on the picture: “${s.words.trim()}”, in ${s.look.brief}.`,
    s.extras.length > 0 && `Add: ${s.extras.map((e) => e.brief).join('; ')}.`,
    colors.length > 0 && `Colours: our brand colours (${colors.join(', ')}).`,
  ]
    .filter(Boolean)
    .join('\n\n')
}
