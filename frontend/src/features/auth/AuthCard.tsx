import { CalendarCheck, Radar, ShieldCheck, Sparkles } from 'lucide-react'
import type { ReactNode } from 'react'
import { AmbientBackground, LogoMark } from '@/components/ui'
import { LegalLinks } from '@/features/legal/LegalPages'

const POINTS = [
  { icon: Sparkles, text: 'Drafts and images in your brand voice, from one brief' },
  { icon: ShieldCheck, text: 'Every post checked against your guidelines before review' },
  { icon: CalendarCheck, text: 'Campaigns reviewed as one package, then scheduled' },
  { icon: Radar, text: 'See what works for your competitors, and what to post next' },
]

/** Shared frame for /login, /signup and invites: the story on the left, the form on the right. */
export function AuthCard({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle: string
  children: ReactNode
}) {
  return (
    <div className="relative grid min-h-screen place-items-center px-4 py-10">
      <AmbientBackground />
      <div className="relative grid w-full max-w-[980px] items-center gap-10 min-[900px]:grid-cols-[1fr_440px]">
        <section className="hidden animate-rise min-[900px]:block">
          <div className="mb-8 flex items-center gap-3">
            <LogoMark className="size-11" />
            <div className="font-display text-[22px] font-semibold tracking-[-0.02em]">
              CreatorFlow AI
            </div>
          </div>
          <h2 className="m-0 max-w-[16ch] text-[44px] leading-[1.05] font-semibold tracking-[-0.03em]">
            Content that sounds like{' '}
            <span className="bg-linear-to-r from-primary to-sage bg-clip-text text-transparent">
              your brand
            </span>
            , every time.
          </h2>
          <ul className="mt-8 grid list-none gap-3.5 p-0">
            {POINTS.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-center gap-3 text-[14.5px] text-ink-soft">
                <span className="grid size-9 shrink-0 place-items-center rounded-[11px] border border-line bg-paper/70 text-sage-ink">
                  <Icon aria-hidden className="size-[18px]" strokeWidth={1.8} />
                </span>
                {text}
              </li>
            ))}
          </ul>
        </section>

        <div className="w-full animate-rise rounded-xl border border-line bg-paper/90 p-7 shadow-pop backdrop-blur-xl sm:p-8">
          <div className="mb-6 min-[900px]:hidden">
            <div className="flex items-center gap-2.5">
              <LogoMark />
              <div className="font-display text-[17px] font-semibold tracking-tight">
                CreatorFlow AI
              </div>
            </div>
            {/* Phones don't get the story column, so keep the one-line promise. */}
            <p className="mt-2 mb-0 text-[13px] text-muted">
              Content that sounds like your brand, every time.
            </p>
          </div>
          <h1 className="m-0 text-[26px] leading-tight font-semibold">{title}</h1>
          <p className="mt-1.5 mb-3 text-[14px] text-muted">{subtitle}</p>
          {children}
          <LegalLinks className="mt-5 border-t border-line pt-4" />
        </div>
      </div>
    </div>
  )
}
