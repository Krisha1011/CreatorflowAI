import {
  ArrowRight,
  AtSign,
  Check,
  ChevronDown,
  Globe,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Undo2,
  UserPlus,
} from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import {
  Button,
  Card,
  CardTitle,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  PageHeader,
  SkeletonCard,
  Tag,
  toast,
} from '@/components/ui'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatCompact, initials } from '@/lib/format'
import { can } from '@/lib/permissions'
import {
  useActiveBrand,
  useBrands,
  useAddCompetitor,
  useCompetitorInsights,
  useCompetitors,
  useDiscoverCompetitors,
  useInstagramAccount,
  useUpdateCompetitor,
} from '@/lib/queries'
import type { Competitor, CompetitorList } from '@/lib/types'
import { LABEL, parseEntry } from './entries'
import { AnalyseBar, InsightsSection } from './Insights'
import { ConnectInstagramButton } from '@/features/settings/ConnectedAccountsCard'

/** The followed accounts' list: "Manage the list" opens it and scrolls to it. */
const LIST_ID = 'your-competitors'

function errorText(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.message : fallback
}

export function CompetitorsPage() {
  const { brand } = useActiveBrand()
  const ws = useActiveWorkspace()
  const ig = useInstagramAccount()
  const owner = can(ws?.role, 'competitors.manage')
  const { data, error, isPending, refetch } = useCompetitors(brand?.id)
  const [listOpen, setListOpen] = useState(false)

  if (!brand) return null
  const running = data?.run?.status === 'queued' || data?.run?.status === 'running'
  const tracked = data?.items.filter((c) => c.status === 'tracked') ?? []
  const suggested = data?.items.filter((c) => c.status === 'suggested') ?? []
  const max = data?.max_tracked ?? 5
  const full = tracked.length >= max
  const connected = !!data?.instagram_connected

  function manageList() {
    setListOpen(true)
    // Once the list has opened.
    window.setTimeout(() =>
      document.getElementById(LIST_ID)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }),
    )
  }

  // "Add competitors" and "Update the analysis" sit at the top right, beside the title.
  const actions = data && connected && !!tracked.length && (
    <AnalyseBar
      brandId={brand.id}
      owner={owner}
      extra={
        owner && (
          <AddCompetitors
            brandId={brand.id}
            data={data}
            suggested={suggested}
            full={full}
            onManage={manageList}
          />
        )
      }
    />
  )

  return (
    <>
      <PageHeader
        icon={<Radar />}
        title="Competitors"
        subtitle="See what brands like yours post on Instagram, compare their results with yours, and find ideas to try."
        action={actions || undefined}
      />
      <div className="@container grid gap-4">
        {error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : isPending || !data ? (
          <SkeletonCard lines={4} />
        ) : (
          <>
            <FirstSteps
              brandId={brand.id}
              brandName={brand.name}
              handle={ig?.username ?? null}
              connected={connected}
              owner={owner}
              tracked={tracked.length}
              max={max}
              onManage={manageList}
            />
            {!connected && (
              <Card className="border-amber-ink/30 bg-amber-soft">
                <CardTitle
                  icon={<AtSign />}
                  tone="amber"
                  title="Connect Instagram first"
                  subtitle="We check every competitor through Instagram, so the numbers are real."
                  className={owner ? 'mb-3' : ''}
                />
                {owner && <ConnectInstagramButton />}
              </Card>
            )}
            {owner && connected && !tracked.length && (
              <Card>
                <div className="grid gap-4 md:grid-cols-2">
                  <section aria-label="Find competitors" className="min-w-0">
                    <AddHeading
                      icon={<Search />}
                      title="Find competitors"
                      text="We look for Instagram accounts like yours and check each one."
                    />
                    <SearchForm
                      brandId={brand.id}
                      market={data.market}
                      running={running}
                      error={data.run?.status === 'failed' ? data.run.error : null}
                    />
                  </section>
                  <section
                    aria-label="Add an Instagram account"
                    className="min-w-0 border-line max-md:border-t max-md:pt-5 md:border-l md:pl-6"
                  >
                    <AddHeading
                      icon={<UserPlus />}
                      title="Add an Instagram account"
                      text="Know a brand like yours already? Add it by its username or website."
                    />
                    <AddForm brandId={brand.id} />
                  </section>
                </div>
              </Card>
            )}
            {running && (
              <p role="status" className="m-0 text-[13px] text-muted">
                Searching for brands like yours and checking each one with Instagram. This takes
                about a minute.
              </p>
            )}

            {/* Every card runs the full width: the overview, then the brands you follow. */}
            <div className="grid gap-4">
              {connected && !!tracked.length && <InsightsSection brandId={brand.id} />}
              <Following
                title={`Your competitors (${tracked.length} of ${max})`}
                empty={
                  suggested.length
                    ? 'Follow the ones you want to compare with from the suggestions below.'
                    : null
                }
                items={tracked}
                brandId={brand.id}
                owner={owner}
                full={full}
                max={max}
                open={listOpen}
                onOpenChange={setListOpen}
              />
            </div>
            {/* Once some are followed, the rest live in "Add competitors". */}
            {!tracked.length && (
              <Section
                title="Suggestions"
                items={suggested}
                brandId={brand.id}
                owner={owner}
                full={false}
              />
            )}
            {/* Without Instagram the card above already says what to do next. */}
            {connected && !data.items.length && !running && (
              <EmptyState
                icon={<Radar />}
                title="No competitors yet"
                description={
                  owner
                    ? 'Find brands like yours, or add the ones you already know.'
                    : 'The owner picks the competitors to follow.'
                }
              />
            )}
            {owner && !tracked.length && !!data.dismissed.length && (
              <DismissedList items={data.dismissed} brandId={brand.id} />
            )}
          </>
        )}
      </div>
    </>
  )
}

/** Three steps, ticked off as they're done, so a first visit knows where to start: your
 * brand, the competitors you follow, then the comparison. */
function FirstSteps({
  brandId,
  brandName,
  handle,
  connected,
  owner,
  tracked,
  max,
  onManage,
}: {
  brandId: string
  brandName: string
  handle: string | null
  connected: boolean
  owner: boolean
  tracked: number
  max: number
  onManage: () => void
}) {
  const { data } = useCompetitorInsights(brandId, connected && tracked > 0)
  const manyBrands = (useBrands().data?.length ?? 0) > 1
  const analysed = tracked > 0 && !!data?.analysed_at
  const link = 'inline-flex items-center gap-1 text-[12.5px] font-semibold text-primary-ink'
  const steps: { title: string; done: boolean; text: ReactNode; action?: ReactNode }[] = [
    {
      title: 'Your brand',
      done: connected,
      text: connected ? (
        <>
          <b className="font-semibold text-ink">{brandName}</b>
          {handle && ` · @${handle}`}
        </>
      ) : (
        `Connect the Instagram account of ${brandName} first.`
      ),
      // Only offer a switch when there is something to switch to.
      action: manyBrands && (
        <Link to="/brands" className={link}>
          Switch brand
        </Link>
      ),
    },
    {
      title: 'Add competitors',
      done: tracked > 0,
      text: tracked
        ? `You follow ${tracked} of ${max}.`
        : `Follow up to ${max} brands like yours on Instagram.`,
      action: tracked > 0 && (
        <button type="button" onClick={onManage} className={cn(link, 'cursor-pointer')}>
          Manage the list
        </button>
      ),
    },
    {
      title: 'Compare results',
      done: analysed,
      text: analysed
        ? 'See each brand next to yours, and what to try.'
        : tracked
          ? owner
            ? 'Press “Analyse their posts” at the top.'
            : 'Opens once the owner analyses their posts.'
          : 'Opens once you follow a brand.',
      action: analysed && (
        <Link to="/competitors/compare" className={link}>
          Open Compare
          <ArrowRight aria-hidden className="size-3.5" />
        </Link>
      ),
    },
  ]
  const now = steps.findIndex((s) => !s.done)
  return (
    <ol aria-label="Getting started" className="m-0 grid list-none gap-2.5 p-0 @3xl:grid-cols-3">
      {steps.map((s, i) => (
        <li
          key={s.title}
          aria-current={i === now ? 'step' : undefined}
          className={cn(
            'flex gap-3 rounded-[16px] border bg-paper p-3.5 transition-shadow',
            i === now ? 'border-primary/40 shadow-card' : 'border-line',
          )}
        >
          <span
            aria-hidden
            className={cn(
              'grid size-7 shrink-0 place-items-center rounded-full text-[12.5px] font-bold',
              s.done
                ? 'bg-sage-ink text-paper'
                : i === now
                  ? 'bg-primary text-on-primary'
                  : 'bg-subtle text-muted',
            )}
          >
            {s.done ? <Check className="size-4" /> : i + 1}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px] leading-tight font-semibold">
              {s.title}
              {s.done && <span className="sr-only"> (done)</span>}
            </div>
            <p className="m-0 mt-0.5 text-[12.5px] leading-snug text-muted">{s.text}</p>
            {s.action && <div className="mt-1.5">{s.action}</div>}
          </div>
        </li>
      ))}
    </ol>
  )
}

function AddHeading({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div className="mb-3 flex items-start gap-2.5">
      <span
        aria-hidden
        className="grid size-8 shrink-0 place-items-center rounded-full bg-primary-soft text-primary-ink [&_svg]:size-4"
      >
        {icon}
      </span>
      <div className="min-w-0">
        <h2 className="m-0 text-[15px] leading-tight font-semibold">{title}</h2>
        <p className="m-0 mt-0.5 text-[12.5px] text-muted">{text}</p>
      </div>
    </div>
  )
}

/** "Find competitors": suggestions from the country where your customers are. */
function SearchForm({
  brandId,
  market,
  running,
  error,
}: {
  brandId: string
  market: string
  running: boolean
  error: string | null
}) {
  const [where, setWhere] = useState(market)
  const discover = useDiscoverCompetitors(brandId)

  function find(e: FormEvent) {
    e.preventDefault()
    discover.mutate(where.trim(), {
      onError: (err) => toast.error(errorText(err, 'Could not start the search')),
    })
  }

  return (
    <div>
      <form onSubmit={find} className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-[160px] flex-1 gap-1 text-[12.5px] font-medium text-muted">
          Country
          <Input
            value={where}
            maxLength={80}
            placeholder="Anywhere"
            aria-describedby="looking-in-hint"
            onChange={(e) => setWhere(e.target.value)}
            disabled={running}
          />
        </label>
        <Button type="submit" disabled={running || discover.isPending}>
          <RefreshCw aria-hidden className={running ? 'animate-spin' : ''} />
          {running ? 'Searching…' : 'Find competitors'}
        </Button>
      </form>
      <p id="looking-in-hint" className="m-0 mt-1.5 text-[12.5px] text-muted">
        Where your customers are. Type Anywhere for the whole world.
      </p>
      {error && !running && (
        <p role="alert" className="m-0 mt-3 text-[13px] text-red-ink">
          The last search stopped: {error}
        </p>
      )}
    </div>
  )
}

function Section({
  title,
  items,
  brandId,
  owner,
  empty = null,
  full = false,
}: {
  title: string
  items: Competitor[]
  brandId: string
  owner: boolean
  empty?: string | null
  full?: boolean
}) {
  if (!items.length && !empty) return null
  return (
    <section aria-label={title}>
      <h2 className="m-0 mb-2 text-[14px] font-semibold">{title}</h2>
      {items.length ? (
        <ul className="@container m-0 grid list-none gap-3.5 p-0">
          {items.map((c) => (
            <CompetitorCard key={c.id} c={c} brandId={brandId} owner={owner} full={full} />
          ))}
        </ul>
      ) : (
        <p className="m-0 text-[13px] text-muted">{empty}</p>
      )}
    </section>
  )
}

/** The followed accounts, folded to a row of avatars so the summary above comes first.
 * Open it to see each one (and to stop following one, which makes room for another). */
function Following({
  title,
  items,
  brandId,
  owner,
  empty,
  full,
  max,
  open,
  onOpenChange,
}: {
  title: string
  items: Competitor[]
  brandId: string
  owner: boolean
  empty: string | null
  full: boolean
  max: number
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  if (!items.length && !empty) return null
  if (!items.length) {
    return (
      <section id={LIST_ID} aria-label={title} className="scroll-mt-4">
        <h2 className="m-0 mb-2 text-[14px] font-semibold">{title}</h2>
        <p className="m-0 text-[13px] text-muted">{empty}</p>
      </section>
    )
  }
  return (
    <section
      id={LIST_ID}
      aria-label={title}
      className="scroll-mt-4 rounded-[20px] border border-line bg-paper shadow-card"
    >
      <h2 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="following-list"
          onClick={() => onOpenChange(!open)}
          className="flex w-full cursor-pointer items-center gap-3 rounded-[20px] bg-transparent px-3.5 py-3 text-left text-[14px] font-semibold text-ink"
        >
          <span className="flex -space-x-2" aria-hidden>
            {items.slice(0, 5).map((c) => (
              <span key={c.id} className="rounded-full ring-2 ring-paper">
                <Avatar c={c} small />
              </span>
            ))}
          </span>
          <span className="min-w-0 flex-1">
            {title}
            <span className="block truncate text-[12.5px] font-normal text-muted">
              {items.map((c) => (c.username ? `@${c.username}` : c.name)).join(', ')}
            </span>
          </span>
          {full && <Tag tone="amber">Full</Tag>}
          <span className="text-[12.5px] font-normal text-muted">{open ? 'Close' : 'Open'}</span>
          <ChevronDown
            aria-hidden
            className={cn('size-4 text-muted transition-transform', open && 'rotate-180')}
          />
        </button>
      </h2>
      {open && (
        <div id="following-list" className="grid gap-3.5 px-5 pb-5">
          {owner && (
            <p className="m-0 text-[12.5px] text-muted">
              {full
                ? `You can follow ${max} at a time. To add another, stop following one here first.`
                : `You can follow ${max - items.length} more. Stop following one to make room for another.`}
            </p>
          )}
          <ul className="@container m-0 grid list-none gap-3.5 p-0">
            {items.map((c) => (
              <CompetitorCard key={c.id} c={c} brandId={brandId} owner={owner} full={false} />
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

/** Dismissed accounts are hidden and never suggested again; Undo puts one back in the
 * suggestions. Closed by default so it stays out of the way. */
function DismissedList({ items, brandId }: { items: Competitor[]; brandId: string }) {
  const update = useUpdateCompetitor(brandId)

  function undo(c: Competitor) {
    const handle = c.username ? `@${c.username}` : (c.website ?? c.name)
    update.mutate(
      { id: c.id, status: 'suggested' },
      {
        onSuccess: () => toast.success(`${handle} is back in Suggestions`),
        onError: (e) => toast.error(errorText(e, 'Could not undo that')),
      },
    )
  }

  return (
    <details className="group">
      <summary className="cursor-pointer text-[13px] font-medium text-muted select-none">
        Dismissed ({items.length})
      </summary>
      <p className="m-0 mt-2 text-[12.5px] text-muted">
        We don’t suggest these again. Undo to see one in Suggestions.
      </p>
      <ul aria-label="Dismissed" className="m-0 mt-2 grid list-none gap-1.5 p-0">
        {items.map((c) => (
          <li
            key={c.id}
            className="flex items-center gap-3 rounded-[10px] border border-line bg-paper px-3 py-2"
          >
            <span className="min-w-0 flex-1 truncate text-[13px]">
              <b>{c.username ? `@${c.username}` : (c.website ?? c.name)}</b>
              {c.followers !== null && (
                <span className="text-muted"> · {formatCompact(c.followers)} followers</span>
              )}
            </span>
            <Button
              size="sm"
              variant="ghost"
              disabled={update.isPending}
              aria-label={`Undo dismiss: ${c.username ? `@${c.username}` : c.name}`}
              onClick={() => undo(c)}
            >
              <Undo2 aria-hidden />
              Undo
            </Button>
          </li>
        ))}
      </ul>
    </details>
  )
}

function Avatar({ c, small = false }: { c: Competitor; small?: boolean }) {
  const [broken, setBroken] = useState(false)
  const size = small ? 'size-8 text-[11px]' : 'size-11 text-[13px]'
  if (c.picture_url && !broken) {
    return (
      <img
        src={c.picture_url}
        alt=""
        className={cn(size, 'block shrink-0 rounded-full object-cover')}
        onError={() => setBroken(true)}
      />
    )
  }
  return (
    <span
      className={cn(
        size,
        'grid shrink-0 place-items-center rounded-full bg-primary-soft font-semibold text-primary-ink',
      )}
    >
      {c.username ? initials(c.name || c.username) : <Globe aria-hidden className="size-4" />}
    </span>
  )
}

function CompetitorCard({
  c,
  brandId,
  owner,
  full,
}: {
  c: Competitor
  brandId: string
  owner: boolean
  full: boolean
}) {
  const update = useUpdateCompetitor(brandId)
  const busy = update.isPending

  function set(status: Competitor['status'], done: string) {
    update.mutate(
      { id: c.id, status },
      {
        onSuccess: () => toast.success(done),
        onError: (e) => toast.error(errorText(e, 'Could not save that')),
      },
    )
  }

  const label = LABEL[c.label]
  const handle = c.username ? `@${c.username}` : c.website
  return (
    <li className="flex flex-col gap-4 rounded-[14px] border border-line bg-paper p-4 @lg:flex-row">
      <Avatar c={c} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <b className="text-[14px]">{c.name || handle}</b>
          {c.username ? (
            <a
              href={`https://www.instagram.com/${c.username}/`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[13px] text-muted"
            >
              {handle}
            </a>
          ) : (
            <span className="text-[13px] text-muted">{handle}</span>
          )}
          {c.username && <Tag tone={label.tone}>{label.text}</Tag>}
          {c.followers !== null && (
            <span className="text-[12.5px] text-muted">{formatCompact(c.followers)} followers</span>
          )}
        </div>
        {c.biography && <p className="m-0 mt-1 line-clamp-1 text-[13px]">{c.biography}</p>}
        {!!c.reasons.length && (
          <p className="m-0 mt-1 text-[12.5px] text-muted">
            <span className="font-medium">Why suggested:</span> {c.reasons.join(' · ')}
          </p>
        )}
      </div>
      {owner && (
        <div className="flex shrink-0 gap-2 @lg:flex-col @lg:items-stretch">
          {c.status === 'tracked' ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => set('suggested', 'Stopped following')}
            >
              Stop following
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                disabled={busy || full}
                title={full ? 'Your list is full. Stop following one first.' : undefined}
                onClick={() => set('tracked', `Following ${handle}`)}
              >
                <Plus aria-hidden />
                Follow
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => set('dismissed', 'Dismissed. We won’t suggest it again.')}
              >
                Dismiss
              </Button>
            </>
          )}
        </div>
      )}
    </li>
  )
}

/** "Add competitors": a window with the two ways to add one, each clearly named: add an
 * Instagram account you know, or find competitors (our suggestions, to follow or dismiss).
 * When the list is full it says how to make room, with a way straight to the list. */
function AddCompetitors({
  brandId,
  data,
  suggested,
  full,
  onManage,
}: {
  brandId: string
  data: CompetitorList
  suggested: Competitor[]
  full: boolean
  onManage: () => void
}) {
  const [open, setOpen] = useState(false)
  const running = data.run?.status === 'queued' || data.run?.status === 'running'
  return (
    <>
      <Button size="sm" variant="light" onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        Add competitors
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title="Add competitors"
        description={`Follow up to ${data.max_tracked} brands like yours. We check each one with Instagram straight away.`}
        className="max-w-2xl"
      >
        <div className="mt-4 grid gap-5">
          {full && (
            <div
              role="note"
              className="flex flex-wrap items-center gap-3 rounded-[14px] bg-amber-soft px-3.5 py-3 text-[13px] text-amber-ink"
            >
              <p className="m-0 min-w-[200px] flex-1">
                <b>Your list is full.</b> You follow {data.max_tracked}, the most at a time. To add
                another, stop following one first.
              </p>
              <Button
                size="sm"
                variant="light"
                onClick={() => {
                  setOpen(false)
                  onManage()
                }}
              >
                Manage the list
              </Button>
            </div>
          )}
          <section aria-label="Add an Instagram account">
            <AddHeading
              icon={<UserPlus />}
              title="Add an Instagram account"
              text={
                full
                  ? 'It waits in your suggestions until there’s room to follow it.'
                  : 'Know one already? Add it by its username or website.'
              }
            />
            <AddForm brandId={brandId} />
          </section>
          <section aria-label="Find competitors" className="border-t border-line pt-5">
            <AddHeading
              icon={<Search />}
              title="Find competitors"
              text="Brands like yours that we found. Follow the ones to compare with."
            />
            <SearchForm
              brandId={brandId}
              market={data.market}
              running={running}
              error={data.run?.status === 'failed' ? data.run.error : null}
            />
            {running && (
              <p role="status" className="m-0 mt-2 text-[12.5px] text-muted">
                Searching… this takes about a minute.
              </p>
            )}
            {!!suggested.length && (
              <ul aria-label="Found for you" className="m-0 mt-4 grid list-none gap-3.5 p-0">
                {suggested.map((c) => (
                  <CompetitorCard key={c.id} c={c} brandId={brandId} owner full={full} />
                ))}
              </ul>
            )}
          </section>
          {!!data.dismissed.length && <DismissedList items={data.dismissed} brandId={brandId} />}
        </div>
      </Modal>
    </>
  )
}

function AddForm({ brandId }: { brandId: string }) {
  const [text, setText] = useState('')
  const add = useAddCompetitor(brandId)

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!text.trim()) return
    add.mutate(parseEntry(text), {
      onSuccess: (c) => {
        setText('')
        toast.success(
          c.status === 'tracked' ? `Following ${c.name}` : `${c.name} added to suggestions`,
        )
      },
      onError: (err) => toast.error(errorText(err, 'Could not add that competitor')),
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap gap-2">
      <Input
        aria-label="Instagram username or website"
        className="min-w-[200px] flex-1"
        placeholder="e.g. @puma or puma.com"
        maxLength={300}
        value={text}
        onChange={(e) => setText(e.target.value)}
        disabled={add.isPending}
      />
      <Button type="submit" disabled={add.isPending || !text.trim()}>
        {add.isPending ? 'Checking…' : 'Add'}
      </Button>
    </form>
  )
}
