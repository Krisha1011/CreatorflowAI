import type { ContentFormat, ContentStatus, Platform } from './types'

export const DEFAULT_TZ = 'Asia/Kolkata'

export const PLATFORM_LABEL: Record<Platform, string> = {
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
  facebook: 'Facebook',
}

export const PLATFORM_SHORT: Record<Platform, string> = {
  instagram: 'IG',
  linkedin: 'LI',
  youtube: 'YT',
  facebook: 'FB',
}

export const FORMAT_LABEL: Record<ContentFormat, string> = {
  social_caption: 'Social media caption',
  carousel_outline: 'Carousel outline',
  linkedin_post: 'LinkedIn post',
  video_script: 'Short-form video script',
  blog_outline: 'Blog article outline',
  campaign_ideas: 'Content campaign ideas',
}

export const FORMAT_ICON: Record<ContentFormat, string> = {
  social_caption: '📸',
  carousel_outline: '🗂️',
  linkedin_post: '✍️',
  video_script: '🎬',
  blog_outline: '📝',
  campaign_ideas: '💡',
}

export const STATUS_LABEL: Record<ContentStatus, string> = {
  draft: 'Draft',
  in_review: 'In review',
  approved: 'Approved',
  scheduled: 'Scheduled',
  published: 'Published',
  failed: 'Failed',
}

export function formatDateTime(iso: string, tz = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: tz,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso))
}

export function formatDate(iso: string, tz = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: tz,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(iso))
}

export function formatRelative(iso: string, now = new Date()): string {
  const diff = (new Date(iso).getTime() - now.getTime()) / 1000
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
  const abs = Math.abs(diff)
  if (abs < 60) return rtf.format(Math.round(diff), 'second')
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour')
  return rtf.format(Math.round(diff / 86400), 'day')
}

export function formatCompact(n: number): string {
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat('en').format(n)
}

export function formatPct(n: number, digits = 1): string {
  return `${n.toFixed(digits)}%`
}

export function formatChange(pct: number | null): string {
  if (pct === null) return '—'
  return `${pct >= 0 ? '↑' : '↓'} ${Math.abs(pct).toFixed(1)}%`
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('')
}
