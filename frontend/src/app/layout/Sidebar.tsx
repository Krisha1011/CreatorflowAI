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
import { createPortal } from 'react-dom'
import { Link, useLocation } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import { LogoMark } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useSolo } from '@/lib/flow'
import { ROLE_LABEL, can, canSee, type Area } from '@/lib/permissions'
import { initials } from '@/lib/format'
import { useActiveBrand, useCampaigns, useContentList } from '@/lib/queries'
import { useNarrow, useSidebarClosed } from '@/lib/sidebar'

interface NavItem {
  area: Area
  to: string
  label: string
  icon: LucideIcon
  /** Other pages that belong to this item (Create: Studio and Campaigns). */
  also?: string[]
  badge?: number
}

/** A label shown next to an icon while the sidebar shows icons only. */
interface Tip {
  text: string
  x: number
  y: number
}

/** The item is the current page when the path is its own, or one of its sub-pages. */
function isCurrent(item: NavItem, path: string): boolean {
  const roots = [item.to.split('?')[0]!, ...(item.also ?? [])]
  return roots.some((r) => (r === '/' ? path === '/' : path === r || path.startsWith(`${r}/`)))
}

function tipFor(el: HTMLElement, text: string): Tip {
  const r = el.getBoundingClientRect()
  return { text, x: r.right + 10, y: r.top + r.height / 2 }
}

function NavButton({
  item,
  current,
  iconsOnly,
  onHover,
  onTip,
}: {
  item: NavItem
  current: boolean
  iconsOnly: boolean
  onHover: (el: HTMLElement) => void
  onTip: (tip: Tip | null) => void
}) {
  const Icon = item.icon
  const label = item.badge ? `${item.label} (${item.badge})` : item.label
  const enter = (el: HTMLElement) => {
    onHover(el)
    onTip(iconsOnly ? tipFor(el, label) : null)
  }
  return (
    <Link
      to={item.to}
      aria-label={label}
      title={iconsOnly ? undefined : label}
      aria-current={current ? 'page' : undefined}
      onMouseEnter={(e) => enter(e.currentTarget)}
      onFocus={(e) => enter(e.currentTarget)}
      onMouseLeave={() => onTip(null)}
      onBlur={() => onTip(null)}
      className={cn(
        'relative z-10 my-px flex h-10 w-full items-center gap-3 rounded-[12px] text-[13.5px] font-medium text-muted no-underline transition-colors duration-200 hover:text-ink',
        iconsOnly ? 'justify-center' : 'justify-start px-3',
        current && 'text-sage-ink',
      )}
    >
      <Icon aria-hidden className="size-[18px] shrink-0" strokeWidth={1.8} />
      {/* The count is read out with the name, so it's there in icon mode too. */}
      <span className={cn('truncate', iconsOnly && 'sr-only')}>
        {item.label}
        {!!item.badge && <span className="sr-only"> ({item.badge})</span>}
      </span>
      {!!item.badge && (
        <span
          aria-hidden
          className={cn(
            'grid h-[18px] min-w-[18px] place-items-center rounded-full bg-primary px-1.5 text-[10.5px] font-semibold text-on-primary tabular-nums',
            iconsOnly ? 'absolute top-0.5 right-0.5' : 'ml-auto',
          )}
        >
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
  const [closed, setClosed] = useSidebarClosed()
  const narrow = useNarrow()
  // Small screens always show icons; bigger ones only when closed.
  const iconsOnly = closed || narrow
  // A tooltip belongs to the page and layout it was opened on: moving on drops it.
  const location = useLocation()
  const tipPlace = `${location.pathname}|${iconsOnly}`
  const [shown, setShown] = useState<{ tip: Tip; place: string } | null>(null)
  const tip = shown?.place === tipPlace ? shown.tip : null
  const setTip = (t: Tip | null) => setShown(t && { tip: t, place: tipPlace })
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
    // Re-measure when the page, the visible items or the layout change.
  }, [location.pathname, items.length, iconsOnly]) // oxlint-disable-line react-hooks/exhaustive-deps

  const toggle = () => {
    setTip(null)
    setClosed(!closed)
  }
  const toggleLabel = closed ? 'Open sidebar' : 'Close sidebar'
  const workspace = `${ws?.name ?? '—'} · ${brand ? brand.name : 'No brand yet'}`

  return (
    <aside
      onScroll={() => setTip(null)}
      className={cn(
        'fixed inset-y-0 left-0 z-20 flex w-16 flex-col overflow-x-hidden overflow-y-auto border-r border-line bg-paper/80 px-2 py-4 backdrop-blur-xl backdrop-saturate-150 transition-[width] duration-300 ease-out-soft min-[650px]:inset-y-3 min-[650px]:left-3 min-[650px]:rounded-[22px] min-[650px]:border min-[650px]:shadow-card',
        closed
          ? 'min-[650px]:w-[72px] min-[650px]:px-2.5'
          : 'min-[650px]:w-[200px] min-[650px]:px-2.5 min-[950px]:w-[216px]',
      )}
    >
      <div
        className={cn('flex items-center gap-2.5 pb-5', iconsOnly ? 'flex-col px-0' : 'px-2 pt-1')}
      >
        {/* The logo opens and closes the sidebar (small screens always show icons). */}
        {narrow ? (
          <LogoMark />
        ) : (
          <button
            type="button"
            onClick={toggle}
            aria-label={toggleLabel}
            aria-expanded={!closed}
            title={toggleLabel}
            onMouseEnter={(e) => closed && setTip(tipFor(e.currentTarget, toggleLabel))}
            onMouseLeave={() => setTip(null)}
            onFocus={(e) => closed && setTip(tipFor(e.currentTarget, toggleLabel))}
            onBlur={() => setTip(null)}
            className="shrink-0 cursor-pointer rounded-[11px] border-0 bg-transparent p-0 transition-transform hover:scale-105 active:scale-95"
          >
            <LogoMark />
          </button>
        )}
        {!iconsOnly && (
          <div className="min-w-0 flex-1">
            <div className="font-display text-[17px] leading-tight font-semibold tracking-[-0.02em]">
              CreatorFlow
            </div>
            <small className="block truncate text-[11px] text-muted">Content command center</small>
          </div>
        )}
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
            iconsOnly={iconsOnly}
            onHover={moveTo}
            onTip={setTip}
          />
        ))}
      </nav>

      <div
        className={cn(
          'mt-auto flex items-center gap-2.5 rounded-[14px] pt-4',
          iconsOnly ? 'justify-center' : 'border border-line bg-subtle/70 p-2.5',
        )}
        onMouseEnter={(e) => iconsOnly && setTip(tipFor(e.currentTarget, workspace))}
        onMouseLeave={() => setTip(null)}
      >
        <div
          aria-hidden
          className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-sage-soft text-[12.5px] font-semibold text-sage-ink"
        >
          {initials(ws?.name ?? 'CF')}
        </div>
        <div className={cn('min-w-0', iconsOnly && 'sr-only')}>
          <b className="block truncate text-[13px] font-semibold">{ws?.name ?? '—'}</b>
          <small className="block truncate text-[11.5px] text-muted">
            {brand ? brand.name : 'No brand yet'}
            {role ? ` · ${ROLE_LABEL[role]}` : ''}
          </small>
        </div>
      </div>

      {tip &&
        createPortal(
          <span
            role="tooltip"
            className="pointer-events-none fixed z-50 -translate-y-1/2 rounded-[10px] bg-ink px-2.5 py-1.5 text-[12.5px] font-medium whitespace-nowrap text-paper shadow-pop"
            style={{ left: tip.x, top: tip.y }}
          >
            {tip.text}
          </span>,
          document.body,
        )}
    </aside>
  )
}
