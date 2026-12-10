/** What a competitor did beyond its posts, in words anyone understands. */
import {
  CalendarDays,
  Handshake,
  Megaphone,
  Rocket,
  ShoppingBag,
  Star,
  Store,
  Tag,
  Trophy,
  type LucideIcon,
} from 'lucide-react'
import type { CompetitorMove } from '@/lib/types'

/** The colour a move's card wears, so kinds of news are told apart at a glance. */
export type MoveTone = 'amber' | 'wine' | 'sage' | 'red' | 'plain'

export const MOVE: Record<
  CompetitorMove['kind'],
  { icon: LucideIcon; label: string; tone: MoveTone }
> = {
  ambassador: { icon: Star, label: 'New famous face', tone: 'amber' },
  sponsorship: { icon: Trophy, label: 'Sponsorship', tone: 'amber' },
  collaboration: { icon: Handshake, label: 'Team-up', tone: 'sage' },
  launch: { icon: Rocket, label: 'New product', tone: 'wine' },
  campaign: { icon: Megaphone, label: 'Big campaign', tone: 'wine' },
  event: { icon: CalendarDays, label: 'Event', tone: 'sage' },
  store: { icon: Store, label: 'New store', tone: 'wine' },
  offer: { icon: Tag, label: 'Offer', tone: 'red' },
  other: { icon: ShoppingBag, label: 'News', tone: 'plain' },
}

/** "Nov 2026" or "12 Nov 2026" from "2026-11" or "2026-11-12"; "" when unknown. */
export function moveDate(d: string) {
  if (!d) return ''
  const [y, m, day] = d.split('-').map(Number)
  const date = new Date(y!, (m ?? 1) - 1, day ?? 1)
  return date.toLocaleDateString('en-IN', {
    month: 'short',
    year: 'numeric',
    ...(day ? { day: 'numeric' } : {}),
  })
}
