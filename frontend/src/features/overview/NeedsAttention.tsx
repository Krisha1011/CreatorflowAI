import { Link } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import { Card, CardTitle, SkeletonCard, Tag } from '@/components/ui'
import { ROLE_LABEL, can, canSee } from '@/lib/permissions'
import { useCampaigns, useContentList } from '@/lib/queries'

interface Task {
  key: string
  icon: string
  text: string
  to: string
  cta: string
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The few things this person should do next, based on their role and real content. */
export function NeedsAttention() {
  const ws = useActiveWorkspace()
  const { data, isPending } = useContentList()
  const campaignList = useCampaigns()
  const role = ws?.role
  if (!role) return null

  const items = data ?? []
  const campaigns = campaignList.data ?? []
  // Campaign posts are reviewed with their campaign, so they count once, as a campaign.
  const inReview = items.filter((i) => i.status === 'in_review' && !i.campaign_id).length
  const sentBack = items.filter((i) => i.status === 'draft' && i.review_comment).length
  const drafts = items.filter(
    (i) => i.status === 'draft' && !i.review_comment && !i.campaign_id,
  ).length
  const campaignsInReview = campaigns.filter((c) => c.review_state === 'in_review')
  const campaignsToSend = campaigns.filter(
    (c) => c.review_state === 'not_sent' && c.draft_count > 0,
  )
  const ready = items.filter((i) => i.status === 'approved').length

  const tasks: Task[] = []
  if (can(role, 'content.review') && campaignsInReview.length) {
    const [only] = campaignsInReview
    tasks.push({
      key: 'campaigns',
      icon: '◉',
      text:
        campaignsInReview.length === 1
          ? `Campaign “${only.name}” (${plural(only.in_review_count, 'post', 'posts')}) is waiting for your review`
          : `${campaignsInReview.length} campaigns are waiting for your review`,
      to: campaignsInReview.length === 1 ? `/approvals/campaigns/${only.id}` : '/approvals',
      cta: 'Review campaign →',
    })
  }
  if (can(role, 'content.review') && inReview) {
    tasks.push({
      key: 'review',
      icon: '✓',
      text: `${plural(inReview, 'post is', 'posts are')} waiting for your review`,
      to: '/approvals',
      cta: 'Review now →',
    })
  }
  if (can(role, 'content.submit') && sentBack) {
    tasks.push({
      key: 'sent-back',
      icon: '↩',
      text: `${plural(sentBack, 'draft was', 'drafts were')} sent back with reviewer comments`,
      to: canSee(role, 'changes') ? '/changes' : '/content?tab=draft',
      cta: 'Revise with AI →',
    })
  }
  if (can(role, 'content.submit') && campaignsToSend.length) {
    const [only] = campaignsToSend
    tasks.push({
      key: 'campaigns-to-send',
      icon: '◉',
      text:
        campaignsToSend.length === 1
          ? `Campaign “${only.name}” has ${plural(only.draft_count, 'draft', 'drafts')} ready to send for review`
          : `${campaignsToSend.length} campaigns have drafts ready to send for review`,
      to: campaignsToSend.length === 1 ? `/campaigns/${only.id}` : '/campaigns',
      cta: 'Check & send →',
    })
  }
  if (can(role, 'content.submit') && drafts) {
    tasks.push({
      key: 'drafts',
      icon: '✎',
      text: `${plural(drafts, 'draft is', 'drafts are')} not sent for review yet`,
      to: '/content?tab=draft',
      cta: 'Open drafts →',
    })
  }
  // Copying a post out to publish is for the people who create (reviewers only look).
  if (can(role, 'content.copy') && ready) {
    tasks.push({
      key: 'ready',
      icon: '★',
      text: `${plural(ready, 'post is', 'posts are')} approved and ready to post`,
      to: '/content?tab=approved',
      cta: 'Copy & post →',
    })
  }

  return (
    <Card className="mt-[18px]" role="region" aria-label="Needs your attention">
      <CardTitle
        title="Needs your attention"
        action={<Tag tone="violet">{ROLE_LABEL[role]}</Tag>}
      />
      {isPending ? (
        <SkeletonCard lines={2} className="border-0 p-0 shadow-none" />
      ) : tasks.length ? (
        <ul className="m-0 grid list-none gap-2 p-0">
          {tasks.map((t) => (
            <li
              key={t.key}
              className="flex flex-wrap items-center gap-3 rounded-md bg-bg px-3 py-2.5 text-[12px]"
            >
              <span
                aria-hidden
                className="grid size-7 place-items-center rounded-full bg-violet-soft text-violet-ink"
              >
                {t.icon}
              </span>
              <span className="min-w-0 flex-1">{t.text}</span>
              <Link to={t.to} className="text-[12px] font-bold text-violet-ink no-underline">
                {t.cta}
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-[12px] text-muted">You&apos;re all caught up. ✨</p>
      )}
    </Card>
  )
}
