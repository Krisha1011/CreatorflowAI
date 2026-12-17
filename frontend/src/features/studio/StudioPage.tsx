import {
  Bot,
  CircleCheck,
  Eye,
  ImageIcon,
  Lightbulb,
  Loader2,
  PenLine,
  Sparkles,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import {
  Button,
  Card,
  CardTitle,
  EmptyState,
  ErrorState,
  PageHeader,
  SkeletonCard,
  StatusBadge,
  StickyActions,
  buttonClass,
  toast,
} from '@/components/ui'
import {
  ContentDrawer,
  DraftFields,
  SourceChips,
  ValidationList,
} from '@/features/content/ContentDrawer'
import { PostPreview } from '@/features/content/PostPreview'
import { PostImages } from '@/features/content/PostImages'
import { ApiError } from '@/lib/api'
import {
  useActiveBrand,
  useBrandAssets,
  useContent,
  useContentAction,
  useEditContent,
  useGenerate,
  useKnowledge,
  useUpdateIdea,
} from '@/lib/queries'
import type { ContentDetail, DraftPayload, JobRef } from '@/lib/types'
import { useApproveNow, useApprovesOwnDrafts } from '@/lib/flow'
import { useJobEvents } from '@/lib/useJobEvents'
import { AgentTimeline } from './AgentTimeline'
import { BriefForm, type BriefValues } from './BriefForm'
import { CreateTabs } from './CreateTabs'
import { RecentPosts } from './RecentPosts'
import { Arrow } from '@/components/ui/Arrow'
import { studioIdea } from '@/features/competitors/ideas'

const PREVIEW_STEPS = [
  'Say what the post is about and press Generate.',
  'The AI writes the caption and makes the picture in your brand style.',
  'Check it here, change anything, then approve or send it for review.',
]

function CreativePreview({
  item,
  running,
}: {
  item: ContentDetail | null | undefined
  running: boolean
}) {
  return (
    <Card>
      <CardTitle title="Preview" icon={<Eye />} tone="rose" />
      {item ? (
        // The real thing: how the finished post looks on its platform.
        <PostPreview item={item} />
      ) : running ? (
        // While the agents work, say so here: this is where the eye goes after Generate.
        <div role="status" className="grid gap-3">
          <div className="flex items-center gap-3 rounded-md bg-subtle px-4 py-3">
            <Loader2 aria-hidden className="size-6 shrink-0 animate-spin text-primary" />
            <div>
              <p className="m-0 text-[13px] font-semibold text-ink">Writing your post…</p>
              <p className="m-0 text-[12px] text-muted">
                Usually about 20 seconds. Each step shows under the form.
              </p>
            </div>
          </div>
          <div aria-hidden className="aspect-square w-full animate-pulse rounded-md bg-subtle" />
        </div>
      ) : (
        // Until there's a post, say what will happen instead of showing an empty frame.
        <>
          <div className="flex items-center gap-3 rounded-md bg-[radial-gradient(120%_90%_at_20%_15%,var(--color-glow-3),transparent_60%),radial-gradient(90%_80%_at_85%_90%,var(--color-glow-1),transparent_60%),var(--color-glow-2)] px-4 py-3">
            <ImageIcon aria-hidden className="size-7 shrink-0 text-ink/80" strokeWidth={1.5} />
            <p className="m-0 text-[13px] font-semibold text-ink">Your post appears here.</p>
          </div>
          <ol className="m-0 mt-3 grid list-none gap-2 p-0 text-[13px] text-ink-soft">
            {PREVIEW_STEPS.map((step, i) => (
              <li key={step} className="flex items-start gap-2.5">
                <span
                  aria-hidden
                  className="grid size-5 shrink-0 place-items-center rounded-full bg-primary-soft text-[11px] font-semibold text-primary-ink"
                >
                  {i + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
        </>
      )}
    </Card>
  )
}

function ResultPanel({ contentId, runId }: { contentId: string; runId: string | null }) {
  const { data: item, isPending, error, refetch } = useContent(contentId)
  if (isPending) return <SkeletonCard lines={5} className="mt-4" />
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} className="mt-4" />
  // Re-key on every server update so the editor re-initialises from the saved draft.
  return <DraftEditor key={item.updated_at} item={item} runId={runId} />
}

/** After the hand-off: the draft has left the Studio; say where it went and what's next. */
function HandedOff({ item, onSchedule }: { item: ContentDetail; onSchedule: () => void }) {
  const approved = item.status === 'approved'
  return (
    <section
      aria-label="Generated draft"
      role="status"
      className="mt-5 animate-rise rounded-lg border border-sage/30 bg-sage-soft p-4 text-sage-ink"
    >
      <b className="flex items-center gap-2 text-[15px]">
        <CircleCheck aria-hidden className="size-5" />
        {approved ? 'Approved' : 'Sent for review'}
      </b>
      <p className="mt-1 mb-3 text-[13px]">
        {approved
          ? 'Next: pick a time to post it.'
          : "A reviewer will approve it or send it back. You'll be told either way."}
      </p>
      <div className="flex flex-wrap gap-2">
        {approved ? (
          <Button size="sm" onClick={onSchedule}>
            Schedule
          </Button>
        ) : (
          <Link to="/content?tab=in_review" className={buttonClass('light', 'sm')}>
            See it in Content
          </Link>
        )}
      </div>
    </section>
  )
}

function DraftEditor({ item, runId }: { item: ContentDetail; runId: string | null }) {
  const edit = useEditContent(item.id)
  const act = useContentAction()
  const approveNow = useApproveNow()
  // Owners approve their own drafts; editors send theirs to a reviewer.
  const approvesOwn = useApprovesOwnDrafts()
  const [draft, setDraft] = useState<DraftPayload>(item.current)
  const [drawerOpen, setDrawerOpen] = useState(false)

  const dirty = JSON.stringify(draft) !== JSON.stringify(item.current)
  const editable = item.status === 'draft'
  const blocked = item.validation.errors.length > 0
  const drawer = (
    <ContentDrawer contentId={drawerOpen ? item.id : null} onClose={() => setDrawerOpen(false)} />
  )

  if (item.status === 'approved' || item.status === 'in_review') {
    return (
      <>
        <HandedOff item={item} onSchedule={() => setDrawerOpen(true)} />
        {drawer}
      </>
    )
  }

  async function handOff() {
    try {
      if (approvesOwn) {
        await approveNow.run(item.id)
        toast.success('Approved: next, pick a time')
        setDrawerOpen(true)
      } else {
        await act.mutateAsync({ id: item.id, action: 'submit' })
        toast.success('Sent for review')
      }
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not do that')
    }
  }

  return (
    <section
      aria-label="Generated draft"
      className="mt-5 animate-rise rounded-lg border border-primary/15 bg-primary-wash p-4"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <b className="font-display text-[15px] font-semibold">Draft ready</b>
          <StatusBadge status={item.status} />
        </div>
        {runId && (
          <Link to={`/agents/runs/${runId}`} className="text-[13px] font-semibold text-primary-ink">
            View agent run <Arrow />
          </Link>
        )}
      </div>
      <div className="mb-2">
        <ValidationList report={item.validation} />
      </div>
      <PostImages item={item} canChange />
      <DraftFields value={draft} onChange={setDraft} disabled={!editable} />
      <div className="mb-3">
        <div className="mb-1.5 text-[11.5px] font-bold text-ink-soft">Sources used</div>
        <SourceChips sources={item.sources} />
      </div>
      {/* Same order as the post drawer: other options left, the next step on the right. */}
      <StickyActions>
        <Button variant="ghost" className="mr-auto" onClick={() => setDrawerOpen(true)}>
          Open in editor
        </Button>
        {dirty && (
          <Button
            variant="light"
            loading={edit.isPending}
            onClick={async () => {
              try {
                await edit.mutateAsync({ payload: draft })
                toast.success('Saved as a new version')
              } catch (e) {
                toast.error(e instanceof ApiError ? e.message : 'Save failed')
              }
            }}
          >
            Save edits
          </Button>
        )}
        {item.status === 'draft' && (
          <Button
            disabled={dirty || blocked}
            title={
              dirty ? 'Save your edits first' : blocked ? 'Fix the problems above first' : undefined
            }
            loading={act.isPending || approveNow.isPending}
            onClick={() => void handOff()}
          >
            {approvesOwn ? 'Approve & schedule' : 'Send for review'}
          </Button>
        )}
      </StickyActions>
      {drawer}
    </section>
  )
}

export function StudioPage() {
  const { brand, isPending: brandsPending, error: brandsError, refetch } = useActiveBrand()
  const products = (useBrandAssets(brand?.id).data ?? []).filter((a) => a.kind === 'product')
  const documentCount = useKnowledge(brand?.id).data?.length
  const generate = useGenerate()
  const [lastBrief, setLastBrief] = useState<BriefValues | null>(null)
  const [job, setJob] = useState<JobRef | null>(null)
  const stream = useJobEvents(job?.job_id ?? null)
  const { data: generated } = useContent(stream.done?.content_id)
  // "Create draft" on a post idea (Competitors, Compare) opens the Studio with its brief filled in.
  const idea = studioIdea(useLocation().state)
  const updateIdea = useUpdateIdea(brand?.id ?? '')
  const [ideaMarked, setIdeaMarked] = useState(false)

  async function start(values: BriefValues) {
    if (!brand) return
    setLastBrief(values)
    setJob(null)
    try {
      const { product_id, ...rest } = values
      setJob(
        await generate.mutateAsync({
          ...rest,
          brand_id: brand.id,
          ...(product_id ? { product_id } : {}),
        }),
      )
      // A saved idea is marked used; a draft from the Compare page's "Try this" has no id.
      if (idea?.id && !ideaMarked) {
        setIdeaMarked(true)
        updateIdea.mutate({ id: idea.id, status: 'used' })
      }
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not start generation')
    }
  }

  const running = generate.isPending || stream.running

  // Bring the agent steps into view when a run starts: on smaller screens they sit below the fold.
  const runRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (job) runRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [job])

  return (
    <>
      <PageHeader title="AI create" icon={<Sparkles />} />
      <CreateTabs />
      {/* minmax(0, …): a long post title in Recent posts must not widen the column. */}
      <div className="grid grid-cols-1 gap-3 min-[950px]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <Card className="min-w-0">
          <CardTitle title="What should the post be about?" icon={<PenLine />} />
          {brandsPending ? (
            <SkeletonCard lines={4} />
          ) : brandsError ? (
            <ErrorState error={brandsError} onRetry={() => void refetch()} />
          ) : !brand ? (
            <EmptyState
              title="Set up a brand first"
              description="The AI needs your brand voice and guidelines before it can write."
              action={
                <Link to="/brands" className="text-[13px] font-semibold text-primary-ink">
                  Set up your brand <Arrow />
                </Link>
              }
            />
          ) : (
            <>
              <p className="m-0 inline-flex items-center gap-2 rounded-full border border-line bg-subtle/70 py-1 pr-3 pl-1 text-[12.5px] text-muted">
                <span
                  aria-hidden
                  className="grid size-6 place-items-center rounded-full bg-linear-135 from-primary-hi to-sage text-[11px] font-semibold text-on-primary"
                >
                  {brand.name.slice(0, 1).toUpperCase()}
                </span>
                Brand: <b className="font-semibold text-ink">{brand.name}</b>
              </p>
              {idea && (
                <p className="m-0 mt-2 flex items-center gap-1.5 text-[12.5px] text-muted">
                  <Lightbulb aria-hidden className="size-3.5 text-amber-ink" />
                  From a post idea: <b className="font-semibold text-ink">{idea.title}</b>
                </p>
              )}
              <BriefForm
                key={idea ? idea.id || idea.title : 'blank'}
                defaultValues={
                  idea
                    ? {
                        brief: idea.brief,
                        format: idea.format,
                        platform: 'instagram',
                        product_id: idea.product_id ?? '',
                      }
                    : undefined
                }
                onSubmit={start}
                submitting={running}
                products={products.map((p) => ({ id: p.id, name: p.name }))}
                documentCount={documentCount}
              />
            </>
          )}

          {job && (
            <div ref={runRef} className="mt-4 scroll-mt-24">
              <div className="mb-1 flex items-center justify-between gap-2">
                <b className="inline-flex items-center gap-2 text-[14px] font-semibold">
                  <Bot aria-hidden className="size-4 text-primary" />
                  Agent run
                </b>
                {lastBrief && stream.done && (
                  <Button
                    size="sm"
                    variant="light"
                    onClick={() => void start(lastBrief)}
                    disabled={running}
                  >
                    Regenerate
                  </Button>
                )}
              </div>
              <AgentTimeline events={stream.events} finished={!!stream.done} />
              {stream.error && (
                <ErrorState
                  className="mt-3"
                  error={stream.error}
                  onRetry={lastBrief ? () => void start(lastBrief) : undefined}
                />
              )}
            </div>
          )}

          {stream.done?.content_id && (
            <ResultPanel contentId={stream.done.content_id} runId={job?.run_id ?? null} />
          )}
        </Card>
        <div className="grid min-w-0 grid-cols-1 gap-3 min-[950px]:sticky min-[950px]:top-20 min-[950px]:self-start">
          <CreativePreview item={generated} running={running} />
          {!generated && <RecentPosts />}
        </div>
      </div>
    </>
  )
}
