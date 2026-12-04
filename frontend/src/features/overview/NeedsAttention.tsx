import {
  BadgeCheck,
  CalendarPlus,
  ChevronRight,
  ListTodo,
  Megaphone,
  PartyPopper,
  PenLine,
  Send,
  Undo2,
  type LucideIcon,
} from 'lucide-react'
import { Link } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import { Card, CardTitle, SkeletonCard } from '@/components/ui'
import { isDue, useSolo } from '@/lib/flow'
import { can } from '@/lib/permissions'
import { useCampaigns, useContentList } from '@/lib/queries'

interface Task {
  key: string
  icon: LucideIcon
  tone: string
  text: string
  to: string
  cta: string
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Home: the few things this person should do now, each with one button. */
export function NeedsAttention() {
  const ws = useActiveWorkspace()
  const solo = useSolo()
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

  // Scheduled posts whose time has come: shared from the owner's phone, then marked posted.
  const due = items.filter((i) => isDue(i))
  const reviewTo = role === 'reviewer' ? '/approvals' : '/content?tab=review'

  const tasks: Task[] = []
  if (can(role, 'content.post') && due.length) {
    const [only] = due
    tasks.push({
      key: 'due',
      icon: Send,
      tone: 'bg-amber-soft text-amber-ink',
      text:
        due.length === 1
          ? `“${only.title}” is due: post it from your phone, then tap I posted it`
          : `${due.length} posts are due: post them from your phone, then tap I posted it`,
      to: due.length === 1 ? `/content?tab=scheduled&open=${only.id}` : '/content?tab=scheduled',
      cta: 'Post now',
    })
  }
  if (can(role, 'content.review') && campaignsInReview.length) {
    const [only] = campaignsInReview
    tasks.push({
      key: 'campaigns',
      icon: Megaphone,
      tone: 'bg-primary-soft text-primary-ink',
      text:
        campaignsInReview.length === 1
          ? `Campaign “${only.name}” (${plural(only.in_review_count, 'post', 'posts')}) is waiting for your review`
          : `${campaignsInReview.length} campaigns are waiting for your review`,
      to: campaignsInReview.length === 1 ? `/approvals/campaigns/${only.id}` : reviewTo,
      cta: 'Review campaign',
    })
  }
  if (can(role, 'content.review') && inReview) {
    tasks.push({
      key: 'review',
      icon: BadgeCheck,
      tone: 'bg-amber-soft text-amber-ink',
      text: `${plural(inReview, 'post is', 'posts are')} waiting for your review`,
      to: reviewTo,
      cta: 'Review now',
    })
  }
  if (can(role, 'content.submit') && !solo && sentBack) {
    tasks.push({
      key: 'sent-back',
      icon: Undo2,
      tone: 'bg-rose-soft text-rose-ink',
      text: `${plural(sentBack, 'draft was', 'drafts were')} sent back with reviewer comments`,
      to: '/content?tab=changes',
      cta: 'Fix it',
    })
  }
  if (can(role, 'content.submit') && campaignsToSend.length) {
    const [only] = campaignsToSend
    tasks.push({
      key: 'campaigns-to-send',
      icon: Megaphone,
      tone: 'bg-primary-soft text-primary-ink',
      text:
        campaignsToSend.length === 1
          ? `Campaign “${only.name}” has ${plural(only.draft_count, 'draft', 'drafts')} ready to send for review`
          : `${campaignsToSend.length} campaigns have drafts ready to send for review`,
      to: campaignsToSend.length === 1 ? `/campaigns/${only.id}` : '/campaigns',
      cta: 'Check & send',
    })
  }
  // Owners approve their own drafts; editors send theirs for review.
  const approvesOwn = can(role, 'content.review')
  if (can(role, 'content.submit') && drafts) {
    tasks.push({
      key: 'drafts',
      icon: PenLine,
      tone: 'bg-subtle text-ink-soft',
      text: approvesOwn
        ? `${plural(drafts, 'draft is', 'drafts are')} waiting for your approval`
        : `${plural(drafts, 'draft is', 'drafts are')} not sent for review yet`,
      to: '/content?tab=draft',
      cta: 'Open drafts',
    })
  }
  // Approved posts wait for a time; the people who plan the calendar pick it.
  if (can(role, 'calendar.plan') && ready) {
    tasks.push({
      key: 'ready',
      icon: CalendarPlus,
      tone: 'bg-sage-soft text-sage-ink',
      text: `${plural(ready, 'post is', 'posts are')} approved: pick a time to post`,
      to: '/content?tab=approved',
      cta: 'Schedule',
    })
  }

  return (
    <Card role="region" aria-label="To do">
      <CardTitle title="To do" icon={<ListTodo />} tone="amber" />
      {isPending ? (
        <SkeletonCard lines={2} className="border-0 p-0 shadow-none" />
      ) : tasks.length ? (
        <ul className="cf-stagger m-0 grid list-none gap-2 p-0">
          {tasks.map((t) => {
            const Icon = t.icon
            return (
              <li
                key={t.key}
                className="group flex flex-wrap items-center gap-3 rounded-[14px] border border-transparent bg-subtle/70 px-3 py-2.5 text-[13.5px] transition-[transform,background-color,border-color] duration-200 hover:translate-x-0.5 hover:border-line hover:bg-paper"
              >
                <span
                  aria-hidden
                  className={`grid size-9 shrink-0 place-items-center rounded-[11px] ${t.tone}`}
                >
                  <Icon className="size-[18px]" strokeWidth={1.8} />
                </span>
                <span className="min-w-0 flex-1">{t.text}</span>
                <Link
                  to={t.to}
                  className="inline-flex items-center gap-1 rounded-[10px] px-2.5 py-1.5 text-[13px] font-semibold text-primary-ink no-underline transition-colors hover:bg-primary-soft"
                >
                  {t.cta}
                  <ChevronRight
                    aria-hidden
                    className="size-4 transition-transform duration-200 group-hover:translate-x-0.5"
                  />
                </Link>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="m-0 flex items-center gap-2 text-[13.5px] text-muted">
          <PartyPopper aria-hidden className="size-4 text-sage-ink" strokeWidth={1.8} />
          You&apos;re all caught up.
        </p>
      )}
    </Card>
  )
}
