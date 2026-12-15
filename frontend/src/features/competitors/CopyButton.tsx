import { Check, Copy } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from '@/components/ui'
import { cn } from '@/lib/cn'
import { copyText } from '@/lib/postText'

/** A small pill that copies some words and says "Copied!" for a moment. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return (
    <button
      type="button"
      disabled={!text.trim()}
      onClick={() =>
        void copyText(text).then((ok) => {
          if (!ok) {
            toast.error('Your browser blocked copying. Select the words and copy them by hand.')
            return
          }
          setDone(true)
          window.clearTimeout(timer.current)
          timer.current = window.setTimeout(() => setDone(false), 1800)
        })
      }
      className={cn(
        'inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition-[background-color,color,transform] active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50',
        done
          ? 'bg-sage-ink text-paper'
          : 'bg-paper text-sage-ink ring-1 ring-sage/50 hover:bg-sage-soft',
      )}
    >
      {done ? (
        <Check aria-hidden className="size-3.5" />
      ) : (
        <Copy aria-hidden className="size-3.5" />
      )}
      <span aria-live="polite">{done ? 'Copied!' : label}</span>
    </button>
  )
}
