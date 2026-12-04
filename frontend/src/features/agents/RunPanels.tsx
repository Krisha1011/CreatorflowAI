import { CircleCheck } from 'lucide-react'
import { Arrow, Spark } from '@/components/ui/Arrow'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import {
  AIHighlight,
  Button,
  Card,
  CardTitle,
  ConfirmDialog,
  Field,
  Note,
  StatusBadge,
  Tag,
  Textarea,
  toast,
} from '@/components/ui'
import { CampaignReviewCard } from '@/features/campaigns/CampaignReview'
import { ContentDrawer } from '@/features/content/ContentDrawer'
import { PostThumb } from '@/features/content/PostImages'
import { ApiError } from '@/lib/api'
import { FORMAT_LABEL, PLATFORM_LABEL, formatDateTime } from '@/lib/format'
import { can, canSee } from '@/lib/permissions'
import {
  useCampaign,
  useInvalidateContent,
  useReviseWithAI,
  useRunDecision,
  useScheduleRun,
} from '@/lib/queries'
import type { WorkflowRunDetail } from '@/lib/types'

/** A campaign run pauses until its campaign is reviewed: sent by the editor, then
 * approved or sent back as a whole by a reviewer. */
function CampaignRunPanel({ run, campaignId }: { run: WorkflowRunDetail; campaignId: string }) {
  const ws = useActiveWorkspace()
  const { data: campaign } = useCampaign(campaignId)
  if (run.status !== 'awaiting_approval' || !campaign) return null
  return (
    <>
      <CampaignReviewCard campaign={campaign} />
      {canSee(ws?.role, 'campaigns') && (
        <Link
          to={`/campaigns/${campaign.id}`}
          className="mt-2 inline-block text-[13px] font-bold text-primary-ink no-underline"
        >
          Open the campaign “{campaign.name}” <Arrow />
        </Link>
      )}
    </>
  )
}

/** Paused campaign: approve every draft (resumes to scheduling) or send them back. */
export function ApprovalPanel({ run }: { run: WorkflowRunDetail }) {
  if (run.campaign_id) return <CampaignRunPanel run={run} campaignId={run.campaign_id} />
  return <LegacyApprovalPanel run={run} />
}

/** Runs from before campaign review: decided on the run itself. */
function LegacyApprovalPanel({ run }: { run: WorkflowRunDetail }) {
  const ws = useActiveWorkspace()
  const decide = useRunDecision()
  const [changesOpen, setChangesOpen] = useState(false)
  const [comment, setComment] = useState('')
  const canReview = can(ws?.role, 'content.review')
  if (run.status !== 'awaiting_approval') return null

  async function send(action: 'approve' | 'request-changes', note?: string) {
    try {
      await decide.mutateAsync({ id: run.id, action, comment: note })
      toast.success(
        action === 'approve'
          ? 'Approved: the agents are proposing a schedule'
          : 'Sent back to the authors',
      )
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not send your decision')
    }
  }

  const clean = run.drafts.filter((d) => d.status === 'in_review').length
  return (
    <section
      aria-label="Approval"
      className="mt-4 rounded-lg border border-amber-ink/30 bg-amber-soft p-4"
    >
      <h2 className="m-0 text-[14px] font-bold text-amber-ink">Waiting for your approval</h2>
      <p className="mt-1 mb-3 text-[13px]">
        The agents drafted {run.drafts.length} post{run.drafts.length === 1 ? '' : 's'}
        {clean < run.drafts.length
          ? ` (${run.drafts.length - clean} still have validation errors and stay as drafts)`
          : ''}
        . Read them below, then approve to continue to scheduling.
      </p>
      {canReview ? (
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => void send('approve')}
            loading={decide.isPending && decide.variables?.action === 'approve'}
          >
            Approve all &amp; continue
          </Button>
          <Button variant="ghost" onClick={() => setChangesOpen(true)}>
            Request changes
          </Button>
        </div>
      ) : (
        <p className="m-0 text-[12.5px] text-muted">
          Only reviewers and owners can approve. A reviewer will see this in To review.
        </p>
      )}
      <ConfirmDialog
        open={changesOpen}
        onOpenChange={setChangesOpen}
        title="Request changes"
        description="Every draft goes back to its author with your comment, and this run ends."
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
    </section>
  )
}

export function StrategyCard({ run }: { run: WorkflowRunDetail }) {
  if (!run.strategy) return null
  const { theme, pillars = [], posts = [] } = run.strategy
  return (
    <AIHighlight title="Content strategy:" className="mt-4">
      <b>{theme || 'Campaign plan'}</b>
      {pillars.length > 0 && (
        <span className="ml-2 inline-flex flex-wrap gap-1 align-middle">
          {pillars.map((p) => (
            <Tag key={p}>{p}</Tag>
          ))}
        </span>
      )}
      {posts.length > 0 && (
        <span className="mt-1 block text-[12.5px]">
          Angles: {posts.map((p) => String(p.angle || '—')).join(' · ')}
        </span>
      )}
    </AIHighlight>
  )
}

export function DraftsCard({ run }: { run: WorkflowRunDetail }) {
  const ws = useActiveWorkspace()
  const [openId, setOpenId] = useState<string | null>(null)
  if (!run.drafts.length) return null
  return (
    <Card className="mt-4">
      <CardTitle
        title="Drafts from this run"
        action={<span className="text-[11.5px] text-muted">{run.drafts.length} posts</span>}
      />
      <ul aria-label="Run drafts" className="m-0 list-none p-0">
        {run.drafts.map((d) => {
          const errors = d.validation.errors.length
          return (
            <li
              key={d.id}
              className="flex flex-wrap items-center gap-3 border-b border-line py-3 last:border-0"
            >
              <PostThumb item={d} size={34} />
              <div className="min-w-0 flex-1">
                <b className="block truncate text-[13px]">{d.title}</b>
                <span className="block text-[11.5px] text-muted">
                  {FORMAT_LABEL[d.format]} · {PLATFORM_LABEL[d.platform]} · updated{' '}
                  {formatDateTime(d.updated_at, ws?.timezone)}
                </span>
              </div>
              <StatusBadge status={d.status} />
              {errors > 0 && (
                <Tag tone="red">
                  {errors} error{errors > 1 ? 's' : ''}
                </Tag>
              )}
              <Button size="sm" variant="ghost" onClick={() => setOpenId(d.id)}>
                Open
              </Button>
            </li>
          )
        })}
      </ul>
      <ContentDrawer contentId={openId} onClose={() => setOpenId(null)} />
    </Card>
  )
}

/** Campaign run sent back: the AI revises every returned draft from the comment. */
function SentBackPanel({ run }: { run: WorkflowRunDetail }) {
  const ws = useActiveWorkspace()
  const revise = useReviseWithAI()
  const refresh = useInvalidateContent()
  const [started, setStarted] = useState(0)
  const pending = run.drafts.filter(
    (d) => d.status === 'draft' && d.review_comment && !d.ai_revision,
  )
  const revised = run.drafts.filter((d) => d.status === 'draft' && d.ai_revision).length
  const qc = useQueryClient()
  const waiting = started > 0 && pending.length > 0
  // While the AI revises, re-read the run every few seconds (up to a minute).
  useEffect(() => {
    if (!waiting) return
    const timer = window.setInterval(() => {
      refresh()
      void qc.invalidateQueries({ queryKey: ['ws', ws?.id ?? null, 'runs'] })
    }, 3000)
    const stop = window.setTimeout(() => window.clearInterval(timer), 60_000)
    return () => {
      window.clearInterval(timer)
      window.clearTimeout(stop)
    }
  }, [waiting, refresh, qc, ws?.id])

  async function reviseAll() {
    let ok = 0
    for (const d of pending) {
      try {
        await revise.mutateAsync({ id: d.id })
        ok++
      } catch (e) {
        toast.error(e instanceof ApiError ? e.message : `Could not revise “${d.title}”`)
      }
    }
    setStarted(ok)
    if (ok) toast.success(`The AI is revising ${ok} draft${ok === 1 ? '' : 's'}`)
  }

  return (
    <Card className="mt-4">
      <CardTitle title="Changes requested" />
      <p className="mt-0 text-[13px]">
        {run.review_comment ? `“${run.review_comment}”` : 'The reviewer sent the drafts back.'}
      </p>
      {revised > 0 && (
        <p className="text-[12.5px] text-sage-ink">
          <CircleCheck aria-hidden className="mr-1 inline size-4 align-[-0.2em]" />
          {revised} draft{revised === 1 ? '' : 's'} revised by AI: check them in{' '}
          {can(ws?.role, 'content.submit') ? (
            <Link to="/content?tab=changes" className="font-bold text-primary-ink">
              Changes requested
            </Link>
          ) : (
            <Link to="/content?tab=draft" className="font-bold text-primary-ink">
              Content → Drafts
            </Link>
          )}{' '}
          {run.campaign_id
            ? 'and send the campaign for review again.'
            : 'and send them for review.'}
        </p>
      )}
      {can(ws?.role, 'content.submit') && pending.length > 0 && (
        <Button
          onClick={() => void reviseAll()}
          loading={revise.isPending || waiting}
          disabled={started > 0}
        >
          {started === 0 && <Spark />}
          {started > 0
            ? `Revising ${started}…`
            : `Revise ${pending.length} draft${pending.length === 1 ? '' : 's'} with AI`}
        </Button>
      )}
      <Note>
        Each draft is rewritten from the comment and saved as a new version. Nothing goes back to
        review until someone checks it and clicks Send for review.
      </Note>
    </Card>
  )
}

export function ScheduleCard({ run }: { run: WorkflowRunDetail }) {
  const ws = useActiveWorkspace()
  const schedule = useScheduleRun()
  if (!run.schedule_proposal.length) {
    if (run.approval_status === 'changes_requested') return <SentBackPanel run={run} />
    return null
  }
  const inProposal = new Set(run.schedule_proposal.map((p) => p.content_id))
  const drafts = run.drafts.filter((d) => inProposal.has(d.id))
  const waiting = drafts.filter((d) => d.status === 'approved').length
  const onCalendar = drafts.filter((d) =>
    ['scheduled', 'published', 'failed'].includes(d.status),
  ).length
  const canSchedule = can(ws?.role, 'content.submit')

  async function accept() {
    try {
      await schedule.mutateAsync(run.id)
      toast.success('Scheduled: the posts are on the Calendar')
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not schedule these posts')
    }
  }

  return (
    <Card className="mt-4">
      <CardTitle
        title="Proposed schedule"
        action={
          onCalendar ? (
            <Link to="/calendar" className="text-[13px] font-bold text-primary-ink no-underline">
              {onCalendar} on the calendar <Arrow />
            </Link>
          ) : undefined
        }
      />
      <ol aria-label="Proposed schedule" className="m-0 grid list-none gap-2 p-0">
        {run.schedule_proposal.map((p) => (
          <li
            key={p.content_id}
            className="flex flex-wrap items-center gap-3 rounded-md bg-bg px-3 py-2 text-[13px]"
          >
            <b className="w-[170px] shrink-0">{formatDateTime(p.slot, ws?.timezone)}</b>
            <span className="min-w-0 flex-1 truncate">{p.title}</span>
            <Tag>{PLATFORM_LABEL[p.platform as keyof typeof PLATFORM_LABEL] ?? p.platform}</Tag>
          </li>
        ))}
      </ol>
      {canSchedule && waiting > 0 && (
        <Button className="mt-3" onClick={() => void accept()} loading={schedule.isPending}>
          Schedule {waiting} post{waiting === 1 ? '' : 's'}
        </Button>
      )}
      <Note>
        One post a day from tomorrow, at each platform&apos;s usual best time in your workspace time
        zone. You can drag them to other days on the calendar. At each post&apos;s time the
        workspace owner is reminded to post it from their phone (Post to Instagram).
      </Note>
    </Card>
  )
}
