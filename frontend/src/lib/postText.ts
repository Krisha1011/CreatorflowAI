import type { ContentFormat, DraftPayload } from './types'

/**
 * The text you paste into Instagram / LinkedIn: hook, body, call to action and
 * hashtags. Carousels also list their slides (for the designer) after the caption.
 */
export function postText(p: DraftPayload, format?: ContentFormat): string {
  const caption = [p.hook, p.body, p.cta, p.hashtags.join(' ')]
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n\n')
  if (format !== 'carousel_outline' || !p.slides?.length) return caption
  const slides = p.slides
    .map(
      (s, i) =>
        `Slide ${i + 1}: ${s.heading}\n${s.text}${s.visual_note ? `\n(Visual: ${s.visual_note})` : ''}`,
    )
    .join('\n\n')
  return `${caption}\n\n---\nCarousel slides\n\n${slides}`
}

/** Copy to the clipboard; resolves false when the browser blocks it. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
