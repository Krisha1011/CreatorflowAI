import { z } from 'zod'
import { PLATFORMS, type Brand, type BrandGuidelines } from '@/lib/types'

export const VOICE_OPTIONS = [
  'Friendly, confident and creative',
  'Professional and authoritative',
  'Playful and energetic',
  'Minimal and informative',
]

export const brandSchema = z.object({
  name: z.string().trim().min(1, 'Brand name is required').max(120),
  description: z.string().max(1000, 'Keep it under 1,000 characters'),
  audience: z.string().max(300),
  primary_platform: z.enum(PLATFORMS),
  voice: z.string().min(1, 'Pick a voice'),
  words_to_use: z.string().max(1000),
  words_to_avoid: z.string().max(1000),
  claims_to_avoid: z.string().max(1000),
  notes: z.string().max(5000, 'Keep notes under 5,000 characters'),
  emoji_policy: z.enum(['none', 'light', 'expressive']),
  hashtag_policy: z.string().max(300),
  cta_style: z.string().max(300),
})
export type BrandFormValues = z.infer<typeof brandSchema>

/** "a, b ,, c" → ["a", "b", "c"] */
export function splitList(s: string): string[] {
  return s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
}

export function toFormValues(brand: Brand, g: BrandGuidelines): BrandFormValues {
  return {
    name: brand.name,
    description: brand.description,
    audience: g.audience.segments.join(', '),
    primary_platform: brand.primary_platform,
    voice: g.voice.tone,
    words_to_use: g.words_to_use.join(', '),
    words_to_avoid: g.words_to_avoid.join(', '),
    claims_to_avoid: g.claims_to_avoid.join(', '),
    notes: g.notes,
    emoji_policy: g.emoji_policy,
    hashtag_policy: g.hashtag_policy,
    cta_style: g.cta_style,
  }
}

const ALLOWED = ['pdf', 'docx', 'txt', 'md']
const MAX_BYTES = 10 * 1024 * 1024

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/** Returns an error message, or null when the file is acceptable. */
export function checkFile(file: File): string | null {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (!ALLOWED.includes(ext)) return 'Upload a PDF, DOCX, TXT or MD file.'
  if (file.size > MAX_BYTES) return 'Files must be 10 MB or smaller.'
  return null
}

// ---------- product photos (bulk upload) ----------
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp']
export const MAX_PRODUCTS = 300

/** "blooming-hoop_embroidery KIT.jpg" → "Blooming Hoop Embroidery KIT" */
export function nameFromFile(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, '')
  const words = base
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
  return words
    .map((w) => (w === w.toLowerCase() ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ')
    .slice(0, 120)
}

/** Names straight off a camera or phone (IMG 4821, DSC 0042, 20240312 101500). */
export function looksLikeCameraName(name: string): boolean {
  return (
    /^(img|dsc|dscn|dcim|pxl|photo|image|screenshot|whatsapp image|picture)\s*\d[\d\s]*$/i.test(
      name,
    ) || /^[\d\s]+$/.test(name)
  )
}

/** Returns an error message, or null when the image file is acceptable. */
export function checkImage(file: File): string | null {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (!IMAGE_TYPES.includes(file.type) && !IMAGE_EXT.includes(ext)) {
    return 'Not a JPEG, PNG or WebP image'
  }
  if (file.size > MAX_BYTES) return 'Larger than 10 MB'
  return null
}
