import { Radar } from 'lucide-react'
import { Link } from 'react-router'
import { Card, CardTitle, buttonClass } from '@/components/ui'
import { Arrow } from '@/components/ui/Arrow'
import { useActiveBrand, useCompetitors } from '@/lib/queries'

/** Home: once the agent has found competitors and none is followed yet, say so. */
export function CompetitorsCard() {
  const { brand } = useActiveBrand()
  const { data } = useCompetitors(brand?.id)
  if (!data) return null
  const suggested = data.items.filter((c) => c.status === 'suggested').length
  const tracked = data.items.some((c) => c.status === 'tracked')
  if (!suggested || tracked) return null
  return (
    <Card>
      <CardTitle
        icon={<Radar />}
        tone="sage"
        title={`We found ${suggested} brand${suggested === 1 ? '' : 's'} like yours`}
        subtitle="Pick the competitors to learn from. Every account was checked with Instagram."
        className="mb-3"
      />
      <Link to="/competitors" className={buttonClass('primary', 'sm')}>
        See competitors <Arrow />
      </Link>
    </Card>
  )
}
