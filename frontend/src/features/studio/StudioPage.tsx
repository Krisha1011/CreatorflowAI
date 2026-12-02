import { Bot, Eye, Hash, ImageIcon, PenLine, ShieldCheck, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import {
  Button,
  Card,
  CardTitle,
  EmptyState,
  ErrorState,
  Note,
  PageHeader,
  RowItem,
  SkeletonCard,
  StatusBadge,
  Tag,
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
} from '@/lib/queries'
import type { ContentDetail, DraftPayload, JobRef } from '@/lib/types'
import { useJobEvents } from '@/lib/useJobEvents'
import { AgentTimeline } from './AgentTimeline'
import { BriefForm, type BriefValues } from './BriefForm'
import { StudioSteps } from './StudioSteps'
import { Arrow } from '@/components/ui/Arrow'

function CreativePreview({ item }: { item: ContentDetail | null | undefined }) {
  if (item) {
    // The real thing: how the finished post looks on its platform.
    return (
      <Card>
        <CardTitle
          title="Creative preview"
          subtitle="How the post will look"
          icon={<Eye />}
          tone="rose"
          action={<Tag tone="rose">AI draft image</Tag>}
        />
        <PostPreview item={item} />
      </Card>
    )
  }
  return (
    <Card>
      <CardTitle
        title="Creative preview"
        subtitle="Your post appears here"
        icon={<Eye />}
        tone="rose"
        action={<Tag tone="rose">AI concept</Tag>}
      />
      <div className="my-2.5 overflow-hidden rounded-md border border-line bg-paper">
        <div
          aria-hidden
          className="relative grid h-[150px] place-items-center overflow-hidden bg-[radial-gradient(120%_90%_at_20%_15%,var(--color-glow-3),transparent_60%),radial-gradient(90%_80%_at_85%_90%,var(--color-glow-1),transparent_60%),var(--color-glow-2)]"
        >
          <ImageIcon className="size-9 text-on-primary/90" strokeWidth={1.5} />
          <span className="absolute inset-0 animate-shimmer bg-linear-to-r from-transparent via-white/20 to-transparent bg-size-[200%_100%]" />
        </div>
        <div className="p-3.5">
          <b className="block text-[14px] font-semibold">Small details. Better product photos.</b>
          <p className="my-1.5 text-[12.5px] text-muted">
            Your post appears here with its finished image once it's generated.
          </p>
          <div className="flex flex-wrap gap-1">
            {['#CreativeTips', '#BrandBuilding'].map((h) => (
              <Tag key={h}>{h}</Tag>
            ))}
          </div>
        </div>
      </div>
      <RowItem
        icon={<PenLine />}
        title="Caption and hook"
        subtitle="Opening line, body copy and call to action."
      />
      <RowItem
        icon={<Hash />}
        title="Hashtag suggestions"
        subtitle="Relevant topic and audience discovery terms."
      />
      <RowItem
        icon={<ImageIcon />}
        title="Finished image"
        subtitle="An AI scene around your real product photo, with your logo placed by the app."
      />
      <Note>
        Drafts are written by Gemini from this brand's profile and documents, checked against its
        rules, and need a reviewer's approval before anything is published.
      </Note>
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

function DraftEditor({ item, runId }: { item: ContentDetail; runId: string | null }) {
  const edit = useEditContent(item.id)
  const act = useContentAction()
  const [draft, setDraft] = useState<DraftPayload>(item.current)
  const [drawerOpen, setDrawerOpen] = useState(false)

  const dirty = JSON.stringify(draft) !== JSON.stringify(item.current)
  const editable = item.status === 'draft'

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
      <div className="flex flex-wrap gap-2">
        <Button
          variant="light"
          disabled={!dirty}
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
          Save draft
        </Button>
        {item.status === 'draft' && (
          <Button
            disabled={dirty || item.validation.errors.length > 0}
            title={
              dirty
                ? 'Save your edits first'
                : item.validation.errors.length
                  ? 'Fix validation errors first'
                  : undefined
            }
            loading={act.isPending}
            onClick={async () => {
              try {
                await act.mutateAsync({ id: item.id, action: 'submit' })
                toast.success('Sent for review')
              } catch (e) {
                toast.error(e instanceof ApiError ? e.message : 'Could not send for review')
              }
            }}
          >
            Send for review
          </Button>
        )}
        <Button variant="ghost" onClick={() => setDrawerOpen(true)}>
          Open in editor
        </Button>
      </div>
      <ContentDrawer contentId={drawerOpen ? item.id : null} onClose={() => setDrawerOpen(false)} />
    </section>
  )
}

export function StudioPage() {
  const { brand, isPending: brandsPending, error: brandsError, refetch } = useActiveBrand()
  const products = (useBrandAssets(brand?.id).data ?? []).filter((a) => a.kind === 'product')
  const generate = useGenerate()
  const [lastBrief, setLastBrief] = useState<BriefValues | null>(null)
  const [job, setJob] = useState<JobRef | null>(null)
  const stream = useJobEvents(job?.job_id ?? null)
  const { data: generated } = useContent(stream.done?.content_id)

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
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not start generation')
    }
  }

  const running = generate.isPending || stream.running
  // Which "how it works" step is lit: brief, agents working, or the finished draft.
  const step = stream.done?.content_id ? 2 : job || running ? 1 : 0

  return (
    <>
      <PageHeader
        eyebrow="One brief. Multiple creative outputs."
        title="AI Content Studio"
        subtitle="Write one brief; the AI drafts the post and its image in your brand voice."
        icon={<Sparkles />}
        action={
          <Tag tone="sage">
            <ShieldCheck aria-hidden className="size-3.5" />
            Uses your brand memory
          </Tag>
        }
      />
      <StudioSteps current={step} />
      <div className="grid grid-cols-1 gap-4 min-[950px]:grid-cols-[1.25fr_1fr]">
        <Card className="min-w-0">
          <CardTitle title="Content brief" subtitle="Tell the AI what to make" icon={<PenLine />} />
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
                  Open Brand Studio <Arrow />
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
              <BriefForm
                onSubmit={start}
                submitting={running}
                products={products.map((p) => ({ id: p.id, name: p.name }))}
              />
            </>
          )}

          {job && (
            <div className="mt-4">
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
        <div className="min-w-0">
          <CreativePreview item={generated} />
        </div>
      </div>
    </>
  )
}
