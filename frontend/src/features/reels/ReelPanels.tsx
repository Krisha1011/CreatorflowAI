import { Crop, Gauge, Palette, PenLine, Sparkles, Type, Volume2, Wand2 } from 'lucide-react'
import { useId, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router'
import {
  Button,
  Card,
  CardTitle,
  DocumentsSwitch,
  Field,
  Input,
  Select,
  Tag,
  Textarea,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { setSpeed } from './editList'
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
} from './types'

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
export function HookCard({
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
    <Card className={cardClass}>
      <CardTitle
        title="Hook"
        icon={<Type />}
        tone="rose"
        className="mb-3"
        action={
          <Switch
            label="Show a hook at the start"
            on={hook.on}
            onChange={(on) => setHook({ on })}
            showLabel={false}
          />
        }
      />
      {!hook.on ? (
        <Help>Turn it on to show big text over the first seconds, so people stop scrolling.</Help>
      ) : (
        <>
          {hooks.length > 0 && (
            <div role="group" aria-label="AI hooks" className="mb-2 flex flex-wrap gap-1.5">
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

          <Row label="Font">
            {HOOK_FONT_NAMES.map((f) => (
              <Chip
                key={f}
                on={hook.font === f}
                onClick={() => setHook({ font: f }, true)}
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
                aria-pressed={hook.style === s}
                aria-label={HOOK_STYLE_LABEL[s]}
                onClick={() => setHook({ style: s }, true)}
                className={cn(
                  'grid h-8 min-w-[54px] place-items-center rounded-[9px] border-2 bg-gradient-to-br from-[#3b3a4f] via-[#6b5a7a] to-[#c98f6b] px-1.5 transition-all hover:-translate-y-px hover:-rotate-2 active:scale-95',
                  hook.style === s ? 'border-primary shadow-sm' : 'border-transparent',
                )}
                title={HOOK_STYLE_LABEL[s]}
              >
                <span
                  aria-hidden
                  style={{
                    ...hookTextStyle({ ...hook, style: s, size: 's' }, 0.2),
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
                aria-pressed={hook.color === c.hex}
                onClick={() => setHook({ color: c.hex })}
                className={cn(
                  'size-6 rounded-full border border-ink/15 transition-transform hover:scale-110 active:scale-95',
                  hook.color === c.hex && 'ring-2 ring-primary ring-offset-2 ring-offset-paper',
                )}
                style={{ background: c.hex }}
              />
            ))}
            <span className="mx-1 h-6 w-px bg-line" aria-hidden />
            {(['s', 'm', 'l'] as const).map((s) => (
              <Chip
                key={s}
                on={hook.size === s}
                label={{ s: 'Small', m: 'Medium', l: 'Large' }[s]}
                onClick={() => setHook({ size: s })}
                className="px-2 py-0.5"
              >
                {s.toUpperCase()}
              </Chip>
            ))}
          </Row>

          <Row label="Comes in">
            {HOOK_ANIM_NAMES.map((a) => (
              <Chip key={a} on={hook.anim === a} onClick={() => setHook({ anim: a }, true)}>
                {HOOK_ANIM_LABEL[a]}
              </Chip>
            ))}
          </Row>
        </>
      )}
    </Card>
  )
}

/** Auto-enhance, the filters and the light & colour sliders. */
export function LookCard({ edit, onChange, reel }: EditProps & { reel: Reel }) {
  const set = (patch: Partial<EditList>) => onChange({ ...edit, ...patch })
  const adjust = (k: keyof Adjust) => (n: number) => set({ adjust: { ...edit.adjust, [k]: n } })
  const pic = reel.clips.find((c) => c.thumb_urls.length)?.thumb_urls[0]
  return (
    <Card className={cardClass}>
      <CardTitle
        title="Colour & filters"
        icon={<Palette />}
        tone="amber"
        className="mb-3"
        action={<Tag tone="gray">{LOOK_LABEL[edit.look.name]}</Tag>}
      />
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
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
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
    </Card>
  )
}

/** The 9:16 frame and the speed of the pieces. */
export function FrameCard({
  edit,
  onChange,
  selected,
}: EditProps & {
  /** The piece picked on the timeline. */
  selected: string | null
}) {
  const set = (patch: Partial<EditList>) => onChange({ ...edit, ...patch })
  const piece = edit.segments.find((s) => s.id === selected)
  return (
    <Card className={cardClass}>
      <CardTitle
        title="Frame & speed"
        icon={<Crop />}
        tone="teal"
        className="mb-3"
        action={<Tag tone="gray">9:16</Tag>}
      />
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
    </Card>
  )
}

/** The clips' own sound. */
export function SoundCard({ edit, onChange, reel }: EditProps & { reel: Reel }) {
  const silent = reel.clips.every((c: Clip) => !c.has_audio)
  const audio = edit.audio
  return (
    <Card className={cardClass}>
      <CardTitle
        title="Sound"
        icon={<Volume2 />}
        tone="sage"
        className="mb-2"
        action={silent ? <Tag tone="gray">No sound</Tag> : undefined}
      />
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
    </Card>
  )
}

/** The caption the AI wrote from the video. */
export function PostTextCard({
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
    <Card className={cardClass}>
      <CardTitle
        title="Post text"
        icon={<PenLine />}
        tone="primary"
        className="mb-3"
        subtitle="Written from what the video shows and says"
      />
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
    </Card>
  )
}
