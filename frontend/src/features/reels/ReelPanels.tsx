import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Blend,
  ChevronDown,
  ChevronsDown,
  ChevronsLeft,
  ChevronsRight,
  ChevronsUp,
  Film,
  Gauge,
  Mic,
  Square,
  Upload,
  Moon,
  MoveHorizontal,
  Music2,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  TextCursorInput,
  Trash2,
  Wand2,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import {
  Button,
  DocumentsSwitch,
  Field,
  Input,
  ProgressBar,
  Select,
  Textarea,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { uploadMusic, uploadVoice, useRemoveMusic, useRemoveVoice, useStoreReel } from './api'
import type { PreviewControl } from './ReelPreview'
import { message } from './ReelUpload'
import {
  addCutaway,
  addText,
  clock,
  placeInsert,
  reelLength,
  removeCutaway,
  removeSubLine,
  removeText,
  setAllTransitions,
  setSpeed,
  setTransition,
  subtitleAt,
  subtitleWindows,
  updateCutaway,
  updateSubLine,
  updateSubtitles,
  updateText,
} from './editList'
import {
  HOOK_ANIM_LABEL,
  HOOK_ANIM_NAMES,
  HOOK_COLORS,
  HOOK_FONTS,
  HOOK_FONT_NAMES,
  HOOK_STYLE_LABEL,
  HOOK_STYLE_NAMES,
  hookTextStyle,
} from './hookStyles'
import { LOOK_LABEL, LOOK_NAMES, cssFilter } from './looks'
import {
  SPEEDS,
  type Adjust,
  type Caption,
  type Clip,
  type EditList,
  type HookSettings,
  type Reel,
  type Segment,
  type TextLook,
  type Transition,
} from './types'
import type { InsertPick } from './ReelTimeline'

const NO_ADJUST: Adjust = { brightness: 0, contrast: 0, saturation: 0, warmth: 0, sharpness: 0 }

/** Every editing card gets the whole edit and saves through one callback. */
interface EditProps {
  edit: EditList
  onChange: (edit: EditList) => void
}

const cardClass = 'min-w-0 animate-rise'

function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  show,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  show?: string
  onChange: (n: number) => void
}) {
  const id = useId()
  return (
    <div className="my-2">
      <div className="mb-0.5 flex items-baseline justify-between text-[12.5px]">
        <label htmlFor={id} className="font-medium text-ink-soft">
          {label}
        </label>
        <span className="text-muted tabular-nums">{show ?? value}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={() => onChange(min < 0 ? 0 : min)}
        className="w-full accent-primary"
      />
    </div>
  )
}

/** A small on/off switch (role="switch"), for card headers and options. */
function Switch({
  label,
  on,
  onChange,
  showLabel = true,
}: {
  label: string
  on: boolean
  onChange: (on: boolean) => void
  showLabel?: boolean
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-[12.5px] font-medium">
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={on}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className={cn(
          'relative h-5 w-9 shrink-0 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-primary/40',
          on ? 'bg-primary' : 'bg-ink/20',
        )}
      >
        <span
          className={cn(
            'absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform duration-200',
            on && 'translate-x-4',
          )}
        />
      </span>
      {showLabel && label}
    </label>
  )
}

/** A small pill button; `on` shows it as picked. */
function Chip({
  on,
  onClick,
  children,
  label,
  className,
  style,
}: {
  on: boolean
  onClick: () => void
  children: ReactNode
  label?: string
  className?: string
  style?: CSSProperties
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      onClick={onClick}
      style={style}
      className={cn(
        'rounded-full border px-2.5 py-1 text-[12.5px] font-medium transition-all hover:-translate-y-px active:scale-95',
        on
          ? 'border-primary bg-primary-soft text-primary-ink shadow-sm'
          : 'border-line hover:border-ink/30',
        className,
      )}
    >
      {children}
    </button>
  )
}

/** A short label before a row of chips. */
const RowLabel = ({ children }: { children: ReactNode }) => (
  <span className="w-[64px] shrink-0 pt-1 text-[12px] font-semibold text-muted">{children}</span>
)

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="mt-2.5 flex items-start gap-2">
    <RowLabel>{label}</RowLabel>
    <div role="group" aria-label={label} className="flex min-w-0 flex-1 flex-wrap gap-1.5">
      {children}
    </div>
  </div>
)

const Help = ({ children }: { children: ReactNode }) => (
  <p className="mt-0 mb-2 text-[12.5px] text-muted">{children}</p>
)

/** Free typing; the tags are tidied (#, no blanks) as they change. */
function HashtagInput({
  value,
  onChange,
  ...rest
}: {
  value: string[]
  onChange: (tags: string[]) => void
  id?: string
}) {
  const [text, setText] = useState(value.join(' '))
  return (
    <Input
      {...rest}
      value={text}
      onChange={(e) => {
        setText(e.target.value)
        onChange(
          e.target.value
            .split(/\s+/)
            .filter((t) => t && t !== '#')
            .map((t) => (t.startsWith('#') ? t : `#${t}`)),
        )
      }}
    />
  )
}

/** The words over the first seconds, their font, look, colour, size and entry. */
export function HookTool({
  edit,
  onChange,
  hooks,
  onReplay,
}: EditProps & {
  /** The AI's 3 suggestions. */
  hooks: string[]
  /** Play the start again, to show a new look. */
  onReplay: () => void
}) {
  const hook = edit.hook
  const setHook = (patch: Partial<HookSettings>, replay = false) => {
    onChange({ ...edit, hook: { ...hook, ...patch } })
    if (replay) onReplay()
  }
  return (
    <div className={cardClass}>
      <div className="mb-3">
        <Switch label="Show a hook at the start" on={hook.on} onChange={(on) => setHook({ on })} />
      </div>
      {!hook.on ? (
        <Help>Turn it on to show big text over the first seconds, so people stop scrolling.</Help>
      ) : (
        <>
          {hooks.length > 0 && (
            <div role="group" aria-label="AI hooks" className="mb-3 flex flex-wrap gap-1.5">
              <span className="w-full text-[12px] font-semibold text-muted">AI ideas</span>
              {hooks.map((h, i) => (
                <button
                  key={h}
                  type="button"
                  aria-pressed={hook.text === h}
                  onClick={() => setHook({ text: h }, true)}
                  style={{ animationDelay: `${i * 60}ms` }}
                  className={cn(
                    'flex animate-rise items-center gap-1 rounded-full border px-2.5 py-1 text-left text-[12.5px] transition-all hover:-translate-y-px',
                    hook.text === h
                      ? 'border-primary bg-primary-wash text-primary-ink'
                      : 'border-line hover:border-ink/30',
                  )}
                >
                  <Sparkles aria-hidden className="size-3 shrink-0 text-primary" />
                  {h}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-end gap-2">
            <Field
              label="Hook text"
              hint={`${hook.text.length}/90 · drag it in the preview to move it`}
              className="my-0 flex-1"
            >
              <Input
                value={hook.text}
                maxLength={90}
                onChange={(e) => setHook({ text: e.target.value })}
              />
            </Field>
            <Field label="Show for" className="my-0 w-[96px] self-start">
              <Select
                value={hook.seconds}
                onChange={(e) => setHook({ seconds: Number(e.target.value) })}
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n} s
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <LookRows look={hook} onChange={setHook} />
        </>
      )}
    </div>
  )
}

/** Font, look, colour, size and entry of words over the video (the hook, timed text). */
function LookRows({
  look,
  onChange,
  motion = true,
}: {
  look: TextLook
  /** Off: no "Comes in" row (subtitles change too often to animate). */
  motion?: boolean
  /** `replay`: the change is worth seeing move (the hook plays its start again). */
  onChange: (patch: Partial<TextLook>, replay?: boolean) => void
}) {
  return (
    <>
      <Row label="Font">
        {HOOK_FONT_NAMES.map((f) => (
          <Chip
            key={f}
            on={look.font === f}
            onClick={() => onChange({ font: f }, true)}
            style={{ fontFamily: HOOK_FONTS[f].family, fontSize: 13 * HOOK_FONTS[f].scale }}
            className="leading-tight"
          >
            {HOOK_FONTS[f].label}
          </Chip>
        ))}
      </Row>

      <Row label="Look">
        {HOOK_STYLE_NAMES.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={look.style === s}
            aria-label={HOOK_STYLE_LABEL[s]}
            onClick={() => onChange({ style: s }, true)}
            className={cn(
              'grid h-8 min-w-[54px] place-items-center rounded-[9px] border-2 bg-gradient-to-br from-[#3b3a4f] via-[#6b5a7a] to-[#c98f6b] px-1.5 transition-all hover:-translate-y-px hover:-rotate-2 active:scale-95',
              look.style === s ? 'border-primary shadow-sm' : 'border-transparent',
            )}
            title={HOOK_STYLE_LABEL[s]}
          >
            <span
              aria-hidden
              style={{
                ...hookTextStyle({ ...look, style: s, size: 's' }, 0.2),
                whiteSpace: 'nowrap',
                lineHeight: 1,
              }}
            >
              {HOOK_STYLE_LABEL[s]}
            </span>
          </button>
        ))}
      </Row>

      <Row label="Colour">
        {HOOK_COLORS.map((c) => (
          <button
            key={c.hex}
            type="button"
            aria-label={c.label}
            aria-pressed={look.color === c.hex}
            onClick={() => onChange({ color: c.hex })}
            className={cn(
              'size-6 rounded-full border border-ink/15 transition-transform hover:scale-110 active:scale-95',
              look.color === c.hex && 'ring-2 ring-primary ring-offset-2 ring-offset-paper',
            )}
            style={{ background: c.hex }}
          />
        ))}
        <span className="mx-1 h-6 w-px bg-line" aria-hidden />
        {(['s', 'm', 'l'] as const).map((s) => (
          <Chip
            key={s}
            on={look.size === s}
            label={{ s: 'Small', m: 'Medium', l: 'Large' }[s]}
            onClick={() => onChange({ size: s })}
            className="px-2 py-0.5"
          >
            {s.toUpperCase()}
          </Chip>
        ))}
      </Row>

      {motion && (
        <Row label="Comes in">
          {HOOK_ANIM_NAMES.map((a) => (
            <Chip key={a} on={look.anim === a} onClick={() => onChange({ anim: a }, true)}>
              {HOOK_ANIM_LABEL[a]}
            </Chip>
          ))}
        </Row>
      )}
    </>
  )
}

/**
 * Subtitles: the AI writes what is said as short timed lines (in the language spoken),
 * kept per clip so trims and reordering stay in step. Fix a word, drop a line, nudge them
 * all earlier or later, and pick how they look; they are burned into the finished reel.
 */
export function SubtitlesTool({
  edit,
  onChange,
  reel,
  time,
  onSeek,
  onMake,
  making,
}: EditProps & {
  reel: Reel
  /** The playhead, seconds into the reel. */
  time: number
  onSeek: (t: number) => void
  /** Ask the AI for subtitles (replacing the lines there are). */
  onMake: () => void
  making: boolean
}) {
  const subs = edit.subtitles
  const lines = subs.lines
  const running = making || reel.subs_status === 'running'
  const set = (patch: Partial<typeof subs>) => onChange(updateSubtitles(edit, patch))
  // Where each line shows in the reel (worked out as if on, so it lists while off too).
  const shown = subtitleWindows({ ...edit, subtitles: { ...subs, on: true } })
  const firstAt = new Map<string, number>()
  for (const w of shown) if (!firstAt.has(w.line.id)) firstAt.set(w.line.id, w.a)
  const now = subtitleAt(edit, time)?.line.id
  const rows = [...lines].sort(
    (x, y) => (firstAt.get(x.id) ?? Infinity) - (firstAt.get(y.id) ?? Infinity),
  )
  const [confirming, setConfirming] = useState(false)

  return (
    <div className={cardClass}>
      {lines.length > 0 && (
        <div className="mb-3">
          <Switch label="Show subtitles" on={subs.on} onChange={(on) => set({ on })} />
        </div>
      )}
      {lines.length === 0 && !running && (
        <Help>
          The AI listens to your clips and writes what is said, word for word, in the language
          spoken. Most people watch reels with the sound off, so this keeps them watching.
        </Help>
      )}
      {reel.ai_status === 'done' && !reel.ai.has_speech && lines.length === 0 && !running && (
        <p className="mt-0 mb-2 text-[12.5px] text-amber-ink">
          The AI didn't hear anyone speaking in these clips, so there may be nothing to show.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {running ? (
          <span role="status" className="flex items-center gap-1.5 text-[12.5px] text-muted">
            <span
              aria-hidden
              className="size-3 animate-spin rounded-full border-2 border-primary border-t-transparent"
            />
            The AI is listening and writing subtitles…
          </span>
        ) : lines.length === 0 ? (
          <Button size="sm" onClick={onMake} disabled={!edit.segments.length || reel.raw_deleted}>
            <Wand2 aria-hidden /> Make subtitles
          </Button>
        ) : confirming ? (
          <span className="flex flex-wrap items-center gap-2 text-[12.5px]">
            Your changes to the lines will be replaced.
            <Button
              size="sm"
              onClick={() => {
                setConfirming(false)
                onMake()
              }}
            >
              Make them again
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
              Keep mine
            </Button>
          </span>
        ) : (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setConfirming(true)}
            disabled={reel.raw_deleted}
          >
            <Wand2 aria-hidden /> Make again
          </Button>
        )}
      </div>
      {reel.subs_status === 'failed' && !running && reel.subs_error && (
        <p role="alert" className="mt-2 mb-0 text-[12.5px] text-red-ink">
          {reel.subs_error}
        </p>
      )}

      {lines.length > 0 && (
        <>
          <LookRows look={subs} onChange={(patch) => set(patch)} motion={false} />
          <Slider
            label="Timing"
            value={subs.shift}
            min={-2}
            max={2}
            step={0.1}
            show={
              subs.shift === 0
                ? 'In step'
                : `${subs.shift > 0 ? '+' : ''}${subs.shift.toFixed(1)} s ${subs.shift > 0 ? 'later' : 'earlier'}`
            }
            onChange={(n) => set({ shift: Math.round(n * 10) / 10 })}
          />
          <p className="mt-0 mb-2 text-[12px] text-muted">
            Drag the subtitle in the preview to move it up or down.
          </p>
          <ul
            aria-label="Subtitle lines"
            className="m-0 max-h-[340px] list-none space-y-1 overflow-y-auto p-0 pr-1"
          >
            {rows.map((l) => {
              const at = firstAt.get(l.id)
              return (
                <li
                  key={l.id}
                  className={cn(
                    'flex items-center gap-1.5 rounded-md border px-1.5 py-1',
                    now === l.id ? 'border-primary bg-primary-wash' : 'border-line',
                    at === undefined && 'opacity-55',
                  )}
                >
                  <button
                    type="button"
                    disabled={at === undefined}
                    onClick={() => at !== undefined && onSeek(at)}
                    title={
                      at === undefined ? 'This part was cut out of the reel' : 'Play from here'
                    }
                    className="w-[46px] shrink-0 text-left text-[12px] text-muted tabular-nums hover:text-ink disabled:hover:text-muted"
                  >
                    {at === undefined ? 'Cut' : clock(at, true)}
                  </button>
                  <Input
                    aria-label={`Subtitle at ${at === undefined ? 'a cut part' : clock(at, true)}`}
                    value={l.text}
                    maxLength={90}
                    onChange={(e) => onChange(updateSubLine(edit, l.id, e.target.value))}
                    className="h-8 min-w-0 flex-1 text-[12.5px]"
                  />
                  <button
                    type="button"
                    aria-label={`Delete "${l.text}"`}
                    onClick={() => onChange(removeSubLine(edit, l.id))}
                    className="grid size-7 shrink-0 place-items-center rounded-md text-muted hover:bg-subtle hover:text-red-ink"
                  >
                    <Trash2 aria-hidden className="size-3.5" />
                  </button>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}

/** A seconds box (one decimal) that keeps what is typed until it is a number. */
function SecondsField({
  label,
  value,
  onChange,
  min = 0,
  max,
}: {
  label: string
  value: number
  onChange: (n: number) => void
  min?: number
  max?: number
}) {
  return (
    <Field label={label} className="my-0 w-[104px]">
      <Input
        type="number"
        inputMode="decimal"
        step={0.1}
        min={min}
        max={max}
        value={Math.round(value * 10) / 10}
        onChange={(e) => {
          const n = Number(e.target.value)
          if (e.target.value !== '' && Number.isFinite(n)) onChange(n)
        }}
      />
    </Field>
  )
}

/**
 * Cutaways (another clip over the video while the main sound carries on, like B-roll
 * over someone talking) and timed text (a shade name on a swatch, the punchline after a
 * setup). New ones start at the playhead; the timeline shows them under the pieces.
 */
export function OverlaysTool({
  edit,
  onChange,
  reel,
  time,
  picked,
  onPick,
}: EditProps & {
  reel: Reel
  /** The playhead, seconds into the reel. */
  time: number
  picked: InsertPick | null
  onPick: (p: InsertPick | null) => void
}) {
  const ready = reel.clips.filter((c) => c.ready)
  const [clipId, setClipId] = useState(ready.at(-1)?.id ?? '')
  const [note, setNote] = useState<string | null>(null)
  const byId = new Map(reel.clips.map((c) => [c.id, c]))
  const total = reelLength(edit)

  function add(kind: InsertPick['kind']) {
    const clip = byId.get(clipId)
    const next = kind === 'text' ? addText(edit, time) : clip ? addCutaway(edit, clip, time) : null
    if (!next) {
      setNote(
        kind === 'text'
          ? 'Move the playhead earlier: there is no room left at the end of the reel.'
          : 'Move the playhead to a free spot: a cutaway is already there, or the reel ends.',
      )
      return
    }
    setNote(null)
    const list = kind === 'text' ? next.texts : next.cutaways
    const before = new Set((kind === 'text' ? edit.texts : edit.cutaways).map((x) => x.id))
    const made = list.find((x) => !before.has(x.id))
    onChange(next)
    if (made) onPick({ kind, id: made.id })
  }

  const rows = [
    ...edit.cutaways.map((c) => ({ kind: 'cutaway' as const, id: c.id, at: c.at, item: c })),
    ...edit.texts.map((x) => ({ kind: 'text' as const, id: x.id, at: x.at, item: x })),
  ].sort((a, b) => a.at - b.at)

  return (
    <div className={cardClass}>
      <Help>
        New ones start at the playhead ({clock(time, true)}): move it on the timeline first.
      </Help>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Clip" className="my-0 min-w-[140px] flex-1">
          <Select value={clipId} onChange={(e) => setClipId(e.target.value)}>
            {ready.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Button
          size="sm"
          variant="outline"
          disabled={!clipId || !edit.segments.length}
          onClick={() => add('cutaway')}
        >
          <Film aria-hidden /> Add cutaway
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!edit.segments.length}
          onClick={() => add('text')}
        >
          <TextCursorInput aria-hidden /> Add text
        </Button>
      </div>
      {note && (
        <p role="alert" className="mt-2 mb-0 text-[12.5px] text-amber-ink">
          {note}
        </p>
      )}

      {rows.length > 0 && (
        <ul aria-label="Cutaways and text" className="m-0 mt-3 list-none space-y-1.5 p-0">
          {rows.map((r) => {
            const open = picked?.kind === r.kind && picked.id === r.id
            const clip = r.kind === 'cutaway' ? byId.get(r.item.clip_id) : undefined
            const label =
              r.kind === 'cutaway' ? (clip?.name ?? 'Clip') : r.item.text.trim() || 'Text'
            return (
              <li key={`${r.kind}-${r.id}`} className="rounded-md border border-line">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => onPick(open ? null : { kind: r.kind, id: r.id })}
                  className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[12.5px]"
                >
                  {r.kind === 'cutaway' ? (
                    <Film aria-hidden className="size-3.5 shrink-0 text-teal-ink" />
                  ) : (
                    <TextCursorInput aria-hidden className="size-3.5 shrink-0 text-rose-ink" />
                  )}
                  <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
                  <span className="text-muted tabular-nums">
                    {clock(r.item.at, true)}–{clock(r.item.at + r.item.length, true)}
                  </span>
                </button>
                {open && r.kind === 'cutaway' && (
                  <div className="border-t border-line px-2.5 pt-1 pb-2.5">
                    <div className="flex flex-wrap items-end gap-2">
                      <Field label="Clip" className="my-0 min-w-[120px] flex-1">
                        <Select
                          value={r.item.clip_id}
                          onChange={(e) =>
                            onChange(
                              updateCutaway(edit, r.id, { clip_id: e.target.value, start: 0 }),
                            )
                          }
                        >
                          {ready.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <SecondsField
                        label="From (in clip)"
                        value={r.item.start}
                        max={clip ? clip.duration - 0.3 : undefined}
                        onChange={(n) => {
                          const start = Math.max(0, Math.min(n, (clip?.duration ?? n) - 0.3))
                          const left = (clip?.duration ?? Infinity) - start
                          onChange(
                            updateCutaway(edit, r.id, {
                              start: Math.round(start * 100) / 100,
                              length: Math.min(r.item.length, left),
                            }),
                          )
                        }}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap items-end gap-2">
                      <SecondsField
                        label="Starts at"
                        value={r.item.at}
                        onChange={(n) =>
                          onChange(
                            updateCutaway(
                              edit,
                              r.id,
                              placeInsert(total, n, r.item.length, clipLeft(clip, r.item.start)),
                            ),
                          )
                        }
                      />
                      <SecondsField
                        label="Length"
                        value={r.item.length}
                        min={0.3}
                        onChange={(n) =>
                          onChange(
                            updateCutaway(
                              edit,
                              r.id,
                              placeInsert(total, r.item.at, n, clipLeft(clip, r.item.start)),
                            ),
                          )
                        }
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        className="ml-auto"
                        onClick={() => {
                          onChange(removeCutaway(edit, r.id))
                          onPick(null)
                        }}
                      >
                        <Trash2 aria-hidden /> Delete
                      </Button>
                    </div>
                  </div>
                )}
                {open && r.kind === 'text' && (
                  <div className="border-t border-line px-2.5 pt-1 pb-2.5">
                    <Field
                      label="Words"
                      hint={`${r.item.text.length}/90 · drag them in the preview to move them`}
                      className="my-0"
                    >
                      <Input
                        value={r.item.text}
                        maxLength={90}
                        onChange={(e) => onChange(updateText(edit, r.id, { text: e.target.value }))}
                      />
                    </Field>
                    <div className="mt-2 flex flex-wrap items-end gap-2">
                      <SecondsField
                        label="Starts at"
                        value={r.item.at}
                        onChange={(n) =>
                          onChange(updateText(edit, r.id, placeInsert(total, n, r.item.length)))
                        }
                      />
                      <SecondsField
                        label="Length"
                        value={r.item.length}
                        min={0.3}
                        onChange={(n) =>
                          onChange(updateText(edit, r.id, placeInsert(total, r.item.at, n)))
                        }
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        className="ml-auto"
                        onClick={() => {
                          onChange(removeText(edit, r.id))
                          onPick(null)
                        }}
                      >
                        <Trash2 aria-hidden /> Delete
                      </Button>
                    </div>
                    <LookRows
                      look={r.item}
                      onChange={(patch) => onChange(updateText(edit, r.id, patch))}
                    />
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** Seconds of the clip left after `start` (a cutaway can't run past its clip's end). */
const clipLeft = (clip: Clip | undefined, start: number) =>
  clip ? clip.duration - start : undefined

/** Auto-enhance, the filters and the light & colour sliders. */
export function LookTool({ edit, onChange, reel }: EditProps & { reel: Reel }) {
  const set = (patch: Partial<EditList>) => onChange({ ...edit, ...patch })
  const adjust = (k: keyof Adjust) => (n: number) => set({ adjust: { ...edit.adjust, [k]: n } })
  const pic = reel.clips.find((c) => c.thumb_urls.length)?.thumb_urls[0]
  return (
    <div className={cardClass}>
      <button
        type="button"
        aria-pressed={edit.auto_enhance}
        onClick={() => set({ auto_enhance: !edit.auto_enhance })}
        className={cn(
          'group mb-3 flex w-full items-center gap-2.5 rounded-[12px] border px-3 py-2 text-left transition-all active:scale-[0.99]',
          edit.auto_enhance
            ? 'border-primary bg-primary-soft'
            : 'border-line hover:border-primary/50 hover:shadow-card',
        )}
      >
        <span
          className={cn(
            'grid size-7 shrink-0 place-items-center rounded-full transition-transform duration-300 group-hover:rotate-12',
            edit.auto_enhance ? 'bg-primary text-white' : 'bg-primary-wash text-primary',
          )}
        >
          <Wand2 aria-hidden className="size-4" />
        </span>
        <span className="text-[13px] font-semibold">
          {edit.auto_enhance ? 'Auto-enhance is on' : 'Auto-enhance'}
        </span>
        <span className="ml-auto hidden text-[11.5px] text-muted sm:inline">
          Fixes light, colour and grain
        </span>
      </button>
      <div className="grid grid-cols-6 gap-1.5">
        {LOOK_NAMES.map((n) => {
          const on = edit.look.name === n
          return (
            <button
              key={n}
              type="button"
              aria-pressed={on}
              onClick={() => set({ look: { name: n, strength: on ? edit.look.strength : 100 } })}
              className="group text-center text-[11px] font-medium"
            >
              <span
                className={cn(
                  'mb-0.5 block aspect-square overflow-hidden rounded-[9px] border-2 bg-subtle transition-all duration-200 group-hover:-translate-y-0.5',
                  on ? 'border-primary' : 'border-transparent group-hover:border-line',
                )}
              >
                {pic && (
                  <img
                    src={pic}
                    alt=""
                    className="size-full object-cover transition-transform duration-300 group-hover:scale-110"
                    style={{
                      filter: cssFilter({
                        adjust: NO_ADJUST,
                        look: { name: n, strength: 100 },
                        auto_enhance: false,
                      }),
                    }}
                  />
                )}
              </span>
              {LOOK_LABEL[n]}
            </button>
          )
        })}
      </div>
      {edit.look.name !== 'natural' && (
        <Slider
          label="Filter strength"
          value={edit.look.strength}
          min={0}
          max={100}
          show={`${edit.look.strength}%`}
          onChange={(n) => set({ look: { ...edit.look, strength: n } })}
        />
      )}
      <details className="group mt-3 rounded-md border border-line">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[13px] font-semibold select-none">
          <SlidersHorizontal aria-hidden className="size-4 text-muted" />
          Fine-tune light & colour
          <ChevronDown
            aria-hidden
            className="ml-auto size-4 text-muted transition-transform group-open:rotate-180"
          />
        </summary>
        <div className="grid grid-cols-1 gap-x-4 border-t border-line px-3 pb-2 sm:grid-cols-2">
          <Slider
            label="Brightness"
            value={edit.adjust.brightness}
            min={-100}
            max={100}
            onChange={adjust('brightness')}
          />
          <Slider
            label="Contrast"
            value={edit.adjust.contrast}
            min={-100}
            max={100}
            onChange={adjust('contrast')}
          />
          <Slider
            label="Saturation"
            value={edit.adjust.saturation}
            min={-100}
            max={100}
            onChange={adjust('saturation')}
          />
          <Slider
            label="Warmth"
            value={edit.adjust.warmth}
            min={-100}
            max={100}
            onChange={adjust('warmth')}
          />
          <Slider
            label="Sharpness"
            value={edit.adjust.sharpness}
            min={0}
            max={100}
            onChange={adjust('sharpness')}
          />
          <div className="flex items-end pb-1">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => set({ adjust: NO_ADJUST, auto_enhance: false })}
            >
              Reset
            </Button>
          </div>
        </div>
      </details>
    </div>
  )
}

/** The 9:16 frame and the speed of the pieces. */
export function ClipsTool({
  edit,
  onChange,
  selected,
  addClips,
}: EditProps & {
  /** The piece picked on the timeline. */
  selected: string | null
  /** "Add clips" (uploads more videos into the reel). */
  addClips?: ReactNode
}) {
  const set = (patch: Partial<EditList>) => onChange({ ...edit, ...patch })
  const piece = edit.segments.find((s) => s.id === selected)
  return (
    <div className={cardClass}>
      {addClips}
      <ul className="m-0 mb-3 grid list-none gap-1 rounded-md bg-subtle p-2.5 text-[12.5px] text-ink-soft">
        <li className="flex items-center gap-2">
          <Scissors aria-hidden className="size-3.5 shrink-0 text-muted" />
          Cut: move the playhead, then <b>Split</b> on the timeline.
        </li>
        <li className="flex items-center gap-2">
          <MoveHorizontal aria-hidden className="size-3.5 shrink-0 text-muted" />
          Trim: drag the white edges of a clip. Reorder: drag a clip.
        </li>
      </ul>
      <Row label="Frame">
        <Chip
          on={edit.crop.mode === 'fill'}
          onClick={() => set({ crop: { ...edit.crop, mode: 'fill' } })}
        >
          Fill the screen
        </Chip>
        <Chip
          on={edit.crop.mode === 'fit'}
          onClick={() => set({ crop: { ...edit.crop, mode: 'fit' } })}
        >
          Show it all
        </Chip>
      </Row>
      {edit.crop.mode === 'fill' && (
        <div className="flex items-end gap-3">
          <div className="flex-1">
            <Slider
              label="Zoom"
              value={edit.crop.zoom}
              min={1}
              max={2}
              step={0.05}
              show={`${edit.crop.zoom.toFixed(2)}×`}
              onChange={(n) => set({ crop: { ...edit.crop, zoom: n } })}
            />
          </div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => set({ crop: { mode: 'fill', x: 0.5, y: 0.5, zoom: 1 } })}
          >
            Center
          </Button>
        </div>
      )}
      <p className="mt-0 mb-1 text-[12px] text-muted">
        {edit.crop.mode === 'fill'
          ? 'Drag the picture in the preview to choose what stays in view.'
          : 'The whole picture shows, with bars.'}
      </p>
      <Row label="Speed">
        {SPEEDS.map((sp) => (
          <Chip
            key={sp}
            on={piece ? piece.speed === sp : edit.segments.every((s) => s.speed === sp)}
            onClick={() =>
              onChange(
                piece
                  ? setSpeed(edit, piece.id, sp)
                  : { ...edit, segments: edit.segments.map((s) => ({ ...s, speed: sp })) },
              )
            }
          >
            {sp}×
          </Chip>
        ))}
      </Row>
      <p className="mt-1.5 mb-0 flex items-center gap-1 text-[12px] text-muted">
        <Gauge aria-hidden className="size-3.5" />
        {piece
          ? 'For the piece picked on the timeline.'
          : 'Pick a piece on the timeline, or set all.'}
      </p>
      <TransitionRow edit={edit} onChange={onChange} piece={piece} />
    </div>
  )
}

/** The transitions; `text` is what the chip shows next to its icon. */
const TRANSITIONS: { value: Transition; label: string; text: string; icon?: LucideIcon }[] = [
  { value: 'none', label: 'None', text: 'None' },
  { value: 'wipe_left', label: 'Wipe left', text: 'Wipe', icon: ArrowLeft },
  { value: 'wipe_right', label: 'Wipe right', text: 'Wipe', icon: ArrowRight },
  { value: 'wipe_up', label: 'Wipe up', text: 'Wipe', icon: ArrowUp },
  { value: 'wipe_down', label: 'Wipe down', text: 'Wipe', icon: ArrowDown },
  { value: 'zoom_in', label: 'Zoom in', text: 'Zoom in', icon: ZoomIn },
  { value: 'zoom_out', label: 'Zoom out', text: 'Zoom out', icon: ZoomOut },
  { value: 'dissolve', label: 'Dissolve', text: 'Dissolve', icon: Blend },
  { value: 'fade_black', label: 'Fade to black', text: 'Fade black', icon: Moon },
  { value: 'slide_left', label: 'Slide left', text: 'Slide', icon: ChevronsLeft },
  { value: 'slide_right', label: 'Slide right', text: 'Slide', icon: ChevronsRight },
  { value: 'slide_up', label: 'Slide up', text: 'Slide', icon: ChevronsUp },
  { value: 'slide_down', label: 'Slide down', text: 'Slide', icon: ChevronsDown },
]

/**
 * How a piece comes in after the one before: the picked piece, or every join when none
 * is picked. The first piece has nothing before it.
 */
function TransitionRow({ edit, onChange, piece }: EditProps & { piece: Segment | undefined }) {
  const index = piece ? edit.segments.indexOf(piece) : -1
  const joins = edit.segments.slice(1)
  if (joins.length === 0) return null
  const current = (s: Segment) => s.transition ?? 'none'
  const first = index === 0
  return (
    <div className="mt-3 border-t border-line pt-1">
      <Row label="Transition">
        {TRANSITIONS.map(({ value, label, text, icon: Icon }) => (
          <Chip
            key={value}
            label={label}
            on={
              piece ? !first && current(piece) === value : joins.every((s) => current(s) === value)
            }
            onClick={() => {
              if (first) return
              onChange(
                piece ? setTransition(edit, piece.id, value) : setAllTransitions(edit, value),
              )
            }}
            className={cn(
              'inline-flex items-center gap-1',
              first && 'pointer-events-none opacity-40',
            )}
          >
            {Icon && <Icon aria-hidden className="size-3.5" />}
            {text}
          </Chip>
        ))}
      </Row>
      <p className="mt-1.5 mb-0 flex items-center gap-1 text-[12px] text-muted">
        <Blend aria-hidden className="size-3.5" />
        {first
          ? 'The first piece has nothing before it. Pick a later piece.'
          : piece
            ? 'Into the piece picked, from the one before it.'
            : 'At every join between clips. Pick a piece to set just one.'}
      </p>
    </div>
  )
}

/** The clips' own sound. */
const SONG_EXT = /\.(mp3|m4a|aac|wav|ogg)$/i
const SONG_MAX_BYTES = 25 * 1024 * 1024

/** Why this song can't be uploaded, in plain words (null = fine). */
export function checkSong(file: File): string | null {
  if (!SONG_EXT.test(file.name)) return 'Pick an MP3, M4A, AAC, WAV or OGG song.'
  if (file.size > SONG_MAX_BYTES) return 'A song must be 25 MB or less.'
  return null
}

/**
 * Background music: upload a song, then where it starts, how loud it is and its fades.
 * The preview plays it with the video; the finished reel mixes it under the clips' sound.
 */
function MusicCard({ edit, onChange, reel }: EditProps & { reel: Reel }) {
  const input = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const store = useStoreReel()
  const remove = useRemoveMusic()
  const music = edit.music
  const song = reel.music
  const blocked =
    reel.raw_deleted || reel.render_status === 'queued' || reel.render_status === 'rendering'
  const set = (part: Partial<typeof music>) => onChange({ ...edit, music: { ...music, ...part } })

  async function pick(file: File | undefined) {
    if (!file) return
    const problem = checkSong(file)
    if (problem) return setError(problem)
    setError(null)
    setProgress(0)
    try {
      const r = await uploadMusic(reel.id, file, (f) => setProgress(f * 100))
      store(r)
      set({ on: true, start: 0 })
    } catch (e) {
      setError(message(e))
    } finally {
      setProgress(null)
    }
  }

  return (
    <section aria-label="Background music" className="mt-4 border-t border-line pt-3">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="m-0 flex items-center gap-1.5 text-[13px] font-semibold">
          <Music2 aria-hidden className="size-4 text-primary" /> Background music
        </h3>
        {song && <Switch label="Play music" on={music.on} onChange={(on) => set({ on })} />}
      </div>
      <input
        ref={input}
        type="file"
        accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg"
        hidden
        data-testid="music-input"
        onChange={(e) => {
          void pick(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      {song ? (
        <div className="mt-2 flex items-center gap-2 rounded-md border border-line px-2.5 py-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary-soft">
            <Music2 aria-hidden className="size-4 text-primary-ink" />
          </span>
          <span className="min-w-0 flex-1">
            <span title={song.name} className="block truncate text-[12.5px] font-medium">
              {song.name}
            </span>
            <span className="text-[11.5px] text-muted">{clock(song.duration)}</span>
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={blocked || progress !== null}
            onClick={() => input.current?.click()}
          >
            Change
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Remove the music"
            disabled={blocked || remove.isPending}
            onClick={() => remove.mutate(reel.id, { onSuccess: () => set({ on: false }) })}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      ) : (
        <>
          <Help>Add a song to play under your clips. Use music you have the rights to.</Help>
          <Button
            size="sm"
            variant="outline"
            disabled={blocked || progress !== null}
            onClick={() => input.current?.click()}
          >
            <Music2 aria-hidden /> Add a song
          </Button>
        </>
      )}
      {progress !== null && <ProgressBar value={progress} label="Uploading the song…" />}
      {error && (
        <p role="alert" className="mt-2 mb-0 text-[12.5px] text-red-ink">
          {error}
        </p>
      )}
      {song && (
        <div className={cn(!music.on && 'opacity-50')}>
          <Slider
            label="Music volume"
            value={music.volume}
            min={0}
            max={100}
            step={5}
            show={`${music.volume}%`}
            onChange={(volume) => set({ volume })}
          />
          <Slider
            label="Song starts at"
            value={Math.min(music.start, Math.max(0, song.duration - 1))}
            min={0}
            max={Math.max(0, Math.floor(song.duration - 1))}
            step={0.5}
            show={clock(music.start)}
            onChange={(start) => set({ start })}
          />
          <p className="mt-0 mb-2 text-[11.5px] text-muted">
            Skip a slow intro: the reel begins at this point of the song.
          </p>
          <div className="flex flex-wrap gap-4">
            <Switch label="Fade in" on={music.fade_in} onChange={(fade_in) => set({ fade_in })} />
            <Switch
              label="Fade out"
              on={music.fade_out}
              onChange={(fade_out) => set({ fade_out })}
            />
          </div>
        </div>
      )}
    </section>
  )
}

interface VoiceProps extends EditProps {
  reel: Reel
  /** The playhead: a recording starts there. */
  time: number
  onSeek: (t: number) => void
  /** Play the preview muted while recording, and stop it after. */
  onControl: (c: Omit<PreviewControl, 'n'>) => void
}

const VOICE_EXT = /\.(webm|weba|opus|mp4|m4a|mp3|aac|wav|ogg)$/i
const round2 = (n: number) => Math.round(n * 100) / 100

/** The recorder's file type, from what this browser can make (Safari: MP4). */
function recorderType(): string | undefined {
  const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']
  return types.find((t) => MediaRecorder.isTypeSupported?.(t))
}

/**
 * Voiceover: record your voice while the reel plays (muted, so only the voice is heard)
 * from the playhead, or upload a voice file. Each recording sits on the reel from where it
 * was started; move it, change its volume or delete it here. While one speaks the clips'
 * sound and the music can drop (audio.duck), in the preview and the finished reel.
 */
function VoiceoverCard({ edit, onChange, reel, time, onSeek, onControl }: VoiceProps) {
  const input = useRef<HTMLInputElement>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [recording, setRecording] = useState<{ at: number; since: number } | null>(null)
  const [now, setNow] = useState(0)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const store = useStoreReel()
  const remove = useRemoveVoice(reel.id)
  const total = reelLength(edit)
  const byId = new Map(reel.voices.map((v) => [v.id, v]))
  const blocked =
    reel.raw_deleted || reel.render_status === 'queued' || reel.render_status === 'rendering'
  const full = reel.voices.length >= 10

  useEffect(() => {
    if (!recording) return
    const id = setInterval(() => setNow(Date.now()), 200)
    return () => clearInterval(id)
  }, [recording])
  // Leaving the tool stops a recording (and the microphone).
  useEffect(() => () => recorder.current?.stop(), [])

  async function save(file: File, at: number, base: EditList) {
    setProgress(0)
    try {
      const r = await uploadVoice(reel.id, file, (f) => setProgress(f * 100))
      store(r)
      const made = r.voices.at(-1)
      if (made) {
        onChange({
          ...base,
          voiceovers: [...base.voiceovers, { id: made.id, at: round2(at), volume: 100 }],
        })
      }
    } catch (e) {
      setError(message(e))
    } finally {
      setProgress(null)
    }
  }

  async function record() {
    setError(null)
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      return setError("This browser can't record. Upload a voice file instead.")
    }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      })
    } catch {
      return setError('Allow the microphone for this site to record a voiceover.')
    }
    const at = time >= total - 0.3 ? 0 : time
    const base = edit
    const type = recorderType()
    const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined)
    const chunks: Blob[] = []
    r.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data)
    }
    r.onstop = () => {
      if (stopTimer.current) clearTimeout(stopTimer.current)
      stream.getTracks().forEach((t) => t.stop())
      recorder.current = null
      setRecording(null)
      onControl({ play: false, t: at, muted: false })
      const mime = r.mimeType || type || 'audio/webm'
      const ext = mime.includes('mp4') ? 'm4a' : 'webm'
      if (!chunks.length) return setError('Nothing was recorded. Try again.')
      void save(
        new File(chunks, `voiceover-${reel.voices.length + 1}.${ext}`, { type: mime }),
        at,
        base,
      )
    }
    r.start(250)
    recorder.current = r
    setRecording({ at, since: Date.now() })
    setNow(Date.now())
    onControl({ play: true, t: at, muted: true })
    // The reel ends: so does the recording.
    stopTimer.current = setTimeout(
      () => r.state !== 'inactive' && r.stop(),
      (total - at) * 1000 + 300,
    )
  }

  function upload(file: File | undefined) {
    if (!file) return
    if (!VOICE_EXT.test(file.name)) return setError('Pick an MP3, M4A, WAV or WebM voice file.')
    if (file.size > 20 * 1024 * 1024) return setError('A voiceover must be 20 MB or less.')
    setError(null)
    void save(file, time >= total - 0.3 ? 0 : time, edit)
  }

  const setVo = (id: string, part: { at?: number; volume?: number }) =>
    onChange({
      ...edit,
      voiceovers: edit.voiceovers.map((vo) => (vo.id === id ? { ...vo, ...part } : vo)),
    })

  return (
    <section aria-label="Voiceover" className="mt-4 border-t border-line pt-3">
      <h3 className="m-0 mb-1 flex items-center gap-1.5 text-[13px] font-semibold">
        <Mic aria-hidden className="size-4 text-primary" /> Voiceover
      </h3>
      {recording ? (
        <div
          role="status"
          className="mt-2 flex items-center gap-2 rounded-md border border-red-ink/30 bg-red-soft/40 px-2.5 py-2"
        >
          <span aria-hidden className="size-2.5 animate-pulse rounded-full bg-red-ink" />
          <span className="flex-1 text-[12.5px] font-medium tabular-nums">
            Recording… {clock((now - recording.since) / 1000)}
          </span>
          <Button size="sm" variant="danger" onClick={() => recorder.current?.stop()}>
            <Square aria-hidden /> Stop
          </Button>
        </div>
      ) : (
        <>
          <Help>
            Talk while the reel plays. It records from the playhead ({clock(time, true)}); the
            preview is muted meanwhile, so headphones aren&apos;t needed.
          </Help>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={blocked || full || progress !== null}
              onClick={() => void record()}
            >
              <Mic aria-hidden /> Record from {clock(time >= total - 0.3 ? 0 : time, true)}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={blocked || full || progress !== null}
              onClick={() => input.current?.click()}
            >
              <Upload aria-hidden /> Upload a voice
            </Button>
          </div>
        </>
      )}
      <input
        ref={input}
        type="file"
        accept="audio/*,.webm,.m4a,.mp3,.wav"
        hidden
        data-testid="voice-input"
        onChange={(e) => {
          upload(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      {progress !== null && <ProgressBar value={progress} label="Saving the voiceover…" />}
      {error && (
        <p role="alert" className="mt-2 mb-0 text-[12.5px] text-red-ink">
          {error}
        </p>
      )}
      {edit.voiceovers.length > 0 && (
        <ul aria-label="Voiceovers" className="m-0 mt-3 list-none space-y-2 p-0">
          {edit.voiceovers.map((vo, i) => {
            const v = byId.get(vo.id)
            if (!v) return null
            return (
              <li key={vo.id} className="rounded-md border border-line px-2.5 py-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSeek(vo.at)}
                    className="min-w-0 flex-1 text-left text-[12.5px] font-medium hover:text-primary-ink"
                  >
                    Voice {i + 1}
                    <span className="block text-[11.5px] font-normal text-muted tabular-nums">
                      {clock(vo.at, true)} – {clock(Math.min(total, vo.at + v.duration), true)}
                    </span>
                  </button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setVo(vo.id, { at: round2(time) })}
                  >
                    Move here
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Delete voice ${i + 1}`}
                    disabled={blocked || remove.isPending}
                    onClick={() =>
                      remove.mutate(vo.id, {
                        onSuccess: () =>
                          onChange({
                            ...edit,
                            voiceovers: edit.voiceovers.filter((x) => x.id !== vo.id),
                          }),
                      })
                    }
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
                <Slider
                  label={`Voice ${i + 1} volume`}
                  value={vo.volume}
                  min={0}
                  max={200}
                  step={5}
                  show={`${vo.volume}%`}
                  onChange={(volume) => setVo(vo.id, { volume })}
                />
              </li>
            )
          })}
        </ul>
      )}
      {edit.voiceovers.length > 0 && (
        <div className="mt-2">
          <Switch
            label="Lower other sound while speaking"
            on={edit.audio.duck}
            onChange={(duck) => onChange({ ...edit, audio: { ...edit.audio, duck } })}
          />
        </div>
      )}
    </section>
  )
}

export function SoundTool({ edit, onChange, reel, time, onSeek, onControl }: VoiceProps) {
  const silent = reel.clips.every((c: Clip) => !c.has_audio)
  const audio = edit.audio
  return (
    <div className={cardClass}>
      {silent && <Help>These clips have no sound of their own.</Help>}
      <Slider
        label="Original sound"
        value={audio.volume}
        min={0}
        max={200}
        step={5}
        show={`${audio.volume}%`}
        onChange={(n) => onChange({ ...edit, audio: { ...audio, volume: n } })}
      />
      <div className="mt-2">
        <Switch
          label="Clean up voice"
          on={audio.clean_voice}
          onChange={(on) => onChange({ ...edit, audio: { ...audio, clean_voice: on } })}
        />
        <p className="mt-0.5 mb-0 pl-11 text-[11.5px] text-muted">
          Lowers hiss and evens the volume in the finished reel.
        </p>
      </div>
      <VoiceoverCard
        edit={edit}
        onChange={onChange}
        reel={reel}
        time={time}
        onSeek={onSeek}
        onControl={onControl}
      />
      <MusicCard edit={edit} onChange={onChange} reel={reel} />
    </div>
  )
}

/** The caption the AI wrote from the video. */
export function PostTool({
  reel,
  caption,
  onCaption,
  useDocuments,
  onUseDocuments,
  rewriting,
  onRewrite,
}: {
  reel: Reel
  caption: Caption
  onCaption: (c: Caption) => void
  useDocuments: boolean
  onUseDocuments: (on: boolean) => void
  /** The AI is writing the post text again. */
  rewriting: boolean
  onRewrite: () => void
}) {
  return (
    <div className={cardClass}>
      {reel.content_id ? (
        <div>
          <Help>The reel is a post now. Change its text there, with the rest of the post.</Help>
          <Link
            to={`/content?open=${reel.content_id}`}
            className="text-[13px] font-semibold text-primary-ink"
          >
            Open the post
          </Link>
        </div>
      ) : (
        <>
          <DocumentsSwitch
            on={useDocuments}
            what="reel"
            onText="Your brand's voice and hashtags, about what the video shows."
            offText="Off: a general post about the video, with no brand voice or brand hashtags."
            checked={useDocuments}
            onChange={(e) => onUseDocuments(e.target.checked)}
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="light"
              loading={rewriting}
              disabled={!rewriting && reel.ai_status === 'running'}
              onClick={onRewrite}
            >
              <Sparkles aria-hidden /> Write it again
            </Button>
            <span className="text-[11.5px] text-muted">Replaces the text below.</span>
          </div>
          <Field label="First line">
            <Input
              value={caption.hook}
              onChange={(e) => onCaption({ ...caption, hook: e.target.value })}
            />
          </Field>
          <Field label="Caption">
            <Textarea
              rows={4}
              value={caption.body}
              onChange={(e) => onCaption({ ...caption, body: e.target.value })}
            />
          </Field>
          <div className="grid grid-cols-1 gap-x-3 sm:grid-cols-2">
            <Field label="Call to action" className="my-1">
              <Input
                value={caption.cta}
                onChange={(e) => onCaption({ ...caption, cta: e.target.value })}
              />
            </Field>
            <Field
              label="Hashtags"
              hint={
                useDocuments ? "About the video, plus your brand's own." : 'About the video only.'
              }
              className="my-1"
            >
              <HashtagInput
                value={caption.hashtags}
                onChange={(hashtags) => onCaption({ ...caption, hashtags })}
              />
            </Field>
          </div>
        </>
      )}
    </div>
  )
}
