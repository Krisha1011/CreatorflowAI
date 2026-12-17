import {
  BadgeCheck,
  CalendarDays,
  ChartLine,
  House,
  Library,
  Palette,
  Radar,
  Settings,
  Sparkles,
  type LucideIcon,
} from 'lucide-react'
import { useActiveWorkspace } from '@/app/auth'
import { useSolo } from '@/lib/flow'
import { can, canSee, type Area } from '@/lib/permissions'
import { useActiveBrand, useCampaigns, useContentList } from '@/lib/queries'

export interface NavItem {
  area: Area
  to: string
  label: string
  icon: LucideIcon
  /** Other pages that belong to this item (Create: Studio and Campaigns). */
  also?: string[]
  badge?: number
}

/** The item is the current page when the path is its own, or one of its sub-pages. */
export function isCurrent(item: NavItem, path: string): boolean {
  const roots = [item.to.split('?')[0]!, ...(item.also ?? [])]
  return roots.some((r) => (r === '/' ? path === '/' : path === r || path.startsWith(`${r}/`)))
}

/** The main navigation for the current role, with review counts. Shared by the sidebar and
 * the phone tab bar so both always list the same places. */
export function useNavItems(): NavItem[] {
  const { brand } = useActiveBrand()
  const ws = useActiveWorkspace()
  const solo = useSolo()
  const review = useContentList({ status: ['in_review'] })
  const drafts = useContentList({ status: ['draft'] })
  const sentBack = drafts.data?.filter((d) => !!d.review_comment).length ?? 0
  const campaigns = useCampaigns()
  // A campaign counts once; its posts aren't reviewed one by one.
  const toReview =
    (review.data?.filter((i) => !i.campaign_id).length ?? 0) +
    (campaigns.data?.filter((c) => c.review_state === 'in_review').length ?? 0)
  const role = ws?.role
  // Reviewers' whole job is reviewing, so it gets its own place; owners review from Content.
  const reviewer = role === 'reviewer'
  const contentBadge =
    (can(role, 'content.review') && !reviewer && !solo ? toReview : 0) +
    (can(role, 'content.submit') ? sentBack : 0)

  return [
    { area: 'overview' as Area, to: '/', label: 'Home', icon: House },
    {
      area: 'brand' as Area,
      to: brand ? `/brands/${brand.id}` : '/brands',
      label: 'Brand',
      icon: Palette,
      also: ['/brands'],
    },
    {
      area: 'studio' as Area,
      to: '/studio',
      label: 'AI create',
      icon: Sparkles,
      also: ['/campaigns'],
    },
    ...(reviewer
      ? [
          {
            area: 'approvals' as Area,
            to: '/approvals',
            label: 'To review',
            icon: BadgeCheck,
            badge: toReview,
          },
        ]
      : []),
    {
      area: 'library' as Area,
      to: '/content',
      label: 'Content',
      icon: Library,
      // Owners review campaigns from Content, so a campaign review stays under it.
      also: reviewer ? [] : ['/approvals'],
      badge: contentBadge,
    },
    { area: 'calendar' as Area, to: '/calendar', label: 'Calendar', icon: CalendarDays },
    { area: 'competitors' as Area, to: '/competitors', label: 'Competitors', icon: Radar },
    {
      area: 'analytics' as Area,
      to: '/analytics',
      label: 'Insights',
      icon: ChartLine,
      also: ['/agents'],
    },
    { area: 'settings' as Area, to: '/settings', label: 'Settings', icon: Settings },
  ].filter((i) => canSee(role, i.area))
}
