import { X } from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import { cn } from '@/lib/cn'

/** Words as chips: type one and press Enter (or a comma). No comma-separated text. */
export function TagInput({
  id,
  value,
  onChange,
  placeholder = 'Type and press Enter',
  disabled,
  ...aria
}: {
  id?: string
  value: string[]
  onChange: (v: string[]) => void
  placeholder?: string
  disabled?: boolean
  'aria-invalid'?: boolean
  'aria-describedby'?: string
}) {
  const [draft, setDraft] = useState('')

  function add(text: string) {
    const next = [...value]
    for (const part of text.split(',')) {
      const t = part.trim()
      if (t && !next.some((v) => v.toLowerCase() === t.toLowerCase())) next.push(t.slice(0, 80))
    }
    if (next.length !== value.length) onChange(next.slice(0, 30))
    setDraft('')
  }

  function onKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      add(draft)
    } else if (e.key === 'Backspace' && !draft && value.length) {
      onChange(value.slice(0, -1))
    }
  }

  return (
    <div
      className={cn(
        'flex min-h-10 flex-wrap items-center gap-1.5 rounded-[10px] border border-line bg-paper px-2 py-1.5',
        'focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20',
        disabled && 'opacity-70',
      )}
    >
      {value.map((v) => (
        <span
          key={v}
          className="inline-flex items-center gap-1 rounded-full bg-subtle py-0.5 pr-1 pl-2.5 text-[12.5px] text-ink"
        >
          {v}
          {!disabled && (
            <button
              type="button"
              aria-label={`Remove ${v}`}
              onClick={() => onChange(value.filter((x) => x !== v))}
              className="grid size-4 place-items-center rounded-full bg-transparent p-0 text-muted hover:bg-ink/10 hover:text-ink"
            >
              <X aria-hidden className="size-3" />
            </button>
          )}
        </span>
      ))}
      <input
        id={id}
        value={draft}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKey}
        onBlur={() => draft.trim() && add(draft)}
        onPaste={(e) => {
          const text = e.clipboardData.getData('text')
          if (text.includes(',')) {
            e.preventDefault()
            add(text)
          }
        }}
        placeholder={value.length ? '' : placeholder}
        className="min-w-[8rem] flex-1 border-0 bg-transparent px-1 py-0.5 text-[13.5px] outline-none"
        {...aria}
      />
    </div>
  )
}

/** One choice out of a few, as tappable chips (a radio group underneath). */
export function ChoiceChips<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  label: string
  options: { value: T; label: string }[]
  value: T
  onChange: (v: T) => void
  disabled?: boolean
}) {
  return (
    <fieldset className="my-3 min-w-0 border-0 p-0" disabled={disabled}>
      <legend className="mb-1.5 block p-0 text-[13px] font-medium text-ink-soft">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              'cursor-pointer rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors',
              'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary/30',
              value === o.value
                ? 'border-primary bg-primary-soft text-primary-ink'
                : 'border-line bg-paper text-ink-soft hover:border-primary/40',
            )}
          >
            <input
              type="radio"
              name={label}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              className="sr-only"
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
