import {
  BadgeCheck,
  CalendarClock,
  CalendarDays,
  ChartLine,
  ChartPie,
  ChevronRight,
  Compass,
  FilePlus2,
  Megaphone,
  Moon,
  Palette,
  Send,
  Sparkles,
  Sun,
  Sunrise,
  type LucideIcon,
} from 'lucide-react'
import { Link } from 'react-router'
import { useActiveWorkspace, useAuth } from '@/app/auth'
import {
  Button,
  Card,
  CardTitle,
  EmptyState,
  ErrorState,
  Note,
  PageHeader,
  PlatformIcon,
  ProgressBar,
  RowItem,
  SkeletonCard,
  StatCard,
  StatusBadge,
  Tag,
  buttonClass,
  toast,
} from '@/components/ui'
import { ApiError } from '@/lib/api'
import { Arrow } from '@/components/ui/Arrow'
import { FormatIcon } from '@/components/ui/FormatIcon'
import { PLATFORM_LABEL, STATUS_LABEL, formatChange, formatDateTime } from '@/lib/format'
import { can, canSee } from '@/lib/permissions'
import { useActiveBrand, useDashboard, useMarkPosted } from '@/lib/queries'
import { NeedsAttention } from './NeedsAttention'
import { Pipeline } from './Pipeline'

const trend = (pct: number | null | undefined) =>
  pct === null || pct === undefined ? 'neutral' : pct >= 0 ? 'up' : 'down'

const changeFoot = (pct: number | null) =>
  pct === null ? 'No earlier 30 days to compare' : `${formatChange(pct)} vs the 30 days before`

function greeting() {
  const h = new Date().getHours()
  return h < 12
    ? { text: 'Good morning', icon: <Sunrise /> }
    : h < 18
      ? { text: 'Good afternoon', icon: <Sun /> }
      : { text: 'Good evening', icon: <Moon /> }
}

const SHORTCUTS: { title: string; text: string; cta: string; to: string; icon: LucideIcon }[] = [
  {
    title: 'Brand Studio',
    text: 'Voice, guidelines and product photos',
    cta: 'Manage brand',
    to: 'brand',
    icon: Palette,
  },
  {
    title: 'AI Content Studio',
    text: 'Turn one brief into a finished post',
    cta: 'Open studio',
    to: '/studio',
    icon: Sparkles,
  },
  {
    title: 'Approvals',
    text: 'Check drafts and campaigns',
    cta: 'Open approvals',
    to: '/approvals',
    icon: BadgeCheck,
  },
  {
    title: 'AI Analytics',
    text: 'What you create, publish and spend',
    cta: 'Explore insights',
    to: '/analytics',
    icon: ChartLine,
  },
]

function Shortcuts({ canCreate }: { canCreate: boolean }) {
  const ws = useActiveWorkspace()
  const { brand } = useActiveBrand()
  // Creators get the studio; reviewers get approvals in its place.
  const items = SHORTCUTS.filter((m) =>
    m.to === '/studio'
      ? canCreate
      : m.to === '/approvals'
        ? !canCreate
        : m.to === 'brand'
          ? canSee(ws?.role, 'brand')
          : true,
  )
  return (
    <Card>
      <CardTitle title="Shortcuts" icon={<Compass />} tone="sage" />
      <ul className="m-0 grid list-none gap-1 p-0">
        {items.map((m) => {
          const Icon = m.icon
          return (
            <li key={m.title}>
              <Link
                to={m.to === 'brand' ? (brand ? `/brands/${brand.id}` : '/brands') : m.to}
                aria-label={m.cta}
                className="group -mx-2 flex items-center gap-3 rounded-[12px] px-2 py-2 text-ink no-underline transition-colors hover:bg-ink/[0.04]"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-[11px] bg-primary-soft text-primary-ink">
                  <Icon aria-hidden className="size-[18px]" strokeWidth={1.8} />
                </span>
                <span className="min-w-0 flex-1">
                  <b className="block text-[13.5px] font-medium">{m.title}</b>
                  <span className="block truncate text-[12px] text-muted">{m.text}</span>
                </span>
                <ChevronRight
                  aria-hidden
                  className="size-4 text-muted transition-transform duration-200 group-hover:translate-x-0.5"
                />
              </Link>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

export function OverviewPage() {
  const { data, isPending, error, refetch } = useDashboard()
  const { me } = useAuth()
  const ws = useActiveWorkspace()
  const canCreate = can(ws?.role, 'content.create')
  const first = me?.user.name.split(/\s+/)[0]
  const hello = greeting()

  return (
    <>
      <PageHeader
        eyebrow={new Date().toLocaleDateString('en-GB', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
        })}
        title={`${hello.text}${first ? `, ${first}` : ''}`}
        icon={hello.icon}
        subtitle="Here is where your content stands today."
        action={
          canCreate ? (
            <Link to="/studio" className={buttonClass('primary')}>
              <Sparkles aria-hidden />
              Create content
            </Link>
          ) : (
            <Link to="/approvals" className={buttonClass('primary')}>
              <BadgeCheck aria-hidden />
              Review drafts
            </Link>
          )
        }
      />

      {error ? (
        <ErrorState error={error} onRetry={() => void refetch()} className="mb-5" />
      ) : (
        <div className="cf-stagger mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 min-[1100px]:grid-cols-4">
          <StatCard
            label="Posts created (30 days)"
            icon={<FilePlus2 />}
            loading={isPending}
            value={data?.content_created ?? 0}
            trend={trend(data?.content_created_change_pct)}
            foot={data && changeFoot(data.content_created_change_pct)}
          />
          <StatCard
            label="Scheduled posts"
            icon={<CalendarClock />}
            loading={isPending}
            value={data?.scheduled ?? 0}
            trend="neutral"
            foot={
              data &&
              `Across ${data.scheduled_channels} channel${data.scheduled_channels === 1 ? '' : 's'}`
            }
          />
          <StatCard
            label="Posts published (30 days)"
            icon={<Send />}
            loading={isPending}
            value={data?.published ?? 0}
            trend={trend(data?.published_change_pct)}
            foot={data && changeFoot(data.published_change_pct)}
          />
          <StatCard
            label="Campaigns active"
            icon={<Megaphone />}
            loading={isPending}
            value={data?.active_campaigns ?? 0}
            trend={data?.campaigns_need_review ? 'down' : 'neutral'}
            foot={data && `${data.campaigns_need_review} waiting for review`}
          />
        </div>
      )}

      <div className="mb-4">
        <Pipeline />
      </div>

      <div className="grid grid-cols-1 items-start gap-4 min-[1100px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        {/* Left: what to do, then what's coming. */}
        <div className="grid min-w-0 gap-4">
          <NeedsAttention />
          {isPending ? (
            <SkeletonCard lines={5} />
          ) : (
            data && (
              <Card>
                <CardTitle
                  title="Upcoming content"
                  icon={<CalendarClock />}
                  action={
                    <Link to="/calendar" className={buttonClass('outline', 'sm')}>
                      View calendar <Arrow />
                    </Link>
                  }
                />
                {data.upcoming.length ? (
                  data.upcoming.map((c) => {
                    // Its time has passed but nobody tapped "I posted it" yet.
                    const due = !!c.scheduled_at && new Date(c.scheduled_at) <= new Date()
                    return (
                      <RowItem
                        key={c.id}
                        icon={<FormatIcon format={c.format} />}
                        title={
                          <Link
                            to={`/content?tab=approved&open=${c.id}`}
                            className="text-ink no-underline hover:underline"
                          >
                            {c.title}
                          </Link>
                        }
                        subtitle={`${PLATFORM_LABEL[c.platform]} · ${
                          c.scheduled_at
                            ? formatDateTime(c.scheduled_at, ws?.timezone)
                            : 'Unscheduled'
                        } · ${due ? 'Due: not marked as posted yet' : STATUS_LABEL[c.status]}`}
                        trailing={
                          due ? (
                            <span className="flex flex-wrap items-center justify-end gap-2">
                              <Tag tone="amber">Due</Tag>
                              {can(ws?.role, 'content.post') && (
                                <MarkPostedButton id={c.id} title={c.title} />
                              )}
                            </span>
                          ) : (
                            <StatusBadge status={c.status} />
                          )
                        }
                      />
                    )
                  })
                ) : (
                  <EmptyState
                    icon={<CalendarDays />}
                    title="Nothing scheduled yet"
                    description="Approved posts you schedule show up here."
                  />
                )}
              </Card>
            )
          )}
        </div>

        {/* Right: the shape of the work, and where to go next. */}
        <div className="grid min-w-0 gap-4">
          {isPending ? (
            <SkeletonCard lines={4} />
          ) : (
            data && (
              <Card>
                <CardTitle title="Posts by channel" icon={<ChartPie />} tone="amber" />
                {data.channels.length ? (
                  data.channels.map((ch) => {
                    const total = ch.in_progress + ch.scheduled + ch.published
                    return (
                      <div key={ch.platform} className="flex items-end gap-3">
                        <PlatformIcon platform={ch.platform} size={32} className="mb-px" />
                        <ProgressBar
                          className="min-w-0 flex-1"
                          label={PLATFORM_LABEL[ch.platform]}
                          value={total ? (ch.published / total) * 100 : 0}
                          valueLabel={`${ch.published} published · ${ch.scheduled} scheduled · ${ch.in_progress} in progress`}
                        />
                      </div>
                    )
                  })
                ) : (
                  <EmptyState
                    title="No posts yet"
                    description="Posts you create show up here by channel."
                  />
                )}
                <Note>Bars show the share of each channel's posts already published.</Note>
              </Card>
            )
          )}
          <Shortcuts canCreate={canCreate} />
        </div>
      </div>
    </>
  )
}

/** Owner: the post went out from the phone; count it as published. */
function MarkPostedButton({ id, title }: { id: string; title: string }) {
  const mark = useMarkPosted()
  return (
    <Button
      size="sm"
      variant="light"
      aria-label={`Mark “${title}” as posted`}
      loading={mark.isPending}
      onClick={() =>
        mark.mutate(
          { id },
          {
            onSuccess: () => toast.success('Marked as posted'),
            onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Could not save'),
          },
        )
      }
    >
      Mark as posted
    </Button>
  )
}
