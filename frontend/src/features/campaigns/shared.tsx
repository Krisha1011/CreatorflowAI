import { Tag, type TagTone } from '@/components/ui'
import { PLATFORM_LABEL } from '@/lib/format'
import type { Campaign, CampaignStatus, Platform } from '@/lib/types'

const STATUS: Record<CampaignStatus, { label: string; tone: TagTone }> = {
  active: { label: 'Active', tone: 'green' },
  needs_review: { label: 'Needs review', tone: 'orange' },
  planning: { label: 'Planning', tone: 'violet' },
  completed: { label: 'Completed', tone: 'gray' },
  archived: { label: 'Archived', tone: 'gray' },
}

export function CampaignStatusTag({ status }: { status: CampaignStatus }) {
  const s = STATUS[status]
  return <Tag tone={s.tone}>{s.label}</Tag>
}

export function channelsLabel(channels: Platform[]): string {
  if (channels.length >= 3) return 'Multi-platform'
  return channels.map((c) => PLATFORM_LABEL[c]).join(' + ')
}

/** approved ÷ planned, 0–100. */
export function campaignProgress(c: Campaign): number {
  return c.planned_count ? (c.approved_count / c.planned_count) * 100 : 0
}
