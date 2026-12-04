import { Compass } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import {
  AIHighlight,
  Button,
  Card,
  CardTitle,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  PageHeader,
  SkeletonCard,
  StatusBadge,
  Tag,
  Textarea,
  toast,
} from '@/components/ui'
import { ReviewStateTag } from '@/features/campaigns/CampaignReview'
import { ContentDrawer, type DrawerTab } from '@/features/content/ContentDrawer'
import { PostThumb } from '@/features/content/PostImages'
import { ApiError } from '@/lib/api'
import { DEFAULT_TZ, FORMAT_LABEL, PLATFORM_LABEL, formatDate, formatDateTime } from '@/lib/format'
import { can } from '@/lib/permissions'
import { useCampaign, useCampaignDecision, useContentAction, useContentList } from '@/lib/queries'
import type { ContentItem } from '@/lib/types'
import { ValidationSummary } from './ValidationSummary'
import { ArrowBack } from '@/components/ui/Arrow'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

const BackLink = () => (
  <Link to="/approvals" className="text-[13px] font-bold text-primary-ink no-underline">
    <ArrowBack /> To review
  </Link>
)

/**
 * A reviewer looks at one campaign as a whole: its brief, plan and every post. One post
 * that needs work can go back on its own (with its own comment); the decision then
 * approves the rest, or sends the whole campaign back with one comment.
 */
export function CampaignReviewPage() {
  const { id } = useParams()
  const ws = useActiveWorkspace()
  const tz = ws?.timezone ?? DEFAULT_TZ
  const campaign = useCampaign(id)
  const content = useContentList({ campaign_id: id })
  const decide = useCampaignDecision()
  const [open, setOpen] = useState<{ id: string; tab: DrawerTab } | null>(null)
  const [changesOpen, setChangesOpen] = useState(false)
  const [comment, setComment] = useState('')
  const act = useContentAction()
  const [postFor, setPostFor] = useState<ContentItem | null>(null)
  const [postComment, setPostComment] = useState('')
  const canReview = can(ws?.role, 'content.review')

  if (campaign.isPending) return <SkeletonCard lines={6} />
  if (campaign.error) {
    if (campaign.error instanceof ApiError && campaign.error.status === 404) {
      return (
        <EmptyState
          icon={<Compass />}
          title="Campaign not found"
          description="It may have been deleted, or it belongs to another workspace."
          action={<BackLink />}
        />
      )
    }
    return <ErrorState error={campaign.error} onRetry={() => void campaign.refetch()} />
  }

  const c = campaign.data
  const items = content.data ?? []
  const waiting = items.filter((i) => i.status === 'in_review')
  const withErrors = waiting.filter((i) => i.validation.errors.length > 0).length
  const sentBack = items.filter((i) => i.status === 'draft' && i.review_comment)
  const inReview = c.review_state === 'in_review'

  async function sendPostBack(item: ContentItem, note: string) {
    try {
      await act.mutateAsync({ id: item.id, action: 'request-changes', comment: note })
      toast.success(`Sent “${item.title}” back to the editor`, {
        description: 'The other posts stay in review.',
      })
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not send the post back')
    }
  }

  async function send(action: 'approve' | 'request-changes', note?: string) {
    try {
      await decide.mutateAsync({ id: c.id, action, comment: note })
      toast.success(
        action === 'approve'
          ? `Approved “${c.name}”: ${plural(waiting.length, 'post')} ready to schedule`
          : `Sent “${c.name}” back to the editor`,
      )
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not send your decision')
    }
  }

  return (
    <>
      <div className="mb-2">
        <BackLink />
      </div>
      <PageHeader
        eyebrow="Campaign review"
        title={c.name}
        subtitle={`${c.objective} · ${formatDate(c.start_date, tz)} – ${formatDate(c.end_date, tz)}`}
        action={<ReviewStateTag state={c.review_state} />}
      />

      <section
        aria-label="Decision"
        className="mb-4 rounded-lg border border-amber-ink/30 bg-amber-soft p-4"
      >
        {inReview ? (
          <>
            <h2 className="m-0 text-[14px] font-bold text-amber-ink">
              {plural(waiting.length, 'post')} waiting for your decision
            </h2>
            <p className="mt-1 mb-3 text-[13px]">
              Sent for review{c.submitted_at ? ` ${formatDateTime(c.submitted_at, tz)}` : ''}. Read
              every post below (you can polish wording). If one post needs work, use{' '}
              <b>Request changes</b> on that post: only it goes back to the editor. Then approve the
              rest, or send the whole campaign back.
            </p>
            {sentBack.length > 0 && (
              <p className="mt-0 mb-3 text-[13px] font-bold text-amber-ink">
                {plural(sentBack.length, 'post')} sent back to the editor;{' '}
                {sentBack.length === 1 ? 'it comes' : 'they come'} back here when the campaign is
                sent again.
              </p>
            )}
            {canReview ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() => void send('approve')}
                  loading={decide.isPending && decide.variables?.action === 'approve'}
                  disabled={withErrors > 0}
                  title={withErrors ? 'Fix the validation errors before approving' : undefined}
                >
                  {sentBack.length
                    ? `Approve the other ${plural(waiting.length, 'post')}`
                    : `Approve campaign (${plural(waiting.length, 'post')})`}
                </Button>
                <Button variant="ghost" onClick={() => setChangesOpen(true)}>
                  Send whole campaign back
                </Button>
              </div>
            ) : (
              <p className="m-0 text-[12.5px] text-muted">Only reviewers and owners can decide.</p>
            )}
            {withErrors > 0 && (
              <p className="mt-2 mb-0 text-[12.5px] text-red-ink">
                {plural(withErrors, 'post')} {withErrors === 1 ? 'has' : 'have'} validation errors:
                fix the wording, or send {withErrors === 1 ? 'that post' : 'those posts'} back.
              </p>
            )}
          </>
        ) : (
          <p className="m-0 text-[13px]">
            {c.review_state === 'not_sent'
              ? "The editor hasn't sent this campaign for review yet."
              : c.review_state === 'approved'
                ? `Approved${c.reviewed_at ? ` ${formatDateTime(c.reviewed_at, tz)}` : ''}. Nothing is waiting for review.`
                : `${plural(sentBack.length, 'post')} sent back for changes${
                    c.approved_count ? ` and ${plural(c.approved_count, 'post')} approved` : ''
                  }${c.reviewed_at ? ` (${formatDateTime(c.reviewed_at, tz)})` : ''}. ${
                    sentBack.length === 1 ? 'It comes' : 'They come'
                  } back here when the editor sends the campaign again; each post shows its comment below.`}
          </p>
        )}
      </section>

      <div className="grid grid-cols-1 gap-4 min-[950px]:grid-cols-[1fr_1.4fr]">
        <Card>
          <CardTitle title="Brief" />
          <p className="m-0 text-[13px]">{c.audience_message}</p>
          <div className="mt-3 flex flex-wrap gap-1">
            {c.channels.map((ch) => (
              <Tag key={ch} tone="gray">
                {PLATFORM_LABEL[ch]}
              </Tag>
            ))}
          </div>
          {c.strategy && (
            <AIHighlight title="Strategy:" className="mt-3">
              <b>{c.strategy.theme || 'Campaign plan'}</b>
              {c.strategy.pillars.length > 0 && (
                <span className="mt-1 flex flex-wrap gap-1">
                  {c.strategy.pillars.map((p) => (
                    <Tag key={p}>{p}</Tag>
                  ))}
                </span>
              )}
            </AIHighlight>
          )}
        </Card>

        <Card>
          <CardTitle title={`Posts in this campaign (${items.length})`} />
          {content.isPending ? (
            <SkeletonCard lines={4} className="border-0 p-0 shadow-none" />
          ) : content.error ? (
            <ErrorState error={content.error} onRetry={() => void content.refetch()} />
          ) : !items.length ? (
            <p className="m-0 text-[13px] text-muted">No posts in this campaign yet.</p>
          ) : (
            <ul aria-label="Campaign posts" className="m-0 list-none p-0">
              {items.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center gap-3 border-b border-line py-3 last:border-0"
                >
                  <PostThumb item={item} size={48} />
                  <div className="min-w-0 flex-1">
                    <b className="block truncate text-[13px]">{item.title}</b>
                    <span className="block text-[11.5px] text-muted">
                      {FORMAT_LABEL[item.format]} · {PLATFORM_LABEL[item.platform]}
                      {item.scheduled_at ? ` · ${formatDateTime(item.scheduled_at, tz)}` : ''}
                    </span>
                    <div className="mt-1">
                      <ValidationSummary item={item} />
                    </div>
                    {item.status === 'draft' && item.review_comment && (
                      <p className="mt-1 mb-0 rounded-sm bg-amber-soft px-2 py-1 text-[12.5px] text-amber-ink">
                        <b>Sent back:</b> {item.review_comment}
                      </p>
                    )}
                  </div>
                  <StatusBadge status={item.status} />
                  <Button
                    size="sm"
                    variant="light"
                    onClick={() => setOpen({ id: item.id, tab: 'edit' })}
                    aria-label={`Read ${item.title}`}
                  >
                    Read
                  </Button>
                  <Button
                    size="sm"
                    variant="light"
                    onClick={() => setOpen({ id: item.id, tab: 'preview' })}
                    aria-label={`Preview ${item.title}`}
                    title="See how the post will look on its platform"
                  >
                    Preview
                  </Button>
                  {canReview && item.status === 'in_review' && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setPostFor(item)}
                      aria-label={`Request changes on ${item.title}`}
                    >
                      Request changes
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <ContentDrawer
        contentId={open?.id ?? null}
        initialTab={open?.tab}
        onClose={() => setOpen(null)}
      />

      <ConfirmDialog
        open={changesOpen}
        onOpenChange={(o) => {
          setChangesOpen(o)
          if (!o) setComment('')
        }}
        title="Send the whole campaign back"
        description={`All ${plural(waiting.length, 'post')} of “${c.name}” go back to the editor with your comment.`}
        confirmLabel="Send back"
        onConfirm={async () => {
          await send('request-changes', comment.trim() || undefined)
          setComment('')
        }}
      >
        <Field label="What should change?">
          <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} />
        </Field>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!postFor}
        onOpenChange={(o) => {
          if (!o) {
            setPostFor(null)
            setPostComment('')
          }
        }}
        title="Request changes on this post"
        description={
          postFor
            ? `Only “${postFor.title}” goes back to the editor. The other posts stay in review.`
            : undefined
        }
        confirmLabel="Send this post back"
        confirmDisabled={!postComment.trim()}
        onConfirm={async () => {
          if (!postFor) return
          await sendPostBack(postFor, postComment.trim())
          setPostComment('')
        }}
      >
        <Field label="What should change in this post?">
          <Textarea value={postComment} onChange={(e) => setPostComment(e.target.value)} rows={3} />
        </Field>
      </ConfirmDialog>
    </>
  )
}
