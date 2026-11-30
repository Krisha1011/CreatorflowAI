import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  PageHeader,
  Select,
  SkeletonCard,
  StatusBadge,
  Tag,
  toast,
} from '@/components/ui'
import { ContentDrawer } from '@/features/content/ContentDrawer'
import { ReviseWithAI } from '@/features/content/ReviseWithAI'
import { cn } from '@/lib/cn'
import { FORMAT_ICON, FORMAT_LABEL, PLATFORM_LABEL, formatDateTime } from '@/lib/format'
import { copyText, postText } from '@/lib/postText'
import { can } from '@/lib/permissions'
import { useContentList } from '@/lib/queries'
import { PLATFORMS, type ContentItem, type ContentStatus, type Platform } from '@/lib/types'

type TabKey = 'all' | 'changes' | 'approved' | 'in_review' | 'draft'

const sentBack = (i: ContentItem) => i.status === 'draft' && !!i.review_comment

const TABS: {
  key: TabKey
  label: string
  match: (i: ContentItem) => boolean
  editorsOnly?: boolean
}[] = [
  { key: 'all', label: 'All', match: () => true },
  // Drafts a reviewer sent back: the editor revises them (with AI) and resubmits.
  { key: 'changes', label: 'Changes requested', match: sentBack, editorsOnly: true },
  {
    key: 'approved',
    label: 'Ready to post',
    match: (i) => (['approved', 'scheduled'] as ContentStatus[]).includes(i.status),
  },
  { key: 'in_review', label: 'In review', match: (i) => i.status === 'in_review' },
  { key: 'draft', label: 'Drafts', match: (i) => i.status === 'draft' },
]

const EMPTY: Record<TabKey, { title: string; description: string }> = {
  all: {
    title: 'No content yet',
    description: 'Drafts you generate in the AI Content Studio appear here.',
  },
  approved: {
    title: 'Nothing approved yet',
    description: 'Approved posts appear here, ready to copy and post.',
  },
  changes: {
    title: 'No change requests',
    description: 'Drafts a reviewer sends back with comments appear here.',
  },
  in_review: { title: 'Nothing in review', description: 'Drafts sent for review appear here.' },
  draft: { title: 'No drafts', description: 'Generate a draft in the AI Content Studio.' },
}

async function copyPost(item: ContentItem) {
  const ok = await copyText(postText(item.current, item.format))
  if (ok) toast.success('Post copied — paste it into your social app')
  else toast.error('Your browser blocked copying. Open the post and copy the text.')
}

/** A sent-back draft: the reviewer's request, the AI rewrite state, and the next step. */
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
      <div className="flex flex-wrap items-center gap-2">
        <span aria-hidden className="text-base">
          {FORMAT_ICON[item.format]}
        </span>
        <b className="min-w-0 flex-1 truncate text-[12px]">{item.title}</b>
        <span className="text-[10px] text-muted">
          {PLATFORM_LABEL[item.platform]} · {formatDateTime(item.updated_at, tz)}
        </span>
      </div>
      <blockquote className="my-2 rounded-sm border-l-4 border-orange-ink bg-orange-soft px-3 py-2 text-[12px]">
        <span className="block text-[10px] font-bold text-orange-ink">Reviewer asked</span>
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
            Edit myself
          </Button>
        </div>
      )}
    </li>
  )
}

function Row({ item, tz, onOpen }: { item: ContentItem; tz?: string; onOpen: () => void }) {
  const errors = item.validation.errors.length
  return (
    <li className="flex flex-col gap-3 border-b border-line py-3 last:border-0 sm:flex-row sm:items-center">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-start gap-3 bg-transparent p-0 text-left"
      >
        <span
          aria-hidden
          className="grid size-[34px] shrink-0 place-items-center rounded-[10px] bg-[#f1efff] text-base"
        >
          {FORMAT_ICON[item.format]}
        </span>
        <span className="min-w-0">
          <b className="block truncate text-[12px] text-ink">{item.title}</b>
          <span className="mt-0.5 block text-[10px] text-muted">
            {FORMAT_LABEL[item.format]} · {PLATFORM_LABEL[item.platform]} · updated{' '}
            {formatDateTime(item.updated_at, tz)}
          </span>
          <span className="mt-1 line-clamp-2 text-[11px] text-muted">
            {item.current.body || item.current.hook}
          </span>
        </span>
      </button>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 pl-[46px] sm:pl-0">
        <StatusBadge status={item.status} />
        {errors > 0 && (
          <Tag tone="red">
            {errors} error{errors > 1 ? 's' : ''}
          </Tag>
        )}
        <Button size="sm" variant="light" onClick={() => void copyPost(item)}>
          Copy post
        </Button>
        <Button size="sm" variant="ghost" onClick={onOpen}>
          Open
        </Button>
      </div>
    </li>
  )
}

/** Every real post in the workspace, by status; approved ones are ready to copy and post. */
export function ContentLibraryPage() {
  const ws = useActiveWorkspace()
  const { data, isPending, error, refetch } = useContentList()
  const [params] = useSearchParams()
  const canCreate = can(ws?.role, 'content.create')
  const canRevise = can(ws?.role, 'content.submit')
  const tabs = TABS.filter((t) => !t.editorsOnly || canRevise)
  const initialTab = tabs.find((t) => t.key === params.get('tab'))?.key ?? 'all'
  const [tab, setTab] = useState<TabKey>(initialTab)
  const [platform, setPlatform] = useState<Platform | ''>('')
  const [openId, setOpenId] = useState<string | null>(null)

  const all = data ?? []
  const count = (key: TabKey) => all.filter(TABS.find((t) => t.key === key)!.match).length
  const items = all
    .filter(TABS.find((t) => t.key === tab)!.match)
    .filter((i) => !platform || i.platform === platform)

  return (
    <>
      <PageHeader
        eyebrow="Everything you've created"
        title="Content Library"
        subtitle="Find any post, copy approved ones to publish, or revise drafts a reviewer sent back."
        action={
          canCreate ? (
            <Link to="/studio">
              <Button>Create content ✦</Button>
            </Link>
          ) : undefined
        }
      />
      <Card>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div role="tablist" aria-label="Status" className="flex flex-wrap gap-1">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => setTab(t.key)}
                className={cn(
                  'rounded-full px-3 py-1.5 text-[11px] font-semibold',
                  tab === t.key ? 'bg-violet text-white' : 'bg-violet-soft text-violet-ink',
                )}
              >
                {t.label}
                {data && (
                  <span
                    className={cn(
                      'ml-1 opacity-80',
                      t.key === 'changes' && count(t.key) > 0 && tab !== t.key && 'text-orange-ink',
                    )}
                  >
                    {count(t.key)}
                  </span>
                )}
              </button>
            ))}
          </div>
          <Field label="Platform" className="my-0 w-full sm:w-44">
            <Select value={platform} onChange={(e) => setPlatform(e.target.value as Platform | '')}>
              <option value="">All platforms</option>
              {PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {PLATFORM_LABEL[p]}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="mt-3">
          {isPending && <SkeletonCard lines={4} />}
          {error && <ErrorState error={error} onRetry={() => void refetch()} />}
          {data && items.length === 0 && (
            <EmptyState
              icon="🗂️"
              title={EMPTY[tab].title}
              description={EMPTY[tab].description}
              action={
                canCreate ? (
                  <Link to="/studio" className="text-[12px] font-bold text-violet-ink">
                    Open AI Content Studio →
                  </Link>
                ) : undefined
              }
            />
          )}
          {items.length > 0 && (
            <ul aria-label="Posts" className="m-0 list-none p-0">
              {items.map((item) =>
                tab === 'changes' ? (
                  <ChangeRequestRow
                    key={item.id}
                    item={item}
                    tz={ws?.timezone}
                    onOpen={() => setOpenId(item.id)}
                  />
                ) : (
                  <Row
                    key={item.id}
                    item={item}
                    tz={ws?.timezone}
                    onOpen={() => setOpenId(item.id)}
                  />
                ),
              )}
            </ul>
          )}
        </div>
      </Card>
      <ContentDrawer contentId={openId} onClose={() => setOpenId(null)} />
    </>
  )
}
