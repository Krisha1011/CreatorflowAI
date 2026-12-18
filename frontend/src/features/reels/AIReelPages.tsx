import {
  ArrowDown,
  ArrowUp,
  Clapperboard,
  Film,
  ImagePlus,
  Pencil,
  Plus,
  RefreshCw,
  Shuffle,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import {
  Button,
  Card,
  CardTitle,
  DocumentsSwitch,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Note,
  PageHeader,
  ProgressBar,
  Select,
  SkeletonCard,
  Tag,
  Textarea,
  toast,
} from '@/components/ui'
import { Arrow } from '@/components/ui/Arrow'
import { CreateTabs } from '@/features/studio/CreateTabs'
import { ApiError } from '@/lib/api'
import { formatRelative } from '@/lib/format'
import { useActiveBrand } from '@/lib/queries'
import {
  useAIReelSettings,
  useAIReels,
  useBuildAIReel,
  useCreateAIReel,
  useDeleteReel,
  useEditScript,
  useReel,
  useRewriteScript,
  useSwapPicture,
} from './api'
import { clock } from './editList'
import type {
  AILanguage,
  AIReelSettings,
  AIScene,
  AIStyle,
  AIVoice,
  Reel,
  SceneIn,
  SceneSource,
} from './types'

const OFF_TEXT =
  'AI reels are turned off, so nothing is spent. When you are ready, the owner turns them on with AI_REEL_ENABLED=true in the server settings.'

function oops(e: unknown, fallback: string) {
  toast.error(e instanceof ApiError ? e.message : fallback)
}

const SOURCE_LABEL: Record<SceneSource['kind'], string> = {
  photo: 'Your product photo',
  product: 'Your product photo',
  page: 'From your link',
  stock: 'Stock video',
  ai: 'AI picture',
  card: 'Plain card',
}

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const PHOTO_MAX_BYTES = 10 * 1024 * 1024

interface Picked {
  key: number
  file: File
  url: string
}

let pickedCount = 0

/** Photos of the product, picked from the device (shown small, removable). */
function PhotoPicker({
  photos,
  onChange,
  max,
  disabled,
  id,
  'aria-describedby': describedBy,
}: {
  photos: Picked[]
  onChange: (next: Picked[]) => void
  max: number
  disabled: boolean
  id?: string
  'aria-describedby'?: string
}) {
  const input = useRef<HTMLInputElement>(null)

  function add(files: FileList | null) {
    const next = [...photos]
    for (const file of Array.from(files ?? [])) {
      if (!PHOTO_TYPES.includes(file.type)) {
        toast.error(`${file.name}: pick a JPEG, PNG or WebP photo.`)
      } else if (file.size > PHOTO_MAX_BYTES) {
        toast.error(`${file.name}: photos must be 10 MB or smaller.`)
      } else if (next.length >= max) {
        toast.error(`Add up to ${max} photos.`)
        break
      } else {
        pickedCount += 1
        next.push({ key: pickedCount, file, url: URL.createObjectURL(file) })
      }
    }
    onChange(next)
    if (input.current) input.current.value = ''
  }

  function remove(i: number) {
    URL.revokeObjectURL(photos[i].url)
    onChange(photos.filter((_, k) => k !== i))
  }

  return (
    <div>
      <input
        ref={input}
        type="file"
        accept={PHOTO_TYPES.join(',')}
        multiple
        hidden
        id={id}
        aria-describedby={describedBy}
        onChange={(e) => add(e.target.files)}
        disabled={disabled}
      />
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
        {photos.map((p, i) => (
          <li key={p.key} className="relative">
            <img
              src={p.url}
              alt={p.file.name}
              className="h-20 w-20 rounded-lg border border-line object-cover"
            />
            <button
              type="button"
              onClick={() => remove(i)}
              aria-label={`Remove ${p.file.name}`}
              className="absolute -right-1.5 -top-1.5 grid h-6 w-6 place-items-center rounded-full border border-line bg-bg text-ink shadow-sm hover:text-red-ink"
            >
              <X size={13} />
            </button>
          </li>
        ))}
        {photos.length < max && (
          <li>
            <button
              type="button"
              onClick={() => input.current?.click()}
              disabled={disabled}
              className="grid h-20 w-20 place-items-center rounded-lg border border-dashed border-line text-[11.5px] font-semibold text-muted hover:border-primary hover:text-primary-ink disabled:opacity-50"
            >
              <span className="grid place-items-center gap-1">
                <ImagePlus size={18} />
                Add photo
              </span>
            </button>
          </li>
        )}
      </ul>
    </div>
  )
}

// ---------------- the start page: describe it ----------------
function AIReelForm({ brandId, settings }: { brandId: string; settings: AIReelSettings }) {
  const navigate = useNavigate()
  const create = useCreateAIReel()
  const [prompt, setPrompt] = useState('')
  const [photos, setPhotos] = useState<Picked[]>([])
  const kept = useRef(photos)
  useEffect(() => {
    kept.current = photos
  }, [photos])
  // The picked photos' preview links are freed when the form goes away.
  useEffect(() => () => kept.current.forEach((p) => URL.revokeObjectURL(p.url)), [])
  const [seconds, setSeconds] = useState(30)
  const [voice, setVoice] = useState<AIVoice>('female_clear')
  const [language, setLanguage] = useState<AILanguage>('en')
  const [style, setStyle] = useState<AIStyle>('bold')
  const [docs, setDocs] = useState(true)
  const off = !settings.enabled
  const full = settings.used_this_month >= settings.monthly_limit

  function submit(e: FormEvent) {
    e.preventDefault()
    if (prompt.trim().length < 3) {
      toast.error('Describe the reel in a few words first.')
      return
    }
    create.mutate(
      {
        body: {
          brand_id: brandId,
          prompt: prompt.trim(),
          seconds,
          voice,
          language,
          style,
          use_documents: docs,
        },
        photos: photos.map((p) => p.file),
      },
      {
        onSuccess: (r) => void navigate(`/studio/ai-reel/${r.id}`),
        onError: (err) => oops(err, 'Could not start the reel.'),
      },
    )
  }

  return (
    <form onSubmit={submit} aria-label="Make a reel with AI">
      {off && <Note className="mb-3">{OFF_TEXT}</Note>}
      <Field
        label="What should the reel be about?"
        hint="For example: launch of our new mango pickle, festive and homely, show the jar and how it's made."
      >
        <Textarea
          rows={4}
          value={prompt}
          maxLength={1500}
          onChange={(e) => setPrompt(e.target.value)}
          disabled={off}
        />
      </Field>
      <Field
        label="Product photos (optional)"
        hint={`Up to ${settings.max_photos} clear photos of your product. The AI looks at them to write the script, and the reel shows them.`}
      >
        <PhotoPicker
          photos={photos}
          onChange={setPhotos}
          max={settings.max_photos}
          disabled={off}
        />
      </Field>
      <div className="grid grid-cols-2 gap-x-3">
        <Field label="Length">
          <Select
            value={seconds}
            onChange={(e) => setSeconds(Number(e.target.value))}
            disabled={off}
          >
            {settings.lengths.map((n) => (
              <option key={n} value={n}>
                {n} seconds
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Voice">
          <Select
            value={voice}
            onChange={(e) => setVoice(e.target.value as AIVoice)}
            disabled={off}
          >
            {settings.voices.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Language">
          <Select
            value={language}
            onChange={(e) => setLanguage(e.target.value as AILanguage)}
            disabled={off}
          >
            {settings.languages.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Style">
          <Select
            value={style}
            onChange={(e) => setStyle(e.target.value as AIStyle)}
            disabled={off}
          >
            {settings.styles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <DocumentsSwitch
        on={docs}
        what="reel"
        checked={docs}
        onChange={(e) => setDocs(e.target.checked)}
        disabled={off}
      />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button type="submit" loading={create.isPending} disabled={off || full}>
          <Wand2 aria-hidden /> Write the script
        </Button>
        <span className="text-[12px] text-muted">
          {settings.used_this_month} of {settings.monthly_limit} AI reels this month
          {full ? ': the limit is reached' : ''}
        </span>
      </div>
    </form>
  )
}

function stateOf(r: Reel): { label: string; tone: 'gray' | 'amber' | 'sage' | 'red' } {
  const plan = r.plan
  if (plan?.script_status === 'writing') return { label: 'Writing script', tone: 'amber' }
  if (plan?.script_status === 'failed') return { label: 'Problem', tone: 'red' }
  if (r.status === 'building') return { label: 'Being made', tone: 'amber' }
  if (plan?.build_status === 'failed' || r.render_status === 'failed')
    return { label: 'Problem', tone: 'red' }
  if (r.render_status === 'queued' || r.render_status === 'rendering')
    return { label: 'Being made', tone: 'amber' }
  if (r.render_status === 'done') return { label: 'Made', tone: 'sage' }
  return { label: 'Script ready', tone: 'gray' }
}

function AIReelList({ brandId }: { brandId: string }) {
  const { data, isPending, error, refetch } = useAIReels(brandId)
  const del = useDeleteReel()
  if (isPending) return <SkeletonCard lines={3} />
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />
  if (!data.length) {
    return (
      <p className="m-0 text-[13px] text-muted">
        AI reels you start show up here, so you can finish them later.
      </p>
    )
  }
  return (
    <ul className="m-0 list-none p-0">
      {data.map((r) => {
        const s = stateOf(r)
        return (
          <li
            key={r.id}
            className="flex items-center gap-3 border-b border-line py-2.5 last:border-0"
          >
            <span className="grid h-14 w-10 shrink-0 place-items-center overflow-hidden rounded-md bg-subtle">
              {r.cover_url ? (
                <img src={r.cover_url} alt="" className="size-full object-cover" />
              ) : (
                <Film aria-hidden className="size-4 text-muted" />
              )}
            </span>
            <Link to={`/studio/ai-reel/${r.id}`} className="min-w-0 flex-1 no-underline">
              <b className="block truncate text-[13.5px] font-medium text-ink">
                {r.title || r.plan?.prompt || 'AI reel'}
              </b>
              <span className="text-[12px] text-muted">
                {r.plan ? `${r.plan.seconds} s` : ''}
                {r.duration ? ` · ${clock(r.duration)}` : ''} · {formatRelative(r.updated_at)}
              </span>
            </Link>
            <Tag tone={s.tone}>{s.label}</Tag>
            {!r.content_id && (
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Delete ${r.title || 'AI reel'}`}
                onClick={() =>
                  del.mutate(r.id, { onError: (e) => oops(e, 'Could not delete it.') })
                }
              >
                <Trash2 aria-hidden />
              </Button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

const STEPS = [
  'Describe the reel and add photos of your product.',
  'Check the script: change any line before anything is made.',
  'The AI finds a picture for every scene and records the voice.',
  'Subtitles are added and a 1080p 9:16 video is made, ready to post.',
  'Swap a scene’s picture, or open it in the Reel editor if you want.',
]

export function AIReelStartPage() {
  const { brand, isPending, error, refetch } = useActiveBrand()
  const settings = useAIReelSettings()
  return (
    <>
      <PageHeader title="AI create" icon={<Sparkles />} />
      <CreateTabs />
      {isPending || settings.isPending ? (
        <SkeletonCard lines={4} />
      ) : error || settings.error ? (
        <ErrorState
          error={error ?? settings.error}
          onRetry={() => {
            void refetch()
            void settings.refetch()
          }}
        />
      ) : !brand ? (
        <EmptyState
          title="Set up a brand first"
          description="The AI needs your brand voice to write the script."
          action={
            <Link to="/brands" className="text-[13px] font-semibold text-primary-ink">
              Set up your brand <Arrow />
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 items-start gap-3 min-[950px]:grid-cols-[1.25fr_1fr]">
          <Card className="min-w-0">
            <CardTitle
              title="Make a reel with AI"
              subtitle="No filming needed: the AI writes the script, finds the pictures and records the voice."
              icon={<Wand2 />}
            />
            <AIReelForm brandId={brand.id} settings={settings.data} />
          </Card>
          <div className="grid min-w-0 gap-3">
            <Card className="min-w-0">
              <CardTitle title="Your AI reels" icon={<Clapperboard />} tone="rose" />
              <AIReelList brandId={brand.id} />
            </Card>
            <Card>
              <CardTitle title="How it works" icon={<Sparkles />} tone="amber" />
              <ol className="m-0 grid list-decimal gap-1.5 pl-5 text-[12.5px] text-ink-soft">
                {STEPS.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ol>
            </Card>
          </div>
        </div>
      )}
    </>
  )
}

// ---------------- one AI reel: script, making it, the result ----------------
type Draft = SceneIn & { key: string; source?: SceneSource | null }

function toDraft(sc: AIScene): Draft {
  return { ...sc, key: sc.id }
}

let nextKey = 0

function ScriptEditor({
  reel,
  enabled,
  onMade,
}: {
  reel: Reel
  enabled: boolean
  onMade?: () => void
}) {
  const plan = reel.plan!
  const [hook, setHook] = useState(plan.hook)
  const [voice, setVoice] = useState<AIVoice>(plan.voice)
  const [style, setStyle] = useState<AIStyle>(plan.style)
  const [scenes, setScenes] = useState<Draft[]>(() => plan.scenes.map(toDraft))
  const settings = useAIReelSettings()
  const edit = useEditScript(reel.id)
  const rewrite = useRewriteScript()
  const build = useBuildAIReel()
  const hindi = plan.language === 'hi'

  function change(i: number, patch: Partial<Draft>) {
    setScenes((all) => all.map((s, k) => (k === i ? { ...s, ...patch } : s)))
  }
  function move(i: number, by: number) {
    setScenes((all) => {
      const next = [...all]
      const [it] = next.splice(i, 1)
      next.splice(i + by, 0, it)
      return next
    })
  }
  function body() {
    return {
      hook,
      voice,
      style,
      scenes: scenes.map(({ key: _k, source: _s, ...sc }) => sc),
    }
  }
  const empty = scenes.some((s) => !s.say.trim())

  function make() {
    if (empty) {
      toast.error('Every scene needs words for the voice.')
      return
    }
    edit.mutate(body(), {
      onSuccess: () =>
        build.mutate(reel.id, {
          onSuccess: () => onMade?.(),
          onError: (e) => oops(e, 'Could not start making the reel.'),
        }),
      onError: (e) => oops(e, 'Could not save the script.'),
    })
  }

  return (
    <Card>
      <CardTitle
        title="Check the script"
        subtitle="Change any line. Nothing is made until you press Make reel."
        icon={<Pencil />}
      />
      {plan.page_error && <Note className="mb-2">{plan.page_error}</Note>}
      {plan.page_title && (
        <p className="mt-0 text-[12.5px] text-muted">Read from your link: {plan.page_title}</p>
      )}
      {plan.photos.length > 0 && (
        <div className="mb-3">
          <p className="mb-1.5 mt-0 text-[12.5px] text-muted">
            Your product photos (shown in the scenes about the product)
          </p>
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {plan.photos.map((p) => (
              <li key={p.id}>
                <img
                  src={p.url}
                  alt={p.name || 'Product photo'}
                  className="h-14 w-14 rounded-md border border-line object-cover"
                />
              </li>
            ))}
          </ul>
        </div>
      )}
      <Field label="Hook (on screen in the first seconds)">
        <Input value={hook} maxLength={50} onChange={(e) => setHook(e.target.value)} />
      </Field>
      <div className="grid grid-cols-2 gap-x-3">
        <Field label="Voice">
          <Select value={voice} onChange={(e) => setVoice(e.target.value as AIVoice)}>
            {(settings.data?.voices ?? []).map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Style">
          <Select value={style} onChange={(e) => setStyle(e.target.value as AIStyle)}>
            {(settings.data?.styles ?? []).map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <ol className="m-0 mt-2 grid list-none gap-2.5 p-0" aria-label="Scenes">
        {scenes.map((sc, i) => (
          <li key={sc.key} className="rounded-xl border border-line bg-paper p-3">
            <div className="mb-1 flex items-center gap-2">
              <b className="text-[13px]">Scene {i + 1}</b>
              <span className="flex-1" />
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={`Move scene ${i + 1} up`}
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                <ArrowUp aria-hidden />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={`Move scene ${i + 1} down`}
                disabled={i === scenes.length - 1}
                onClick={() => move(i, 1)}
              >
                <ArrowDown aria-hidden />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={`Remove scene ${i + 1}`}
                disabled={scenes.length <= 2}
                onClick={() => setScenes((all) => all.filter((_, k) => k !== i))}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
            <Field label="The voice says" className="my-1.5">
              <Textarea
                rows={2}
                maxLength={400}
                value={sc.say}
                onChange={(e) => change(i, { say: e.target.value })}
              />
            </Field>
            {hindi && (
              <Field label="Subtitles (Roman letters)" className="my-1.5">
                <Input
                  maxLength={400}
                  value={sc.say_roman ?? ''}
                  onChange={(e) => change(i, { say_roman: e.target.value })}
                />
              </Field>
            )}
            <div className="grid grid-cols-1 gap-x-3 min-[640px]:grid-cols-2">
              {i > 0 && (
                <Field label="Words on screen" className="my-1.5">
                  <Input
                    maxLength={40}
                    value={sc.on_screen ?? ''}
                    onChange={(e) => change(i, { on_screen: e.target.value })}
                  />
                </Field>
              )}
              <Field label="Stock video search" className="my-1.5">
                <Input
                  maxLength={60}
                  value={sc.search ?? ''}
                  onChange={(e) => change(i, { search: e.target.value })}
                />
              </Field>
            </div>
            <Field label="What it shows" className="my-1.5">
              <Input
                maxLength={400}
                value={sc.visual ?? ''}
                onChange={(e) => change(i, { visual: e.target.value })}
              />
            </Field>
            <label className="mt-1 flex items-center gap-2 text-[12.5px] text-ink-soft">
              <input
                type="checkbox"
                checked={!!sc.product}
                onChange={(e) => change(i, { product: e.target.checked })}
              />
              Show our product photo here
            </label>
          </li>
        ))}
      </ol>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="mt-2"
        disabled={scenes.length >= 10}
        onClick={() =>
          setScenes((all) => [
            ...all.slice(0, -1),
            { key: `new-${++nextKey}`, say: '', on_screen: '', visual: '', search: '' },
            ...all.slice(-1),
          ])
        }
      >
        <Plus aria-hidden /> Add a scene
      </Button>
      {!enabled && <Note className="mt-3">{OFF_TEXT}</Note>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          type="button"
          onClick={make}
          loading={edit.isPending || build.isPending}
          disabled={!enabled}
        >
          <Wand2 aria-hidden /> {reel.plan?.build_status === 'done' ? 'Make it again' : 'Make reel'}
        </Button>
        <Button
          type="button"
          variant="outline"
          loading={edit.isPending}
          disabled={empty}
          onClick={() =>
            edit.mutate(body(), {
              onSuccess: () => toast.success('Script saved'),
              onError: (e) => oops(e, 'Could not save the script.'),
            })
          }
        >
          Save script
        </Button>
        <Button
          type="button"
          variant="ghost"
          loading={rewrite.isPending}
          disabled={!enabled}
          onClick={() =>
            rewrite.mutate(reel.id, { onError: (e) => oops(e, 'Could not write a new script.') })
          }
        >
          <RefreshCw aria-hidden /> Write a new script
        </Button>
      </div>
      {reel.plan?.build_status === 'done' && (
        <p className="mb-0 mt-2 text-[12px] text-muted">
          Making it again replaces changes made in the Reel editor.
        </p>
      )}
    </Card>
  )
}

function Waiting({ title, text, progress }: { title: string; text: string; progress?: number }) {
  return (
    <Card role="status" className="grid place-items-center py-12 text-center">
      <span
        aria-hidden
        className="mb-3 size-7 animate-spin rounded-full border-[3px] border-primary border-t-transparent"
      />
      <b className="text-[15px]">{title}</b>
      <p className="mt-1 mb-0 text-[13px] text-muted">{text}</p>
      {progress !== undefined && (
        <ProgressBar value={progress} className="mt-4 w-full max-w-sm" label={text} />
      )}
    </Card>
  )
}

function Result({ reel, enabled, onEdit }: { reel: Reel; enabled: boolean; onEdit: () => void }) {
  const plan = reel.plan!
  const swap = useSwapPicture(reel.id)
  const rendering = reel.render_status === 'queued' || reel.render_status === 'rendering'
  return (
    <div className="grid grid-cols-1 items-start gap-3 min-[950px]:grid-cols-[minmax(0,360px)_1fr]">
      <Card className="min-w-0">
        {reel.output_url ? (
          <video
            src={reel.output_url}
            poster={reel.cover_url ?? undefined}
            controls
            playsInline
            className="aspect-[9/16] w-full rounded-xl bg-black"
          />
        ) : rendering ? (
          <div className="grid aspect-[9/16] place-items-center rounded-xl bg-subtle p-6 text-center">
            <div className="w-full">
              <b className="text-[14px]">Making the video…</b>
              <ProgressBar value={reel.render_progress} className="mt-3" label="Making the video" />
            </div>
          </div>
        ) : (
          <div className="grid aspect-[9/16] place-items-center rounded-xl bg-subtle p-6 text-center text-[13px] text-muted">
            {reel.render_error ?? 'The video isn’t made yet.'}
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {reel.content_id && (
            <Link
              to={`/content?open=${reel.content_id}`}
              className="text-[13px] font-semibold text-primary-ink"
            >
              Review, schedule or post <Arrow />
            </Link>
          )}
        </div>
      </Card>
      <Card className="min-w-0">
        <CardTitle
          title={plan.title || 'Your AI reel'}
          subtitle={`${reel.duration ? clock(reel.duration) : `${plan.seconds} s`} · AI spend so far about $${plan.cost_usd.toFixed(2)}`}
          icon={<Film />}
        />
        {plan.build_error && <Note className="mb-2">{plan.build_error}</Note>}
        <ol className="m-0 grid list-none gap-2 p-0" aria-label="Scenes">
          {plan.scenes.map((sc, i) => (
            <li
              key={sc.id}
              className="flex items-start gap-3 border-b border-line pb-2 last:border-0"
            >
              <b className="w-5 shrink-0 text-[13px] text-muted">{i + 1}</b>
              <div className="min-w-0 flex-1">
                <p className="m-0 text-[13px] text-ink">{sc.say}</p>
                {sc.source && (
                  <span className="text-[11.5px] text-muted">
                    {SOURCE_LABEL[sc.source.kind]}
                    {sc.source.kind === 'stock' && sc.source.page ? (
                      <>
                        {' · '}
                        <a href={sc.source.page} target="_blank" rel="noreferrer">
                          {sc.source.name}
                        </a>
                      </>
                    ) : null}
                  </span>
                )}
              </div>
              <Button
                size="sm"
                variant="outline"
                aria-label={`Swap the picture of scene ${i + 1}`}
                disabled={!enabled || rendering}
                loading={swap.isPending && swap.variables === sc.id}
                onClick={() =>
                  swap.mutate(sc.id, { onError: (e) => oops(e, 'Could not swap the picture.') })
                }
              >
                <Shuffle aria-hidden /> Swap
              </Button>
            </li>
          ))}
        </ol>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" onClick={onEdit} disabled={rendering}>
            <Pencil aria-hidden /> Change the script
          </Button>
          <Link
            to={`/studio/reel/${reel.id}`}
            className="inline-flex h-10 items-center gap-1 rounded-[12px] px-3 text-[13.5px] font-semibold text-primary-ink no-underline hover:bg-ink/[0.06]"
          >
            Open in the Reel editor <Arrow />
          </Link>
        </div>
        {!enabled && <Note className="mt-3">{OFF_TEXT}</Note>}
      </Card>
    </div>
  )
}

export function AIReelPage() {
  const { id } = useParams()
  const { data: reel, isPending, error, refetch } = useReel(id)
  const settings = useAIReelSettings()
  const rewrite = useRewriteScript()
  const [editing, setEditing] = useState(false)
  const enabled = settings.data?.enabled ?? false
  let content
  if (isPending) content = <SkeletonCard lines={6} />
  else if (error) content = <ErrorState error={error} onRetry={() => void refetch()} />
  else if (reel.kind !== 'ai' || !reel.plan)
    return <Navigate to={`/studio/reel/${reel.id}`} replace />
  else if (reel.plan.script_status === 'writing')
    content = (
      <Waiting
        title="Writing your script…"
        text={
          reel.plan.photos.length
            ? 'Looking at your product photos and writing the scenes in your brand voice.'
            : reel.plan.link
              ? 'Reading your link and writing the scenes in your brand voice.'
              : 'Writing the scenes in your brand voice.'
        }
      />
    )
  else if (reel.plan.script_status === 'failed')
    content = (
      <EmptyState
        title="The script couldn't be written"
        description={reel.plan.script_error ?? 'Something went wrong.'}
        action={
          <Button
            loading={rewrite.isPending}
            disabled={!enabled}
            onClick={() =>
              rewrite.mutate(reel.id, { onError: (e) => oops(e, 'Could not try again.') })
            }
          >
            Try again
          </Button>
        }
      />
    )
  else if (reel.status === 'building')
    content = (
      <Waiting
        title="Making your reel…"
        text={reel.plan.build_step || 'Starting'}
        progress={reel.plan.build_progress}
      />
    )
  else if (reel.status === 'ready' && !editing)
    content = <Result reel={reel} enabled={enabled} onEdit={() => setEditing(true)} />
  else
    content = (
      <>
        {reel.plan.build_error && <Note className="mb-3">{reel.plan.build_error}</Note>}
        <ScriptEditor
          key={reel.updated_at}
          reel={reel}
          enabled={enabled}
          onMade={() => setEditing(false)}
        />
        {editing && (
          <Button variant="ghost" className="mt-2" onClick={() => setEditing(false)}>
            Back to the reel
          </Button>
        )}
      </>
    )
  return (
    <>
      <PageHeader title="AI create" icon={<Sparkles />} />
      <CreateTabs />
      {content}
    </>
  )
}
