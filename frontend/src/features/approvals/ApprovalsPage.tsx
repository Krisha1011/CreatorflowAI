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
import { ContentDrawer } from '@/features/content/ContentDrawer'
import { ApiError } from '@/lib/api'
import { FORMAT_ICON, FORMAT_LABEL, PLATFORM_LABEL, formatDateTime } from '@/lib/format'
import { can } from '@/lib/permissions'
import { useContentAction, useContentList, useRuns } from '@/lib/queries'
import type { ContentItem } from '@/lib/types'

/** Campaign runs paused at the human-approval step (Phase 5 agents). */
function PausedRuns() {
  const ws = useActiveWorkspace()
  const { data } = useRuns({ status: ['awaiting_approval'] })
  if (!data?.length) return null
  return (
    <Card className="mb-4" role="region" aria-label="Campaign runs waiting for approval">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="m-0 text-[14px] font-bold">Campaign runs waiting for approval</h2>
        <Tag tone="orange">{data.length}</Tag>
      </div>
      <ul className="m-0 list-none p-0">
        {data.map((r) => (
          <li
            key={r.id}
            className="flex flex-wrap items-center gap-3 border-t border-line py-2.5 text-[12px]"
          >
            <span className="min-w-0 flex-1 truncate font-bold">{r.title}</span>
            <span className="text-[10px] text-muted">
              {formatDateTime(r.started_at, ws?.timezone)}
            </span>
            <Link
              to={`/agents/runs/${r.id}`}
              className="text-[12px] font-bold text-violet-ink no-underline"
            >
              Review run →
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function ValidationSummary({ item }: { item: ContentItem }) {
  const { errors, warnings, voice_score } = item.validation
  return (
    <div className="flex flex-wrap gap-1">
      {errors.length > 0 && (
        <Tag tone="red" title={errors.map((e) => e.message).join('\n')}>
          {errors.length} error{errors.length > 1 ? 's' : ''}
        </Tag>
      )}
      {warnings.length > 0 && (
        <Tag tone="orange" title={warnings.map((w) => w.message).join('\n')}>
          {warnings.length} warning{warnings.length > 1 ? 's' : ''}
        </Tag>
      )}
      {!errors.length && !warnings.length && <Tag tone="green">Checks passed</Tag>}
      {voice_score !== null && <Tag tone="gray">voice {voice_score}/5</Tag>}
    </div>
  )
}

export function ApprovalsPage() {
  const ws = useActiveWorkspace()
  const navigate = useNavigate()
  const { data, isPending, error, refetch } = useContentList({ status: ['in_review'] })
  const act = useContentAction()
  const [openId, setOpenId] = useState<string | null>(null)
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
        <Button size="sm" variant="light" onClick={() => setOpenId(item.id)}>
          Review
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
        subtitle="Drafts waiting for a reviewer. Nothing is scheduled until a person approves it."
        action={data ? <Tag tone="orange">{data.length} in review</Tag> : undefined}
      />

      <PausedRuns />

      {!canReview && (
        <p className="mb-3 rounded-sm bg-orange-soft px-3 py-2 text-[11px] text-orange-ink">
          Only reviewers and owners can approve. You can still open drafts to read them.
        </p>
      )}

      {isPending ? (
        <SkeletonCard lines={5} />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : !data.length ? (
        <EmptyState
          icon="✓"
          title="Nothing waiting for review"
          description="Drafts sent for review from the Studio or a campaign appear here."
        />
      ) : (
        <Card className="p-0">
          {/* Table on wider screens */}
          <table className="hidden w-full border-collapse text-left text-[11px] md:table">
            <thead>
              <tr className="border-b border-line text-[10px] tracking-wider text-muted uppercase">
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
                    <b className="block">
                      <span aria-hidden>{FORMAT_ICON[item.format]} </span>
                      {item.title}
                    </b>
                    <span className="text-muted">
                      {FORMAT_LABEL[item.format]} · {PLATFORM_LABEL[item.platform]}
                    </span>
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
                <b className="block text-[12px]">
                  <span aria-hidden>{FORMAT_ICON[item.format]} </span>
                  {item.title}
                </b>
                <p className="mt-0.5 mb-2 text-[11px] text-muted">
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

      <ContentDrawer contentId={openId} onClose={() => setOpenId(null)} />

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
