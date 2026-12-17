import { AtSign, Camera, Globe, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { Button, Card, CardTitle, Field, Input, Note, toast } from '@/components/ui'
import { ChoiceChips, TopicChips } from '@/features/brand/Pickers'
import { ApiError } from '@/lib/api'
import { useConnectInstagram } from '@/lib/queries'
import type { Onboarding, OnboardingAnswers } from '@/lib/types'

type Kind = NonNullable<OnboardingAnswers['kind']>
type Goal = NonNullable<OnboardingAnswers['goal']>

const KINDS: { value: Kind; label: string }[] = [
  { value: 'creator', label: 'A creator' },
  { value: 'brand', label: 'A brand or shop' },
  { value: 'agency', label: 'An agency' },
]

const GOALS: { value: Goal; label: string }[] = [
  { value: 'comment', label: 'Comment and chat' },
  { value: 'follow', label: 'Follow me' },
  { value: 'buy', label: 'Buy something' },
  { value: 'book', label: 'Book a call or slot' },
  { value: 'visit', label: 'Visit my website' },
]

/** Topics to pick from, like LinkedIn's "topics you post about". */
const TOPICS = [
  'Fashion',
  'Beauty & skincare',
  'Food & recipes',
  'Fitness',
  'Health & wellness',
  'Handmade & crafts',
  'Home decor',
  'Jewellery',
  'Kids & parenting',
  'Travel',
  'Tech & gadgets',
  'Education',
  'Art & design',
  'Photography',
  'Pets',
  'Finance',
  'Sports',
  'Music',
]

/** The saved answer is plain text; the topics are its comma-separated parts. */
const toTopics = (about: string) =>
  about
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 5)

/** Step 1: connect Instagram so the agent can read the profile, or go on without it.
 * With more than `enough_posts` posts the profile is built from them: no questions. */
export function ConnectStep({
  data,
  enough,
  busy,
  onNext,
  onBuild,
}: {
  data: Onboarding
  enough: boolean
  busy: boolean
  onNext: () => void
  onBuild: () => void
}) {
  const connect = useConnectInstagram('onboarding')
  const username = data.instagram.username
  const posts = data.instagram.posts
  // Connected once, but the saved login stopped working: reconnect before reading it.
  const broken = !!username && !!data.instagram.needs_reconnect

  async function start() {
    try {
      const { url } = await connect.mutateAsync()
      window.location.assign(url)
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not start connecting')
    }
  }

  return (
    <Card>
      <CardTitle
        icon={<Camera />}
        title="Start with your Instagram"
        subtitle="We read your bio, recent captions and photos to learn how you sound."
      />
      {broken ? (
        <>
          <p role="alert" className="m-0 text-[14px]">
            The login for <b>@{username}</b> stopped working, so we can&apos;t read your posts.
            Reconnect it to carry on. It takes a few seconds.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button onClick={() => void start()} disabled={connect.isPending}>
              <AtSign aria-hidden />
              {connect.isPending ? 'Opening Instagram…' : 'Reconnect Instagram'}
            </Button>
            <Button variant="ghost" onClick={onNext}>
              Skip, I&apos;ll answer a few questions
            </Button>
          </div>
        </>
      ) : username ? (
        <>
          <p className="m-0 text-[14px]">
            Connected as <b>@{username}</b>.{' '}
            {enough
              ? `You have ${posts} posts: we'll build your brand profile from them, no questions needed.`
              : posts === null || posts === undefined
                ? "We'll read your last 15 posts."
                : `With ${posts === 0 ? 'no posts' : `only ${posts} post${posts === 1 ? '' : 's'}`} yet, we'll ask a few quick questions too.`}
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            {enough ? (
              <Button onClick={onBuild} disabled={busy}>
                <Sparkles aria-hidden />
                {busy ? 'Starting…' : 'Build my brand profile'}
              </Button>
            ) : (
              <Button onClick={onNext}>Continue</Button>
            )}
            {/* A different account, or a login that has run out. */}
            <Button variant="ghost" onClick={() => void start()} disabled={connect.isPending}>
              {connect.isPending ? 'Opening Instagram…' : 'Connect again'}
            </Button>
          </div>
        </>
      ) : (
        <>
          <ul className="m-0 grid gap-1.5 pl-5 text-[13.5px] text-ink-soft">
            <li>Only a Business or Creator account can be connected.</li>
            <li>We only read. Nothing is posted without you.</li>
            <li>We keep only the profile you confirm and the photos you pick.</li>
          </ul>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button onClick={() => void start()} disabled={connect.isPending}>
              <AtSign aria-hidden />
              {connect.isPending ? 'Opening Instagram…' : 'Connect Instagram'}
            </Button>
            <Button variant="ghost" onClick={onNext}>
              Skip, I'll answer a few questions
            </Button>
          </div>
        </>
      )}
    </Card>
  )
}

/** Step 2: two or three quick questions. Every one can be left empty. */
export function QuestionsStep({
  initial,
  hasInstagram,
  busy,
  onBack,
  onStart,
}: {
  initial: OnboardingAnswers
  hasInstagram: boolean
  busy: boolean
  onBack?: () => void
  onStart: (a: OnboardingAnswers) => void
}) {
  const [kind, setKind] = useState<Kind | ''>(initial.kind ?? '')
  const [topics, setTopics] = useState(() => toTopics(initial.about))
  const [goal, setGoal] = useState<Goal | ''>(initial.goal ?? '')
  const [website, setWebsite] = useState(initial.website)
  const [rivals, setRivals] = useState(initial.rivals ?? '')

  const answers: OnboardingAnswers = {
    kind: kind || null,
    about: topics.join(', '),
    goal: goal || null,
    website: website.trim(),
    rivals: rivals.trim(),
  }
  // Rivals are for finding competitors later, not for drafting the profile.
  const empty = !answers.kind && !answers.about && !answers.goal && !answers.website

  return (
    <Card>
      <CardTitle
        title="A few quick questions"
        subtitle={
          hasInstagram
            ? 'Optional. Anything you add helps us read your posts right.'
            : 'Optional, but the more you tell us, the better the first draft.'
        }
      />
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onStart(answers)
        }}
      >
        <ChoiceChips<Kind | ''>
          label="Are you…"
          options={KINDS}
          value={kind}
          onChange={setKind}
          disabled={busy}
        />
        <TopicChips
          label="What do you post about?"
          hint="Pick up to 5."
          suggestions={TOPICS}
          value={topics}
          onChange={setTopics}
          disabled={busy}
        />
        <ChoiceChips<Goal | ''>
          label="What should followers do after a post?"
          options={GOALS}
          value={goal}
          onChange={setGoal}
          disabled={busy}
        />
        <Field label="Website" hint="Optional. We read the home page and about page.">
          <Input
            type="url"
            inputMode="url"
            placeholder="https://"
            maxLength={300}
            value={website}
            disabled={busy}
            onChange={(e) => setWebsite(e.target.value)}
          />
        </Field>
        <Field
          label="Who do your customers compare you with?"
          hint="Optional. Instagram names or websites, e.g. @puma, nike.com. Once Instagram is connected, Competitors compares you with them and finds more."
        >
          <Input
            maxLength={300}
            placeholder="e.g. @brand or brand.com"
            value={rivals}
            disabled={busy}
            onChange={(e) => setRivals(e.target.value)}
          />
        </Field>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>
            <Globe aria-hidden />
            {busy ? 'Starting…' : empty ? 'Continue without answers' : 'Find my brand'}
          </Button>
          {onBack && (
            <Button type="button" variant="ghost" onClick={onBack} disabled={busy}>
              Back
            </Button>
          )}
        </div>
        {!hasInstagram && empty && (
          <Note>
            With no Instagram and no answers there's little to go on: the draft will be mostly blank
            for you to fill in.
          </Note>
        )}
      </form>
    </Card>
  )
}
