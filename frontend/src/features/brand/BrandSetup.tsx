import {
  BookOpen,
  Check,
  Image as ImageIcon,
  Mic,
  Package,
  ShieldCheck,
  Store,
  type LucideIcon,
} from 'lucide-react'
import { Card, PlatformIcon, Tag } from '@/components/ui'
import { cn } from '@/lib/cn'
import { PLATFORM_LABEL } from '@/lib/format'
import { useBrandAssets, useKnowledge } from '@/lib/queries'
import type { Brand, BrandGuidelines } from '@/lib/types'

/** A ring that fills to `pct`, with the percentage in the middle. */
function ProgressRing({ pct }: { pct: number }) {
  const r = 34
  const c = 2 * Math.PI * r
  return (
    <div className="relative size-[84px] shrink-0">
      <svg viewBox="0 0 84 84" className="size-full -rotate-90">
        <defs>
          <linearGradient id="setupRing" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="var(--color-sage)" />
            <stop offset="1" stopColor="var(--color-primary)" />
          </linearGradient>
        </defs>
        <circle cx="42" cy="42" r={r} fill="none" strokeWidth="8" className="stroke-ink/[0.07]" />
        <circle
          cx="42"
          cy="42"
          r={r}
          fill="none"
          strokeWidth="8"
          strokeLinecap="round"
          stroke="url(#setupRing)"
          strokeDasharray={c}
          strokeDashoffset={c - (c * pct) / 100}
          className="transition-[stroke-dashoffset] duration-1000 ease-out-soft"
        />
      </svg>
      <b className="font-display absolute inset-0 grid place-items-center text-[19px] font-semibold tabular-nums">
        {pct}%
      </b>
    </div>
  )
}

interface Step {
  label: string
  icon: LucideIcon
  done: boolean
}

/**
 * The brand at a glance (logo, handle, platform, voice, colours) and how complete its
 * setup is, so an owner sees what the AI still lacks.
 */
export function BrandSetup({ brand, guidelines }: { brand: Brand; guidelines?: BrandGuidelines }) {
  const assets = useBrandAssets(brand.id).data ?? []
  const docs = useKnowledge(brand.id).data ?? []
  const logo = assets.find((a) => a.kind === 'logo')
  const products = assets.filter((a) => a.kind === 'product').length
  const readyDocs = docs.filter((d) => d.status === 'ready').length
  const colors = brand.visual?.colors ?? []
  const handle = brand.visual?.handle?.replace(/^@/, '')

  const steps: Step[] = [
    { label: 'Profile written', icon: Store, done: brand.description.trim().length > 0 },
    {
      label: 'Guardrails set',
      icon: ShieldCheck,
      done:
        !!guidelines && guidelines.words_to_avoid.length + guidelines.claims_to_avoid.length > 0,
    },
    { label: 'Knowledge uploaded', icon: BookOpen, done: readyDocs > 0 },
    { label: 'Logo added', icon: ImageIcon, done: !!logo },
    { label: 'Product photos', icon: Package, done: products > 0 },
  ]
  const pct = Math.round((steps.filter((s) => s.done).length / steps.length) * 100)

  return (
    <Card className="mb-5 grid gap-6 min-[950px]:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <section aria-label="Brand at a glance" className="flex min-w-0 items-start gap-4">
        {logo ? (
          <img
            src={logo.thumb_url}
            alt={`${brand.name} logo`}
            className="size-16 shrink-0 rounded-[18px] border border-line bg-white object-contain p-1.5 shadow-card"
          />
        ) : (
          <span
            aria-hidden
            className="font-display grid size-16 shrink-0 place-items-center rounded-[18px] bg-linear-135 from-primary-hi to-sage text-[26px] font-semibold text-on-primary shadow-btn"
          >
            {brand.name.slice(0, 1).toUpperCase()}
          </span>
        )}
        <div className="min-w-0">
          <h2 className="m-0 truncate text-[22px] leading-tight font-semibold">{brand.name}</h2>
          {handle && <p className="m-0 text-[13px] text-muted">@{handle}</p>}
          {brand.description && (
            <p className="mt-1.5 mb-0 line-clamp-2 text-[13px] text-ink-soft">
              {brand.description}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Tag tone="gray" className="gap-1.5 py-1 pl-1">
              <PlatformIcon platform={brand.primary_platform} size={18} className="rounded-full" />
              {PLATFORM_LABEL[brand.primary_platform]}
            </Tag>
            {guidelines?.voice.tone && (
              <Tag tone="primary">
                <Mic aria-hidden className="size-3.5" />
                {guidelines.voice.tone}
              </Tag>
            )}
            {colors.length > 0 && (
              <span className="flex items-center" title="Brand colours">
                {colors.map((c) => (
                  <span
                    key={c}
                    className="-ml-1 size-5 rounded-full border-2 border-paper shadow-card first:ml-0"
                    style={{ background: c }}
                  />
                ))}
              </span>
            )}
          </div>
        </div>
      </section>

      <section
        aria-label="Brand setup"
        className="flex min-w-0 items-center gap-5 rounded-[16px] border border-line bg-subtle/60 p-4"
      >
        <ProgressRing pct={pct} />
        <div className="min-w-0 flex-1">
          <b className="block text-[14px] font-semibold">
            {pct === 100 ? 'Your brand is fully set up' : 'Brand setup'}
          </b>
          <p className="mt-0.5 mb-2.5 text-[12.5px] text-muted">
            {pct === 100
              ? 'The AI has everything it needs to write and design on-brand.'
              : 'The more the AI knows, the more on-brand every post is.'}
          </p>
          <ul className="m-0 grid list-none grid-cols-1 gap-x-4 gap-y-1.5 p-0 sm:grid-cols-2">
            {steps.map(({ label, icon: Icon, done }) => (
              <li
                key={label}
                className={cn(
                  'flex items-center gap-2 text-[12.5px]',
                  done ? 'text-ink' : 'text-muted',
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'grid size-5 shrink-0 place-items-center rounded-full',
                    done ? 'bg-sage text-on-primary' : 'border border-dashed border-field',
                  )}
                >
                  {done ? (
                    <Check className="size-3" strokeWidth={3} />
                  ) : (
                    <Icon className="size-3" strokeWidth={2} />
                  )}
                </span>
                {label}
                <span className="sr-only">{done ? '(done)' : '(not yet)'}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </Card>
  )
}
