import { BadgeCheck, Check, Megaphone } from 'lucide-react'
import { useState } from 'react'
import { Navigate } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import { RoleGate } from '@/app/layout/RoleGate'
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  SkeletonCard,
  Tag,
} from '@/components/ui'
import { SendCampaignButton } from '@/features/campaigns/CampaignReview'
import { ContentDrawer } from '@/features/content/ContentDrawer'
import { ReviseWithAI } from '@/features/content/ReviseWithAI'
import { FORMAT_LABEL, PLATFORM_LABEL, formatDateTime } from '@/lib/format'
import { useCampaigns, useContentList } from '@/lib/queries'
import type { Campaign, ContentItem } from '@/lib/types'
import { FormatIcon } from '@/components/ui/FormatIcon'

/** A draft the owner or a reviewer sent back counts as a change request. */
const isChangeRequest = (i: ContentItem) => i.status === 'draft' && !!i.review_comment

/** One sent-back draft: the request, the AI rewrite state, and the next step. */
function ChangeRequestRow({
  item,
  tz,
  onOpen,
  inCampaign = false,
  hideComment = false,
}: {
  item: ContentItem
  tz?: string
  onOpen: () => void
  /** Part of a campaign: it goes back for review with the campaign. */
  inCampaign?: boolean
  /** The campaign already shows this comment once, above its posts. */
  hideComment?: boolean
}) {
  const revised = item.ai_revision
  return (
    <li className="border-b border-line py-3 last:border-0">
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full flex-wrap items-center gap-2 bg-transparent p-0 text-left"
      >
        <span aria-hidden className="text-base">
          <FormatIcon format={item.format} />
        </span>
        <b className="min-w-0 flex-1 truncate text-[13px] text-ink">{item.title}</b>
        <span className="text-[11.5px] text-muted">
          {FORMAT_LABEL[item.format]} · {PLATFORM_LABEL[item.platform]} · sent back{' '}
          {formatDateTime(item.updated_at, tz)}
        </span>
      </button>
      {!hideComment && (
        <blockquote className="my-2 rounded-sm border-l-4 border-amber-ink bg-amber-soft px-3 py-2 text-[13px]">
          <span className="block text-[11.5px] font-bold text-amber-ink">Change requested</span>
          {item.review_comment}
        </blockquote>
      )}
      {revised ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Tag tone="sage">
            <Check aria-hidden className="size-3.5" strokeWidth={2.4} />
            AI revised (v{revised.version})
          </Tag>
          <span className="text-[12.5px] text-muted">
            {inCampaign
              ? 'Check the new version; it goes back with the campaign.'
              : 'Check the new version, then send it for review.'}
          </span>
          <Button size="sm" onClick={onOpen}>
            {inCampaign ? 'Check' : 'Check & send'}
          </Button>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <ReviseWithAI item={item} />
          <Button size="sm" variant="ghost" onClick={onOpen}>
            Open draft
          </Button>
        </div>
      )}
    </li>
  )
}

/** A campaign that came back: one comment, every post revised, then sent again whole. */
function CampaignGroup({
  campaign,
  items,
  tz,
  onOpen,
}: {
  campaign: Campaign | undefined
  items: ContentItem[]
  tz?: string
  onOpen: (id: string) => void
}) {
  // One comment for the whole campaign, or one per post when the reviewer sent single posts back.
  const comments = new Set(items.map((i) => i.review_comment))
  const shared = comments.size === 1 && items.length > 1 ? items[0]!.review_comment : null
  const revised = items.filter((i) => i.ai_revision).length
  return (
    <section
      aria-label={`Campaign ${campaign?.name ?? ''}`.trim()}
      className="border-b border-line py-3 last:border-0"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          aria-hidden
          className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-primary-soft text-primary-ink"
        >
          <Megaphone className="size-4" strokeWidth={1.8} />
        </span>
        <b className="min-w-0 flex-1 truncate text-[14px] text-ink">
          Campaign: {campaign?.name ?? 'Campaign'}
        </b>
        <Tag tone="amber">
          {revised} of {items.length} revised
        </Tag>
      </div>
      {shared && (
        <blockquote className="my-2 rounded-sm border-l-4 border-amber-ink bg-amber-soft px-3 py-2 text-[13px]">
          <span className="block text-[11.5px] font-bold text-amber-ink">
            Change requested for these posts
          </span>
          {shared}
        </blockquote>
      )}
      <ul className="m-0 list-none border-l-2 border-line pl-3">
        {items.map((item) => (
          <ChangeRequestRow
            key={item.id}
            item={item}
            tz={tz}
            onOpen={() => onOpen(item.id)}
            inCampaign
            hideComment={!!shared}
          />
        ))}
      </ul>
      {campaign && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <SendCampaignButton campaign={campaign} />
          <span className="text-[12.5px] text-muted">
            Sends all its drafts back to the reviewers as one campaign.
          </span>
        </div>
      )}
    </section>
  )
}

/**
 * Editor's inbox of drafts the owner or a reviewer sent back. Each one shows the
 * comment; "Revise with AI" rewrites it from that comment as a new version, and the
 * editor checks it in the drawer before clicking "Send for review".
 */
/** The route: editors get their inbox; an owner following a "/changes" link (e.g. from a
 * notification) lands on their drafts instead of a locked page. */
export function ChangesRequestedRoute() {
  const ws = useActiveWorkspace()
  if (ws?.role === 'owner') return <Navigate to="/content?tab=draft" replace />
  return (
    <RoleGate area="changes">
      <ChangesRequestedPage />
    </RoleGate>
  )
}

export function ChangesRequestedPage() {
  const ws = useActiveWorkspace()
  const { data, isPending, error, refetch } = useContentList({ status: ['draft'] })
  const [openId, setOpenId] = useState<string | null>(null)
  const items = (data ?? []).filter(isChangeRequest)
  const waiting = items.filter((i) => !i.ai_revision).length
  const campaigns = useCampaigns().data ?? []
  const single = items.filter((i) => !i.campaign_id)
  const groups = [...new Set(items.flatMap((i) => (i.campaign_id ? [i.campaign_id] : [])))]

  return (
    <>
      <PageHeader
        eyebrow="Sent back by a reviewer"
        title="Changes requested"
        subtitle="Revise each draft with AI from the reviewer's comment, check it, then send it for review again."
        action={
          data && items.length > 0 ? (
            <Tag tone="amber">
              {waiting} to revise · {items.length - waiting} ready to send
            </Tag>
          ) : undefined
        }
      />
      <Card>
        {isPending && <SkeletonCard lines={4} />}
        {error && <ErrorState error={error} onRetry={() => void refetch()} />}
        {data && !items.length && (
          <EmptyState
            icon={<BadgeCheck />}
            title="No change requests"
            description="When the owner or a reviewer sends a draft back, it appears here with their comment."
          />
        )}
        {items.length > 0 && (
          <ul aria-label="Change requests" className="m-0 list-none p-0">
            {groups.map((cid) => (
              <li key={cid}>
                <CampaignGroup
                  campaign={campaigns.find((c) => c.id === cid)}
                  items={items.filter((i) => i.campaign_id === cid)}
                  tz={ws?.timezone}
                  onOpen={setOpenId}
                />
              </li>
            ))}
            {single.map((item) => (
              <ChangeRequestRow
                key={item.id}
                item={item}
                tz={ws?.timezone}
                onOpen={() => setOpenId(item.id)}
              />
            ))}
          </ul>
        )}
      </Card>
      <ContentDrawer contentId={openId} onClose={() => setOpenId(null)} />
    </>
  )
}
