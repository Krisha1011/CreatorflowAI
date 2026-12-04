import { Link } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import { Button, Card, CardTitle, Tag, type TagTone, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatDateTime } from '@/lib/format'
import { can } from '@/lib/permissions'
import { useSubmitCampaign } from '@/lib/queries'
import type { Campaign, CampaignReviewState } from '@/lib/types'
import { Arrow } from '@/components/ui/Arrow'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

const REVIEW_STATE: Record<CampaignReviewState, { label: string; tone: TagTone }> = {
  not_sent: { label: 'Not sent for review', tone: 'gray' },
  in_review: { label: 'In review', tone: 'amber' },
  changes_requested: { label: 'Changes requested', tone: 'red' },
  approved: { label: 'Approved', tone: 'sage' },
}

export function ReviewStateTag({ state }: { state: CampaignReviewState }) {
  const s = REVIEW_STATE[state]
  return <Tag tone={s.tone}>{s.label}</Tag>
}

/** The editor sends every draft of the campaign for review in one step. */
export function SendCampaignButton({
  campaign,
  className,
}: {
  campaign: Campaign
  className?: string
}) {
  const submit = useSubmitCampaign()
  const n = campaign.draft_count
  const drafting = campaign.run_status === 'queued' || campaign.run_status === 'running'
  const blocked = campaign.blocked_count > 0

  async function send() {
    try {
      await submit.mutateAsync(campaign.id)
      toast.success(`Sent “${campaign.name}” for review`, {
        description: `${plural(n, 'post')} went to the reviewers as one campaign.`,
      })
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not send the campaign for review')
    }
  }

  return (
    <Button
      className={className}
      onClick={() => void send()}
      loading={submit.isPending}
      disabled={!n || blocked || drafting}
      title={
        drafting
          ? 'Wait until the agents finish drafting'
          : blocked
            ? 'Fix the validation errors first'
            : undefined
      }
    >
      Send campaign for review ({plural(n, 'post')})
    </Button>
  )
}

/**
 * Where the campaign stands in review and what happens next. A campaign is sent for
 * review and approved (or sent back) as one package, never post by post.
 */
export function CampaignReviewCard({
  campaign: c,
  className,
}: {
  campaign: Campaign
  className?: string
}) {
  const ws = useActiveWorkspace()
  const tz = ws?.timezone
  const canSend = can(ws?.role, 'content.submit')
  const canReview = can(ws?.role, 'content.review')
  if (!c.draft_count && !c.in_review_count && !c.approved_count) return null

  const sendButton = canSend && c.draft_count > 0 && <SendCampaignButton campaign={c} />
  const blockedNote = c.blocked_count > 0 && (
    <p className="m-0 text-[12.5px] text-red-ink">
      {plural(c.blocked_count, 'post')} still {c.blocked_count === 1 ? 'has' : 'have'} validation
      errors. Open {c.blocked_count === 1 ? 'it' : 'them'} below and fix the text first.
    </p>
  )

  return (
    <Card role="region" aria-label="Campaign review" className={cn('mt-4', className)}>
      <CardTitle title="Campaign review" action={<ReviewStateTag state={c.review_state} />} />
      <div className="grid gap-2 text-[13px]">
        {c.review_state === 'not_sent' && (
          <>
            <p className="m-0">
              {plural(c.draft_count, 'draft')} ready. Check them, then send the whole campaign for
              review: reviewers see all its posts together and approve them as one campaign.
            </p>
            {blockedNote}
          </>
        )}
        {c.review_state === 'in_review' && (
          <>
            <p className="m-0">
              Sent for review{c.submitted_at ? ` ${formatDateTime(c.submitted_at, tz)}` : ''}:{' '}
              {plural(c.in_review_count, 'post')} waiting for a reviewer.
              {c.draft_count > c.sent_back_count &&
                ` ${plural(c.draft_count - c.sent_back_count, 'new draft')} can go with ${c.draft_count === 1 ? 'it' : 'them'}.`}
            </p>
            {c.sent_back_count > 0 && (
              <p className="m-0 font-bold text-amber-ink">
                The reviewer sent {plural(c.sent_back_count, 'post')} back for changes
                {can(ws?.role, 'content.submit') && (
                  <>
                    {' '}
                    (see{' '}
                    <Link to="/content?tab=changes" className="text-primary-ink">
                      Changes requested
                    </Link>
                    )
                  </>
                )}
                . Revise {c.sent_back_count === 1 ? 'it' : 'them'}, then send{' '}
                {c.sent_back_count === 1 ? 'it' : 'them'} with the campaign.
              </p>
            )}
            {canReview && (
              <Link
                to={`/approvals/campaigns/${c.id}`}
                className="text-[13px] font-bold text-primary-ink no-underline"
              >
                Review campaign <Arrow />
              </Link>
            )}
          </>
        )}
        {c.review_state === 'changes_requested' && (
          <>
            {c.review_comment && c.sent_back_count === c.draft_count && (
              <blockquote className="m-0 rounded-sm border-l-4 border-amber-ink bg-amber-soft px-3 py-2">
                <span className="block text-[11.5px] font-bold text-amber-ink">
                  Change requested
                </span>
                {c.review_comment}
              </blockquote>
            )}
            <p className="m-0">
              The campaign came back with {plural(c.draft_count, 'draft')}. Revise them
              {can(ws?.role, 'content.submit') && (
                <>
                  {' '}
                  (
                  <Link to="/content?tab=changes" className="font-bold text-primary-ink">
                    Changes requested
                  </Link>{' '}
                  has Revise with AI)
                </>
              )}
              , then send the campaign for review again.
            </p>
            {blockedNote}
          </>
        )}
        {c.review_state === 'approved' && (
          <p className="m-0">
            Approved{c.reviewed_at ? ` ${formatDateTime(c.reviewed_at, tz)}` : ''}:{' '}
            {plural(c.approved_count, 'post')} ready to schedule on the{' '}
            <Link to="/calendar" className="font-bold text-primary-ink">
              Calendar
            </Link>
            .
          </p>
        )}
        {sendButton && <div>{sendButton}</div>}
      </div>
    </Card>
  )
}
