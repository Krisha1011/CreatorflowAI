import { Check, Clapperboard, Film, Lightbulb, Sparkles, Trash2, Upload } from 'lucide-react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import {
  Button,
  Card,
  CardTitle,
  EmptyState,
  ErrorState,
  PageHeader,
  SkeletonCard,
  Tag,
  toast,
} from '@/components/ui'
import { CreateTabs } from '@/features/studio/CreateTabs'
import { ApiError } from '@/lib/api'
import { formatRelative } from '@/lib/format'
import { useActiveBrand } from '@/lib/queries'
import { Arrow } from '@/components/ui/Arrow'
import { useDeleteReel, useReel, useReels } from './api'
import { clock } from './editList'
import { ReelEditor } from './ReelEditor'
import { ReelUpload } from './ReelUpload'
import type { Reel } from './types'

function stateOf(r: Reel): { label: string; tone: 'gray' | 'amber' | 'sage' | 'red' } {
  if (r.status === 'failed' || r.render_status === 'failed')
    return { label: 'Problem', tone: 'red' }
  if (r.status !== 'ready') return { label: 'Getting ready', tone: 'amber' }
  if (r.render_status === 'queued' || r.render_status === 'rendering')
    return { label: 'Being made', tone: 'amber' }
  if (r.render_status === 'done') return { label: 'Made', tone: 'sage' }
  return { label: 'Editing', tone: 'gray' }
}

function RecentReels({ brandId }: { brandId: string }) {
  const { data, isPending, error, refetch } = useReels(brandId)
  const del = useDeleteReel()
  if (isPending) return <SkeletonCard lines={3} />
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />
  if (!data.length) {
    return (
      <p className="m-0 text-[13px] text-muted">
        Reels you start show up here, so you can finish them later.
      </p>
    )
  }
  return (
    <ul className="m-0 list-none p-0">
      {data.map((r) => {
        const s = stateOf(r)
        const pic = r.cover_url ?? r.clips.find((c) => c.thumb_urls.length)?.thumb_urls[0]
        return (
          <li
            key={r.id}
            className="flex items-center gap-3 border-b border-line py-2.5 last:border-0"
          >
            <span className="grid h-14 w-10 shrink-0 place-items-center overflow-hidden rounded-md bg-subtle">
              {pic ? (
                <img src={pic} alt="" className="size-full object-cover" />
              ) : (
                <Film aria-hidden className="size-4 text-muted" />
              )}
            </span>
            <Link to={`/studio/reel/${r.id}`} className="min-w-0 flex-1 no-underline">
              <b className="block truncate text-[13.5px] font-medium text-ink">{r.title}</b>
              <span className="text-[12px] text-muted">
                {r.clips.length} {r.clips.length === 1 ? 'clip' : 'clips'}
                {r.duration ? ` · ${clock(r.duration)}` : ''} · {formatRelative(r.updated_at)}
              </span>
            </Link>
            <Tag tone={s.tone}>{s.label}</Tag>
            {!r.content_id && (
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Delete ${r.title}`}
                onClick={() =>
                  del.mutate(r.id, {
                    onError: (e) =>
                      toast.error(e instanceof ApiError ? e.message : 'Could not delete it.'),
                  })
                }
              >
                <Trash2 aria-hidden />
              </Button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** AI create → Reel: upload phone videos, and the list of reels in progress. */
const TIPS = [
  'Upload the original from your camera roll. Videos sent through WhatsApp or saved from Instagram are shrunk and look soft.',
  'Film upright (9:16) in good light; 1080p or more is best.',
  'Keep the first 3 seconds strong: that is where the hook shows.',
  'Several short clips beat one long one: cut between them with a transition.',
]

/** Beside the upload: what makes a reel look sharp on Instagram. */
function ReelTips() {
  return (
    <Card>
      <CardTitle title="Tips for sharp reels" icon={<Lightbulb />} tone="amber" />
      <ul className="m-0 grid list-none gap-2 p-0 text-[12.5px] text-ink-soft">
        {TIPS.map((t) => (
          <li key={t} className="flex items-start gap-2">
            <Check aria-hidden className="mt-0.5 size-3.5 shrink-0 text-sage-ink" />
            {t}
          </li>
        ))}
      </ul>
    </Card>
  )
}

export function ReelStartPage() {
  const { brand, isPending, error, refetch } = useActiveBrand()
  const navigate = useNavigate()
  return (
    <>
      <PageHeader title="AI create" icon={<Sparkles />} />
      <CreateTabs />
      {isPending ? (
        <SkeletonCard lines={4} />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : !brand ? (
        <EmptyState
          title="Set up a brand first"
          description="The AI needs your brand voice to write the post text."
          action={
            <Link to="/brands" className="text-[13px] font-semibold text-primary-ink">
              Set up your brand <Arrow />
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 items-start gap-3 min-[950px]:grid-cols-[1.25fr_1fr]">
          <Card className="min-w-0">
            <CardTitle
              title="Make a reel from your videos"
              subtitle="Trim, add a look and a hook. The AI writes the post text from what it sees and hears."
              icon={<Upload />}
            />
            <ReelUpload
              brandId={brand.id}
              onStarted={(r) => void navigate(`/studio/reel/${r.id}`)}
            />
          </Card>
          <div className="grid min-w-0 gap-3">
            <Card className="min-w-0">
              <CardTitle title="Your reels" icon={<Clapperboard />} tone="rose" />
              <RecentReels brandId={brand.id} />
            </Card>
            <ReelTips />
          </div>
        </div>
      )}
    </>
  )
}

/** One reel: waiting for previews, a problem, or the editor. */
export function ReelEditPage() {
  const { id } = useParams()
  const { data: reel, isPending, error, refetch } = useReel(id)
  return (
    <>
      <PageHeader title="AI create" icon={<Sparkles />} />
      <CreateTabs />
      {isPending ? (
        <SkeletonCard lines={6} />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : reel.kind === 'ai' && reel.status !== 'ready' ? (
        // An AI reel still being written or made opens on its own page.
        <Navigate to={`/studio/ai-reel/${reel.id}`} replace />
      ) : reel.status === 'failed' ? (
        <EmptyState
          title="We couldn't open these videos"
          description={reel.error ?? 'Something went wrong with the upload.'}
          action={
            <Link to="/studio/reel" className="text-[13px] font-semibold text-primary-ink">
              Upload again <Arrow />
            </Link>
          }
        />
      ) : reel.status !== 'ready' ? (
        <Card role="status" className="grid place-items-center py-12 text-center">
          <span
            aria-hidden
            className="mb-3 size-7 animate-spin rounded-full border-[3px] border-primary border-t-transparent"
          />
          <b className="text-[15px]">Getting your videos ready…</b>
          <p className="mt-1 mb-0 text-[13px] text-muted">
            Making quick preview copies. This takes a few seconds per clip.
          </p>
        </Card>
      ) : (
        <ReelEditor key={reel.id} reel={reel} />
      )}
    </>
  )
}
