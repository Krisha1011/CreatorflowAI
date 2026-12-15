/** Shared words for competitor numbers. */
import { formatNumber } from '@/lib/format'

export const FORMAT_NAME: Record<string, string> = {
  reel: 'Reels',
  carousel: 'Carousels',
  photo: 'Photos',
  video: 'Videos',
}

/** Likes and comments on a post for every 10,000 followers, as a whole number. One scale for
 * every brand, so big and small brands can be compared at a glance (398 vs 7). */
export const REACH_SCALE = 10_000

export function reach(rate: number) {
  const n = Math.round(rate * REACH_SCALE)
  return n >= 1 ? formatNumber(n) : rate > 0 ? 'Under 1' : '0'
}
