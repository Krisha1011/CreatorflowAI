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
import { useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import { LogoMark } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useSolo } from '@/lib/flow'
import { ROLE_LABEL, can, canSee, type Area } from '@/lib/permissions'
import { initials } from '@/lib/format'
import { useActiveBrand, useCampaigns, useContentList } from '@/lib/queries'

interface NavItem {
  area: Area
  to: string
  label: string
  icon: LucideIcon
  /** Other pages that belong to this item (Create: Studio and Campaigns). */
  also?: string[]
  badge?: number
}

/** The item is the current page when the path is its own, or one of its sub-pages. */
function isCurrent(item: NavItem, path: string): boolean {
  const roots = [item.to.split('?')[0]!, ...(item.also ?? [])]
  return roots.some((r) => (r === '/' ? path === '/' : path === r || path.startsWith(`${r}/`)))
}

function NavButton({
  item,
  current,
  onHover,
}: {
  item: NavItem
  current: boolean
  onHover: (el: HTMLElement) => void
}) {
  const Icon = item.icon
  return (
    <Link
      to={item.to}
      title={item.label}
      aria-current={current ? 'page' : undefined}
      onMouseEnter={(e) => onHover(e.currentTarget)}
      onFocus={(e) => onHover(e.currentTarget)}
      className={cn(
        'relative z-10 my-px flex h-10 w-full items-center justify-center gap-3 rounded-[12px] text-[13.5px] font-medium text-muted no-underline transition-colors duration-200 hover:text-ink min-[650px]:justify-start min-[650px]:px-3',
        current && 'text-sage-ink',
      )}
    >
      <Icon aria-hidden className="size-[18px] shrink-0" strokeWidth={1.8} />
      <span className="sr-only truncate min-[650px]:not-sr-only">{item.label}</span>
      {!!item.badge && (
        <span className="absolute top-1 right-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-primary px-1.5 text-[10.5px] font-semibold text-on-primary tabular-nums min-[650px]:static min-[650px]:ml-auto">
          {item.badge}
        </span>
      )}
    </Link>
  )
}

export function Sidebar() {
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
  const location = useLocation()
  // Reviewers' whole job is reviewing, so it gets its own place; owners review from Content.
  const reviewer = role === 'reviewer'
  const contentBadge =
    (can(role, 'content.review') && !reviewer && !solo ? toReview : 0) +
    (can(role, 'content.submit') ? sentBack : 0)

  const items: NavItem[] = [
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
      label: 'Create',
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

  // A soft highlight glides to the hovered item and settles back on the current page.
  const navRef = useRef<HTMLElement>(null)
  const [pill, setPill] = useState<{ top: number; height: number } | null>(null)
  const moveTo = (el: HTMLElement | null | undefined) =>
    setPill(el ? { top: el.offsetTop, height: el.offsetHeight } : null)
  const settle = () => moveTo(navRef.current?.querySelector<HTMLElement>('a[aria-current="page"]'))
  useLayoutEffect(() => {
    settle()
    window.addEventListener('resize', settle)
    return () => window.removeEventListener('resize', settle)
    // Re-measure when the page or the visible items change.
  }, [location.pathname, items.length]) // oxlint-disable-line react-hooks/exhaustive-deps

  return (
    <aside className="fixed inset-y-0 left-0 z-20 flex w-16 flex-col overflow-y-auto border-r border-line bg-paper/80 px-2 py-4 backdrop-blur-xl backdrop-saturate-150 min-[650px]:inset-y-3 min-[650px]:left-3 min-[650px]:w-[215px] min-[650px]:rounded-[22px] min-[650px]:border min-[650px]:px-3 min-[650px]:shadow-card min-[950px]:w-[240px]">
      <div className="flex items-center gap-2.5 px-1 pb-5 min-[650px]:px-2 min-[650px]:pt-1">
        <LogoMark />
        <div className="hidden min-[650px]:block">
          <div className="font-display text-[17px] leading-tight font-semibold tracking-[-0.02em]">
            CreatorFlow
          </div>
          <small className="block text-[11px] text-muted">Content command center</small>
        </div>
      </div>

      <nav
        ref={navRef}
        aria-label="Main navigation"
        className="relative flex flex-col"
        onMouseLeave={settle}
      >
        {pill && (
          <span
            aria-hidden
            className="absolute inset-x-0 rounded-[12px] bg-sage-soft transition-[transform,height] duration-300 ease-out-soft"
            style={{ transform: `translateY(${pill.top}px)`, height: pill.height, top: 0 }}
          />
        )}
        {items.map((i) => (
          <NavButton
            key={i.label}
            item={i}
            current={isCurrent(i, location.pathname)}
            onHover={moveTo}
          />
        ))}
      </nav>

      <div className="mt-auto flex items-center gap-2.5 rounded-[14px] pt-4 min-[650px]:border min-[650px]:border-line min-[650px]:bg-subtle/70 min-[650px]:p-2.5">
        <div
          aria-hidden
          className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-sage-soft text-[12.5px] font-semibold text-sage-ink"
        >
          {initials(ws?.name ?? 'CF')}
        </div>
        <div className="hidden min-w-0 min-[650px]:block">
          <b className="block truncate text-[13px] font-semibold">{ws?.name ?? '—'}</b>
          <small className="block truncate text-[11.5px] text-muted">
            {brand ? brand.name : 'No brand yet'}
            {role ? ` · ${ROLE_LABEL[role]}` : ''}
          </small>
        </div>
      </div>
    </aside>
  )
}
