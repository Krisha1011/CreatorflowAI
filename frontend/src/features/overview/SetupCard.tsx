import { Sparkles } from 'lucide-react'
import { Link } from 'react-router'
import { Card, CardTitle, buttonClass } from '@/components/ui'
import { Arrow } from '@/components/ui/Arrow'
import { useOnboarding } from '@/lib/queries'
import type { OnboardingStatus } from '@/lib/types'

const SAY: Partial<Record<OnboardingStatus, { title: string; text: string; cta: string }>> = {
  answering: {
    title: 'Finish setting up your brand',
    text: 'Connect Instagram or answer a few questions, and our agent drafts your brand profile.',
    cta: 'Set up my brand',
  },
  running: {
    title: 'Your brand is being set up',
    text: 'The agent is reading what you shared. It takes about a minute.',
    cta: 'Watch it work',
  },
  needs_input: {
    title: 'One more question about your brand',
    text: 'The agent needs a quick answer before it drafts your profile.',
    cta: 'Answer it',
  },
  draft_ready: {
    title: 'Your brand profile is ready to check',
    text: 'Nothing is saved until you confirm it.',
    cta: 'Check the draft',
  },
  samples: {
    title: 'Does this sound like you?',
    text: 'Three sample posts are waiting for your thumbs up.',
    cta: 'See the posts',
  },
  failed: {
    title: 'Brand setup stopped',
    text: 'Something went wrong while reading your brand. You can start again.',
    cta: 'Try again',
  },
}

/** Home: until the owner finishes onboarding, a card to pick it up where they left off. */
export function SetupCard() {
  const { data } = useOnboarding()
  const say = data && SAY[data.status]
  if (!say) return null
  return (
    <Card className="border-primary/25 bg-primary-wash">
      <CardTitle icon={<Sparkles />} title={say.title} subtitle={say.text} className="mb-3" />
      <Link to="/onboarding" className={buttonClass('primary', 'sm')}>
        {say.cta} <Arrow />
      </Link>
    </Card>
  )
}
