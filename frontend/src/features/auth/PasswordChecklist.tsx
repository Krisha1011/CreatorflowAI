import { Check, Circle } from 'lucide-react'
import { cn } from '@/lib/cn'
import { RULES } from './password'

/** Ticks each rule off as you type. */
export function PasswordChecklist({ value, id }: { value: string; id?: string }) {
  return (
    <ul
      id={id}
      aria-label="Your password needs"
      className="-mt-1.5 mb-3 grid list-none grid-cols-1 gap-x-3 gap-y-1 p-0 text-[12px] sm:grid-cols-2"
    >
      {RULES.map((r) => {
        const ok = r.ok(value)
        return (
          <li
            key={r.label}
            aria-label={`${r.label}: ${ok ? 'done' : 'not yet'}`}
            className={cn('flex items-center gap-1.5', ok ? 'text-sage-ink' : 'text-muted')}
          >
            {ok ? (
              <Check aria-hidden className="size-3.5 shrink-0" strokeWidth={3} />
            ) : (
              <Circle aria-hidden className="size-3 shrink-0" />
            )}
            {r.label}
          </li>
        )
      })}
    </ul>
  )
}
