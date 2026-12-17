import { FileText } from 'lucide-react'
import { forwardRef, useId, type InputHTMLAttributes } from 'react'
import { Link } from 'react-router'
import { cn } from '@/lib/cn'

export interface DocumentsSwitchProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'role'
> {
  /** Whether it is on now (for the line under the title). */
  on: boolean
  /** What is being made: "post", "reel" or "campaign". */
  what: string
  /** Lines under the title, when the default ones don't fit what is made. */
  onText?: string
  offText?: string
  /** Uploaded brand documents. 0: there is nothing to read, so say how to add some instead. */
  documentCount?: number
  /** Where Brand → Knowledge lives (defaults to the brand index). */
  uploadHref?: string
}

/**
 * "Use my brand documents": on, the AI reads the files uploaded in Brand for facts; off,
 * it writes from the brand profile only. The same switch for posts, reels and campaigns.
 * Works with react-hook-form's register() or as a plain controlled checkbox.
 */
export const DocumentsSwitch = forwardRef<HTMLInputElement, DocumentsSwitchProps>(
  function DocumentsSwitch(
    {
      on,
      what,
      onText,
      offText,
      documentCount,
      uploadHref = '/brands?tab=knowledge',
      className,
      ...rest
    },
    ref,
  ) {
    const id = useId()
    if (documentCount === 0) {
      return (
        <div
          className={cn(
            'flex items-start gap-3 rounded-[14px] border border-dashed border-line bg-subtle/40 p-3.5',
            className,
          )}
        >
          {/* Keeps the form field registered; with no documents its value changes nothing. */}
          <input
            ref={ref}
            type="checkbox"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            {...rest}
          />
          <FileText aria-hidden className="mt-0.5 size-5 shrink-0 text-muted" />
          <span className="min-w-0 text-[12.5px] text-muted">
            <span className="block text-[13.5px] font-semibold text-ink">
              No brand documents yet
            </span>
            Upload your guidelines or product facts and the AI will use them in every {what}.{' '}
            <Link to={uploadHref} className="font-semibold text-primary-ink">
              Upload documents
            </Link>
          </span>
        </div>
      )
    }
    return (
      <label
        className={cn(
          'flex cursor-pointer items-start gap-3 rounded-[14px] border border-line bg-subtle/50 p-3.5',
          className,
        )}
      >
        <input
          ref={ref}
          type="checkbox"
          role="switch"
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-hint`}
          className="peer sr-only"
          {...rest}
        />
        <span
          aria-hidden
          className="relative mt-0.5 h-6 w-10 shrink-0 rounded-full bg-field transition-colors peer-checked:bg-sage peer-focus-visible:ring-2 peer-focus-visible:ring-primary/40 after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-paper after:shadow-card after:transition-transform peer-checked:after:translate-x-4"
        />
        <span className="min-w-0">
          <span id={`${id}-label`} className="block text-[13.5px] font-semibold text-ink">
            Use my brand documents
          </span>
          <span id={`${id}-hint`} className="block text-[12.5px] text-muted">
            {on
              ? (onText ?? 'The AI reads the files you uploaded for facts about your brand.')
              : (offText ?? `Off for this ${what}: written fresh from your brand profile only.`)}
          </span>
        </span>
      </label>
    )
  },
)
