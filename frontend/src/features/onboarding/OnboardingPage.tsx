import { Check, ListChecks, Lock, PartyPopper, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import {
  Button,
  Card,
  CardTitle,
  EmptyState,
  ErrorState,
  PageHeader,
  ProgressStrip,
  SkeletonCard,
  buttonClass,
  toast,
} from '@/components/ui'
import { Arrow } from '@/components/ui/Arrow'
import { AgentTimeline } from '@/features/studio/AgentTimeline'
import { ApiError } from '@/lib/api'
import { can } from '@/lib/permissions'
import {
  useAnswerOnboarding,
  useConfirmOnboarding,
  useOnboarding,
  useSkipOnboarding,
  useStartOnboarding,
} from '@/lib/queries'
import type { Onboarding, OnboardingStatus } from '@/lib/types'
import { useJobEvents } from '@/lib/useJobEvents'
import { DraftStep } from './DraftStep'
import { FollowUpStep } from './FollowUpStep'
import { ConnectStep, QuestionsStep } from './StartSteps'

const STAGES = ['connect', 'questions', 'agent', 'draft'] as const
type Stage = (typeof STAGES)[number]
const STAGE_LABEL: Record<Stage, string> = {
  connect: 'Instagram',
  questions: 'About you',
  agent: 'Reading',
  draft: 'Your brand',
}
/** Statuses where the owner hasn't started (or can start again). */
const FRESH: OnboardingStatus[] = ['not_started', 'answering', 'skipped', 'failed']
const STREAMING: OnboardingStatus[] = ['running', 'needs_input']

function errorText(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.message : fallback
}

/** After Meta's login the server sends people back here with ?instagram=… (returns
 * that result: 'connected', 'cancelled', 'error' or null). */
function useInstagramReturn(): string | null {
  const [params, setParams] = useSearchParams()
  const [returned] = useState(() => params.get('instagram'))
  const shown = useRef(false)
  useEffect(() => {
    const result = params.get('instagram')
    if (!result || shown.current) return
    shown.current = true
    if (result === 'connected') toast.success('Instagram connected')
    else if (result === 'cancelled') toast('Instagram wasn’t connected')
    else toast.error(params.get('reason') || 'Instagram couldn’t be connected')
    setParams({}, { replace: true })
  }, [params, setParams])
  return returned
}

export function OnboardingPage() {
  const ws = useActiveWorkspace()
  const owner = can(ws?.role, 'brand.edit')
  const { data, error, refetch } = useOnboarding(owner)

  if (ws && !owner) {
    return (
      <EmptyState
        icon={<Lock />}
        title="Only the owner sets up the brand"
        description="Ask the workspace owner to finish setting up the brand."
        action={
          <Link to="/" className="text-[13px] font-bold text-primary-ink">
            Back to Home <Arrow />
          </Link>
        }
      />
    )
  }
  return (
    <>
      <PageHeader
        title="Set up your brand"
        subtitle="Our agent reads what you already have and drafts your brand profile. You check it before anything is saved."
        icon={<Sparkles />}
      />
      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : data ? (
        <div className="grid items-start gap-3 min-[1200px]:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0">
            <Wizard data={data} />
          </div>
          <WhatYouGet />
        </div>
      ) : (
        <SkeletonCard lines={6} />
      )}
    </>
  )
}

const YOU_GET = [
  'Your brand voice and who you sell to',
  'Words to use, words to avoid and claims to steer clear of',
  'Your products, ready to put in posts',
  'Your colours and look, for every picture the AI makes',
]

/** Wide screens: the side of the page says what setup gives you. */
function WhatYouGet() {
  return (
    <Card className="hidden min-[1200px]:sticky min-[1200px]:top-20 min-[1200px]:block">
      <CardTitle title="What you get" icon={<ListChecks />} tone="sage" />
      <ul className="m-0 grid list-none gap-2 p-0 text-[13px] text-ink-soft">
        {YOU_GET.map((t) => (
          <li key={t} className="flex items-start gap-2">
            <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-sage-ink" />
            {t}
          </li>
        ))}
      </ul>
      <p className="m-0 mt-3 border-t border-line pt-3 text-[12.5px] text-muted">
        Takes about a minute. Nothing is saved until you check it, and you can change any of it
        later on the Brand page.
      </p>
    </Card>
  )
}

function Wizard({ data }: { data: Onboarding }) {
  const navigate = useNavigate()
  const returned = useInstagramReturn()
  const start = useStartOnboarding()
  const answer = useAnswerOnboarding()
  const confirm = useConfirmOnboarding()
  const skip = useSkipOnboarding()
  const [phase, setPhase] = useState<'connect' | 'questions'>(() =>
    data.instagram.available || returned ? 'connect' : 'questions',
  )
  const [again, setAgain] = useState(false)
  // Bumped each time a paused run resumes, so the live steps reconnect.
  const [generation, setGeneration] = useState(0)
  const wasActive = useRef(false)
  const status = data.status
  const stream = useJobEvents(STREAMING.includes(status) ? data.run_id : null, generation)
  const { refetch } = useOnboarding()
  // The run says when it pauses or finishes: fetch the new step right away
  // (polling is only the fallback).
  const ends = stream.events.filter((e) => e.node === 'end').length
  useEffect(() => {
    if (ends) void refetch()
  }, [ends, refetch])

  const stage: Stage = status === 'draft_ready' ? 'draft' : 'agent'
  // Enough Instagram posts to go on: the profile is built from them, nothing is asked.
  const ig = data.instagram
  const enough = !!ig.username && (ig.posts ?? 0) > ig.enough_posts

  // Finished while the owner watched: straight to Studio.
  useEffect(() => {
    if (status === 'done' && wasActive.current) {
      toast.success('You’re all set. Your brand profile is saved.')
      navigate('/studio', { replace: true })
    }
    if (!FRESH.includes(status) && status !== 'done') wasActive.current = true
  }, [status, navigate])

  const resumed = () => setGeneration((g) => g + 1)
  const fail = (fallback: string) => (e: unknown) => toast.error(errorText(e, fallback))

  function setUpByHand() {
    skip.mutate(
      {},
      {
        onSuccess: (d) => navigate(`/brands/${d.brand_id}`),
        onError: fail('Could not skip right now'),
      },
    )
  }

  const fresh = FRESH.includes(status) || (status === 'done' && again)
  const current: Stage = fresh ? phase : stage

  function build() {
    start.mutate(
      { kind: null, about: '', goal: null, website: '', rivals: '' },
      {
        onSuccess: () => {
          setAgain(false)
          resumed()
        },
        onError: fail('Could not start'),
      },
    )
  }
  // Back from connecting an account with enough posts: start right away.
  const autoStarted = useRef(false)
  useEffect(() => {
    if (returned !== 'connected' || !enough || !fresh || autoStarted.current) return
    autoStarted.current = true
    build()
  }) // oxlint-disable-line react-hooks/exhaustive-deps

  if (status === 'done' && !again) {
    return (
      <Card>
        <CardTitle
          icon={<PartyPopper />}
          tone="sage"
          title="Your brand is set up"
          subtitle="Change anything in Brand, or start creating."
        />
        <div className="flex flex-wrap gap-2">
          <Link to="/studio" className={buttonClass('primary')}>
            Go to Create
          </Link>
          <Link to={`/brands/${data.brand_id}`} className={buttonClass('outline')}>
            Open Brand
          </Link>
          <Button variant="ghost" onClick={() => setAgain(true)}>
            Run setup again
          </Button>
        </div>
      </Card>
    )
  }

  const busy = start.isPending || answer.isPending || confirm.isPending || skip.isPending
  const canSkip = status !== 'running'
  const steps = enough ? STAGES.filter((s) => s !== 'questions') : STAGES

  return (
    <>
      <ProgressStrip
        steps={steps}
        current={current}
        labels={STAGE_LABEL}
        label="Setup steps"
        // Skipping Instagram is not connecting it: no tick for that step.
        skipped={data.instagram.username && !data.instagram.needs_reconnect ? [] : ['connect']}
      />
      {status === 'failed' && data.error && (
        <div
          role="alert"
          className="mb-4 rounded-[12px] border border-red/20 bg-red-soft px-3.5 py-2.5 text-[13px] text-red-ink"
        >
          The last try stopped: {data.error} You can start again below.
        </div>
      )}

      {fresh && phase === 'connect' && (
        <ConnectStep
          data={data}
          enough={enough}
          busy={busy}
          onNext={() => setPhase('questions')}
          onBuild={build}
        />
      )}
      {fresh && phase === 'questions' && (
        <QuestionsStep
          initial={data.answers}
          hasInstagram={!!data.instagram.username && !data.instagram.needs_reconnect}
          busy={busy}
          onBack={data.instagram.available ? () => setPhase('connect') : undefined}
          onStart={(answers) =>
            start.mutate(answers, {
              onSuccess: () => {
                setAgain(false)
                resumed()
              },
              onError: fail('Could not start'),
            })
          }
        />
      )}

      {status === 'running' && (
        <Card>
          <CardTitle
            title={enough ? 'Building your brand from your posts…' : 'Reading your brand…'}
            subtitle="This takes about a minute. You can leave and come back: we'll keep going."
          />
          <AgentTimeline events={stream.events} finished={false} />
        </Card>
      )}

      {status === 'needs_input' && (
        <FollowUpStep
          questions={data.questions}
          busy={busy}
          onSubmit={(answers, products) =>
            answer.mutate(
              { answers, products },
              { onSuccess: resumed, onError: fail('Could not send your answers') },
            )
          }
        />
      )}

      {status === 'draft_ready' && data.draft && (
        <DraftStep
          key={data.run_id}
          data={data}
          busy={busy}
          onConfirm={(draft, products) =>
            confirm.mutate(
              { draft, products },
              { onSuccess: resumed, onError: fail('Could not save the profile') },
            )
          }
        />
      )}

      {canSkip && (
        <p className="mt-5 text-[12.5px] text-muted">
          Rather fill it in yourself?{' '}
          <button
            type="button"
            onClick={setUpByHand}
            disabled={busy}
            className="bg-transparent p-0 font-semibold text-primary-ink underline-offset-2 hover:underline"
          >
            Set it up by hand
          </button>
        </p>
      )}
    </>
  )
}
