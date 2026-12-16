import { Image, Type, Wallet } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Card, CardTitle, ErrorState, Note, Select, SkeletonCard } from '@/components/ui'
import { cn } from '@/lib/cn'
import { formatNumber } from '@/lib/format'
import { useAnalytics } from '@/lib/queries'
import { formatCost } from './runStatus'

/** "gemini-3.8-flash" → "Gemini 3.8 Flash"; "gemini-nano-banana-2.1" → "Nano Banana 2.1". */
function modelName(id: string): string {
  const words = id.replace(/^gemini-(?=nano)/, '').split('-')
  return words.map((w) => (/^\d/.test(w) ? w : w[0].toUpperCase() + w.slice(1))).join(' ')
}

function Side({
  label,
  model,
  cost,
  detail,
  icon,
  dot,
}: {
  label: string
  model: string
  cost: number
  detail: string
  icon: ReactNode
  dot: string
}) {
  return (
    <section aria-label={label} className="rounded-md bg-bg p-3.5">
      <div className="flex items-center gap-2 text-[12px] font-semibold text-ink-soft [&_svg]:size-3.5">
        <span aria-hidden className={cn('size-2 rounded-full', dot)} />
        {icon}
        {label}
      </div>
      <p className="m-0 mt-0.5 text-[12px] text-muted">{modelName(model)}</p>
      <p className="font-display m-0 mt-2 text-[24px] leading-tight font-semibold tabular-nums">
        {formatCost(cost)}
      </p>
      <p className="m-0 mt-0.5 text-[12px] text-muted">{detail}</p>
    </section>
  )
}

/** What the AI cost, split between the text model and the image model. */
export function AiCostCard() {
  const [days, setDays] = useState(30)
  const { data, isPending, error, refetch } = useAnalytics(days)
  if (isPending) return <SkeletonCard lines={4} className="mb-4" />
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} className="mb-4" />
  const { ai } = data
  // Blank for anyone but the owner (the page hides this card from them too).
  if (ai.text_cost_usd === null || ai.image_cost_usd === null) return null
  const total = ai.text_cost_usd + ai.image_cost_usd
  const textShare = total ? (ai.text_cost_usd / total) * 100 : 50
  return (
    <Card className="mb-4">
      <CardTitle
        title="AI cost"
        subtitle={`${formatCost(total)} in total · ${formatNumber(ai.agent_runs)} runs`}
        icon={<Wallet />}
        tone="rose"
        action={
          <Select
            aria-label="Cost period"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="w-auto min-w-36"
          >
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </Select>
        }
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Side
          label="Text model"
          model={ai.text_model}
          cost={ai.text_cost_usd}
          detail={`${formatNumber(ai.llm_calls)} calls · ${formatNumber(ai.tokens)} tokens · writing, checks and rewrites`}
          icon={<Type aria-hidden />}
          dot="bg-primary"
        />
        <Side
          label="Image model"
          model={ai.image_model}
          cost={ai.image_cost_usd}
          detail={`${formatNumber(ai.images)} image${ai.images === 1 ? '' : 's'} made`}
          icon={<Image aria-hidden />}
          dot="bg-sage"
        />
      </div>
      {total > 0 && (
        <div
          role="img"
          aria-label={`Text ${Math.round(textShare)}% and images ${100 - Math.round(textShare)}% of the cost`}
          className="mt-3 flex h-2 overflow-hidden rounded-full bg-line"
        >
          <span className="bg-primary" style={{ width: `${textShare}%` }} />
          <span className="flex-1 bg-sage" />
        </div>
      )}
      <Note className="mt-3">
        Estimated from each model&apos;s published prices: text per token, images per picture.
      </Note>
    </Card>
  )
}
