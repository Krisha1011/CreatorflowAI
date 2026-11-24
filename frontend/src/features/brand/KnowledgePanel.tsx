import { useRef, useState } from 'react'
import {
  Button,
  Card,
  CardTitle,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  FormGrid,
  Input,
  Note,
  RowItem,
  Select,
  SkeletonCard,
  Tag,
  toast,
} from '@/components/ui'
import { ApiError } from '@/lib/api'
import {
  useDeleteKnowledge,
  useKnowledge,
  useKnowledgeSearch,
  useUploadKnowledge,
} from '@/lib/queries'
import type { DocType, KnowledgeDocument } from '@/lib/types'
import { checkFile, formatBytes } from './helpers'

const DOC_TYPE_LABEL: Record<DocType, string> = {
  guideline: 'Brand guideline',
  product: 'Product info',
  faq: 'FAQ',
  past_post: 'Past post',
}

function StatusTag({ doc }: { doc: KnowledgeDocument }) {
  if (doc.status === 'ready') return <Tag tone="green">Ready</Tag>
  if (doc.status === 'failed') return <Tag tone="red">Failed</Tag>
  return <Tag tone="orange">{doc.status === 'uploaded' ? 'Queued' : `${doc.status}…`}</Tag>
}

function UploadCard({ brandId, readOnly }: { brandId: string; readOnly: boolean }) {
  const upload = useUploadKnowledge(brandId)
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [docType, setDocType] = useState<DocType>('guideline')
  const [error, setError] = useState<string | null>(null)

  async function onUpload() {
    if (!file) return setError('Choose a file first.')
    const problem = checkFile(file)
    if (problem) return setError(problem)
    try {
      await upload.mutateAsync({ file, docType })
      toast.success(`${file.name} uploaded — indexing started`)
      setFile(null)
      if (inputRef.current) inputRef.current.value = ''
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Upload failed')
    }
  }

  return (
    <Card>
      <CardTitle title="Upload knowledge" />
      <p className="mt-0 text-[11px] text-muted">
        Guidelines, product facts, FAQs and past posts are chunked, embedded and searchable only for
        this brand.
      </p>
      <FormGrid>
        <Field label="File" hint="PDF, DOCX, TXT or MD · up to 10 MB" error={error ?? undefined}>
          <Input
            ref={inputRef}
            type="file"
            accept=".pdf,.docx,.txt,.md"
            disabled={readOnly}
            className="py-2"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null
              setFile(f)
              setError(f ? checkFile(f) : null)
            }}
          />
        </Field>
        <Field label="Document type">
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
      </FormGrid>
      <Button onClick={onUpload} loading={upload.isPending} disabled={readOnly || !file}>
        Upload &amp; index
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
        action={data && <span className="text-[10px] text-muted">{data.length} files</span>}
      />
      {isPending && <SkeletonCard lines={4} className="border-0 p-0 shadow-none" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {data && !data.length && (
        <EmptyState
          icon="📄"
          title="No knowledge files yet"
          description="Upload your brand guidelines so the agents can follow them."
        />
      )}
      {data?.map((d) => (
        <RowItem
          key={d.id}
          icon="📄"
          title={d.filename}
          subtitle={
            <>
              {DOC_TYPE_LABEL[d.doc_type]} · {formatBytes(d.size_bytes)}
              {d.status === 'ready' && ` · ${d.chunk_count} chunks`}
              {d.error && <span className="block text-red-ink">{d.error}</span>}
              {d.flagged_injection && (
                <span className="block text-orange-ink">
                  ⚠ Flagged: contains instruction-like text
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
                  ✕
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

function RetrievalTester({ brandId }: { brandId: string }) {
  const search = useKnowledgeSearch(brandId)
  const [query, setQuery] = useState('What claims must we avoid?')

  return (
    <Card>
      <CardTitle title="Test retrieval" />
      <form
        className="flex flex-col gap-2 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault()
          if (query.trim()) search.mutate(query.trim())
        }}
      >
        <Field label="Ask brand memory" className="my-0 flex-1">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} />
        </Field>
        <Button type="submit" loading={search.isPending}>
          Search
        </Button>
      </form>
      {search.error && <ErrorState error={search.error} className="mt-3" />}
      {search.data && (
        <ol className="mt-3 grid list-none gap-2 p-0" aria-label="Retrieved chunks">
          {search.data.length === 0 && (
            <li className="text-[11px] text-muted">
              No matching chunks. Is a file still indexing?
            </li>
          )}
          {search.data.map((c) => (
            <li key={c.chunk_id} className="rounded-md border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <b className="text-[11px]">
                  {c.filename}
                  {c.section && ` · ${c.section}`}
                  {c.page && ` · p.${c.page}`}
                </b>
                <Tag tone="violet">score {c.score.toFixed(2)}</Tag>
              </div>
              <p className="mt-1.5 mb-0 text-[11px] text-muted">{c.text}</p>
            </li>
          ))}
        </ol>
      )}
      <Note>Results are filtered to this brand at the database level.</Note>
    </Card>
  )
}

export function KnowledgePanel({ brandId, readOnly }: { brandId: string; readOnly: boolean }) {
  return (
    <div className="grid grid-cols-1 gap-4 min-[950px]:grid-cols-[1.25fr_1fr]">
      <DocumentList brandId={brandId} readOnly={readOnly} />
      <div className="grid content-start gap-4">
        <UploadCard brandId={brandId} readOnly={readOnly} />
        <RetrievalTester brandId={brandId} />
      </div>
    </div>
  )
}
