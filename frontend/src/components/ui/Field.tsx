import {
  cloneElement,
  forwardRef,
  isValidElement,
  useId,
  type InputHTMLAttributes,
  type ReactElement,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import { cn } from '@/lib/cn'

const control =
  'w-full rounded-sm border border-field bg-white px-3 py-[11px] text-ink outline-none placeholder:text-muted/70 focus:border-[#9c88f0] focus:ring-3 focus:ring-violet/10 aria-invalid:border-red-ink disabled:bg-bg disabled:text-muted'

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...rest }, ref) {
    return <input ref={ref} className={cn(control, className)} {...rest} />
  },
)

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, ...rest }, ref) {
    return <select ref={ref} className={cn(control, 'pr-8', className)} {...rest} />
  },
)

export const Textarea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement>
>(function Textarea({ className, ...rest }, ref) {
  return (
    <textarea ref={ref} className={cn(control, 'min-h-[105px] resize-y', className)} {...rest} />
  )
})

interface ControlProps {
  id?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
}

export interface FieldProps {
  label: ReactNode
  /** A single Input / Select / Textarea; it gets id + aria wiring automatically. */
  children: ReactElement<ControlProps>
  hint?: ReactNode
  error?: string
  className?: string
}

/** Label + control + hint/error, with the label tied to the control (a11y). */
export function Field({ label, children, hint, error, className }: FieldProps) {
  const autoId = useId()
  const id = (isValidElement(children) && children.props.id) || autoId
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(' ')

  return (
    <div className={cn('my-3', className)}>
      <label htmlFor={id} className="mb-1.5 block text-[10px] font-bold text-[#55546b]">
        {label}
      </label>
      {cloneElement(children, {
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': describedBy || undefined,
      })}
      {hint && !error && (
        <p id={hintId} className="mt-1 text-[10px] text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="mt-1 text-[10px] text-red-ink">
          {error}
        </p>
      )}
    </div>
  )
}

/** Two-column form grid that collapses to one column on phones. */
export function FormGrid({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn('grid grid-cols-1 gap-x-[13px] sm:grid-cols-2', className)}>{children}</div>
  )
}
