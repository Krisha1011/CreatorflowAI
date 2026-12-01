import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button, Input, Note, Tag, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useUploadBrandAsset } from '@/lib/queries'
import { MAX_PRODUCTS, checkImage, looksLikeCameraName, nameFromFile } from './helpers'

const ACCEPT = 'image/png,image/jpeg,image/webp'
const PARALLEL = 4

interface Pending {
  key: string
  file: File
  preview: string
  name: string
  state: 'ready' | 'uploading' | 'error'
  error: string | null
}

let seq = 0

/**
 * Add many product photos at once: pick them (or drop a folder's worth), check the
 * names taken from the file names, then upload them all, four at a time.
 */
export function ProductUploader({
  brandId,
  existing,
}: {
  brandId: string
  /** Names already in the brand, to warn about duplicates. */
  existing: string[]
}) {
  const upload = useUploadBrandAsset(brandId)
  const input = useRef<HTMLInputElement>(null)
  const [items, setItems] = useState<Pending[]>([])
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(0)
  const [total, setTotal] = useState(0)
  const [dragging, setDragging] = useState(false)
  const room = MAX_PRODUCTS - existing.length

  // Free the in-browser previews when they leave the list (or the page closes).
  const previews = useRef(new Set<string>())
  useEffect(() => {
    const all = previews.current
    return () => all.forEach((u) => URL.revokeObjectURL(u))
  }, [])

  function add(files: FileList | File[]) {
    const next: Pending[] = []
    const skipped: string[] = []
    for (const file of Array.from(files)) {
      const problem = checkImage(file)
      if (problem) {
        skipped.push(`${file.name}: ${problem}`)
        continue
      }
      const preview = URL.createObjectURL(file)
      previews.current.add(preview)
      next.push({
        key: `p${++seq}`,
        file,
        preview,
        name: nameFromFile(file.name),
        state: 'ready',
        error: null,
      })
    }
    if (skipped.length) {
      toast.error(`Skipped ${skipped.length} file${skipped.length === 1 ? '' : 's'}`, {
        description: skipped.slice(0, 3).join(' · '),
      })
    }
    setItems((cur) => [...cur, ...next])
    if (input.current) input.current.value = ''
  }

  function drop(key: string) {
    setItems((cur) => {
      const gone = cur.find((i) => i.key === key)
      if (gone) {
        URL.revokeObjectURL(gone.preview)
        previews.current.delete(gone.preview)
      }
      return cur.filter((i) => i.key !== key)
    })
  }

  const rename = (key: string, name: string) =>
    setItems((cur) => cur.map((i) => (i.key === key ? { ...i, name } : i)))

  const taken = new Set(existing.map((n) => n.trim().toLowerCase()))
  const counts = new Map<string, number>()
  for (const i of items) {
    const k = i.name.trim().toLowerCase()
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  const missingNames = items.filter((i) => !i.name.trim()).length
  const tooMany = items.length > room

  async function uploadAll() {
    const queue = items.filter((i) => i.state !== 'uploading')
    setBusy(true)
    setDone(0)
    setTotal(queue.length)
    let ok = 0
    let failed = 0
    const worker = async () => {
      for (;;) {
        const item = queue.shift()
        if (!item) return
        setItems((cur) =>
          cur.map((i) => (i.key === item.key ? { ...i, state: 'uploading', error: null } : i)),
        )
        try {
          await upload.mutateAsync({ file: item.file, kind: 'product', name: item.name.trim() })
          ok++
          drop(item.key)
        } catch (e) {
          failed++
          const error = e instanceof ApiError ? e.message : 'Upload failed'
          setItems((cur) =>
            cur.map((i) => (i.key === item.key ? { ...i, state: 'error', error } : i)),
          )
        }
        setDone((d) => d + 1)
      }
    }
    await Promise.all(Array.from({ length: PARALLEL }, worker))
    setBusy(false)
    if (ok) toast.success(`Added ${ok} product${ok === 1 ? '' : 's'}`)
    if (failed)
      toast.error(`${failed} photo${failed === 1 ? '' : 's'} couldn't be added; see the list`)
  }

  return (
    <div className="mt-3">
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          add(e.dataTransfer.files)
        }}
        className={cn(
          'grid place-items-center gap-2 rounded-md border-2 border-dashed border-line bg-bg p-4 text-center text-[13px]',
          dragging && 'border-primary bg-primary-wash',
        )}
      >
        <span>Drop product photos here, or</span>
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT}
          className="sr-only"
          aria-label="Product photo files"
          onChange={(e) => e.target.files && add(e.target.files)}
        />
        <Button variant="light" onClick={() => input.current?.click()} disabled={busy}>
          Choose photos
        </Button>
        <span className="text-[11.5px] text-muted">
          Pick as many as you like. Each is named from its file name (blooming-hoop-kit.jpg →
          Blooming Hoop Kit); you can fix names before uploading.
        </span>
      </div>

      {items.length > 0 && (
        <section aria-label="Photos to add" className="mt-3 rounded-md border border-line p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <b className="text-[13px]">
              {items.length} photo{items.length === 1 ? '' : 's'} to add
            </b>
            {busy && (
              <Tag tone="primary">
                Uploading {done} of {total}…
              </Tag>
            )}
          </div>
          <ul className="m-0 grid max-h-[420px] list-none gap-2 overflow-y-auto p-0">
            {items.map((i) => {
              const key = i.name.trim().toLowerCase()
              const warning = !i.name.trim()
                ? 'Name it after the product'
                : looksLikeCameraName(i.name.trim())
                  ? 'This looks like a camera file name: type the product name'
                  : taken.has(key)
                    ? 'A product with this name already exists'
                    : (counts.get(key) ?? 0) > 1
                      ? 'Two photos have this name'
                      : null
              return (
                <li key={i.key} className="flex items-center gap-2">
                  <img
                    src={i.preview}
                    alt=""
                    className="size-12 shrink-0 rounded-md border border-line object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <Input
                      aria-label={`Name for ${i.file.name}`}
                      value={i.name}
                      maxLength={120}
                      disabled={i.state === 'uploading'}
                      onChange={(e) => rename(i.key, e.target.value)}
                    />
                    {(i.error || warning) && (
                      <span
                        className={cn(
                          'mt-0.5 block text-[11.5px]',
                          i.error ? 'text-red-ink' : 'text-amber-ink',
                        )}
                      >
                        {i.error ?? warning}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${i.file.name}`}
                    disabled={i.state === 'uploading'}
                    className="grid size-8 shrink-0 place-items-center rounded-[10px] text-muted transition-colors hover:bg-red-soft hover:text-red-ink"
                    onClick={() => drop(i.key)}
                  >
                    <X aria-hidden className="size-4" />
                  </button>
                </li>
              )
            })}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              onClick={() => void uploadAll()}
              loading={busy}
              disabled={busy || missingNames > 0 || tooMany}
            >
              Add {items.length} product{items.length === 1 ? '' : 's'}
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => items.forEach((i) => drop(i.key))}
            >
              Clear list
            </Button>
            {missingNames > 0 && (
              <span className="text-[12.5px] text-amber-ink">
                {missingNames} photo{missingNames === 1 ? ' needs' : 's need'} a name
              </span>
            )}
            {tooMany && (
              <span className="text-[12.5px] text-red-ink">
                Only {room} more product{room === 1 ? '' : 's'} fit (up to {MAX_PRODUCTS})
              </span>
            )}
          </div>
          <Note>JPEG, PNG or WebP, up to 10 MB each. Location data in photos is removed.</Note>
        </section>
      )}
    </div>
  )
}
