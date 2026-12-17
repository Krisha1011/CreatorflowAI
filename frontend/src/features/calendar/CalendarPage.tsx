import { CalendarDays, Circle, CircleCheck, Plus } from 'lucide-react'
import { useMemo, useState, type DragEvent } from 'react'
import { useActiveWorkspace } from '@/app/auth'
import {
  AIHighlight,
  Button,
  Card,
  CardTitle,
  ErrorState,
  Field,
  PageHeader,
  RowItem,
  Select,
  SkeletonCard,
  STATUS_TONE,
  Tag,
  toast,
} from '@/components/ui'
import { ContentDrawer } from '@/features/content/ContentDrawer'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { can } from '@/lib/permissions'
import {
  DEFAULT_TZ,
  FORMAT_LABEL,
  PLATFORM_LABEL,
  PLATFORM_SHORT,
  STATUS_LABEL,
} from '@/lib/format'
import { useCalendar, useCampaigns, useReschedule } from '@/lib/queries'
import { PLATFORMS, type ContentItem } from '@/lib/types'
import { AddContentModal } from './AddContentModal'
import { CHANNEL_STYLE, CHANNEL_TAG } from './channels'
import { MoveModal } from './MoveModal'
import {
  DAY_MS,
  civilDayOf,
  dayLabel,
  moveToDay,
  timeLabel,
  weekBounds,
  weekLabel,
  weekStartOf,
} from './tz'

const DOT: Record<string, string> = {
  primary: 'bg-primary',
  amber: 'bg-amber-ink',
  sage: 'bg-sage-ink',
  teal: 'bg-teal',
  gray: 'bg-muted',
  ink: 'bg-ink',
  red: 'bg-red-ink',
}

function EventChip({
  item,
  tz,
  onOpen,
  onMove,
  canPlan,
}: {
  item: ContentItem
  tz: string
  onOpen: () => void
  onMove: () => void
  canPlan: boolean
}) {
  const draggable = canPlan && item.status !== 'published'
  return (
    <div
      draggable={draggable}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', item.id)
        e.dataTransfer.effectAllowed = 'move'
      }}
      className={cn(
        'group mt-[7px] rounded-[5px] p-[5px] text-[11.5px] leading-tight',
        CHANNEL_STYLE[item.platform],
        item.status === 'failed' && 'ring-1 ring-red-ink',
        draggable && 'cursor-grab active:cursor-grabbing',
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        className="block w-full text-left"
        aria-label={`${item.title}, ${PLATFORM_LABEL[item.platform]}, ${timeLabel(item.scheduled_at!, tz)}, ${STATUS_LABEL[item.status]}`}
      >
        <span className="flex items-center gap-1">
          <span
            aria-hidden
            title={STATUS_LABEL[item.status]}
            className={cn('size-1.5 shrink-0 rounded-full', DOT[STATUS_TONE[item.status]])}
          />
          <span className="font-semibold break-words">
            {PLATFORM_SHORT[item.platform]} · {item.title}
          </span>
        </span>
        <span className="mt-0.5 block opacity-80">
          {timeLabel(item.scheduled_at!, tz)} · {STATUS_LABEL[item.status]}
        </span>
      </button>
      {draggable && (
        <button
          type="button"
          onClick={onMove}
          className="mt-1 text-[10.5px] font-bold underline opacity-70 hover:opacity-100 focus:opacity-100"
          aria-label={`Move ${item.title}`}
        >
          Move…
        </button>
      )}
    </div>
  )
}

export function CalendarPage() {
  const ws = useActiveWorkspace()
  const tz = ws?.timezone ?? DEFAULT_TZ
  const [monday, setMonday] = useState(() => weekStartOf(Date.now(), tz))
  const [platform, setPlatform] = useState('')
  const [campaignId, setCampaignId] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [moving, setMoving] = useState<ContentItem | null>(null)
  const [adding, setAdding] = useState(false)
  const [addDay, setAddDay] = useState<number | null>(null)
  // Dragging is a mouse habit; on touch screens point at the date picker instead.
  const [touch] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches,
  )
  const [dropDay, setDropDay] = useState<number | null>(null)
  // Reviewers see the schedule; owners and editors plan it.
  const canPlan = can(ws?.role, 'calendar.plan')

  const bounds = weekBounds(monday, tz)
  const calendar = useCalendar({
    ...bounds,
    platform: platform || undefined,
    campaign_id: campaignId || undefined,
  })
  const campaigns = useCampaigns()
  const reschedule = useReschedule()
  const items = useMemo(() => calendar.data ?? [], [calendar.data])

  const days = Array.from({ length: 7 }, (_, i) => monday + i * DAY_MS)
  const [today] = useState(() => civilDayOf(Date.now(), tz))
  const byDay = useMemo(() => {
    const map = new Map<number, ContentItem[]>()
    for (const it of items) {
      const d = civilDayOf(it.scheduled_at!, tz)
      map.set(d, [...(map.get(d) ?? []), it])
    }
    return map
  }, [items, tz])

  async function onDrop(e: DragEvent, day: number) {
    e.preventDefault()
    setDropDay(null)
    const id = e.dataTransfer.getData('text/plain')
    const item = items.find((x) => x.id === id)
    if (!item?.scheduled_at || civilDayOf(item.scheduled_at, tz) === day) return
    try {
      await reschedule.mutateAsync({ id, scheduled_at: moveToDay(item.scheduled_at, day, tz) })
      toast.success(`Moved “${item.title}” to ${dayLabel(day)}`)
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not reschedule')
    }
  }

  // ---- checklist + suggestions computed from the visible week ----
  const invalid = items.filter((i) => i.validation.errors.length > 0).length
  const unapproved = items.filter((i) => i.status === 'draft' || i.status === 'in_review').length
  const failed = items.filter((i) => i.status === 'failed').length
  const formatCounts = Object.entries(
    items.reduce<Record<string, number>>((acc, i) => {
      acc[i.format] = (acc[i.format] ?? 0) + 1
      return acc
    }, {}),
  ).sort((a, b) => b[1] - a[1])

  return (
    <>
      <PageHeader
        title="Calendar"
        icon={<CalendarDays />}
        subtitle={
          canPlan
            ? touch
              ? 'Open a post to pick a new date, or tap + on a day to plan one.'
              : 'Drag a post to another day, or press + on a day to plan one.'
            : undefined
        }
        action={
          canPlan ? (
            <Button
              onClick={() => {
                setAddDay(null)
                setAdding(true)
              }}
            >
              <Plus aria-hidden />
              Plan a post
            </Button>
          ) : undefined
        }
      />

      <Card>
        <div className="mb-3.5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="m-0 text-[14px] font-bold">{weekLabel(monday)}</h2>
            <Tag tone="sage">
              {items.length} {items.length === 1 ? 'item' : 'items'} planned
            </Tag>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="light"
              size="sm"
              aria-label="Previous week"
              onClick={() => setMonday((m) => m - 7 * DAY_MS)}
            >
              ‹
            </Button>
            <Button
              variant="light"
              size="sm"
              onClick={() => setMonday(weekStartOf(Date.now(), tz))}
            >
              Today
            </Button>
            <Button
              variant="light"
              size="sm"
              aria-label="Next week"
              onClick={() => setMonday((m) => m + 7 * DAY_MS)}
            >
              ›
            </Button>
          </div>
        </div>

        <div className="mb-3 grid grid-cols-1 gap-x-3 sm:grid-cols-2 lg:max-w-xl">
          <Field label="Channel" className="my-0">
            <Select value={platform} onChange={(e) => setPlatform(e.target.value)}>
              <option value="">All channels</option>
              {PLATFORMS.map((p) => (
                <option key={p} value={p}>
                  {PLATFORM_LABEL[p]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Campaign" className="my-0">
            <Select value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
              <option value="">All campaigns</option>
              {campaigns.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {calendar.isPending ? (
          <SkeletonCard lines={4} />
        ) : calendar.error ? (
          <ErrorState error={calendar.error} onRetry={() => void calendar.refetch()} />
        ) : (
          <ol
            aria-label="Week"
            className="m-0 grid list-none grid-cols-1 gap-1.5 p-0 min-[650px]:grid-cols-7"
          >
            {days.map((day) => {
              const dayItems = byDay.get(day) ?? []
              return (
                <li
                  key={day}
                  aria-label={dayLabel(day)}
                  onDragOver={(e) => {
                    if (!canPlan) return
                    e.preventDefault()
                    setDropDay(day)
                  }}
                  onDragLeave={() => setDropDay((d) => (d === day ? null : d))}
                  onDrop={(e) => void onDrop(e, day)}
                  className={cn(
                    'min-w-0 rounded-sm border border-line bg-subtle p-[7px] min-[650px]:min-h-[120px]',
                    day === today && 'border-primary/50 bg-primary-wash',
                    dropDay === day && 'ring-2 ring-primary',
                  )}
                >
                  <strong className={cn('text-[11.5px]', day === today && 'text-primary-ink')}>
                    {dayLabel(day)}
                  </strong>
                  {dayItems.map((it) => (
                    <EventChip
                      key={it.id}
                      item={it}
                      tz={tz}
                      onOpen={() => setOpenId(it.id)}
                      onMove={() => setMoving(it)}
                      canPlan={canPlan}
                    />
                  ))}
                  {!dayItems.length && (
                    <span className="mt-1 block text-[11.5px] text-muted min-[650px]:hidden">
                      Nothing planned
                    </span>
                  )}
                  {canPlan && day >= today && (
                    <button
                      type="button"
                      aria-label={`Plan a post on ${dayLabel(day)}`}
                      title="Plan a post on this day"
                      onClick={() => {
                        setAddDay(day)
                        setAdding(true)
                      }}
                      className="mt-1.5 flex h-8 w-full items-center justify-center rounded-[10px] border border-dashed border-line text-muted transition-colors hover:border-primary/40 hover:bg-paper/60 hover:text-primary-ink"
                    >
                      <Plus aria-hidden className="size-4" />
                    </button>
                  )}
                </li>
              )
            })}
          </ol>
        )}

        <div className="mt-[18px] flex flex-wrap gap-1">
          {PLATFORMS.map((p) => (
            <Tag key={p} tone={CHANNEL_TAG[p]} dot>
              {PLATFORM_LABEL[p]}
            </Tag>
          ))}
          <Tag tone="red" dot>
            Failed to publish
          </Tag>
        </div>
      </Card>

      <div className="mt-4 grid grid-cols-1 gap-4 min-[950px]:grid-cols-2">
        <Card>
          <CardTitle
            title="Publishing checklist"
            action={<span className="text-[11.5px] text-muted">This week</span>}
          />
          {items.length === 0 ? (
            // Nothing planned: green checks here would claim the week is ready when it is empty.
            <p className="m-0 text-[13px] text-muted">
              Nothing planned this week. Each post you schedule is checked here for rule problems,
              approval and publishing.
            </p>
          ) : (
            <>
              <RowItem
                icon={invalid ? <Circle /> : <CircleCheck />}
                title={
                  invalid
                    ? `${invalid} post${invalid === 1 ? '' : 's'} need fixes`
                    : 'Every post passed the checks'
                }
                subtitle={
                  invalid
                    ? 'Banned claims or platform limits. Open them to fix.'
                    : 'No banned claims or platform-limit problems.'
                }
              />
              <RowItem
                icon={unapproved ? <Circle /> : <CircleCheck />}
                title={
                  unapproved
                    ? `${unapproved} post${unapproved === 1 ? '' : 's'} waiting for approval`
                    : 'Every post is approved'
                }
                subtitle={
                  unapproved
                    ? 'Still a draft or in review. Posts go out only once a person approves them.'
                    : 'All set to go out on time.'
                }
              />
              <RowItem
                icon={failed ? <Circle /> : <CircleCheck />}
                title={
                  failed
                    ? `${failed} post${failed === 1 ? '' : 's'} failed to publish`
                    : 'Nothing failed to publish'
                }
                subtitle={failed ? 'Open it to try again.' : 'No failed posts this week.'}
              />
            </>
          )}
        </Card>
        <Card>
          <CardTitle title="Scheduling tips" />
          <AIHighlight title="Suggested experiment:">
            Compare two posting windows for similar content over multiple weeks.
          </AIHighlight>
          <AIHighlight title="Content balance:">
            {formatCounts.length
              ? `This week: ${formatCounts.map(([f, n]) => `${n} × ${FORMAT_LABEL[f as ContentItem['format']].toLowerCase()}`).join(', ')}. Mix educational, behind-the-scenes, community and promotional posts.`
              : 'Nothing planned yet. Aim for a mix of tips, behind-the-scenes, community and promotional posts.'}
          </AIHighlight>
          {items.length > 0 && byDay.size < 5 && (
            <AIHighlight title="Spread it out:">
              Only {byDay.size} of 7 days have content. Consider spreading posts across more days.
            </AIHighlight>
          )}
        </Card>
      </div>

      <AddContentModal open={adding} onOpenChange={setAdding} tz={tz} day={addDay} />
      <MoveModal item={moving} tz={tz} onClose={() => setMoving(null)} />
      <ContentDrawer contentId={openId} onClose={() => setOpenId(null)} />
    </>
  )
}
