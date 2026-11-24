import * as DM from '@radix-ui/react-dropdown-menu'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useMatches, useNavigate } from 'react-router'
import { useActiveWorkspace, useAuth } from '@/app/auth'
import { useWorkspaceStore } from '@/app/workspace'
import { getHealth } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatRelative, initials } from '@/lib/format'
import { useMarkNotificationsRead, useNotifications } from '@/lib/queries'

export interface RouteHandle {
  crumb?: string
}

const menu =
  'z-50 min-w-56 rounded-md border border-line bg-paper p-1.5 shadow-card data-[side=bottom]:animate-fade'
const menuItem =
  'flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-2 text-[12px] outline-none data-highlighted:bg-violet-soft'

function Breadcrumb() {
  const matches = useMatches()
  const crumb = [...matches].reverse().find((m) => (m.handle as RouteHandle | undefined)?.crumb)
  return (
    <div className="min-w-0 truncate text-[12px] text-muted">
      CreatorFlow /{' '}
      <b className="text-ink">{(crumb?.handle as RouteHandle)?.crumb ?? 'Overview'}</b>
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
        'hidden rounded-full px-2.5 py-1.5 text-[10px] whitespace-nowrap min-[950px]:inline',
        isError ? 'bg-red-soft text-red-ink' : 'bg-green-soft text-green-ink',
      )}
      title={mock ? 'Using mock data (MSW) until the backend is wired up' : undefined}
    >
      ● {isError ? 'API offline' : mock ? 'Mock data' : 'Workspace active'}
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
        className="flex max-w-40 items-center gap-1 rounded-sm border border-line px-2.5 py-1.5 text-[11px] font-semibold hover:bg-violet-soft"
      >
        <span className="truncate">{active?.name}</span> <span aria-hidden>▾</span>
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="end" sideOffset={6} className={menu}>
          <DM.Label className="px-2.5 py-1 text-[10px] tracking-wider text-muted uppercase">
            Workspaces
          </DM.Label>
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
              <span className="text-[10px] text-muted">{w.role}</span>
              {w.id === active?.id && <span aria-label="current">✓</span>}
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
        className="relative grid size-9 place-items-center rounded-full hover:bg-violet-soft"
      >
        <span aria-hidden>🔔</span>
        {unread > 0 && (
          <span className="absolute top-1 right-1 grid size-4 place-items-center rounded-full bg-pink text-[9px] font-bold text-white">
            {unread}
          </span>
        )}
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="end" sideOffset={6} className={cn(menu, 'w-80')}>
          <DM.Label className="px-2.5 py-1 text-[10px] tracking-wider text-muted uppercase">
            Notifications
          </DM.Label>
          {!data?.items.length && (
            <p className="px-2.5 py-3 text-[11px] text-muted">You're all caught up.</p>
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
                  n.read ? 'bg-line' : 'bg-pink',
                )}
              />
              <span className="flex-1">
                <span className="block">{n.message}</span>
                <span className="text-[10px] text-muted">{formatRelative(n.created_at)}</span>
              </span>
            </DM.Item>
          ))}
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
        className="grid size-[34px] place-items-center rounded-full bg-[#f7d9e8] text-[12px] font-extrabold text-[#8e3863]"
      >
        {initials(me.user.name)}
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="end" sideOffset={6} className={menu}>
          <div className="px-2.5 py-2">
            <b className="block text-[12px]">{me.user.name}</b>
            <span className="text-[11px] text-muted">{me.user.email}</span>
          </div>
          <DM.Separator className="my-1 h-px bg-line" />
          <DM.Item className={menuItem} asChild>
            <Link to="/settings">Settings</Link>
          </DM.Item>
          <DM.Item
            className={menuItem}
            onSelect={async () => {
              await logout()
              void navigate('/login')
            }}
          >
            Sign out
          </DM.Item>
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  )
}

export function TopBar() {
  return (
    <header className="sticky top-0 z-10 flex h-[68px] items-center justify-between gap-3 border-b border-line bg-white px-[13px] min-[650px]:px-8">
      <Breadcrumb />
      <div className="flex items-center gap-2 min-[650px]:gap-[15px]">
        <ApiPill />
        <WorkspaceSwitcher />
        <NotificationsMenu />
        <UserMenu />
      </div>
    </header>
  )
}
