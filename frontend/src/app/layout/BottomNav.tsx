import * as RD from '@radix-ui/react-dialog'
import { Menu, X } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import { cn } from '@/lib/cn'
import { ROLE_LABEL } from '@/lib/permissions'
import { useActiveBrand } from '@/lib/queries'
import { isCurrent, useNavItems, type NavItem } from './navItems'

/** The places a phone user goes most, in this order; the rest live under "More". */
const FIRST = ['/', '/approvals', '/studio', '/content', '/calendar']

function Tab({ item, current }: { item: NavItem; current: boolean }) {
  const Icon = item.icon
  return (
    <Link
      to={item.to}
      aria-current={current ? 'page' : undefined}
      className={cn(
        'relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-[14px] text-[11px] font-medium text-muted no-underline transition-colors',
        current ? 'bg-sage-soft text-sage-ink' : 'hover:text-ink',
      )}
    >
      <Icon aria-hidden className="size-5" strokeWidth={1.8} />
      <span className="max-w-full truncate px-1">{item.label}</span>
      {!!item.badge && (
        <span className="absolute top-1 right-[calc(50%-20px)] grid h-[18px] min-w-[18px] place-items-center rounded-full bg-primary px-1 text-[10.5px] font-semibold text-on-primary tabular-nums">
          {item.badge}
          <span className="sr-only"> waiting</span>
        </span>
      )}
    </Link>
  )
}

/**
 * Phones (under 650px): a tab bar with labels along the bottom, where thumbs reach, instead
 * of an unlabelled icon rail that takes a fifth of the screen. "More" opens every place.
 */
export function BottomNav() {
  const items = useNavItems()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const ws = useActiveWorkspace()
  const { brand } = useActiveBrand()

  const first = FIRST.map((to) => items.find((i) => i.to === to))
    .filter((i): i is NavItem => !!i)
    .slice(0, 4)
  const rest = items.filter((i) => !first.includes(i))
  const moreCurrent = rest.some((i) => isCurrent(i, pathname))

  return (
    <>
      <nav
        aria-label="Main navigation"
        className="fixed inset-x-0 bottom-0 z-30 flex gap-1 border-t border-line bg-paper/90 px-2 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] backdrop-blur-xl"
      >
        {first.map((i) => (
          <Tab key={i.to} item={i} current={isCurrent(i, pathname)} />
        ))}
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={open}
          className={cn(
            'flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-[14px] text-[11px] font-medium text-muted transition-colors hover:text-ink',
            moreCurrent && 'bg-sage-soft text-sage-ink',
          )}
        >
          <Menu aria-hidden className="size-5" strokeWidth={1.8} />
          More
        </button>
      </nav>

      <RD.Root open={open} onOpenChange={setOpen}>
        <RD.Portal>
          <RD.Overlay className="fixed inset-0 z-40 bg-ink/30 backdrop-blur-[2px]" />
          <RD.Content className="fixed inset-x-0 bottom-0 z-50 rounded-t-[22px] border-t border-line bg-paper px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-pop outline-none">
            <div className="mb-3 flex items-center justify-between">
              <div className="min-w-0">
                <RD.Title className="m-0 truncate text-[16px] font-semibold">
                  {brand?.name ?? ws?.name ?? 'Menu'}
                </RD.Title>
                <RD.Description className="m-0 truncate text-[12px] text-muted">
                  {ws?.name} workspace{ws?.role ? ` · ${ROLE_LABEL[ws.role]}` : ''}
                </RD.Description>
              </div>
              <RD.Close
                aria-label="Close menu"
                className="grid size-11 place-items-center rounded-[12px] text-muted hover:bg-ink/[0.06] hover:text-ink"
              >
                <X aria-hidden className="size-5" />
              </RD.Close>
            </div>
            <ul className="m-0 grid list-none grid-cols-3 gap-2 p-0">
              {rest.map((i) => {
                const Icon = i.icon
                const current = isCurrent(i, pathname)
                return (
                  <li key={i.to}>
                    <Link
                      to={i.to}
                      onClick={() => setOpen(false)}
                      aria-current={current ? 'page' : undefined}
                      className={cn(
                        'flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-[14px] border border-line text-[12.5px] font-medium text-ink-soft no-underline',
                        current ? 'border-sage/40 bg-sage-soft text-sage-ink' : 'bg-subtle/50',
                      )}
                    >
                      <Icon aria-hidden className="size-5" strokeWidth={1.8} />
                      {i.label}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </RD.Content>
        </RD.Portal>
      </RD.Root>
    </>
  )
}
