import { Plus } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button, ProgressBar } from '@/components/ui'
import { uploadClip, useStartEditing } from './api'
import { MAX_CLIPS, MAX_TOTAL_BYTES, checkFiles, mb, message } from './ReelUpload'
import type { Reel } from './types'

/** Why these files can't join this reel, counting the clips it already has (null = fine). */
export function checkMore(reel: Reel, files: File[]): string | null {
  const own = checkFiles(files)
  if (own) return own
  if (reel.clips.length + files.length > MAX_CLIPS) {
    const left = MAX_CLIPS - reel.clips.length
    return left > 0
      ? `A reel can use up to ${MAX_CLIPS} clips: you can add ${left} more.`
      : `This reel already has ${MAX_CLIPS} clips, the most a reel can use.`
  }
  const total = [...reel.clips, ...files].reduce((n, f) => n + f.size, 0)
  if (total > MAX_TOTAL_BYTES) {
    return `With these the clips would be ${mb(total)} together. The limit is 500 MB.`
  }
  return null
}

/**
 * "Add clips" while editing (a clip forgotten at the start): the videos upload into this
 * reel, the server makes their previews, and each one joins the end of the timeline.
 * The editor stays open and the edit is kept.
 */
export function AddClips({
  reel,
  beforeUpload,
}: {
  reel: Reel
  /** Save the edit waiting to be saved first. */
  beforeUpload: () => Promise<boolean>
}) {
  const input = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [current, setCurrent] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const start = useStartEditing()
  const waiting = reel.clips.filter((c) => !c.ready)
  const blocked =
    reel.raw_deleted || reel.render_status === 'queued' || reel.render_status === 'rendering'

  async function go(list: FileList | null) {
    const files = Array.from(list ?? [])
    if (!files.length) return
    const problem = checkMore(reel, files)
    if (problem) return setError(problem)
    setError(null)
    if (!(await beforeUpload())) return
    const total = files.reduce((n, f) => n + f.size, 0)
    setProgress(0)
    try {
      let done = 0
      for (const f of files) {
        setCurrent(f.name)
        await uploadClip(reel.id, f, (part) => setProgress(((done + part * f.size) / total) * 100))
        done += f.size
      }
      await start.mutateAsync(reel.id)
    } catch (e) {
      setError(message(e))
      // Clips that did upload still get ready.
      start.mutate(reel.id)
    } finally {
      setProgress(null)
      setCurrent(null)
    }
  }

  return (
    <div className="mb-3 rounded-md border border-dashed border-line p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={blocked || progress !== null}
          onClick={() => input.current?.click()}
        >
          <Plus aria-hidden /> Add clips
        </Button>
        <span className="min-w-0 flex-1 text-[12.5px] text-muted">
          {blocked && reel.raw_deleted
            ? 'The original clips were cleared after posting.'
            : 'Forgot a clip? It joins the end of the timeline.'}
        </span>
        <input
          ref={input}
          type="file"
          accept="video/mp4,video/quicktime,.mp4,.mov,.m4v"
          multiple
          hidden
          data-testid="add-clips-input"
          onChange={(e) => {
            void go(e.target.files)
            e.target.value = ''
          }}
        />
      </div>
      {progress !== null && (
        <ProgressBar value={progress} label={`Uploading ${current ?? 'videos'}…`} />
      )}
      {progress === null && waiting.length > 0 && (
        <p role="status" className="mt-2 mb-0 flex items-center gap-1.5 text-[12.5px] text-muted">
          <span
            aria-hidden
            className="size-3 animate-spin rounded-full border-2 border-primary border-t-transparent"
          />
          Getting {waiting.length === 1 ? waiting[0]!.name : `${waiting.length} clips`} ready…
        </p>
      )}
      {(error ?? reel.error) && (
        <p role="alert" className="mt-2 mb-0 text-[12.5px] text-red-ink">
          {error ?? reel.error}
        </p>
      )}
    </div>
  )
}
