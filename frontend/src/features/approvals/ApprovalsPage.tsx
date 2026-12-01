import { BadgeCheck, Megaphone } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  PageHeader,
  SkeletonCard,
  Tag,
  Textarea,
  toast,
} from '@/components/ui'
import { ContentDrawer, type DrawerTab } from '@/features/content/ContentDrawer'
import { PostThumb } from '@/features/content/PostImages'
import { ApiError } from '@/lib/api'
import { FORMAT_LABEL, PLATFORM_LABEL, formatDateTime } from '@/lib/format'
import { can } from '@/lib/permissions'
import { useCampaigns, useContentAction, useContentList } from '@/lib/queries'
import type { Campaign, ContentItem } from '@/lib/types'
import { channelsLabel } from '@/features/campaigns/shared'
import { ValidationSummary } from './ValidationSummary'
import { Arrow } from '@/components/ui/Arrow'

/** Campaigns an editor sent for review: each one is reviewed and decided as a whole. */
function CampaignsInReview({ campaigns }: { campaigns: Campaign[] }) {
  const ws = useActiveWorkspace()
  if (!campaigns.length) return null
  return (
    <Card className="mb-4" role="region" aria-label="Campaigns waiting for review">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="m-0 text-[14px] font-bold">Campaigns waiting for review</h2>
        <Tag tone="amber">{campaigns.length}</Tag>
      </div>
      <ul className="m-0 list-none p-0">
        {campaigns.map((c) => (
          <li
            key={c.id}
            className="flex flex-wrap items-center gap-3 border-t border-line py-2.5 text-[13px]"
          >
            <span
              aria-hidden
              className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-primary-soft text-primary-ink"
            >
              <Megaphone className="size-[18px]" strokeWidth={1.8} />
            </span>
            <span className="min-w-0 flex-1">
              <b className="block truncate">{c.name}</b>
              <span className="text-[11.5px] text-muted">
                {c.in_review_count} post{c.in_review_count === 1 ? '' : 's'} ·{' '}
                {channelsLabel(c.channels)}
                {c.submitted_at ? ` · sent ${formatDateTime(c.submitted_at, ws?.timezone)}` : ''}
              </span>
            </span>
            <Link
              to={`/approvals/campaigns/${c.id}`}
              className="text-[13px] font-bold text-primary-ink no-underline"
            >
              Review campaign <Arrow />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}

export function ApprovalsPage() {
  const ws = useActiveWorkspace()
  const navigate = useNavigate()
  const list = useContentList({ status: ['in_review'] })
  const { isPending, error, refetch } = list
  // Campaign posts are reviewed with their campaign (above), not one by one.
  const data = list.data?.filter((i) => !i.campaign_id)
  const campaigns = (useCampaigns().data ?? []).filter((c) => c.review_state === 'in_review')
  const act = useContentAction()
  const [open, setOpen] = useState<{ id: string; tab: DrawerTab } | null>(null)
  const [changesFor, setChangesFor] = useState<ContentItem | null>(null)
  const [comment, setComment] = useState('')

  const canReview = can(ws?.role, 'content.review')

  async function approve(item: ContentItem) {
    try {
      await act.mutateAsync({ id: item.id, action: 'approve' })
      toast.success(`Approved "${item.title}"`, {
        description: 'It is now in Content Library → Ready to post.',
        action: { label: 'View', onClick: () => void navigate('/content') },
      })
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Approve failed')
    }
  }

  function Actions({ item }: { item: ContentItem }) {
    const blocked = item.validation.errors.length > 0
    return (
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="light"
          onClick={() => setOpen({ id: item.id, tab: 'edit' })}
          aria-label={`Open ${item.title}`}
        >
          Open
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
        <Button
          size="sm"
          disabled={!canReview || blocked}
          title={blocked ? 'Fix validation errors before approving' : undefined}
          loading={
            act.isPending && act.variables?.id === item.id && act.variables.action === 'approve'
          }
          onClick={() => void approve(item)}
          aria-label={`Approve ${item.title}`}
        >
          Approve
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={!canReview}
          onClick={() => setChangesFor(item)}
          aria-label={`Request changes on ${item.title}`}
        >
          Request changes
        </Button>
      </div>
    )
  }

  return (
    <>
      <PageHeader
        eyebrow="Human approval before anything is published"
        title="Approvals"
        subtitle="Campaigns and posts waiting for a reviewer. Nothing is scheduled until a person approves it."
        action={
          data ? (
            <Tag tone="amber">
              {campaigns.length
                ? `${campaigns.length} campaign${campaigns.length === 1 ? '' : 's'} · `
                : ''}
              {data.length} post{data.length === 1 ? '' : 's'} in review
            </Tag>
          ) : undefined
        }
      />

      <CampaignsInReview campaigns={campaigns} />

      {!canReview && (
        <p className="mb-3 rounded-sm bg-amber-soft px-3 py-2 text-[12.5px] text-amber-ink">
          Only reviewers and owners can approve. You can still open drafts to read them.
        </p>
      )}

      {isPending ? (
        <SkeletonCard lines={5} />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : !data?.length ? (
        campaigns.length ? null : (
          <EmptyState
            icon={<BadgeCheck />}
            title="Nothing waiting for review"
            description="Posts sent from the Studio and campaigns sent by an editor appear here."
          />
        )
      ) : (
        <Card className="p-0">
          {/* Table on wider screens */}
          <table className="hidden w-full border-collapse text-left text-[12.5px] md:table">
            <thead>
              <tr className="border-b border-line text-[11.5px] tracking-wider text-muted uppercase">
                <th className="px-4 py-3 font-semibold">Content</th>
                <th className="px-4 py-3 font-semibold">Scheduled</th>
                <th className="px-4 py-3 font-semibold">Checks</th>
                <th className="px-4 py-3 font-semibold">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.map((item) => (
                <tr
                  key={item.id}
                  data-testid={`row-${item.id}`}
                  className="border-b border-line last:border-0"
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <PostThumb item={item} size={44} />
                      <div className="min-w-0">
                        <b className="block">{item.title}</b>
                        <span className="text-muted">
                          {FORMAT_LABEL[item.format]} · {PLATFORM_LABEL[item.platform]}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-muted">
                    {item.scheduled_at
                      ? formatDateTime(item.scheduled_at, ws?.timezone)
                      : 'Not scheduled'}
                  </td>
                  <td className="px-4 py-3">
                    <ValidationSummary item={item} />
                  </td>
                  <td className="px-4 py-3">
                    <Actions item={item} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Stacked cards on phones */}
          <ul className="m-0 list-none p-0 md:hidden">
            {data.map((item) => (
              <li key={item.id} className="border-b border-line p-4 last:border-0">
                <div className="flex items-center gap-3">
                  <PostThumb item={item} size={44} />
                  <b className="block text-[13px]">{item.title}</b>
                </div>
                <p className="mt-0.5 mb-2 text-[12.5px] text-muted">
                  {FORMAT_LABEL[item.format]} · {PLATFORM_LABEL[item.platform]} ·{' '}
                  {item.scheduled_at
                    ? formatDateTime(item.scheduled_at, ws?.timezone)
                    : 'Not scheduled'}
                </p>
                <ValidationSummary item={item} />
                <div className="mt-2.5">
                  <Actions item={item} />
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <ContentDrawer
        contentId={open?.id ?? null}
        initialTab={open?.tab}
        onClose={() => setOpen(null)}
      />

      <ConfirmDialog
        open={!!changesFor}
        onOpenChange={(o) => {
          if (!o) {
            setChangesFor(null)
            setComment('')
          }
        }}
        title="Request changes"
        description={
          changesFor
            ? `"${changesFor.title}" goes back to the author with your comment.`
            : undefined
        }
        confirmLabel="Send back"
        onConfirm={async () => {
          if (!changesFor) return
          try {
            await act.mutateAsync({
              id: changesFor.id,
              action: 'request-changes',
              comment: comment.trim() || undefined,
            })
            toast.success('Sent back to the author')
          } catch (e) {
            toast.error(e instanceof ApiError ? e.message : 'Request failed')
          }
          setComment('')
        }}
      >
        <Field label="What should change?">
          <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} />
        </Field>
      </ConfirmDialog>
    </>
  )
}
