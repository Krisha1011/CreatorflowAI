import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

export type ButtonVariant = 'primary' | 'light' | 'outline' | 'dark' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md'

const variants: Record<ButtonVariant, string> = {
  primary:
    'cf-sheen bg-linear-to-b from-primary-hi to-primary text-on-primary shadow-btn hover:-translate-y-px hover:brightness-105',
  light: 'bg-primary-soft text-primary-ink hover:-translate-y-px hover:brightness-[0.97]',
  outline:
    'border border-field bg-paper text-ink hover:-translate-y-px hover:border-ink/35 hover:shadow-card',
  dark: 'bg-ink text-paper hover:-translate-y-px hover:opacity-90',
  ghost: 'bg-transparent text-ink hover:bg-ink/[0.06]',
  danger: 'bg-red-ink text-paper hover:-translate-y-px hover:brightness-110',
}

// Touch screens get finger-sized targets (40px / 44px); a mouse keeps the compact sizes.
const sizes: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-[12.5px] rounded-[10px] pointer-coarse:h-10 pointer-coarse:px-3.5',
  md: 'h-10 px-4 text-[13.5px] rounded-[12px] pointer-coarse:h-11',
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    className,
    children,
    disabled,
    type,
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex items-center justify-center gap-2 font-semibold whitespace-nowrap transition-[transform,box-shadow,background-color,border-color,filter,opacity] duration-200 ease-out-soft select-none active:translate-y-0 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
        variants[variant],
        sizes[size],
        className,
      )}
      {...rest}
    >
      {loading && (
        <span
          aria-hidden
          className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      )}
      {children}
    </button>
  )
})

/** Same look as Button, for router links and anchors. */
export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md') {
  return cn(
    'inline-flex items-center justify-center gap-2 font-semibold whitespace-nowrap no-underline transition-[transform,box-shadow,background-color,border-color,filter,opacity] duration-200 ease-out-soft active:scale-[0.97] [&_svg]:size-4 [&_svg]:shrink-0',
    variants[variant],
    sizes[size],
  )
}
