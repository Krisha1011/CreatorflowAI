import {
  CalendarClock,
  ChevronRight,
  CircleCheck,
  Eye,
  PenLine,
  Send,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import { Fragment } from 'react'
import { Link } from 'react-router'
import { Card, CardTitle, IconTile, Skeleton, type IconTone } from '@/components/ui'
import { useContentList } from '@/lib/queries'
import type { ContentStatus } from '@/lib/types'

interface Stage {
  status: ContentStatus
  label: string
  hint: string
  icon: LucideIcon
  tone: IconTone
  to: string
}

const STAGES: Stage[] = [
  {
    status: 'draft',
    label: 'Drafts',
    hint: 'Being written',
    icon: PenLine,
    tone: 'ink',
    to: '/content?tab=draft',
  },
  {
    status: 'in_review',
    label: 'In review',
    hint: 'Waiting for approval',
    icon: Eye,
    tone: 'amber',
    to: '/content?tab=in_review',
  },
  {
    status: 'approved',
    label: 'Approved',
    hint: 'Ready to schedule',
    icon: CircleCheck,
    tone: 'sage',
    to: '/content?tab=approved',
  },
  {
    status: 'scheduled',
    label: 'Scheduled',
    hint: 'On the calendar',
    icon: CalendarClock,
    tone: 'primary',
    to: '/calendar',
  },
  {
    status: 'published',
    label: 'Published',
    hint: 'Live on a channel',
    icon: Send,
    tone: 'teal',
    to: '/content',
  },
]

/** Where every post is right now, as the steps it moves through. */
export function Pipeline() {
  const { data, isPending } = useContentList()
  const count = (s: ContentStatus) => (data ?? []).filter((i) => i.status === s).length
  return (
    <Card>
      <CardTitle
        title="Content pipeline"
        subtitle="Every post moves left to right; click a step to see its posts."
        icon={<Workflow />}
        tone="teal"
      />
      <ol
        aria-label="Content pipeline"
        className="m-0 flex list-none flex-wrap items-stretch gap-2 p-0"
      >
        {STAGES.map((s, i) => {
          const Icon = s.icon
          return (
            <Fragment key={s.status}>
              {i > 0 && (
                <li aria-hidden className="hidden items-center text-field min-[1100px]:flex">
                  <ChevronRight className="size-4" />
                </li>
              )}
              <li className="min-w-[140px] flex-1">
                <Link
                  to={s.to}
                  className="group flex h-full items-center gap-3 rounded-[14px] border border-line bg-subtle/60 p-3 text-ink no-underline transition-[transform,background-color,box-shadow] duration-200 hover:-translate-y-0.5 hover:bg-paper hover:shadow-card"
                >
                  <IconTile
                    tone={s.tone}
                    size="md"
                    className="transition-transform duration-300 group-hover:scale-110"
                  >
                    <Icon />
                  </IconTile>
                  <span className="min-w-0">
                    {isPending ? (
                      <Skeleton className="mb-1 h-6 w-8" />
                    ) : (
                      <b className="font-display block text-[22px] leading-none font-semibold tabular-nums">
                        {count(s.status)}
                      </b>
                    )}
                    <span className="mt-1 block text-[12.5px] font-medium">{s.label}</span>
                    <span className="block truncate text-[11.5px] text-muted">{s.hint}</span>
                  </span>
                </Link>
              </li>
            </Fragment>
          )
        })}
      </ol>
    </Card>
  )
}
