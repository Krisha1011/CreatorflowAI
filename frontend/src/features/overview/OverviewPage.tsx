import { Link } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import {
  Card,
  CardTitle,
  EmptyState,
  ErrorState,
  Eyebrow,
  Note,
  ProgressBar,
  RowItem,
  SkeletonCard,
  StatCard,
  StatusBadge,
} from '@/components/ui'
import {
  FORMAT_ICON,
  PLATFORM_LABEL,
  STATUS_LABEL,
  formatChange,
  formatDateTime,
  formatPct,
} from '@/lib/format'
import { can, canSee } from '@/lib/permissions'
import { useActiveBrand, useDashboard } from '@/lib/queries'
import { NeedsAttention } from './NeedsAttention'

function Hero({ canCreate }: { canCreate: boolean }) {
  return (
    <div className="relative flex items-center justify-between gap-5 overflow-hidden rounded-xl bg-linear-[112deg] from-[#29213f] via-[#6349bb] via-58% to-[#d66c9a] p-5 text-white sm:px-[29px] sm:py-[27px]">
      <span
        aria-hidden
        className="pointer-events-none absolute -top-[85px] right-[20%] text-[210px] text-white/5"
      >
        ✳
      </span>
      <div className="relative z-[1]">
        <Eyebrow className="text-[#e3d8ff]">Create consistently. Grow intentionally.</Eyebrow>
        <h2 className="my-[5px] text-[25px] font-extrabold tracking-[-0.6px]">
          Your content engine, powered by AI.
        </h2>
        <p className="mt-0 mb-4 max-w-[600px] text-[#e7dff6]">
          Plan campaigns, create on-brand content, organize publishing, and understand what works —
          all in one creative workspace.
        </p>
        <Link
          to={canCreate ? '/studio' : '/approvals'}
          className="inline-flex items-center rounded-sm bg-white px-[15px] py-2.5 text-[12px] font-bold text-[#5a3da9] no-underline"
        >
          {canCreate ? 'Create content ✦' : 'Review drafts ✓'}
        </Link>
      </div>
      <div aria-hidden className="relative z-[1] mx-6 hidden text-[78px] min-[650px]:block">
        🎨
      </div>
    </div>
  )
}

const MODULES = [
  {
    eyebrow: '01 · Identity',
    title: 'Brand Studio',
    text: 'Give AI your voice, audience, and brand guidelines.',
    cta: 'Manage brand →',
    to: 'brand',
  },
  {
    eyebrow: '02 · Creation',
    title: 'AI Content Studio',
    text: 'Generate platform-ready content from a single brief.',
    cta: 'Open studio →',
    to: '/studio',
  },
  {
    eyebrow: '02 · Review',
    title: 'Approvals',
    text: 'Check drafts against the brand rules, polish them, and approve.',
    cta: 'Open approvals →',
    to: '/approvals',
  },
  {
    eyebrow: '03 · Growth',
    title: 'AI Analytics',
    text: 'Turn content performance into practical next steps.',
    cta: 'Explore insights →',
    to: '/analytics',
  },
] as const

export function OverviewPage() {
  const { data, isPending, error, refetch } = useDashboard()
  const { brand } = useActiveBrand()
  const ws = useActiveWorkspace()
  const canCreate = can(ws?.role, 'content.create')
  // Creators see the studio card; reviewers see the approvals card in its place.
  const modules = MODULES.filter((m) =>
    m.to === '/studio'
      ? canCreate
      : m.to === '/approvals'
        ? !canCreate
        : m.to === 'brand'
          ? canSee(ws?.role, 'brand')
          : true,
  )

  return (
    <>
      <Hero canCreate={canCreate} />
      <NeedsAttention />

      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} className="my-[18px]" />
      ) : (
        <div className="my-[18px] grid grid-cols-1 gap-4 sm:grid-cols-2 min-[950px]:grid-cols-4">
          <StatCard
            label="Content pieces created"
            loading={isPending}
            value={data?.content_created ?? 0}
            foot={data && `${formatChange(data.content_created_change_pct)} this month`}
          />
          <StatCard
            label="Scheduled posts"
            loading={isPending}
            value={data?.scheduled ?? 0}
            trend="neutral"
            foot={
              data &&
              `Across ${data.scheduled_channels} channel${data.scheduled_channels === 1 ? '' : 's'}`
            }
          />
          <StatCard
            label="Engagement rate"
            loading={isPending}
            value={data ? formatPct(data.engagement_rate) : '—'}
            trend={data && data.engagement_change_pct < 0 ? 'down' : 'up'}
            foot={data && `${formatChange(data.engagement_change_pct)} vs last period`}
          />
          <StatCard
            label="Campaigns active"
            loading={isPending}
            value={data?.active_campaigns ?? 0}
            trend={data?.campaigns_need_review ? 'down' : 'neutral'}
            foot={data && `${data.campaigns_need_review} need your review`}
          />
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 min-[950px]:grid-cols-[1.25fr_1fr]">
        {isPending ? (
          <>
            <SkeletonCard lines={5} />
            <SkeletonCard lines={5} />
          </>
        ) : (
          data && (
            <>
              <Card>
                <CardTitle
                  title="Upcoming content"
                  action={
                    <Link
                      to="/calendar"
                      className="rounded-sm bg-violet-soft px-3 py-1.5 text-[11px] font-bold text-violet-ink no-underline"
                    >
                      View calendar →
                    </Link>
                  }
                />
                {data.upcoming.length ? (
                  data.upcoming.map((c) => (
                    <RowItem
                      key={c.id}
                      icon={FORMAT_ICON[c.format]}
                      title={c.title}
                      subtitle={`${PLATFORM_LABEL[c.platform]} · ${
                        c.scheduled_at
                          ? formatDateTime(c.scheduled_at, ws?.timezone)
                          : 'Unscheduled'
                      } · ${STATUS_LABEL[c.status]}`}
                      trailing={<StatusBadge status={c.status} />}
                    />
                  ))
                ) : (
                  <EmptyState
                    icon="🗓️"
                    title="Nothing scheduled yet"
                    description="Approved posts you schedule show up here."
                    action={
                      canCreate ? (
                        <Link to="/studio" className="text-[12px] font-bold text-violet-ink">
                          Create content →
                        </Link>
                      ) : undefined
                    }
                  />
                )}
              </Card>
              <Card>
                <CardTitle
                  title="Channel performance"
                  action={<span className="text-[10px] text-muted">Seeded demo metrics</span>}
                />
                {data.channels.length ? (
                  data.channels.map((ch) => (
                    <ProgressBar
                      key={ch.platform}
                      label={PLATFORM_LABEL[ch.platform]}
                      value={ch.engagement_rate * 10}
                      valueLabel={`${formatPct(ch.engagement_rate)} · ${ch.posts} posts`}
                    />
                  ))
                ) : (
                  <EmptyState
                    title="No metrics yet"
                    description="Publish content to see results."
                  />
                )}
                <Note>
                  Engagement rate per channel from seeded sample data, not live platform metrics.
                </Note>
              </Card>
            </>
          )
        )}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 min-[650px]:grid-cols-3">
        {modules.map((m) => (
          <Card key={m.title}>
            <Eyebrow>{m.eyebrow}</Eyebrow>
            <h3 className="my-2 text-[15px] font-bold">{m.title}</h3>
            <p className="mt-0 mb-3 text-[11px] text-muted">{m.text}</p>
            <Link
              to={m.to === 'brand' ? (brand ? `/brands/${brand.id}` : '/brands') : m.to}
              className="inline-flex rounded-sm bg-violet-soft px-[15px] py-2.5 text-[12px] font-bold text-violet-ink no-underline hover:bg-[#e6e0ff]"
            >
              {m.cta}
            </Link>
          </Card>
        ))}
      </div>
    </>
  )
}
