import { useState } from 'react'
import { useActiveWorkspace } from '@/app/auth'
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  SkeletonCard,
  Tag,
} from '@/components/ui'
import { ContentDrawer } from '@/features/content/ContentDrawer'
import { ReviseWithAI } from '@/features/content/ReviseWithAI'
import { FORMAT_ICON, FORMAT_LABEL, PLATFORM_LABEL, formatDateTime } from '@/lib/format'
import { useContentList } from '@/lib/queries'
import type { ContentItem } from '@/lib/types'

/** A draft the owner or a reviewer sent back counts as a change request. */
const isChangeRequest = (i: ContentItem) => i.status === 'draft' && !!i.review_comment

/** One sent-back draft: the request, the AI rewrite state, and the next step. */
function ChangeRequestRow({
  item,
  tz,
  onOpen,
}: {
  item: ContentItem
  tz?: string
  onOpen: () => void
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
          {FORMAT_ICON[item.format]}
        </span>
        <b className="min-w-0 flex-1 truncate text-[12px] text-ink">{item.title}</b>
        <span className="text-[10px] text-muted">
          {FORMAT_LABEL[item.format]} · {PLATFORM_LABEL[item.platform]} · sent back{' '}
          {formatDateTime(item.updated_at, tz)}
        </span>
      </button>
      <blockquote className="my-2 rounded-sm border-l-4 border-orange-ink bg-orange-soft px-3 py-2 text-[12px]">
        <span className="block text-[10px] font-bold text-orange-ink">Change requested</span>
        {item.review_comment}
      </blockquote>
      {revised ? (
        <div className="flex flex-wrap items-center gap-2">
          <Tag tone="green">✓ AI revised (v{revised.version})</Tag>
          <span className="text-[11px] text-muted">
            Check the new version, then send it for review.
          </span>
          <Button size="sm" onClick={onOpen}>
            Check &amp; send
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <ReviseWithAI item={item} />
          <Button size="sm" variant="ghost" onClick={onOpen}>
            Open draft
          </Button>
        </div>
      )}
    </li>
  )
}

/**
 * Editor's inbox of drafts the owner or a reviewer sent back. Each one shows the
 * comment; "Revise with AI" rewrites it from that comment as a new version, and the
 * editor checks it in the drawer before clicking "Send for review".
 */
export function ChangesRequestedPage() {
  const ws = useActiveWorkspace()
  const { data, isPending, error, refetch } = useContentList({ status: ['draft'] })
  const [openId, setOpenId] = useState<string | null>(null)
  const items = (data ?? []).filter(isChangeRequest)
  const waiting = items.filter((i) => !i.ai_revision).length

  return (
    <>
      <PageHeader
        eyebrow="Sent back by a reviewer"
        title="Changes requested"
        subtitle="Revise each draft with AI from the reviewer's comment, check it, then send it for review again."
        action={
          data && items.length > 0 ? (
            <Tag tone="orange">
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
            icon="✓"
            title="No change requests"
            description="When the owner or a reviewer sends a draft back, it appears here with their comment."
          />
        )}
        {items.length > 0 && (
          <ul aria-label="Change requests" className="m-0 list-none p-0">
            {items.map((item) => (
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
