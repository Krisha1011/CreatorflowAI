import {
  Captions,
  CircleCheck,
  Clapperboard,
  Download,
  ImageIcon,
  Layers,
  Palette,
  PenLine,
  RefreshCw,
  Scissors,
  Sparkles,
  Type,
  Volume2,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import {
  Button,
  Card,
  CardTitle,
  Input,
  ProgressBar,
  StatusBadge,
  buttonClass,
  toast,
} from '@/components/ui'
import type { IconTone } from '@/components/ui/IconTile'
import { ContentDrawer } from '@/features/content/ContentDrawer'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useApproveNow, useApprovesOwnDrafts } from '@/lib/flow'
import { useContent, useContentAction } from '@/lib/queries'
import {
  useMakeSubtitles,
  useRefreshAfterRender,
  useRenderReel,
  useRetryAi,
  useSaveReel,
} from './api'
import { AddClips } from './AddClips'
import { DEFAULT_SUBTITLES, clock, newId, reelLength } from './editList'
import { DEFAULT_HOOK_LOOK } from './hookStyles'
import {
  ClipsTool,
  HookTool,
  LookTool,
  OverlaysTool,
  PostTool,
  SoundTool,
  SubtitlesTool,
} from './ReelPanels'
import { ReelPreview, type PreviewControl } from './ReelPreview'
import { ReelTimeline, type InsertPick } from './ReelTimeline'
import type { Caption, EditList, Reel, ReelPatch } from './types'

/** Reels saved before the hook looks existed get the default look. */
const withHookLook = (e: EditList): EditList => ({
  ...e,
  // Reels saved before cutaways and timed text existed have none.
  cutaways: e.cutaways ?? [],
  texts: e.texts ?? [],
  voiceovers: e.voiceovers ?? [],
  // Reels saved before subtitles existed have them off and empty.
  subtitles: { ...DEFAULT_SUBTITLES, ...e.subtitles },
  // Added after the saved fields, so an unchanged edit still compares equal.
  hook: {
    ...e.hook,
    ...Object.fromEntries(Object.entries(DEFAULT_HOOK_LOOK).filter(([k]) => !(k in e.hook))),
  },
})
const MIN_SECONDS = 3
const MAX_SECONDS = 180

/** The editing tools in the sidebar, in the order most people use them. */
const TOOLS = [
  {
    id: 'clips',
    label: 'Clips',
    icon: Scissors,
    tone: 'teal',
    title: 'Clips',
    hint: 'Cut, trim and order your videos on the timeline. Pick the frame, speed and transitions here.',
  },
  {
    id: 'hook',
    label: 'Hook',
    icon: Type,
    tone: 'rose',
    title: 'Hook',
    hint: 'Big words over the first seconds, so people stop scrolling.',
  },
  {
    id: 'subtitles',
    label: 'Subtitles',
    icon: Captions,
    tone: 'teal',
    title: 'Subtitles',
    hint: 'What people say, written on screen while they say it.',
  },
  {
    id: 'overlays',
    label: 'Overlays',
    icon: Layers,
    tone: 'sage',
    title: 'Cutaways & text',
    hint: 'Show another clip over the video (its sound carries on), or words at a moment.',
  },
  {
    id: 'look',
    label: 'Look',
    icon: Palette,
    tone: 'amber',
    title: 'Look',
    hint: 'One filter for the whole reel. Fine-tune light and colour if you like.',
  },
  {
    id: 'sound',
    label: 'Sound',
    icon: Volume2,
    tone: 'sage',
    title: 'Sound',
    hint: "How loud your clips' own sound is, and cleaning up a voice.",
  },
  {
    id: 'post',
    label: 'Post',
    icon: PenLine,
    tone: 'primary',
    title: 'Post text',
    hint: 'The Instagram caption, written by the AI from what the video shows and says.',
  },
] as const satisfies readonly {
  id: string
  label: string
  icon: LucideIcon
  tone: IconTone
  title: string
  hint: string
}[]
type ToolId = (typeof TOOLS)[number]['id']
type SaveState = 'saved' | 'waiting' | 'saving' | 'error'

const errorText = (e: unknown, fallback: string) =>
  e instanceof ApiError && e.status !== 0 ? e.message : fallback

function AiStatus({ reel }: { reel: Reel }) {
  const retry = useRetryAi()
  if (reel.ai_status === 'waiting' || reel.ai_status === 'running') {
    return (
      <span role="status" className="flex items-center gap-1.5 text-[12.5px] text-muted">
        <span
          aria-hidden
          className="size-3 animate-spin rounded-full border-2 border-primary border-t-transparent"
        />
        The AI is watching your video…
      </span>
    )
  }
  if (reel.ai_status === 'failed') {
    return (
      <span className="flex items-center gap-2 text-[12.5px] text-red-ink">
        {reel.ai_error ?? 'The AI could not look at this video.'}
        <Button
          size="sm"
          variant="ghost"
          loading={retry.isPending}
          onClick={() => retry.mutate(reel.id)}
        >
          <RefreshCw aria-hidden /> Try again
        </Button>
      </span>
    )
  }
  if (reel.ai_status === 'done') {
    return (
      <span className="flex items-center gap-1.5 text-[12.5px] text-sage-ink">
        <Sparkles aria-hidden className="size-3.5" /> AI ideas ready: hooks, post text, best moments
      </span>
    )
  }
  return null
}

/** After "Create reel": the post it became, and the next step in the normal flow. */
function NextSteps({ contentId }: { contentId: string }) {
  const { data: item } = useContent(contentId)
  const approvesOwn = useApprovesOwnDrafts()
  const approveNow = useApproveNow()
  const act = useContentAction()
  const [open, setOpen] = useState(false)
  if (!item) return null

  async function next() {
    try {
      if (approvesOwn) {
        await approveNow.run(contentId)
        setOpen(true)
      } else {
        await act.mutateAsync({ id: contentId, action: 'submit' })
        toast.success('Sent for review')
      }
    } catch (e) {
      toast.error(errorText(e, 'That did not work. Try again.'))
    }
  }

  return (
    <div className="mt-3 rounded-md border border-line p-3">
      <div className="flex items-center gap-2 text-[13px]">
        <b>The post</b>
        <StatusBadge status={item.status} />
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {item.status === 'draft' && (
          <Button
            size="sm"
            onClick={() => void next()}
            loading={approveNow.isPending || act.isPending}
          >
            {approvesOwn ? 'Approve & schedule' : 'Send for review'}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          Open the post
        </Button>
      </div>
      <ContentDrawer contentId={open ? contentId : null} onClose={() => setOpen(false)} />
    </div>
  )
}

/**
 * The editor: live preview, panels and timeline. Every change is saved by itself
 * (one edit list); "Create reel" asks the server to make the real video from it.
 */
export function ReelEditor({ reel }: { reel: Reel }) {
  const [edit, setEditState] = useState<EditList>(() => withHookLook(reel.edit))
  const [caption, setCaptionState] = useState<Caption>(reel.ai.caption)
  const [title, setTitle] = useState(reel.title)
  const [replay, setReplay] = useState(0)
  const [selected, setSelected] = useState<string | null>(reel.edit.segments[0]?.id ?? null)
  const [picked, setPicked] = useState<InsertPick | null>(null)
  const [toolId, setToolId] = useState<ToolId>('clips')
  const [time, setTime] = useState(0)
  const [seek, setSeek] = useState({ t: 0, n: 0 })
  const [control, setControl] = useState<PreviewControl>({
    n: 0,
    play: false,
    t: 0,
    muted: false,
  })
  const drive = (c: Omit<PreviewControl, 'n'>) => setControl((p) => ({ ...c, n: p.n + 1 }))
  const [save, setSave] = useState<SaveState>('saved')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [renderError, setRenderError] = useState<string | null>(null)
  // What the finished file was made from, to tell when the edit has moved on.
  const [madeFrom, setMadeFrom] = useState(
    reel.render_status === 'done' ? JSON.stringify(withHookLook(reel.edit)) : null,
  )
  const [showFinished, setShowFinished] = useState(reel.render_status === 'done')

  const saver = useSaveReel(reel.id)
  const render = useRenderReel()
  const refresh = useRefreshAfterRender()
  const pending = useRef<ReelPatch>({})
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastRender = useRef(reel.render_status)
  const lastAi = useRef(reel.ai_status)
  const lastSubs = useRef(reel.subs_status)
  const captionTouched = useRef(false)

  async function flush(): Promise<boolean> {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const body = pending.current
    if (!Object.keys(body).length) return true
    pending.current = {}
    setSave('saving')
    try {
      await saver.mutateAsync(body)
      setSave(Object.keys(pending.current).length ? 'waiting' : 'saved')
      setSaveError(null)
      return true
    } catch (e) {
      pending.current = { ...body, ...pending.current }
      setSave('error')
      setSaveError(errorText(e, "Couldn't save. Check your connection."))
      return false
    }
  }

  function queue(patch: ReelPatch) {
    pending.current = { ...pending.current, ...patch }
    setSave('waiting')
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void flush(), 700)
  }

  // Save what's left when leaving the page.
  useEffect(
    () => () => {
      if (timer.current) void flush()
    },
    [],
  )

  const setEdit = (next: EditList) => {
    setEditState(next)
    queue({ edit: next })
  }
  const setCaption = (next: Caption) => {
    captionTouched.current = true
    setCaptionState(next)
    queue({ caption: next })
  }

  // "Use my brand documents" for this reel, and asking the AI to write the text again.
  const [useDocuments, setUseDocumentsState] = useState(reel.use_documents)
  const retry = useRetryAi()
  const setUseDocuments = (on: boolean) => {
    setUseDocumentsState(on)
    queue({ use_documents: on })
  }
  async function rewrite() {
    if (!(await flush())) return
    try {
      await retry.mutateAsync(reel.id)
      // The new text replaces what is in the fields once it arrives.
      captionTouched.current = false
    } catch (e) {
      toast.error(errorText(e, 'Could not ask the AI. Try again.'))
    }
  }
  const rewriting = retry.isPending || reel.ai_status === 'waiting' || reel.ai_status === 'running'

  // The AI finishes while the person edits: take its hook, cover and text where still blank.
  useEffect(() => {
    if (lastAi.current === reel.ai_status) return
    lastAi.current = reel.ai_status
    if (reel.ai_status !== 'done') return
    // A reel made before the AI finished gets the AI's text in its (still empty) post.
    if (reel.content_id) refresh()
    if (!captionTouched.current) setCaptionState(reel.ai.caption)
    setEditState((cur) => {
      const next = {
        ...cur,
        hook: cur.hook.text.trim() ? cur.hook : { ...cur.hook, text: reel.edit.hook.text },
        cover_time: cur.cover_time ?? reel.edit.cover_time,
      }
      if (next.hook !== cur.hook || next.cover_time !== cur.cover_time) queue({ edit: next })
      return next
    })
    if (!title.trim() || title === 'Reel') setTitle(reel.title)
  }, [reel.ai_status])

  // Subtitles: save what is waiting first, then ask; the lines arrive in the reel's edit.
  const makeSubs = useMakeSubtitles()
  async function makeSubtitles() {
    if (!(await flush())) return
    try {
      await makeSubs.mutateAsync(reel.id)
      lastSubs.current = 'running'
    } catch (e) {
      toast.error(errorText(e, 'Could not ask the AI. Try again.'))
    }
  }
  useEffect(() => {
    if (lastSubs.current === reel.subs_status) return
    const was = lastSubs.current
    lastSubs.current = reel.subs_status
    if (reel.subs_status !== 'done' || was !== 'running') return
    // Take the new lines (the look the person picked stays theirs).
    setEditState((cur) => {
      const next = {
        ...cur,
        subtitles: { ...cur.subtitles, on: true, lines: reel.edit.subtitles?.lines ?? [] },
      }
      queue({ edit: next })
      return next
    })
    toast.success('Subtitles are ready')
  }, [reel.subs_status])

  // Clips added while editing: once ready, each joins the end of the timeline here too
  // (the server put it there; a save made meanwhile may not have it, so add it anyway).
  const readyIds = reel.clips
    .filter((c) => c.ready)
    .map((c) => c.id)
    .join(',')
  const lastReady = useRef(readyIds)
  useEffect(() => {
    if (lastReady.current === readyIds) return
    const before = new Set(lastReady.current.split(','))
    lastReady.current = readyIds
    const fresh = reel.clips.filter((c) => c.ready && !before.has(c.id))
    if (!fresh.length) return
    setEditState((cur) => {
      const have = new Set(cur.segments.map((s) => s.clip_id))
      const add = fresh
        .filter((c) => !have.has(c.id))
        .map(
          (c) =>
            reel.edit.segments.find((s) => s.clip_id === c.id) ?? {
              id: newId(),
              clip_id: c.id,
              start: 0,
              end: c.duration,
              speed: 1 as const,
            },
        )
      if (!add.length) return cur
      const next = { ...cur, segments: [...cur.segments, ...add] }
      queue({ edit: next })
      return next
    })
    toast.success(fresh.length === 1 ? `${fresh[0]!.name} added` : `${fresh.length} clips added`)
  }, [readyIds])

  // The render finished (or failed) on the server.
  useEffect(() => {
    if (lastRender.current === reel.render_status) return
    const was = lastRender.current
    lastRender.current = reel.render_status
    if (reel.render_status === 'done' && (was === 'queued' || was === 'rendering')) {
      setMadeFrom(JSON.stringify(edit))
      setShowFinished(true)
      refresh()
      toast.success('Your reel is ready')
    }
  }, [reel.render_status])

  const length = reelLength(edit)
  const rendering = reel.render_status === 'queued' || reel.render_status === 'rendering'
  const changed = madeFrom !== null && madeFrom !== JSON.stringify(edit)
  const tooShort = length < MIN_SECONDS
  const tooLong = length > MAX_SECONDS
  const finished = showFinished && !!reel.output_url && !rendering

  async function make() {
    setRenderError(null)
    if (!(await flush())) return
    try {
      await render.mutateAsync(reel.id)
      lastRender.current = 'queued'
    } catch (e) {
      setRenderError(errorText(e, 'Could not start. Try again.'))
    }
  }

  const tool = TOOLS.find((t) => t.id === toolId)!
  const seekTo = (t: number) => {
    setShowFinished(false)
    setSeek((s) => ({ t, n: s.n + 1 }))
  }

  return (
    <div className="space-y-3">
      {/* Top bar: the name, whether it's saved, and the one main action. */}
      <Card className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
        <Input
          aria-label="Reel name"
          value={title}
          maxLength={120}
          onChange={(e) => {
            setTitle(e.target.value)
            if (e.target.value.trim()) queue({ title: e.target.value.trim() })
          }}
          className="h-9 max-w-[260px] border-transparent bg-transparent py-1.5 text-[15px] font-semibold hover:border-line focus:border-line"
        />
        <span
          role="status"
          className={cn(
            'flex items-center gap-1 text-[12px]',
            save === 'error' ? 'text-red-ink' : 'text-muted',
          )}
        >
          {save === 'saved' && <CircleCheck aria-hidden className="size-3.5 text-sage-ink" />}
          {save === 'saved' ? 'Saved' : save === 'error' ? saveError : 'Saving…'}
        </span>
        <AiStatus reel={reel} />
        <div className="ml-auto flex items-center gap-3">
          <span className="text-[12.5px] text-muted tabular-nums">{clock(length, true)}</span>
          <Button
            onClick={() => void make()}
            loading={render.isPending || rendering}
            disabled={tooShort || tooLong || (reel.render_status === 'done' && !changed)}
          >
            <Clapperboard aria-hidden />
            {reel.output_url ? 'Create reel again' : 'Create reel'}
          </Button>
        </div>
        {(tooShort || tooLong || renderError || reel.render_status === 'failed') && (
          <p role="alert" className="m-0 w-full text-[12.5px] text-red-ink">
            {tooShort
              ? 'A reel needs at least 3 seconds of video.'
              : tooLong
                ? 'A reel can be up to 3 minutes. Trim or delete some pieces.'
                : (renderError ?? reel.render_error ?? 'Making the reel failed. Try again.')}
          </p>
        )}
        {rendering && (
          <ProgressBar
            className="w-full"
            value={reel.render_progress}
            label={
              reel.render_status === 'queued'
                ? 'Waiting for its turn…'
                : 'Making your reel. You can leave this page; it carries on.'
            }
          />
        )}
      </Card>

      <div className="grid grid-cols-1 items-start gap-3 min-[1000px]:grid-cols-[76px_minmax(270px,320px)_minmax(0,1fr)]">
        {/* The tools: one open at a time. */}
        <Card className="p-1.5 min-[1000px]:sticky min-[1000px]:top-4">
          <div
            role="tablist"
            aria-label="Editing tools"
            aria-orientation="vertical"
            className="flex gap-1 overflow-x-auto min-[1000px]:flex-col min-[1000px]:overflow-visible"
          >
            {TOOLS.map((t) => {
              const on = t.id === toolId
              const Icon = t.icon
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  id={`tool-${t.id}`}
                  aria-selected={on}
                  aria-controls="tool-panel"
                  onClick={() => setToolId(t.id)}
                  className={cn(
                    'flex min-w-[64px] flex-col items-center gap-1 rounded-md px-1.5 py-2 text-[11.5px] font-medium transition-colors',
                    on
                      ? 'bg-primary-soft text-primary-ink'
                      : 'text-muted hover:bg-subtle hover:text-ink',
                  )}
                >
                  <Icon aria-hidden className="size-[18px]" />
                  {t.label}
                </button>
              )
            })}
          </div>
        </Card>

        {/* The preview (or the finished file). */}
        <Card className="min-w-0 p-4 min-[1000px]:sticky min-[1000px]:top-4">
          {reel.output_url && (
            <div
              role="tablist"
              aria-label="What to show"
              className="mb-3 grid grid-cols-2 gap-1 rounded-full bg-subtle p-1"
            >
              {[
                { on: !finished, label: 'Live preview', show: false },
                { on: finished, label: 'Finished reel', show: true },
              ].map((t) => (
                <button
                  key={t.label}
                  type="button"
                  role="tab"
                  aria-selected={t.on}
                  onClick={() => setShowFinished(t.show)}
                  className={cn(
                    'rounded-full px-3 py-1 text-[12.5px] font-medium',
                    t.on ? 'bg-paper text-ink shadow-sm' : 'text-muted hover:text-ink',
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}
          {finished ? (
            <div className="mx-auto w-full max-w-[280px]">
              <video
                key={reel.output_url}
                src={reel.output_url ?? undefined}
                poster={reel.cover_url ?? undefined}
                controls
                playsInline
                aria-label="Finished reel"
                className="aspect-[9/16] w-full rounded-[18px] bg-black"
              />
              {changed && (
                <p className="mt-2 mb-0 text-[12.5px] text-amber-ink">
                  You changed the edit since. Press “Create reel again” to update the video.
                </p>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <a
                  href={reel.output_url ?? undefined}
                  download
                  className={buttonClass('outline', 'sm')}
                >
                  <Download aria-hidden /> Download
                </a>
                <span className="flex items-center gap-1 text-[12.5px] text-sage-ink">
                  <CircleCheck aria-hidden className="size-4" /> Made
                  {reel.duration ? ` · ${clock(reel.duration)}` : ''}
                </span>
              </div>
              {reel.content_id && <NextSteps contentId={reel.content_id} />}
            </div>
          ) : (
            <>
              <ReelPreview
                edit={edit}
                clips={reel.clips}
                seek={seek}
                onTime={setTime}
                onChange={setEdit}
                dragCrop
                replay={replay}
                music={reel.music}
                voices={reel.voices}
                control={control}
              />
              <div className="mx-auto mt-1 flex max-w-[300px] items-center justify-between gap-2 text-[12px] text-muted">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setEdit({ ...edit, cover_time: Math.round(time * 10) / 10 })}
                >
                  <ImageIcon aria-hidden /> Set as cover
                </Button>
                {edit.cover_time !== null && (
                  <button
                    type="button"
                    className="underline-offset-2 hover:underline"
                    onClick={() => seekTo(edit.cover_time ?? 0)}
                  >
                    Cover at {clock(edit.cover_time, true)}
                  </button>
                )}
              </div>
            </>
          )}
        </Card>

        {/* The open tool. */}
        <Card
          role="tabpanel"
          id="tool-panel"
          aria-labelledby={`tool-${tool.id}`}
          className="min-w-0 p-4"
        >
          <CardTitle
            title={tool.title}
            subtitle={tool.hint}
            icon={<tool.icon />}
            tone={tool.tone}
            className="mb-3 border-b border-line pb-3"
          />
          {toolId === 'clips' && (
            <ClipsTool
              edit={edit}
              onChange={setEdit}
              selected={selected}
              addClips={<AddClips reel={reel} beforeUpload={flush} />}
            />
          )}
          {toolId === 'hook' && (
            <HookTool
              edit={edit}
              onChange={setEdit}
              hooks={reel.ai.hooks}
              onReplay={() => {
                setShowFinished(false)
                setReplay((n) => n + 1)
              }}
            />
          )}
          {toolId === 'subtitles' && (
            <SubtitlesTool
              edit={edit}
              onChange={setEdit}
              reel={reel}
              time={time}
              onSeek={seekTo}
              onMake={() => void makeSubtitles()}
              making={makeSubs.isPending}
            />
          )}
          {toolId === 'overlays' && (
            <OverlaysTool
              edit={edit}
              onChange={setEdit}
              reel={reel}
              time={time}
              picked={picked}
              onPick={setPicked}
            />
          )}
          {toolId === 'look' && <LookTool edit={edit} onChange={setEdit} reel={reel} />}
          {toolId === 'sound' && (
            <SoundTool
              edit={edit}
              onChange={setEdit}
              reel={reel}
              time={time}
              onSeek={seekTo}
              onControl={drive}
            />
          )}
          {toolId === 'post' && (
            <PostTool
              reel={reel}
              caption={caption}
              onCaption={setCaption}
              useDocuments={useDocuments}
              onUseDocuments={setUseDocuments}
              rewriting={rewriting}
              onRewrite={() => void rewrite()}
            />
          )}
        </Card>
      </div>

      <Card className="p-4">
        <ReelTimeline
          edit={edit}
          clips={reel.clips}
          moments={reel.ai.best_moments}
          time={time}
          selected={selected}
          onSelect={setSelected}
          onChange={setEdit}
          onSeek={seekTo}
          picked={picked}
          onPick={(p) => {
            setPicked(p)
            setToolId('overlays')
          }}
        />
      </Card>
      {reel.raw_deleted && (
        <p className="text-[12.5px] text-muted">
          The original uploads were removed 7 days after posting. The finished reel is kept.{' '}
          <Link to="/studio/reel">Start a new reel</Link>
        </p>
      )}
    </div>
  )
}
