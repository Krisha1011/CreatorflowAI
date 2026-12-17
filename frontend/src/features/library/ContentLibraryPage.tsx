import { FolderOpen, Library } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import {
  Card,
  EmptyState,
  buttonClass,
  ErrorState,
  PageHeader,
  Select,
  SkeletonCard,
  StatusBadge,
  Tag,
} from '@/components/ui'
import { ReviewQueue } from '@/features/approvals/ApprovalsPage'
import { ChangesList } from '@/features/changes/ChangesRequestedPage'
import { ContentDrawer } from '@/features/content/ContentDrawer'
import { PostThumb } from '@/features/content/PostImages'
import { cn } from '@/lib/cn'
import { isDue, useSolo } from '@/lib/flow'
import { FORMAT_LABEL, PLATFORM_LABEL, formatDateTime } from '@/lib/format'
import { can } from '@/lib/permissions'
import { useCampaigns, useContentList } from '@/lib/queries'
import { PLATFORMS, type ContentItem, type Platform } from '@/lib/types'
import { Spark } from '@/components/ui/Arrow'

type TabKey =
  'all' | 'draft' | 'review' | 'in_review' | 'changes' | 'approved' | 'scheduled' | 'published'

interface TabDef {
  key: TabKey
  label: string
  match: (i: ContentItem) => boolean
  empty: string
}

const sentBack = (i: ContentItem) => i.status === 'draft' && !!i.review_comment

/** The tabs this person needs: review work for reviewers, sent-back drafts for authors. */
function tabsFor(opts: {
  canCreate: boolean
  canReview: boolean
  reviewer: boolean
  solo: boolean
}): TabDef[] {
  const { canCreate, canReview, reviewer, solo } = opts
  const tabs: (TabDef | false)[] = [
    { key: 'all', label: 'All', match: () => true, empty: 'No posts yet.' },
    canCreate && {
      key: 'draft',
      label: 'Drafts',
      match: (i) => i.status === 'draft' && (solo || !i.review_comment),
      empty: 'No drafts.',
    },
    canReview &&
      !reviewer &&
      !solo && {
        key: 'review',
        label: 'To review',
        match: (i) => i.status === 'in_review' && !i.campaign_id,
        empty: '',
      },
    !canReview && {
      key: 'in_review',
      label: 'In review',
      match: (i) => i.status === 'in_review',
      empty: 'Nothing waiting for review.',
    },
    canCreate &&
      !solo && {
        key: 'changes',
        label: 'Changes requested',
        match: sentBack,
        empty: '',
      },
    {
      key: 'approved',
      label: canCreate ? 'To schedule' : 'Approved',
      match: (i) => i.status === 'approved',
      empty: 'Nothing waiting to be scheduled.',
    },
    {
      key: 'scheduled',
      label: 'Scheduled',
      match: (i) => i.status === 'scheduled' || i.status === 'failed',
      empty: 'Nothing scheduled.',
    },
    {
      key: 'published',
      label: 'Posted',
      match: (i) => i.status === 'published',
      empty: 'Nothing posted yet.',
    },
  ]
  return tabs.filter((t): t is TabDef => !!t)
}

/** One grid for the header and every row, so the columns line up. */
const ROW_GRID =
  'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 @3xl:grid-cols-[minmax(0,1fr)_10rem_6.5rem_10rem_7.5rem]'

function RowHeader() {
  return (
    <li
      aria-hidden
      className={cn(
        ROW_GRID,
        'hidden border-b border-line px-1 pb-1.5 text-[11px] font-semibold tracking-wider text-muted uppercase @3xl:grid',
      )}
    >
      <span className="pl-12">Post</span>
      <span>Format</span>
      <span>Channel</span>
      <span>When</span>
      <span className="text-right">Status</span>
    </li>
  )
}

function Row({ item, tz, onOpen }: { item: ContentItem; tz?: string; onOpen: () => void }) {
  const errors = item.validation.errors.length
  const due = isDue(item)
  const when =
    item.scheduled_at && item.status !== 'published' ? formatDateTime(item.scheduled_at, tz) : ''

  return (
    <li className="border-b border-line last:border-0">
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          ROW_GRID,
          'w-full rounded-[10px] bg-transparent px-1 py-2 text-left transition-colors hover:bg-subtle/60',
        )}
      >
        <span className="flex min-w-0 items-center gap-3">
          <PostThumb item={item} size={36} />
          <span className="min-w-0 flex-1">
            {/* Two lines on narrow screens, so a phone shows more than the first few words. */}
            <b className="line-clamp-2 block text-[13.5px] text-ink @3xl:truncate">{item.title}</b>
            {/* Narrow: one line under the title. Wide: the same facts get their own columns. */}
            <span className="mt-0.5 block truncate text-[12px] text-muted @3xl:hidden">
              {FORMAT_LABEL[item.format]} · {PLATFORM_LABEL[item.platform]}
              {when ? ` · ${when}` : ''}
            </span>
          </span>
        </span>
        <span className="hidden truncate text-[12.5px] text-ink-soft @3xl:block">
          {FORMAT_LABEL[item.format]}
        </span>
        <span className="hidden truncate text-[12.5px] text-ink-soft @3xl:block">
          {PLATFORM_LABEL[item.platform]}
        </span>
        <span className="hidden truncate text-[12.5px] text-ink-soft tabular-nums @3xl:block">
          {when || '—'}
        </span>
        <span className="flex flex-wrap items-center justify-end gap-1.5">
          {errors > 0 && (
            <Tag tone="red">
              {errors} error{errors > 1 ? 's' : ''}
            </Tag>
          )}
          {due ? <Tag tone="amber">Due</Tag> : <StatusBadge status={item.status} />}
        </span>
      </button>
    </li>
  )
}

/** Every post in the workspace, by where it is in the loop. */
export function ContentLibraryPage() {
  const ws = useActiveWorkspace()
  const solo = useSolo()
  const { data, isPending, error, refetch } = useContentList()
  const campaigns = useCampaigns().data ?? []
  const [params] = useSearchParams()
  const role = ws?.role
  const canCreate = can(role, 'content.create')
  const canReview = can(role, 'content.review')
  const tabs = tabsFor({ canCreate, canReview, reviewer: role === 'reviewer', solo })
  // Old links say ?tab=in_review; for someone who reviews, that's their To review tab.
  const asked = params.get('tab') === 'in_review' && canReview ? 'review' : params.get('tab')
  const [picked, setPicked] = useState<TabKey | null>(null)
  const tab = (tabs.find((t) => t.key === (picked ?? asked)) ?? tabs[0]!).key
  const [platform, setPlatform] = useState<Platform | ''>('')
  // ?open=<id> (from a "time to post" notification) opens that post straight away.
  const [openId, setOpenId] = useState<string | null>(params.get('open'))

  const all = data ?? []
  const def = tabs.find((t) => t.key === tab)!
  const count = (t: TabDef) =>
    all.filter(t.match).length +
    (t.key === 'review' ? campaigns.filter((c) => c.review_state === 'in_review').length : 0)
  const items = all.filter(def.match).filter((i) => !platform || i.platform === platform)

  return (
    <>
      <PageHeader
        title="Content"
        icon={<Library />}
        action={
          canCreate ? (
            <Link to="/studio" className={buttonClass('primary')}>
              <Spark />
              Create post
            </Link>
          ) : undefined
        }
      />
      <Card>
        <div className="mb-1 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div role="tablist" aria-label="Status" className="flex flex-wrap gap-1">
            {tabs.map((t) => {
              const n = data ? count(t) : 0
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.key}
                  onClick={() => setPicked(t.key)}
                  className={cn(
                    'rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition-[background-color,color,box-shadow,transform] duration-200 active:scale-95',
                    tab === t.key
                      ? 'bg-primary text-on-primary shadow-btn'
                      : 'bg-subtle text-ink-soft hover:bg-primary-soft hover:text-primary-ink',
                  )}
                >
                  {t.label}
                  {data && <span className="ml-1 opacity-80">{n}</span>}
                </button>
              )
            })}
          </div>
          {tab !== 'review' && tab !== 'changes' && (
            <Select
              aria-label="Platform"
              value={platform}
              onChange={(e) => setPlatform(e.target.value as Platform | '')}
              className="w-full sm:w-40"
            >
              <option value="">All platforms</option>
              {PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {PLATFORM_LABEL[p]}
                </option>
              ))}
            </Select>
          )}
        </div>

        <div className="mt-3">
          {tab === 'review' ? (
            <ReviewQueue bare />
          ) : tab === 'changes' ? (
            <ChangesList />
          ) : (
            <>
              {isPending && <SkeletonCard lines={4} />}
              {error && <ErrorState error={error} onRetry={() => void refetch()} />}
              {data && items.length === 0 && (
                <EmptyState
                  icon={<FolderOpen />}
                  title={def.empty}
                  description={
                    all.length === 0
                      ? 'Every post you make in AI create lands here, from draft to posted.'
                      : undefined
                  }
                  action={
                    all.length === 0 && canCreate ? (
                      <Link to="/studio" className={buttonClass('primary', 'sm')}>
                        <Spark />
                        Create your first post
                      </Link>
                    ) : undefined
                  }
                />
              )}
              {items.length > 0 && (
                <ul aria-label="Posts" className="@container m-0 list-none p-0">
                  <RowHeader />
                  {items.map((item) => (
                    <Row
                      key={item.id}
                      item={item}
                      tz={ws?.timezone}
                      onOpen={() => setOpenId(item.id)}
                    />
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </Card>
      <ContentDrawer contentId={openId} onClose={() => setOpenId(null)} />
    </>
  )
}
