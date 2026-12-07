import { Lightbulb } from 'lucide-react'
import { Link } from 'react-router'
import { Card, CardTitle, buttonClass } from '@/components/ui'
import { Arrow } from '@/components/ui/Arrow'
import { useActiveBrand, useCompetitorInsights } from '@/lib/queries'

/** Home: new post ideas from the competitor analysis, until they're used or hidden. */
export function IdeasCard() {
  const { brand } = useActiveBrand()
  const { data } = useCompetitorInsights(brand?.id)
  const fresh = data?.ideas.filter((i) => i.status === 'new') ?? []
  if (!fresh.length) return null
  const n = fresh.length
  return (
    <Card>
      <CardTitle
        icon={<Lightbulb />}
        tone="amber"
        title={`${n} suggested post${n === 1 ? '' : 's'} for you`}
        subtitle={`From what works for your competitors, like “${fresh[0]!.title}”.`}
        className="mb-3"
      />
      <Link to="/competitors#ideas" className={buttonClass('primary', 'sm')}>
        See ideas <Arrow />
      </Link>
    </Card>
  )
}
