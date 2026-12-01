import { NavLink } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import { cn } from '@/lib/cn'
import { ROLE_LABEL, can, canSee, type Area } from '@/lib/permissions'
import { initials } from '@/lib/format'
import { useActiveBrand, useCampaigns, useContentList } from '@/lib/queries'

interface NavItem {
  area: Area
  to: string
  label: string
  icon: string
  end?: boolean
  badge?: number
}

function NavButton({ item }: { item: NavItem }) {
  return (
    <NavLink
      to={item.to}
      end={item.end}
      title={item.label}
      className={({ isActive }) =>
        cn(
          'relative my-0.5 flex w-full items-center justify-center gap-3 rounded-[10px] px-0 py-3 text-left text-[12px] text-nav-text no-underline hover:bg-nav-hover hover:text-white min-[650px]:justify-start min-[650px]:px-3 min-[650px]:py-[11px]',
          isActive && 'bg-nav-hover text-white shadow-[inset_3px_0_#b394ff]',
        )
      }
    >
      <span aria-hidden className="w-[18px] text-center text-[18px] min-[650px]:text-base">
        {item.icon}
      </span>
      <span className="sr-only min-[650px]:not-sr-only">{item.label}</span>
      {!!item.badge && (
        <span className="absolute top-1.5 right-1.5 grid min-w-4 place-items-center rounded-full bg-pink px-1 text-[9px] font-bold text-white min-[650px]:static min-[650px]:ml-auto">
          {item.badge}
        </span>
      )}
    </NavLink>
  )
}

function NavCap({ children }: { children: string }) {
  return (
    <div className="hidden px-3 pt-3 pb-[7px] text-[10px] tracking-[1.6px] text-nav-cap uppercase min-[650px]:block">
      {children}
    </div>
  )
}

export function Sidebar() {
  const { brand } = useActiveBrand()
  const ws = useActiveWorkspace()
  const review = useContentList({ status: ['in_review'] })
  const drafts = useContentList({ status: ['draft'] })
  const sentBack = drafts.data?.filter((d) => !!d.review_comment).length
  const campaigns = useCampaigns()
  // A campaign counts once; its posts aren't reviewed one by one.
  const toReview =
    (review.data?.filter((i) => !i.campaign_id).length ?? 0) +
    (campaigns.data?.filter((c) => c.review_state === 'in_review').length ?? 0)
  const role = ws?.role
  const visible = (items: NavItem[]) => items.filter((i) => canSee(role, i.area))

  const create: NavItem[] = visible([
    { area: 'overview', to: '/', label: 'Overview', icon: '▦', end: true },
    {
      area: 'brand',
      to: brand ? `/brands/${brand.id}` : '/brands',
      label: 'Brand Studio',
      icon: '◈',
    },
    { area: 'studio', to: '/studio', label: 'AI Content Studio', icon: '✧' },
    { area: 'library', to: '/content', label: 'Content Library', icon: '▥' },
    {
      area: 'changes',
      to: '/changes',
      label: 'Changes requested',
      icon: '↩',
      badge: sentBack,
    },
    { area: 'calendar', to: '/calendar', label: 'Content Calendar', icon: '▤' },
    { area: 'campaigns', to: '/campaigns', label: 'Campaign Manager', icon: '◉' },
    {
      area: 'approvals',
      to: '/approvals',
      label: 'Approvals',
      icon: '✓',
      badge: can(role, 'content.review') ? toReview : undefined,
    },
    { area: 'analytics', to: '/analytics', label: 'AI Analytics', icon: '⌁' },
  ])
  const intelligence: NavItem[] = visible([
    { area: 'agents', to: '/agents', label: 'AI Agents', icon: '✳' },
    { area: 'settings', to: '/settings', label: 'Settings', icon: '⚙' },
  ])

  return (
    <aside className="fixed inset-y-0 left-0 z-20 flex w-[66px] flex-col overflow-y-auto bg-nav px-[7px] py-[17px] text-[#e9e5f7] min-[650px]:w-[215px] min-[650px]:px-[15px] min-[650px]:py-[22px] min-[950px]:w-[248px]">
      <div className="flex items-center gap-2.5 px-[7px] pb-[22px] text-[17px] font-extrabold tracking-[-0.5px] text-white min-[650px]:px-2.5 min-[650px]:pt-0.5 min-[650px]:pb-[27px]">
        <div
          aria-hidden
          className="grid size-[37px] shrink-0 place-items-center rounded-md bg-linear-135 from-[#9c7bff] to-[#f17da8] text-xl"
        >
          ✳
        </div>
        <div className="hidden min-[650px]:block">
          CreatorFlow AI
          <small className="block text-[9px] font-semibold tracking-[1.6px] text-[#aaa3c6]">
            CONTENT COMMAND CENTER
          </small>
        </div>
      </div>

      <nav aria-label="Main navigation" className="flex flex-col">
        <NavCap>Create &amp; manage</NavCap>
        {create.map((i) => (
          <NavButton key={i.label} item={i} />
        ))}
        <NavCap>Intelligence</NavCap>
        {intelligence.map((i) => (
          <NavButton key={i.label} item={i} />
        ))}
      </nav>

      <div className="mt-auto flex items-center gap-2.5 border-t border-[#39334f] px-0 pt-4 min-[650px]:px-2">
        <div
          aria-hidden
          className="grid size-[34px] shrink-0 place-items-center rounded-full bg-[#f7d9e8] text-[12px] font-extrabold text-[#8e3863]"
        >
          {initials(ws?.name ?? 'CF')}
        </div>
        <div className="hidden min-w-0 min-[650px]:block">
          <b className="block truncate text-[11px] text-white">{ws?.name ?? '—'}</b>
          <small className="block truncate text-[10px] text-[#a9a2c0]">
            {brand ? `Brand: ${brand.name}` : 'No brand yet'}
            {role ? ` · ${ROLE_LABEL[role]}` : ''}
          </small>
        </div>
      </div>
    </aside>
  )
}
