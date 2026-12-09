import { AtSign, ChevronDown, Globe, Plus, Radar, RefreshCw, Undo2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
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
  buttonClass,
  toast,
} from '@/components/ui'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { formatCompact, initials } from '@/lib/format'
import { can } from '@/lib/permissions'
import {
  useActiveBrand,
  useAddCompetitor,
  useCompetitors,
  useDiscoverCompetitors,
  useUpdateCompetitor,
} from '@/lib/queries'
import type { Competitor } from '@/lib/types'
import { LABEL, parseEntry } from './entries'
import { AnalyseBar, InsightsSection } from './Insights'

function errorText(e: unknown, fallback: string) {
  return e instanceof ApiError ? e.message : fallback
}

export function CompetitorsPage() {
  const { brand } = useActiveBrand()
  const ws = useActiveWorkspace()
  const owner = can(ws?.role, 'competitors.manage')
  const { data, error, isPending, refetch } = useCompetitors(brand?.id)

  if (!brand) return null
  const running = data?.run?.status === 'queued' || data?.run?.status === 'running'
  const tracked = data?.items.filter((c) => c.status === 'tracked') ?? []
  const suggested = data?.items.filter((c) => c.status === 'suggested') ?? []

  return (
    <>
      <PageHeader
        icon={<Radar />}
        title="Competitors"
        subtitle="Brands and creators like yours on Instagram. Follow up to 5 to learn from."
      />
      <div className="grid max-w-[860px] gap-6">
        {error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : isPending || !data ? (
          <SkeletonCard lines={4} />
        ) : (
          <>
            {!data.instagram_connected && (
              <Card className="border-amber-ink/30 bg-amber-soft">
                <CardTitle
                  icon={<AtSign />}
                  tone="amber"
                  title="Connect Instagram first"
                  subtitle="We check every competitor through Instagram, so the numbers are real."
                  className={owner ? 'mb-3' : ''}
                />
                {owner && (
                  <Link to="/settings" className={buttonClass('primary', 'sm')}>
                    Go to Settings
                  </Link>
                )}
              </Card>
            )}
            {owner && data.instagram_connected && (
              <SearchCard
                brandId={brand.id}
                market={data.market}
                running={running}
                error={data.run?.status === 'failed' ? data.run.error : null}
              />
            )}
            {data.instagram_connected && !!tracked.length && (
              <AnalyseBar
                brandId={brand.id}
                owner={owner}
                extra={
                  owner && (
                    <AddBrand
                      brandId={brand.id}
                      suggested={suggested}
                      dismissed={data.dismissed}
                      full={tracked.length >= data.max_tracked}
                    />
                  )
                }
              />
            )}
            {owner && data.instagram_connected && !tracked.length && (
              <Card>
                <div className="flex flex-wrap items-center gap-3">
                  <p className="m-0 min-w-[220px] flex-1 text-[13px]">
                    {suggested.length
                      ? 'Follow the brands you want to compare with from the suggestions below, or add one we missed.'
                      : 'Know a brand like yours already? Add it by its Instagram username or website.'}
                  </p>
                  <AddBrand brandId={brand.id} suggested={[]} dismissed={[]} full={false} />
                </div>
              </Card>
            )}
            {running && (
              <p role="status" className="m-0 text-[13px] text-muted">
                Searching for brands like yours and checking each one with Instagram. This takes
                about a minute.
              </p>
            )}

            <Following
              title={`Following (${tracked.length} of ${data.max_tracked})`}
              empty={
                suggested.length
                  ? 'Follow the ones you want to compare with from the suggestions below.'
                  : null
              }
              items={tracked}
              brandId={brand.id}
              owner={owner}
            />
            {data.instagram_connected && !!tracked.length && <InsightsSection brandId={brand.id} />}
            {/* Once some are followed, the rest live in "Add a brand". */}
            {!tracked.length && (
              <Section
                title="Suggestions"
                items={suggested}
                brandId={brand.id}
                owner={owner}
                full={false}
              />
            )}
            {!data.items.length && !running && (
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

function SearchCard({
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
    <Card>
      <form onSubmit={find} className="flex flex-wrap items-end gap-3">
        <label className="grid min-w-[200px] flex-1 gap-1 text-[12.5px] font-medium text-muted">
          Looking in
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
          {running ? 'Searching…' : 'Find again'}
        </Button>
      </form>
      <p id="looking-in-hint" className="m-0 mt-1.5 text-[12.5px] text-muted">
        A country, or Anywhere for the whole world
      </p>
      {error && !running && (
        <p role="alert" className="m-0 mt-3 text-[13px] text-red-ink">
          The last search stopped: {error}
        </p>
      )}
    </Card>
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
        <ul className="m-0 grid list-none gap-2.5 p-0">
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

/** The followed accounts, folded to a row of avatars so the charts under it come first.
 * Open it to see each one (and to unfollow). */
function Following({
  title,
  items,
  brandId,
  owner,
  empty,
}: {
  title: string
  items: Competitor[]
  brandId: string
  owner: boolean
  empty: string | null
}) {
  const [open, setOpen] = useState(false)
  if (!items.length && !empty) return null
  if (!items.length) {
    return (
      <section aria-label={title}>
        <h2 className="m-0 mb-2 text-[14px] font-semibold">{title}</h2>
        <p className="m-0 text-[13px] text-muted">{empty}</p>
      </section>
    )
  }
  return (
    <section aria-label={title} className="rounded-[16px] border border-line bg-paper">
      <h2 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="following-list"
          onClick={() => setOpen(!open)}
          className="flex w-full cursor-pointer items-center gap-3 rounded-[16px] bg-transparent px-3.5 py-3 text-left text-[14px] font-semibold text-ink"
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
          <span className="text-[12.5px] font-normal text-muted">{open ? 'Close' : 'Open'}</span>
          <ChevronDown
            aria-hidden
            className={cn('size-4 text-muted transition-transform', open && 'rotate-180')}
          />
        </button>
      </h2>
      {open && (
        <ul id="following-list" className="m-0 grid list-none gap-2.5 p-0 px-3.5 pb-3.5">
          {items.map((c) => (
            <CompetitorCard key={c.id} c={c} brandId={brandId} owner={owner} full={false} />
          ))}
        </ul>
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
    <li className="flex flex-col gap-3 rounded-[14px] border border-line bg-paper p-3.5 sm:flex-row">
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
        <div className="flex shrink-0 gap-2 sm:flex-col sm:items-stretch">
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
                title={full ? 'You follow 5 already' : undefined}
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

/** "Add a brand": a window to add one we missed by username or website, follow one of the
 * other suggestions, or undo a dismiss. Sits beside "Analyse again". */
function AddBrand({
  brandId,
  suggested,
  dismissed,
  full,
}: {
  brandId: string
  suggested: Competitor[]
  dismissed: Competitor[]
  full: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="sm" variant="light" onClick={() => setOpen(true)}>
        <Plus aria-hidden />
        Add a brand
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title="Add a brand"
        description="Add one we missed by its Instagram username or website. We check it straight away."
        className="max-w-2xl"
      >
        <div className="mt-4 grid gap-4">
          <AddForm brandId={brandId} />
          {!!suggested.length && (
            <section aria-label="More suggestions">
              <h3 className="m-0 mb-2 text-[13.5px] font-semibold">Or follow one we found</h3>
              <ul className="m-0 grid list-none gap-2.5 p-0">
                {suggested.map((c) => (
                  <CompetitorCard key={c.id} c={c} brandId={brandId} owner full={full} />
                ))}
              </ul>
            </section>
          )}
          {!!dismissed.length && <DismissedList items={dismissed} brandId={brandId} />}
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
        className="min-w-[220px] flex-1"
        placeholder="@puma or puma.com"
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
