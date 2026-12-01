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
  'w-full rounded-[12px] border border-field bg-paper px-3.5 py-[10px] text-[14px] text-ink shadow-[inset_0_1px_2px_rgb(0_0_0/0.03)] outline-none transition-[border-color,box-shadow] duration-200 placeholder:text-muted/75 hover:border-ink/30 focus:border-primary focus:ring-4 focus:ring-primary/12 aria-invalid:border-red-ink disabled:bg-subtle disabled:text-muted'

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...rest }, ref) {
    return <input ref={ref} className={cn(control, className)} {...rest} />
  },
)

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, ...rest }, ref) {
    return <select ref={ref} className={cn(control, 'cursor-pointer pr-8', className)} {...rest} />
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
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium text-ink-soft">
        {label}
      </label>
      {cloneElement(children, {
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': describedBy || undefined,
      })}
      {hint && !error && (
        <p id={hintId} className="mt-1.5 text-[12px] text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="mt-1.5 text-[12px] font-medium text-red-ink">
          {error}
        </p>
      )}
    </div>
  )
}

/** Two-column form grid that collapses to one column on phones. */
export function FormGrid({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('grid grid-cols-1 gap-x-4 sm:grid-cols-2', className)}>{children}</div>
}
