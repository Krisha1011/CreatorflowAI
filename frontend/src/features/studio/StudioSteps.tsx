import { Bot, Check, PenLine, Send, type LucideIcon } from 'lucide-react'
import { Fragment } from 'react'
import { cn } from '@/lib/cn'

const STEPS: { title: string; text: string; icon: LucideIcon }[] = [
  { title: 'Write a brief', text: 'Say what the post is about', icon: PenLine },
  {
    title: 'AI agents create it',
    text: 'Draft, image and brand checks',
    icon: Bot,
  },
  { title: 'Check and send', text: 'Edit, preview, send for review', icon: Send },
]

/** How the studio works, with the step you're on lit up. `current` is 0, 1 or 2. */
export function StudioSteps({ current }: { current: number }) {
  return (
    <ol
      aria-label="How it works"
      className="mb-5 grid list-none grid-cols-1 gap-2 p-0 sm:grid-cols-[1fr_auto_1fr_auto_1fr] sm:items-center"
    >
      {STEPS.map((s, i) => {
        const Icon = s.icon
        const done = i < current
        const active = i === current
        return (
          <Fragment key={s.title}>
            {i > 0 && (
              <li aria-hidden className="hidden h-0.5 w-8 rounded-full bg-line sm:block">
                <span
                  className={cn(
                    'block h-full rounded-full bg-sage transition-[width] duration-700 ease-out-soft',
                    done || active ? 'w-full' : 'w-0',
                  )}
                />
              </li>
            )}
            <li
              aria-current={active ? 'step' : undefined}
              className={cn(
                'flex items-center gap-3 rounded-[16px] border p-3 transition-[background-color,border-color,box-shadow] duration-300',
                active ? 'border-primary/30 bg-paper shadow-card' : 'border-line bg-paper/50',
              )}
            >
              <span
                aria-hidden
                className={cn(
                  'relative grid size-10 shrink-0 place-items-center rounded-[12px] transition-colors duration-300',
                  done
                    ? 'bg-sage text-on-primary'
                    : active
                      ? 'bg-linear-135 from-primary-hi to-primary text-on-primary shadow-btn'
                      : 'bg-ink/[0.06] text-muted',
                )}
              >
                {done ? (
                  <Check className="size-5" strokeWidth={2.6} />
                ) : (
                  <Icon className="size-5" strokeWidth={1.8} />
                )}
                {active && (
                  <span className="absolute inset-0 animate-ping-soft rounded-[12px] border-2 border-primary/40" />
                )}
              </span>
              <span className="min-w-0">
                <span className="block text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">
                  Step {i + 1}
                </span>
                <b className="block text-[13.5px] font-semibold">{s.title}</b>
                <span className="block truncate text-[12px] text-muted">{s.text}</span>
              </span>
            </li>
          </Fragment>
        )
      })}
    </ol>
  )
}
