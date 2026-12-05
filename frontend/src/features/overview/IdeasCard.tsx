import { Lightbulb } from 'lucide-react'
import { Link } from 'react-router'
import { Card, CardTitle, buttonClass } from '@/components/ui'
import { Arrow } from '@/components/ui/Arrow'
import { useActiveBrand, useCompetitorInsights } from '@/lib/queries'

/** Home: new ready-made posts (or ideas) from the competitor analysis, until they're used
 * or hidden. */
export function IdeasCard() {
  const { brand } = useActiveBrand()
  const { data } = useCompetitorInsights(brand?.id)
  const fresh = data?.ideas.filter((i) => i.status === 'new') ?? []
  const ready = fresh.filter((i) => i.draft)
  if (!fresh.length) return null
  const n = ready.length || fresh.length
  const what = ready.length ? 'ready-made post' : 'post idea'
  return (
    <Card>
      <CardTitle
        icon={<Lightbulb />}
        tone="amber"
        title={`${n} ${what}${n === 1 ? '' : 's'} for you`}
        subtitle={`From what works for your competitors, like “${(ready[0] ?? fresh[0])!.title}”.`}
        className="mb-3"
      />
      <Link
        to={ready.length ? '/competitors#ready' : '/competitors#ideas'}
        className={buttonClass('primary', 'sm')}
      >
        {ready.length ? 'Pick a post' : 'See ideas'} <Arrow />
      </Link>
    </Card>
  )
}
