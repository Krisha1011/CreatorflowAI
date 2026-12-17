import {
  AlertTriangle,
  BellRing,
  CircleCheck,
  CircleX,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import { Arrow } from '@/components/ui/Arrow'
import { useState } from 'react'
import { Link } from 'react-router'
import {
  AIHighlight,
  Button,
  ConfirmDialog,
  Drawer,
  ErrorState,
  Field,
  MoreMenu,
  ProgressStrip,
  SkeletonCard,
  Tag,
  Textarea,
  toast,
  type MoreAction,
} from '@/components/ui'
import { useActiveWorkspace } from '@/app/auth'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { STAGE_LABEL, isDue, stageOf, stagesFor, useApproveNow, useSolo } from '@/lib/flow'
import { can, canSee } from '@/lib/permissions'
import { PostImages, downloadImages } from './PostImages'
import { PostOnPhone } from './PostOnPhone'
import { PostToInstagram } from './PostToInstagram'
import { PostPreview } from './PostPreview'
import { ReviseWithAI } from './ReviseWithAI'
import { SchedulePanel } from './SchedulePanel'
import { FORMAT_LABEL, PLATFORM_LABEL, formatDateTime } from '@/lib/format'
import { copyText, postText } from '@/lib/postText'
import {
  useCampaign,
  useContent,
  useContentAction,
  useDeleteContent,
  useEditContent,
  useInstagramAccount,
  type ContentAction,
} from '@/lib/queries'
import type { ContentDetail, DraftPayload } from '@/lib/types'

/** Campaign posts are sent for review, and approved, together with their whole campaign. */
function CampaignNote({ campaignId }: { campaignId: string }) {
  const ws = useActiveWorkspace()
  const { data: c } = useCampaign(campaignId)
  const review =
    can(ws?.role, 'content.review') &&
    (c?.review_state === 'in_review' || !canSee(ws?.role, 'campaigns'))
  const to = review
    ? `/approvals/campaigns/${campaignId}`
    : canSee(ws?.role, 'campaigns')
      ? `/campaigns/${campaignId}`
      : null
  return (
    <p className="mt-0 mb-3 rounded-sm bg-primary-wash px-2.5 py-1.5 text-[12.5px]">
      Part of the campaign <b>{c?.name ?? '…'}</b>: it goes for review, and is approved, together
      with the campaign&apos;s other posts.{' '}
      {review && 'Request changes sends just this post back. '}
      {to && (
        <Link to={to} className="font-bold text-primary-ink">
          {review ? 'Review the campaign' : 'Open the campaign'} <Arrow />
        </Link>
      )}
    </p>
  )
}

/** Read-only list of validation errors (block review) and warnings (shown to user). */
export function ValidationList({ report }: { report: ContentDetail['validation'] }) {
  if (!report.errors.length && !report.warnings.length) {
    return (
      <Tag tone="sage">
        <ShieldCheck aria-hidden className="size-3.5" />
        All checks passed{report.voice_score ? ` · voice ${report.voice_score}/5` : ''}
      </Tag>
    )
  }
  return (
    <ul className="m-0 grid list-none gap-1.5 p-0">
      {report.errors.map((e, i) => (
        <li
          key={`e${i}`}
          className="flex items-start gap-2 rounded-[10px] bg-red-soft px-3 py-2 text-[12.5px] text-red-ink"
        >
          <CircleX aria-hidden className="mt-px size-4 shrink-0" />
          {e.message}
        </li>
      ))}
      {report.warnings.map((w, i) => (
        <li
          key={`w${i}`}
          className="flex items-start gap-2 rounded-[10px] bg-amber-soft px-3 py-2 text-[12.5px] text-amber-ink"
        >
          <AlertTriangle aria-hidden className="mt-px size-4 shrink-0" />
          {w.message}
        </li>
      ))}
    </ul>
  )
}

export function SourceChips({ sources }: { sources: ContentDetail['sources'] }) {
  if (!sources.length) return <span className="text-[12.5px] text-muted">No sources</span>
  return (
    <div className="flex flex-wrap gap-1">
      {sources.map((s) => (
        <Tag key={s.chunk_id} tone="gray" title={s.chunk_id}>
          <FileText aria-hidden className="size-3.5" />
          from {s.label}
        </Tag>
      ))}
    </div>
  )
}

/** Editable draft fields. Hashtags are edited as a space-separated string. */
/** Grows with its text (no inner scrollbar that traps the mouse wheel) where supported. */
const GROW = '[field-sizing:content] resize-none'

/** Hashtags typed freely; the list is parsed from the text, but the text is what you see,
 * so the space you type between two tags stays put. */
function HashtagsField({
  value,
  disabled,
  onChange,
}: {
  value: string[]
  disabled?: boolean
  onChange: (tags: string[]) => void
}) {
  const [text, setText] = useState(() => value.join(' '))
  return (
    <Field label="Hashtags" hint="Separate with spaces">
      <Textarea
        value={text}
        disabled={disabled}
        rows={1}
        className={cn(GROW, 'min-h-0')}
        onChange={(e) => {
          setText(e.target.value)
          onChange(
            e.target.value
              .split(/\s+/)
              .filter(Boolean)
              .map((t) => (t.startsWith('#') ? t : `#${t}`)),
          )
        }}
      />
    </Field>
  )
}

export function DraftFields({
  value,
  onChange,
  disabled,
}: {
  value: DraftPayload
  onChange: (v: DraftPayload) => void
  disabled?: boolean
}) {
  const set = (patch: Partial<DraftPayload>) => onChange({ ...value, ...patch })
  return (
    <>
      <Field label="Hook">
        <Textarea
          value={value.hook}
          disabled={disabled}
          rows={1}
          className={cn(GROW, 'min-h-0')}
          onChange={(e) => set({ hook: e.target.value })}
        />
      </Field>
      <Field label="Body" hint={`${value.body.length} characters`}>
        <Textarea
          value={value.body}
          disabled={disabled}
          rows={7}
          className={cn(GROW, 'max-h-[70vh]')}
          onChange={(e) => set({ body: e.target.value })}
        />
      </Field>
      <Field label="Call to action">
        <Textarea
          value={value.cta}
          disabled={disabled}
          rows={1}
          className={cn(GROW, 'min-h-0')}
          onChange={(e) => set({ cta: e.target.value })}
        />
      </Field>
      <HashtagsField
        value={value.hashtags}
        disabled={disabled}
        onChange={(hashtags) => set({ hashtags })}
      />
      <Field label="Visual brief">
        <Textarea
          value={value.visual_brief}
          disabled={disabled}
          rows={3}
          className={cn(GROW, 'min-h-0')}
          onChange={(e) => set({ visual_brief: e.target.value })}
        />
      </Field>
      {value.slides && value.slides.length > 0 && (
        <div className="my-3">
          <div className="mb-1.5 text-[11.5px] font-bold text-ink-soft">Carousel slides</div>
          <ol className="m-0 grid gap-1.5 pl-5 text-[12.5px]">
            {value.slides.map((s, i) => (
              <li key={i}>
                <b>{s.heading}</b> — {s.text} <span className="text-muted">({s.visual_note})</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </>
  )
}

const ACTION_LABEL: Record<ContentAction, string> = {
  submit: 'Send for review',
  approve: 'Approve',
  'request-changes': 'Request changes',
  schedule: 'Schedule',
  unschedule: 'Change time',
  retry: 'Retry publish',
}

const ACTION_DONE: Record<ContentAction, string> = {
  submit: 'Sent for review',
  approve: 'Approved: next, pick a time',
  'request-changes': 'Sent back to the author',
  schedule: 'Scheduled',
  unschedule: 'Pick a new time',
  retry: 'Publishing again',
}

/** "approve-now" = the owner approves their own draft (submit + approve) in one tap. */
type Primary = ContentAction | 'approve-now'

/** The one main step for this post, for this person; the rest lives in the ⋯ menu. */
function actionsFor(
  item: ContentDetail,
  opts: { canReview: boolean; canSubmit: boolean },
): Primary[] {
  const { canReview, canSubmit } = opts
  // A campaign's posts go for review, and are approved, with the whole campaign; a
  // reviewer can still send one of them back on its own.
  if (item.campaign_id && item.status === 'draft') return []
  if (item.campaign_id && item.status === 'in_review') return canReview ? ['request-changes'] : []
  switch (item.status) {
    case 'draft':
      // Owners approve their own drafts; editors send theirs to a reviewer.
      return canSubmit ? [canReview ? 'approve-now' : 'submit'] : []
    case 'in_review':
      return canReview ? ['request-changes', 'approve'] : []
    case 'approved':
      return [] // the next step is the Schedule panel in the body
    case 'scheduled':
      return canSubmit ? ['unschedule'] : []
    case 'failed':
      return ['retry']
    default:
      return []
  }
}

export type DrawerTab = 'edit' | 'preview' | 'versions'

export interface ContentDrawerProps {
  contentId: string | null
  onClose: () => void
  /** The tab it opens on: e.g. 'preview' to show how the post will look. */
  initialTab?: DrawerTab
}

/**
 * Draft editor drawer: editable fields, validation, sources, version list and
 * the status actions allowed by the status machine. Used by Studio, Calendar,
 * Content, Campaign detail and Home.
 */
export function ContentDrawer({ contentId, onClose, initialTab = 'edit' }: ContentDrawerProps) {
  const ws = useActiveWorkspace()
  const { data: item, isPending, error, refetch } = useContent(contentId)
  const edit = useEditContent(contentId ?? '')
  const act = useContentAction()
  // Local edits are keyed to the server version they started from, so a refetch
  // (or opening another item) resets the editor without an effect.
  const itemKey = item ? `${item.id}:${item.updated_at}` : null
  const [edits, setEdits] = useState<{ key: string; payload: DraftPayload } | null>(null)
  const draft = item ? (edits?.key === itemKey ? edits.payload : item.current) : null
  const setDraft = (payload: DraftPayload) => itemKey && setEdits({ key: itemKey, payload })
  // The tab a user picked counts only for the post (and the way it was opened) it was
  // picked on; opening another post, or via Preview, starts on its own first tab.
  const [tabState, setTabState] = useState<{
    id: string | null
    from: DrawerTab
    tab: DrawerTab
  }>({ id: null, from: 'edit', tab: 'edit' })
  const tab = tabState.id === contentId && tabState.from === initialTab ? tabState.tab : initialTab
  const setTab = (t: DrawerTab) => setTabState({ id: contentId, from: initialTab, tab: t })
  const [changesOpen, setChangesOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const del = useDeleteContent()
  const [comment, setComment] = useState('')
  // "Post it now instead": the phone hand-off before (or instead of) the scheduled time.
  const [postNow, setPostNow] = useState<string | null>(null)
  const solo = useSolo()
  const approveNow = useApproveNow()

  const canReview = can(ws?.role, 'content.review')
  const canSubmit = can(ws?.role, 'content.submit')
  const canPost = can(ws?.role, 'content.post')
  const instagram = useInstagramAccount()
  // Reviewers polish wording only while a draft is in review; elsewhere they read.
  const readOnly =
    !item ||
    item.status === 'published' ||
    !can(ws?.role, 'content.edit') ||
    (!can(ws?.role, 'content.submit') && item.status !== 'in_review')
  const canCopy = can(ws?.role, 'content.copy')
  const dirty = !!item && !!draft && JSON.stringify(draft) !== JSON.stringify(item.current)

  async function run(action: Primary, c?: string) {
    if (!item) return
    try {
      if (action === 'approve-now') {
        await approveNow.run(item.id)
        toast.success(ACTION_DONE.approve)
      } else {
        await act.mutateAsync({ id: item.id, action, comment: c })
        toast.success(ACTION_DONE[action])
      }
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Action failed')
    }
  }

  const imageCount = item?.images?.length ?? 0
  const more: MoreAction[] = !item
    ? []
    : [
        ...(canCopy
          ? [
              {
                label: 'Copy post',
                icon: <Copy aria-hidden />,
                onSelect: () =>
                  void copyText(postText(draft ?? item.current, item.format)).then((ok) =>
                    ok ? toast.success('Post copied') : toast.error('Your browser blocked copying'),
                  ),
              },
            ]
          : []),
        ...(canCopy && imageCount > 0
          ? [
              {
                label: imageCount > 1 ? 'Download images' : 'Download image',
                icon: <Download aria-hidden />,
                onSelect: () =>
                  void downloadImages(item).catch(() =>
                    toast.error('Could not download the image; reload and try again'),
                  ),
              },
            ]
          : []),
        // In a team, an owner can still ask a reviewer to look first.
        ...(item.status === 'draft' && !item.campaign_id && canReview && canSubmit && !solo
          ? [
              {
                label: 'Send for review instead',
                icon: <Send aria-hidden />,
                disabled: dirty || item.validation.errors.length > 0,
                onSelect: () => void run('submit'),
              },
            ]
          : []),
        // Anything not out yet can go; a published post stays as the record of what went out.
        ...(can(ws?.role, 'content.create') && item.status !== 'published'
          ? [
              {
                label: 'Delete post',
                icon: <Trash2 aria-hidden />,
                destructive: true,
                onSelect: () => setDeleting(true),
              },
            ]
          : []),
      ]

  const primaryLabel = (a: Primary) =>
    a === 'approve-now' ? 'Approve & schedule' : ACTION_LABEL[a]
  // Its time has come (or publishing failed): the owner posts it from their phone.
  const due = !!item && (isDue(item) || item.status === 'failed')
  // A connected Instagram account posts Instagram posts itself (no phone hand-off).
  const autoPost = item?.platform === 'instagram' ? instagram : null
  const showPhone =
    !!item &&
    canPost &&
    (due || ((item.status === 'approved' || item.status === 'scheduled') && postNow === item.id))

  async function save() {
    if (!draft) return
    try {
      await edit.mutateAsync({ payload: draft })
      toast.success('Saved as a new version')
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Save failed')
    }
  }

  return (
    <Drawer
      open={!!contentId}
      onOpenChange={(o) => !o && onClose()}
      title={item?.title ?? 'Content'}
      description={
        item
          ? `${FORMAT_LABEL[item.format]} · ${PLATFORM_LABEL[item.platform]}${
              item.scheduled_at ? ` · ${formatDateTime(item.scheduled_at, ws?.timezone)}` : ''
            }`
          : undefined
      }
      footer={
        item && (
          <>
            <span className="mr-auto">
              <MoreMenu actions={more} />
            </span>
            {dirty && (
              <Button variant="light" onClick={save} loading={edit.isPending}>
                Save edits
              </Button>
            )}
            {actionsFor(item, { canReview, canSubmit }).map((a) =>
              a === 'request-changes' ? (
                <Button key={a} variant="ghost" onClick={() => setChangesOpen(true)}>
                  {ACTION_LABEL[a]}
                </Button>
              ) : (
                <Button
                  key={a}
                  variant={a === 'unschedule' ? 'ghost' : undefined}
                  onClick={() => run(a)}
                  loading={
                    a === 'approve-now'
                      ? approveNow.isPending
                      : act.isPending && act.variables?.action === a
                  }
                  disabled={
                    dirty ||
                    ((a === 'submit' || a === 'approve-now') && item.validation.errors.length > 0)
                  }
                  title={dirty ? 'Save your edits first' : undefined}
                >
                  {primaryLabel(a)}
                </Button>
              ),
            )}
          </>
        )
      }
    >
      {isPending && <SkeletonCard lines={6} />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {item && draft && (
        <>
          <ProgressStrip
            label="Where this post is"
            steps={stagesFor(solo)}
            current={stageOf(item.status)}
            labels={STAGE_LABEL}
            problem={item.status === 'failed'}
          />
          <div className="mb-3 flex flex-wrap items-center gap-2 empty:hidden">
            {item.published_url ? (
              <a
                href={item.published_url}
                target="_blank"
                rel="noreferrer"
                className="text-[12.5px] text-primary-ink"
              >
                View post
                {item.published_url.includes('simulated.creatorflow.local') ? ' (simulated)' : ''}
                <ExternalLink aria-hidden className="ml-1 inline size-3.5 align-[-0.15em]" />
              </a>
            ) : (
              item.status === 'published' &&
              item.published_at && (
                <span className="text-[12.5px] text-muted">
                  Posted {formatDateTime(item.published_at, ws?.timezone)}
                </span>
              )
            )}
          </div>

          {item.status === 'failed' && item.publish_error && (
            <p
              role="alert"
              className="mt-0 mb-3 rounded-sm bg-red-soft px-2.5 py-1.5 text-[12.5px] text-red-ink"
            >
              Publishing failed: {item.publish_error}. Fix it, then click Retry publish.
            </p>
          )}

          {item.campaign_id && (item.status === 'draft' || item.status === 'in_review') && (
            <CampaignNote campaignId={item.campaign_id} />
          )}

          {item.status === 'in_review' && !canReview && (
            <p className="mt-0 mb-3 rounded-sm bg-subtle px-2.5 py-1.5 text-[12.5px] text-muted">
              Waiting for a reviewer. You&apos;ll be told when it&apos;s approved or sent back.
            </p>
          )}

          {item.status === 'approved' && canSubmit && !showPhone && (
            <SchedulePanel
              key={`schedule-${item.updated_at}`}
              item={item}
              tz={ws?.timezone ?? 'Asia/Kolkata'}
            />
          )}

          {item.status === 'scheduled' && !due && item.scheduled_at && !showPhone && (
            <p className="mt-0 mb-3 flex items-start gap-2 rounded-sm bg-sage-soft px-2.5 py-2 text-[12.5px] text-sage-ink">
              <BellRing aria-hidden className="mt-px size-4 shrink-0" />
              <span>
                Scheduled for <b>{formatDateTime(item.scheduled_at, ws?.timezone)}</b>.{' '}
                {autoPost
                  ? `It posts to @${autoPost.username} by itself at that time.`
                  : canPost
                    ? "You'll get a reminder on your phone when it's time to post."
                    : 'The owner gets a reminder to post it.'}
              </span>
            </p>
          )}

          {showPhone &&
            (autoPost ? (
              <PostToInstagram item={item} account={autoPost} dirty={dirty} />
            ) : (
              <PostOnPhone key={`phone-${item.updated_at}`} item={item} dirty={dirty} />
            ))}

          {canPost && !due && (item.status === 'approved' || item.status === 'scheduled') && (
            <button
              type="button"
              onClick={() => setPostNow(showPhone ? null : item.id)}
              className="mb-3 bg-transparent p-0 text-[12.5px] font-semibold text-primary-ink"
            >
              {showPhone
                ? item.status === 'approved'
                  ? 'Schedule it instead'
                  : 'Keep it scheduled'
                : 'Post it now instead'}
            </button>
          )}

          {item.review_comment && item.status === 'draft' && (
            <AIHighlight title="Reviewer asked for changes:">
              {item.review_comment}
              {item.ai_revision ? (
                <span className="mt-2 block text-[12.5px] text-sage-ink">
                  <CircleCheck aria-hidden className="mr-1 inline size-4 align-[-0.2em]" />
                  The AI rewrote this from the request (version {item.ai_revision.version}). Check
                  it below, edit if needed, then{' '}
                  {item.campaign_id
                    ? 'send the campaign for review again'
                    : canReview
                      ? 'click Approve & schedule'
                      : 'click Send for review'}
                  .
                </span>
              ) : (
                canSubmit && (
                  <span className="mt-2 block">
                    <ReviseWithAI item={item} withNote />
                  </span>
                )
              )}
            </AIHighlight>
          )}

          <section aria-label="Validation" className="mb-3">
            <ValidationList report={item.validation} />
          </section>

          <div
            role="tablist"
            className="mb-3 inline-flex gap-1 rounded-[14px] border border-line bg-ink/[0.04] p-1"
          >
            {(['edit', 'preview', 'versions'] as const).map((t) => (
              <button
                key={t}
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={cn(
                  'rounded-[10px] px-3.5 py-1.5 text-[13px] font-medium transition-[background-color,color,box-shadow] duration-200',
                  tab === t ? 'bg-paper text-ink shadow-card' : 'text-muted hover:text-ink',
                )}
              >
                {t === 'edit'
                  ? 'Content'
                  : t === 'preview'
                    ? 'Preview'
                    : `Versions (${item.versions.length})`}
              </button>
            ))}
          </div>

          {tab === 'preview' ? (
            // Shows unsaved text edits too, so the editor sees the result before saving.
            <PostPreview item={{ ...item, current: draft }} />
          ) : tab === 'edit' ? (
            <>
              <PostImages item={item} canChange={canSubmit} />
              <DraftFields value={draft} onChange={setDraft} disabled={readOnly} />
              {(item.status === 'approved' || item.status === 'scheduled') && dirty && (
                <p className="text-[12.5px] text-amber-ink">
                  Saving edits sends this item back to review.
                </p>
              )}
              <div className="mt-3">
                <div className="mb-1.5 text-[11.5px] font-bold text-ink-soft">Sources used</div>
                <SourceChips sources={item.sources} />
              </div>
            </>
          ) : (
            <ol className="m-0 grid list-none gap-2 p-0">
              {item.versions.map((v) => (
                <li key={v.id} className="rounded-md border border-line p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <b className="text-[13px]">v{v.version}</b>
                    <span className="text-[11.5px] text-muted">
                      {formatDateTime(v.created_at, ws?.timezone)}
                    </span>
                  </div>
                  <p className="mt-1 mb-0 text-[12.5px] text-muted">
                    {v.edited_by_user
                      ? `Edited by ${v.author}`
                      : `${v.author} · ${v.model} · ${v.prompt_version}`}
                    {v.guideline_version ? ` · guidelines v${v.guideline_version}` : ''}
                  </p>
                  <p className="mt-1.5 mb-0 line-clamp-2 text-[12.5px]">{v.payload.hook}</p>
                  {!readOnly && v.version !== item.versions[0]?.version && (
                    <Button
                      size="sm"
                      variant="light"
                      className="mt-2"
                      onClick={() => {
                        setDraft(v.payload)
                        setTab('edit')
                      }}
                    >
                      Restore into editor
                    </Button>
                  )}
                </li>
              ))}
              {!item.versions.length && (
                <p className="text-[12.5px] text-muted">No versions yet.</p>
              )}
            </ol>
          )}
        </>
      )}

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this post?"
        description={
          item?.status === 'scheduled'
            ? "It is taken off the calendar and won't go out. This can't be undone."
            : "The post, its images and its versions are deleted. This can't be undone."
        }
        confirmLabel="Delete post"
        destructive
        onConfirm={async () => {
          if (!item) return
          try {
            await del.mutateAsync(item.id)
            toast.success('Post deleted')
            onClose()
          } catch (e) {
            toast.error(e instanceof ApiError ? e.message : 'Could not delete the post')
          }
        }}
      />
      <ConfirmDialog
        open={changesOpen}
        onOpenChange={setChangesOpen}
        title="Request changes"
        description="The draft goes back to the author with your comment."
        confirmLabel="Send back"
        onConfirm={async () => {
          await run('request-changes', comment.trim() || undefined)
          setComment('')
        }}
      >
        <Field label="What should change?">
          <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} />
        </Field>
      </ConfirmDialog>
    </Drawer>
  )
}
