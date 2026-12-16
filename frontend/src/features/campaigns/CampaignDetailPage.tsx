import { Bot, Compass } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import {
  Card,
  CardTitle,
  EmptyState,
  ErrorState,
  PageHeader,
  ProgressBar,
  ProgressStrip,
  RowItem,
  SkeletonCard,
  StatusBadge,
  Tag,
} from '@/components/ui'
import { ContentDrawer } from '@/features/content/ContentDrawer'
import { ApiError } from '@/lib/api'
import {
  DEFAULT_TZ,
  FORMAT_LABEL,
  PLATFORM_LABEL,
  STATUS_LABEL,
  formatDate,
  formatDateTime,
} from '@/lib/format'
import { STAGE_LABEL, stagesFor, type Stage } from '@/lib/flow'
import { useCampaign, useContentList } from '@/lib/queries'
import { CONTENT_STATUSES, type Campaign, type ContentItem } from '@/lib/types'
import { AgentRunCard } from './AgentRunCard'
import { CampaignReviewCard } from './CampaignReview'
import { CampaignStatusTag, campaignProgress } from './shared'
import { FormatIcon } from '@/components/ui/FormatIcon'
import { ArrowBack } from '@/components/ui/Arrow'

const BackLink = () => (
  <Link to="/campaigns" className="text-[13px] font-bold text-primary-ink no-underline">
    <ArrowBack /> All campaigns
  </Link>
)

function ContentRow({ item, onOpen, tz }: { item: ContentItem; onOpen: () => void; tz: string }) {
  return (
    <button type="button" onClick={onOpen} className="block w-full text-left hover:bg-primary-wash">
      <RowItem
        icon={<FormatIcon format={item.format} />}
        title={item.title}
        subtitle={`${PLATFORM_LABEL[item.platform]} · ${FORMAT_LABEL[item.format]}${
          item.scheduled_at ? ` · ${formatDateTime(item.scheduled_at, tz)}` : ''
        }`}
        trailing={<StatusBadge status={item.status} />}
      />
    </button>
  )
}

/** Where the whole campaign is: it is reviewed and approved as one package. */
function campaignStage(c: Campaign, items: ContentItem[]): Stage {
  if (c.review_state === 'in_review') return 'review'
  if (c.review_state !== 'approved') return 'draft'
  const live = items.filter((i) => i.status !== 'draft' && i.status !== 'in_review')
  if (live.length && live.every((i) => i.status === 'published')) return 'posted'
  if (live.length && live.every((i) => i.status !== 'approved')) return 'scheduled'
  return 'approved'
}

export function CampaignDetailPage() {
  const { id } = useParams()
  const ws = useActiveWorkspace()
  const tz = ws?.timezone ?? DEFAULT_TZ
  const campaign = useCampaign(id)
  const content = useContentList({ campaign_id: id })
  const [openId, setOpenId] = useState<string | null>(null)
  // The campaign is polled while its agent run works; reload the linked posts whenever
  // the run finishes or the counts move, so drafts appear without a page refresh.
  const d = campaign.data
  const signature = d
    ? `${d.run_status}|${d.planned_count}|${d.draft_count}|${d.in_review_count}|${d.approved_count}`
    : ''
  const { refetch: refetchContent } = content
  useEffect(() => {
    if (signature) void refetchContent()
  }, [signature, refetchContent])

  if (campaign.isPending) return <SkeletonCard lines={5} />

  if (campaign.error) {
    if (campaign.error instanceof ApiError && campaign.error.status === 404) {
      return (
        <EmptyState
          icon={<Compass />}
          title="Campaign not found"
          description="It may have been deleted, or it belongs to another workspace."
          action={<BackLink />}
        />
      )
    }
    return <ErrorState error={campaign.error} onRetry={() => void campaign.refetch()} />
  }

  const c = campaign.data
  const items = content.data ?? []
  const scheduled = items
    .filter((i) => i.scheduled_at)
    .sort((a, b) => a.scheduled_at!.localeCompare(b.scheduled_at!))
  const mix = c.strategy ? Object.entries(c.strategy.content_mix) : []
  const mixTotal = mix.reduce((s, [, n]) => s + n, 0)
  const pct = campaignProgress(c)

  return (
    <>
      <div className="mb-2">
        <BackLink />
      </div>
      <PageHeader
        eyebrow={c.objective}
        title={c.name}
        subtitle={`${formatDate(c.start_date, tz)} – ${formatDate(c.end_date, tz)}`}
        action={<CampaignStatusTag status={c.status} />}
      />
      <ProgressStrip
        label="Where this campaign is"
        steps={stagesFor(false)}
        current={campaignStage(c, items)}
        labels={STAGE_LABEL}
      />

      <AgentRunCard campaign={c} />
      <CampaignReviewCard campaign={c} />

      {/* Two columns that stack their own cards: no card is stretched to match the one
          beside it, so there is no empty space inside them. */}
      <div className="mt-3 grid grid-cols-1 items-start gap-3 min-[950px]:grid-cols-[1.25fr_1fr]">
        <div className="grid min-w-0 gap-3">
          <Card>
            <CardTitle title="Brief" />
            <p className="m-0 text-[13px]">{c.audience_message}</p>
            <div className="mt-3 flex flex-wrap gap-1">
              {c.channels.map((ch) => (
                <Tag key={ch} tone="gray">
                  {PLATFORM_LABEL[ch]}
                </Tag>
              ))}
            </div>
            <ProgressBar
              label="Campaign progress"
              value={pct}
              valueLabel={`${c.approved_count} of ${c.planned_count} approved`}
            />
          </Card>

          <Card>
            <CardTitle title={`Linked content (${items.length})`} />
            {content.isPending ? (
              <SkeletonCard lines={3} className="border-0 p-0 shadow-none" />
            ) : content.error ? (
              <ErrorState error={content.error} onRetry={() => void content.refetch()} />
            ) : !items.length ? (
              <EmptyState
                title="No content linked yet"
                description="Drafts created for this campaign show up here."
              />
            ) : (
              CONTENT_STATUSES.filter((s) => items.some((i) => i.status === s)).map((status) => (
                <section key={status} aria-label={STATUS_LABEL[status]} className="mb-2">
                  <h4 className="mt-2 mb-0 text-[11.5px] tracking-wider text-muted uppercase">
                    {STATUS_LABEL[status]} · {items.filter((i) => i.status === status).length}
                  </h4>
                  {items
                    .filter((i) => i.status === status)
                    .map((i) => (
                      <ContentRow key={i.id} item={i} tz={tz} onOpen={() => setOpenId(i.id)} />
                    ))}
                </section>
              ))
            )}
          </Card>
        </div>
        <div className="grid min-w-0 gap-3">
          <Card>
            <CardTitle
              title="Strategy"
              action={c.strategy && <Tag tone="rose">Strategy Agent</Tag>}
            />
            {c.strategy ? (
              <>
                {c.strategy.theme && (
                  <p className="mt-0 mb-2 text-[13px] font-bold">{c.strategy.theme}</p>
                )}
                <div className="mb-1.5 text-[11.5px] font-bold text-ink-soft">Content pillars</div>
                <div className="flex flex-wrap gap-1">
                  {c.strategy.pillars.map((p) => (
                    <Tag key={p}>{p}</Tag>
                  ))}
                </div>
                <div className="mt-3 text-[11.5px] font-bold text-ink-soft">Content mix</div>
                {mix.map(([kind, n]) => (
                  <ProgressBar
                    key={kind}
                    label={kind.replace(/_/g, ' ').replace(/^\w/, (s) => s.toUpperCase())}
                    value={mixTotal ? (n / mixTotal) * 100 : 0}
                    valueLabel={`${n}`}
                  />
                ))}
              </>
            ) : (
              <EmptyState
                icon={<Bot />}
                title="Strategy Agent hasn't run yet"
                description="Pillars and a content mix appear here once the campaign outline is generated."
              />
            )}
          </Card>
          <Card>
            <CardTitle title="Schedule" />
            {!scheduled.length ? (
              <p className="m-0 text-[12.5px] text-muted">
                Nothing on the calendar yet. Approved pieces can be placed on the{' '}
                <Link to="/calendar" className="text-primary-ink">
                  Calendar
                </Link>
                .
              </p>
            ) : (
              <ol className="m-0 grid list-none gap-2 p-0">
                {scheduled.map((i) => (
                  <li key={i.id} className="flex items-center justify-between gap-2 text-[12.5px]">
                    <span className="min-w-0">
                      <b className="block truncate">{i.title}</b>
                      <span className="text-muted">{formatDateTime(i.scheduled_at!, tz)}</span>
                    </span>
                    <StatusBadge status={i.status} />
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>

      <ContentDrawer contentId={openId} onClose={() => setOpenId(null)} />
    </>
  )
}
