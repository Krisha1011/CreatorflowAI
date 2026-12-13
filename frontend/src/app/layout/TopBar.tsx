import * as DM from '@radix-ui/react-dropdown-menu'
import { Bell, Check, ChevronDown, LogOut, Monitor, Moon, Settings, Sun } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useMatches, useNavigate } from 'react-router'
import { useActiveWorkspace, useAuth } from '@/app/auth'
import { useWorkspaceStore } from '@/app/workspace'
import { getHealth } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatRelative, initials } from '@/lib/format'
import { useTheme, type ThemeChoice } from '@/lib/theme'
import { useMarkNotificationsRead, useNotifications } from '@/lib/queries'

export interface RouteHandle {
  crumb?: string
}

const menu = 'cf-menu z-50 min-w-60 rounded-[16px] border border-line bg-paper p-1.5 shadow-pop'
const menuItem =
  'flex cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[13.5px] text-ink no-underline outline-none transition-colors data-highlighted:bg-ink/[0.06] [&_svg]:size-4 [&_svg]:text-muted'
const menuLabel =
  'px-2.5 pt-1.5 pb-1 text-[11px] font-semibold tracking-[0.08em] text-muted uppercase'

function Breadcrumb() {
  const matches = useMatches()
  const crumb = [...matches].reverse().find((m) => (m.handle as RouteHandle | undefined)?.crumb)
  return (
    <div className="min-w-0 truncate text-[13.5px] text-muted">
      <span className="hidden sm:inline">CreatorFlow / </span>
      <b className="font-semibold text-ink">
        {(crumb?.handle as RouteHandle)?.crumb ?? 'Overview'}
      </b>
    </div>
  )
}

function ApiPill() {
  const { data, isError } = useQuery({
    queryKey: ['health'],
    queryFn: getHealth,
    staleTime: 60_000,
  })
  const mock = data?.env === 'mock'
  return (
    <span
      className={cn(
        'hidden items-center gap-2 rounded-full px-3 py-1.5 text-[12px] font-medium whitespace-nowrap min-[950px]:inline-flex',
        isError ? 'bg-red-soft text-red-ink' : 'bg-sage-soft text-sage-ink',
      )}
      title={mock ? 'Using mock data (MSW) until the backend is wired up' : undefined}
    >
      <span aria-hidden className="relative grid size-2 place-items-center">
        <span className="absolute inset-0 animate-ping-soft rounded-full bg-current" />
        <span className="size-2 rounded-full bg-current" />
      </span>
      {isError ? 'API offline' : mock ? 'Mock data' : 'Workspace active'}
    </span>
  )
}

function WorkspaceSwitcher() {
  const { me } = useAuth()
  const active = useActiveWorkspace()
  const setWorkspace = useWorkspaceStore((s) => s.setWorkspace)
  const qc = useQueryClient()
  const navigate = useNavigate()
  if (!me || me.workspaces.length < 2) return null
  return (
    <DM.Root>
      <DM.Trigger
        aria-label="Switch workspace"
        className="flex h-9 max-w-44 items-center gap-1.5 rounded-[11px] border border-line bg-paper/70 px-3 text-[13px] font-medium transition-colors hover:border-field hover:bg-paper"
      >
        <span className="truncate">{active?.name}</span>
        <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted" />
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="end" sideOffset={6} className={menu}>
          <DM.Label className={menuLabel}>Workspaces</DM.Label>
          {me.workspaces.map((w) => (
            <DM.Item
              key={w.id}
              className={menuItem}
              onSelect={() => {
                if (w.id === active?.id) return
                setWorkspace(w.id)
                qc.removeQueries({ queryKey: ['ws'] })
                void navigate('/')
              }}
            >
              <span className="flex-1">{w.name}</span>
              <span className="text-[12px] text-muted capitalize">{w.role}</span>
              {w.id === active?.id && <Check aria-label="current" className="!text-sage-ink" />}
            </DM.Item>
          ))}
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  )
}

function NotificationsMenu() {
  const { data } = useNotifications()
  const markRead = useMarkNotificationsRead()
  const navigate = useNavigate()
  const unread = data?.unread ?? 0
  return (
    <DM.Root onOpenChange={(open) => !open && unread && markRead.mutate()}>
      <DM.Trigger
        aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
        className="relative grid size-9 place-items-center rounded-[11px] text-muted transition-[color,background-color,transform] duration-200 hover:-translate-y-px hover:bg-paper hover:text-ink"
      >
        <Bell aria-hidden className="size-[18px]" strokeWidth={1.8} />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-primary px-1 text-[10.5px] font-semibold text-on-primary tabular-nums ring-2 ring-paper">
            {unread}
          </span>
        )}
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="end" sideOffset={6} className={cn(menu, 'w-80')}>
          <DM.Label className={menuLabel}>Notifications</DM.Label>
          {!data?.items.length && (
            <p className="px-2.5 py-4 text-[13px] text-muted">You're all caught up.</p>
          )}
          {data?.items.map((n) => (
            <DM.Item
              key={n.id}
              className={cn(menuItem, 'items-start')}
              onSelect={() => n.link && navigate(n.link)}
            >
              <span
                aria-hidden
                className={cn(
                  'mt-1.5 size-2 shrink-0 rounded-full',
                  n.read ? 'bg-field' : 'bg-primary',
                )}
              />
              <span className="flex-1">
                <span className="block">{n.message}</span>
                <span className="text-[11.5px] text-muted">{formatRelative(n.created_at)}</span>
              </span>
            </DM.Item>
          ))}
          <DM.Separator className="my-1 h-px bg-line" />
          <DM.Item className={cn(menuItem, 'text-[12.5px] text-muted')} asChild>
            <Link to="/settings">Get these on your phone</Link>
          </DM.Item>
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  )
}

function UserMenu() {
  const { me, logout } = useAuth()
  const navigate = useNavigate()
  if (!me) return null
  return (
    <DM.Root>
      <DM.Trigger
        aria-label="Account menu"
        className="grid size-9 place-items-center rounded-full bg-linear-135 from-primary to-sage text-[12.5px] font-semibold text-on-primary ring-2 ring-paper transition-transform duration-200 hover:scale-105"
      >
        {initials(me.user.name)}
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="end" sideOffset={6} className={menu}>
          <div className="px-2.5 py-2">
            <b className="block text-[14px] font-semibold">{me.user.name}</b>
            <span className="text-[12.5px] text-muted">{me.user.email}</span>
          </div>
          <DM.Separator className="my-1 h-px bg-line" />
          <DM.Label className={menuLabel}>Theme</DM.Label>
          <ThemeItems />
          <DM.Separator className="my-1 h-px bg-line" />
          <DM.Item className={menuItem} asChild>
            <Link to="/settings">
              <Settings aria-hidden />
              Settings
            </Link>
          </DM.Item>
          <DM.Item
            className={menuItem}
            onSelect={async () => {
              await logout()
              void navigate('/login')
            }}
          >
            <LogOut aria-hidden />
            Sign out
          </DM.Item>
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  )
}

const THEMES: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
]

/** Theme choices inside the account menu (the only switch on small screens). */
function ThemeItems() {
  const [theme, setTheme] = useTheme()
  return (
    <DM.RadioGroup value={theme} onValueChange={(v) => setTheme(v as ThemeChoice)}>
      {THEMES.map(({ value, label, icon: Icon }) => (
        <DM.RadioItem key={value} value={value} className={menuItem}>
          <Icon aria-hidden />
          <span className="flex-1">{label}</span>
          <DM.ItemIndicator>
            <Check aria-hidden className="!text-sage-ink" />
          </DM.ItemIndicator>
        </DM.RadioItem>
      ))}
    </DM.RadioGroup>
  )
}

/** Light / dark / follow the system, as a small segmented switch. */
function ThemeSwitch() {
  const [theme, setTheme] = useTheme()
  const index = THEMES.findIndex((t) => t.value === theme)
  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className="relative hidden h-9 grid-cols-3 rounded-[11px] border border-line bg-paper/60 p-[3px] min-[650px]:grid"
    >
      <span
        aria-hidden
        className="absolute top-[3px] bottom-[3px] left-[3px] w-[30px] rounded-[8px] bg-paper shadow-card transition-transform duration-300 ease-out-soft"
        style={{ transform: `translateX(${index * 30}px)` }}
      />
      {THEMES.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={theme === value}
          aria-label={`${label} theme`}
          title={`${label} theme`}
          onClick={() => setTheme(value)}
          className={cn(
            'relative grid w-[30px] place-items-center text-muted transition-colors hover:text-ink',
            theme === value && 'text-ink',
          )}
        >
          <Icon aria-hidden className="size-[15px]" strokeWidth={1.9} />
        </button>
      ))}
    </div>
  )
}

/** True while the page scrolls down (past the top), false as soon as it scrolls back up. */
function useHiddenOnScroll() {
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    let last = window.scrollY
    const onScroll = () => {
      const y = window.scrollY
      // Small wobbles (a trackpad settling) change nothing.
      if (Math.abs(y - last) < 8) return
      setHidden(y > last && y > 80)
      last = y
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  return [hidden, setHidden] as const
}

export function TopBar() {
  // Out of the way while you scroll down; back when you scroll up.
  const [hidden, setHidden] = useHiddenOnScroll()
  return (
    <header
      // Tabbing into it brings it back.
      onFocus={() => setHidden(false)}
      className={cn(
        'sticky top-0 z-10 flex h-16 items-center justify-between gap-3 border-b border-line bg-paper/70 px-4 backdrop-blur-xl backdrop-saturate-150 transition-transform duration-300 ease-out-soft min-[650px]:top-3 min-[650px]:mx-6 min-[650px]:mt-3 min-[650px]:rounded-[18px] min-[650px]:border min-[650px]:px-5 min-[650px]:shadow-card min-[950px]:mx-8',
        hidden && '-translate-y-[calc(100%+1rem)]',
      )}
    >
      <Breadcrumb />
      <div className="flex items-center gap-2 min-[650px]:gap-2.5">
        <ApiPill />
        <ThemeSwitch />
        <WorkspaceSwitcher />
        <NotificationsMenu />
        <UserMenu />
      </div>
    </header>
  )
}
