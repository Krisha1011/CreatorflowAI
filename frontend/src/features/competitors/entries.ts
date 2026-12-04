import type { Competitor } from '@/lib/types'

export const LABEL: Record<Competitor['label'], { text: string; tone: 'sage' | 'amber' }> = {
  direct_rival: { text: 'Direct rival', tone: 'sage' },
  leader: { text: 'Leader to learn from', tone: 'amber' },
}

const WEBSITE = /^(https?:\/\/|www\.)|\.(com|in|co|net|org|shop|store|io|co\.in|co\.uk)(\/|$)/i

/** "@puma" or "instagram.com/puma" is an account; "puma.com" is a website. */
export function parseEntry(text: string): { username?: string; website?: string } {
  const t = text.trim()
  if (t.startsWith('@') || /instagram\.com\//i.test(t) || !WEBSITE.test(t)) return { username: t }
  return { website: t }
}
