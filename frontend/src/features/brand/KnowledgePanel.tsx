import {
  AlertTriangle,
  BookMarked,
  BookOpen,
  CloudUpload,
  FileText,
  FileUp,
  History,
  Info,
  Lock,
  MessageCircleQuestion,
  Package,
  Trash2,
  type LucideIcon,
} from 'lucide-react'
import { useRef, useState } from 'react'
import {
  Button,
  Card,
  CardTitle,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  RowItem,
  Select,
  SkeletonCard,
  Tag,
  toast,
} from '@/components/ui'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useDeleteKnowledge, useKnowledge, useUploadKnowledge } from '@/lib/queries'
import type { DocType, KnowledgeDocument } from '@/lib/types'
import { checkFile, formatBytes } from './helpers'

const DOC_TYPE_ICON: Record<DocType, LucideIcon> = {
  guideline: BookMarked,
  product: Package,
  faq: MessageCircleQuestion,
  past_post: History,
}

const DOC_TYPE_LABEL: Record<DocType, string> = {
  guideline: 'Brand guideline',
  product: 'Product info',
  faq: 'FAQ',
  past_post: 'Past post',
}

function StatusTag({ doc }: { doc: KnowledgeDocument }) {
  if (doc.status === 'ready') return <Tag tone="sage">Ready</Tag>
  if (doc.status === 'failed') return <Tag tone="red">Failed</Tag>
  return <Tag tone="amber">{doc.status === 'uploaded' ? 'Queued' : `${doc.status}…`}</Tag>
}

function UploadCard({ brandId, readOnly }: { brandId: string; readOnly: boolean }) {
  const upload = useUploadKnowledge(brandId)
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [docType, setDocType] = useState<DocType>('guideline')
  const [error, setError] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const pick = (f: File | null) => {
    setFile(f)
    setError(f ? checkFile(f) : null)
  }

  async function onUpload() {
    if (!file) return setError('Choose a file first.')
    const problem = checkFile(file)
    if (problem) return setError(problem)
    try {
      await upload.mutateAsync({ file, docType })
      toast.success(`${file.name} uploaded. The AI can use it in a minute.`)
      setFile(null)
      if (inputRef.current) inputRef.current.value = ''
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Upload failed')
    }
  }

  return (
    <Card>
      <CardTitle title="Upload knowledge" icon={<CloudUpload />} tone="sage" />
      <p className="mt-0 text-[12.5px] text-muted">
        Guidelines, product facts, FAQs and past posts. The AI looks things up in them when it
        writes for this brand, and nobody outside your workspace can see them.
      </p>
      {/* A real drop zone instead of the browser's own file box (which cut off its text). */}
      <label
        onDragOver={(e) => {
          if (readOnly) return
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          if (!readOnly) pick(e.dataTransfer.files?.[0] ?? null)
        }}
        className={cn(
          'mt-1 flex cursor-pointer flex-col items-center gap-1.5 rounded-[14px] border border-dashed border-field bg-subtle/40 px-4 py-5 text-center transition-colors hover:border-primary/40',
          over && 'border-primary bg-primary-wash',
          readOnly && 'cursor-not-allowed opacity-60',
        )}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,.docx,.txt,.md"
          disabled={readOnly}
          className="sr-only"
          onChange={(e) => pick(e.target.files?.[0] ?? null)}
        />
        <FileUp aria-hidden className="size-6 text-muted" />
        <span className="text-[13.5px] font-semibold text-ink">
          {file ? file.name : 'Choose a file or drop it here'}
        </span>
        <span className="text-[12px] text-muted">PDF, DOCX, TXT or MD · up to 10 MB</span>
      </label>
      {error && (
        <p role="alert" className="mt-1.5 mb-0 text-[12px] font-medium text-red-ink">
          {error}
        </p>
      )}
      <Field label="What is it?">
        <Select
          value={docType}
          disabled={readOnly}
          onChange={(e) => setDocType(e.target.value as DocType)}
        >
          {(Object.keys(DOC_TYPE_LABEL) as DocType[]).map((t) => (
            <option key={t} value={t}>
              {DOC_TYPE_LABEL[t]}
            </option>
          ))}
        </Select>
      </Field>
      <Button onClick={onUpload} loading={upload.isPending} disabled={readOnly || !file}>
        Upload
      </Button>
    </Card>
  )
}

function DocumentList({ brandId, readOnly }: { brandId: string; readOnly: boolean }) {
  const { data, isPending, error, refetch } = useKnowledge(brandId)
  const del = useDeleteKnowledge(brandId)
  const [toDelete, setToDelete] = useState<KnowledgeDocument | null>(null)

  return (
    <Card>
      <CardTitle
        title="Knowledge files"
        icon={<BookOpen />}
        action={data && <span className="text-[11.5px] text-muted">{data.length} files</span>}
      />
      {isPending && <SkeletonCard lines={4} className="border-0 p-0 shadow-none" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {data && !data.length && (
        <EmptyState
          icon={<FileText />}
          title="No knowledge files yet"
          description="Upload your brand guidelines so the agents can follow them."
        />
      )}
      {data?.map((d) => (
        <RowItem
          key={d.id}
          icon={(() => {
            const Icon = DOC_TYPE_ICON[d.doc_type] ?? FileText
            return <Icon />
          })()}
          title={d.filename}
          subtitle={
            <>
              {DOC_TYPE_LABEL[d.doc_type]} · {formatBytes(d.size_bytes)}
              {d.status === 'ready' && ` · ${d.chunk_count} chunks`}
              {d.error && <span className="block text-red-ink">{d.error}</span>}
              {d.flagged_injection && (
                <span className="mt-0.5 flex items-center gap-1 text-amber-ink">
                  <AlertTriangle aria-hidden className="size-3.5" />
                  Flagged: contains instruction-like text
                </span>
              )}
            </>
          }
          trailing={
            <div className="flex shrink-0 items-center gap-1.5">
              <StatusTag doc={d} />
              {!readOnly && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Delete ${d.filename}`}
                  onClick={() => setToDelete(d)}
                >
                  <Trash2 aria-hidden />
                </Button>
              )}
            </div>
          }
        />
      ))}
      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={`Delete ${toDelete?.filename ?? 'file'}?`}
        description="Its chunks are removed from brand memory. This can't be undone."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!toDelete) return
          try {
            await del.mutateAsync(toDelete.id)
            toast.success('File deleted')
          } catch (e) {
            toast.error(e instanceof ApiError ? e.message : 'Delete failed')
          }
        }}
      />
    </Card>
  )
}

export function KnowledgePanel({ brandId, readOnly }: { brandId: string; readOnly: boolean }) {
  return (
    <div className="grid grid-cols-1 gap-4 min-[950px]:grid-cols-[1.25fr_1fr]">
      <DocumentList brandId={brandId} readOnly={readOnly} />
      <div className="grid content-start gap-4">
        {readOnly ? (
          <p className="m-0 flex gap-2.5 rounded-[14px] border border-line bg-subtle/70 p-3.5 text-[12.5px] text-muted">
            <Lock aria-hidden className="mt-px size-4 shrink-0" />
            Only the workspace owner uploads or removes brand documents.
          </p>
        ) : (
          <UploadCard brandId={brandId} readOnly={readOnly} />
        )}
        <p className="m-0 flex gap-2.5 rounded-[14px] border border-line bg-subtle/70 p-3.5 text-[12.5px] text-muted">
          <Info aria-hidden className="mt-px size-4 shrink-0 text-teal-ink" />
          The AI reads these documents for every draft and campaign and shows which ones it used
          under Sources used. Files flagged for instruction-like text are left out.
        </p>
      </div>
    </div>
  )
}
