import { Film, Upload, X } from 'lucide-react'
import { useRef, useState, type DragEvent } from 'react'
import { Button, DocumentsSwitch, ProgressBar } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { uploadClip, useCreateReel, useStartEditing } from './api'
import type { Reel } from './types'

export const MAX_TOTAL_BYTES = 500 * 1024 * 1024
export const MAX_CLIPS = 10
const VIDEO_EXT = /\.(mp4|mov|m4v)$/i

export function mb(bytes: number): string {
  return bytes >= 1024 * 1024 * 100
    ? `${Math.round(bytes / (1024 * 1024))} MB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Why these files can't be uploaded, in plain words (null = fine). */
export function checkFiles(files: File[]): string | null {
  const bad = files.find((f) => !VIDEO_EXT.test(f.name))
  if (bad) return `“${bad.name}” isn't a video we can use. Pick MP4 or MOV videos.`
  if (files.length > MAX_CLIPS) return `A reel can use up to ${MAX_CLIPS} clips.`
  const total = files.reduce((n, f) => n + f.size, 0)
  if (total > MAX_TOTAL_BYTES) {
    return `These clips are ${mb(total)} together. The limit is 500 MB: leave one out or trim it on your phone.`
  }
  return null
}

export function message(e: unknown): string {
  if (e instanceof ApiError) {
    return e.status === 0
      ? 'The upload stopped. Check your internet connection and try again.'
      : e.message
  }
  return 'The upload stopped. Try again.'
}

/**
 * Step 1 of a reel: pick phone videos, upload them (with a progress bar), then the server
 * makes small preview copies and the AI starts looking while the person edits.
 */
export function ReelUpload({
  brandId,
  onStarted,
}: {
  brandId: string
  onStarted: (reel: Reel) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [files, setFiles] = useState<File[]>([])
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [current, setCurrent] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const [useDocuments, setUseDocuments] = useState(true)
  const create = useCreateReel()
  const start = useStartEditing()
  const total = files.reduce((n, f) => n + f.size, 0)
  const busy = progress !== null

  function add(list: FileList | File[] | null) {
    if (!list) return
    const next = [...files, ...Array.from(list)]
    setFiles(next)
    setError(checkFiles(next))
  }

  function drop(e: DragEvent) {
    e.preventDefault()
    setOver(false)
    if (!busy) add(e.dataTransfer.files)
  }

  async function go() {
    const problem = checkFiles(files)
    if (problem || !files.length) return setError(problem ?? 'Pick at least one video.')
    setError(null)
    setProgress(0)
    try {
      const reel = await create.mutateAsync({ brand_id: brandId, use_documents: useDocuments })
      let done = 0
      for (const f of files) {
        setCurrent(f.name)
        await uploadClip(reel.id, f, (part) => setProgress(((done + part * f.size) / total) * 100))
        done += f.size
      }
      setCurrent(null)
      setProgress(100)
      onStarted(await start.mutateAsync(reel.id))
    } catch (e) {
      setError(message(e))
      setProgress(null)
      setCurrent(null)
    }
  }

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        aria-label="Choose videos"
        onClick={() => !busy && input.current?.click()}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !busy) input.current?.click()
        }}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={cn(
          'grid cursor-pointer place-items-center rounded-lg border-2 border-dashed border-line bg-subtle/50 px-4 py-8 text-center transition-colors',
          over && 'border-primary bg-primary-wash',
          busy && 'cursor-default opacity-60',
        )}
      >
        <Upload aria-hidden className="mb-2 size-7 text-primary" strokeWidth={1.6} />
        <b className="text-[14px]">Drop your phone videos here, or click to choose</b>
        <span className="mt-1 text-[12.5px] text-muted">
          MP4 or MOV · up to 3 minutes and 500 MB in all
        </span>
        <input
          ref={input}
          type="file"
          accept="video/mp4,video/quicktime,.mp4,.mov,.m4v"
          multiple
          hidden
          data-testid="reel-file-input"
          onChange={(e) => {
            add(e.target.files)
            e.target.value = ''
          }}
        />
      </div>

      {files.length > 0 && (
        <ul aria-label="Chosen videos" className="m-0 mt-3 list-none space-y-1.5 p-0">
          {files.map((f, i) => (
            <li
              key={`${f.name}-${i}`}
              className="flex items-center gap-2 rounded-md border border-line px-3 py-2 text-[13px]"
            >
              <Film aria-hidden className="size-4 shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="text-muted tabular-nums">{mb(f.size)}</span>
              {!busy && (
                <button
                  type="button"
                  aria-label={`Remove ${f.name}`}
                  onClick={() => {
                    const next = files.filter((_, j) => j !== i)
                    setFiles(next)
                    setError(next.length ? checkFiles(next) : null)
                  }}
                  className="grid size-6 place-items-center rounded-full text-muted hover:bg-subtle hover:text-ink"
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {progress !== null && (
        <ProgressBar
          value={progress}
          label={
            progress >= 100 ? 'Getting the editor ready…' : `Uploading ${current ?? 'videos'}…`
          }
        />
      )}
      {error && (
        <p role="alert" className="mt-3 mb-0 text-[13px] text-red-ink">
          {error}
        </p>
      )}

      <DocumentsSwitch
        className="mt-4"
        on={useDocuments}
        what="reel"
        checked={useDocuments}
        disabled={busy}
        onChange={(e) => setUseDocuments(e.target.checked)}
      />

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button onClick={() => void go()} loading={busy} disabled={!files.length || !!error}>
          Upload and edit
        </Button>
        {files.length > 0 && !busy && (
          <span className="text-[12.5px] text-muted">
            {files.length} {files.length === 1 ? 'video' : 'videos'} · {mb(total)}
          </span>
        )}
      </div>
    </div>
  )
}
