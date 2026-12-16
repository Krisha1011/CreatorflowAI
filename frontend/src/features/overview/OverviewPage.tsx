import { BadgeCheck, CalendarClock, CalendarDays, Moon, Sparkles, Sun, Sunrise } from 'lucide-react'
import { Link } from 'react-router'
import { useActiveWorkspace, useAuth } from '@/app/auth'
import {
  Button,
  Card,
  CardTitle,
  EmptyState,
  ErrorState,
  PageHeader,
  RowItem,
  SkeletonCard,
  StatusBadge,
  Tag,
  buttonClass,
  toast,
} from '@/components/ui'
import { ApiError } from '@/lib/api'
import { Arrow } from '@/components/ui/Arrow'
import { FormatIcon } from '@/components/ui/FormatIcon'
import { isDue } from '@/lib/flow'
import { PLATFORM_LABEL, formatDateTime } from '@/lib/format'
import { can, canSee } from '@/lib/permissions'
import { useDashboard, useMarkPosted } from '@/lib/queries'
import { InsightsSnapshot } from './InsightsSnapshot'
import { NeedsAttention } from './NeedsAttention'
import { CompetitorsCard } from './CompetitorsCard'
import { SetupCard } from './SetupCard'

function greeting() {
  const h = new Date().getHours()
  return h < 12
    ? { text: 'Good morning', icon: <Sunrise /> }
    : h < 18
      ? { text: 'Good afternoon', icon: <Sun /> }
      : { text: 'Good evening', icon: <Moon /> }
}

/** Home: what needs you now, how the week went, then what's coming up. */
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
        title={`${hello.text}${first ? `, ${first}` : ''}`}
        icon={hello.icon}
        action={
          canCreate ? (
            <Link to="/studio" className={buttonClass('primary')}>
              <Sparkles aria-hidden />
              Create post
            </Link>
          ) : (
            <Link to="/approvals" className={buttonClass('primary')}>
              <BadgeCheck aria-hidden />
              Review drafts
            </Link>
          )
        }
      />

      {/* Unfinished setup is the first thing to do, so it leads, across the page. */}
      {can(ws?.role, 'brand.edit') && <SetupCard />}

      {/* The week runs across the page as one row of four numbers. */}
      {canSee(ws?.role, 'analytics') && (
        <div className="@container mb-3">
          <InsightsSnapshot />
        </div>
      )}

      {/* Wide screens, two equal columns that each stack their own cards (no stretching):
          what's next on the left; what needs you and competitors on the right. */}
      <div className="grid items-start gap-3 xl:grid-cols-2">
        <div className="grid min-w-0 content-start gap-3">
          {error ? (
            <ErrorState error={error} onRetry={() => void refetch()} />
          ) : isPending ? (
            <SkeletonCard lines={4} />
          ) : (
            data && (
              <Card>
                <CardTitle
                  title="Coming up"
                  icon={<CalendarClock />}
                  action={
                    <Link to="/calendar" className={buttonClass('outline', 'sm')}>
                      Open calendar <Arrow />
                    </Link>
                  }
                />
                {data.upcoming.length ? (
                  data.upcoming.map((c) => {
                    // Its time has passed but nobody tapped "I posted it" yet.
                    const due = isDue(c)
                    return (
                      <RowItem
                        key={c.id}
                        icon={<FormatIcon format={c.format} />}
                        title={
                          <Link
                            to={`/content?tab=scheduled&open=${c.id}`}
                            className="text-ink no-underline hover:underline"
                          >
                            {c.title}
                          </Link>
                        }
                        subtitle={`${PLATFORM_LABEL[c.platform]} · ${
                          c.scheduled_at
                            ? formatDateTime(c.scheduled_at, ws?.timezone)
                            : 'Unscheduled'
                        }${due ? ' · not marked as posted yet' : ''}`}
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
                    description="Make a post, then pick a day for it in the calendar."
                    action={
                      canCreate && (
                        <Link to="/studio" className={buttonClass('light', 'sm')}>
                          <Sparkles aria-hidden />
                          Create a post
                        </Link>
                      )
                    }
                  />
                )}
              </Card>
            )
          )}
        </div>
        <div className="grid min-w-0 content-start gap-3">
          <NeedsAttention />
          {can(ws?.role, 'competitors.manage') && <CompetitorsCard />}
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
