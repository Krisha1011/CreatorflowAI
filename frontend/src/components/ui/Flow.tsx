import * as DM from '@radix-ui/react-dropdown-menu'
import { Check, Minus, MoreHorizontal } from 'lucide-react'
import { Fragment, type ReactNode } from 'react'
import { NavLink } from 'react-router'
import { cn } from '@/lib/cn'

/** Draft → Review → Approved → Scheduled → Posted, with the current step lit. */
export function ProgressStrip<S extends string>({
  steps,
  current,
  labels,
  problem = false,
  label = 'Progress',
  skipped = [],
}: {
  steps: readonly S[]
  current: S
  labels: Record<S, string>
  /** The current step went wrong (e.g. publishing failed). */
  problem?: boolean
  label?: string
  /** Steps passed without doing them: shown with a dash, not a tick that reads as "done". */
  skipped?: readonly S[]
}) {
  const at = steps.indexOf(current)
  return (
    <ol aria-label={label} className="m-0 mb-3 flex list-none items-center gap-1 p-0">
      {steps.map((s, i) => {
        const passed = i < at
        const skip = passed && skipped.includes(s)
        const done = passed && !skip
        const now = i === at
        return (
          <li
            key={s}
            aria-current={now ? 'step' : undefined}
            className="flex min-w-0 flex-1 items-center gap-1"
          >
            <span
              className={cn(
                'flex min-w-0 flex-1 items-center justify-center gap-1 rounded-full px-2 py-1 text-[11.5px] font-semibold whitespace-nowrap',
                done && 'bg-sage-soft text-sage-ink',
                now && !problem && 'bg-primary text-on-primary',
                now && problem && 'bg-red-soft text-red-ink',
                skip && 'bg-subtle text-muted',
                !passed && !now && 'bg-subtle text-muted',
              )}
            >
              {done && <Check aria-hidden className="size-3 shrink-0" strokeWidth={2.6} />}
              {skip && <Minus aria-hidden className="size-3 shrink-0" strokeWidth={2.6} />}
              <span className="truncate">{labels[s]}</span>
              {skip && <span className="sr-only"> (skipped)</span>}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/** Tabs that are pages: Create (Post · Campaign), Insights (Results · Activity). */
export function PageTabs({
  label,
  tabs,
}: {
  label: string
  tabs: { to: string; label: string; end?: boolean }[]
}) {
  if (tabs.length < 2) return null
  return (
    <nav
      aria-label={label}
      className="mb-5 inline-flex flex-wrap gap-1 rounded-[14px] border border-line bg-ink/[0.04] p-1"
    >
      {tabs.map((t) => (
        <NavLink
          key={t.to}
          to={t.to}
          end={t.end}
          className={({ isActive }) =>
            cn(
              'rounded-[10px] px-3.5 py-1.5 text-[13.5px] font-medium no-underline transition-[background-color,color,box-shadow] duration-200',
              isActive ? 'bg-paper text-ink shadow-card' : 'text-muted hover:text-ink',
            )
          }
        >
          {t.label}
        </NavLink>
      ))}
    </nav>
  )
}

const menu = 'cf-menu z-50 min-w-52 rounded-[16px] border border-line bg-paper p-1.5 shadow-pop'
const menuItem =
  'flex cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-[13.5px] text-ink outline-none transition-colors data-highlighted:bg-ink/[0.06] data-disabled:cursor-default data-disabled:opacity-50 [&_svg]:size-4 [&_svg]:text-muted'

export interface MoreAction {
  label: string
  icon?: ReactNode
  onSelect: () => void
  disabled?: boolean
  /** Shown in red, after a divider: deleting and the like. */
  destructive?: boolean
}

/** The "⋯" menu: everything that isn't the next step. */
export function MoreMenu({
  actions,
  label = 'More actions',
}: {
  actions: MoreAction[]
  label?: string
}) {
  if (!actions.length) return null
  return (
    <DM.Root modal={false}>
      <DM.Trigger
        aria-label={label}
        className="grid size-9 shrink-0 place-items-center rounded-[11px] border border-line bg-paper text-muted transition-colors hover:text-ink pointer-coarse:size-11"
      >
        <MoreHorizontal aria-hidden className="size-4" />
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="start" side="top" sideOffset={6} className={menu}>
          {actions.map((a, i) => (
            <Fragment key={a.label}>
              {a.destructive && i > 0 && <DM.Separator className="my-1 h-px bg-line" />}
              <DM.Item
                className={cn(menuItem, a.destructive && 'text-red-ink [&_svg]:text-red-ink')}
                disabled={a.disabled}
                onSelect={a.onSelect}
              >
                {a.icon}
                {a.label}
              </DM.Item>
            </Fragment>
          ))}
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  )
}

/**
 * The next step of a long form, kept in view at the bottom of the screen while you scroll
 * (above the tab bar on phones), so nobody has to hunt for the button at the end.
 */
export function StickyActions({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        'sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-[5] mt-3 flex flex-wrap items-center justify-end gap-2 rounded-[16px] border border-line bg-paper/90 px-3 py-2.5 shadow-card backdrop-blur-xl min-[650px]:bottom-3',
        className,
      )}
    >
      {children}
    </div>
  )
}
