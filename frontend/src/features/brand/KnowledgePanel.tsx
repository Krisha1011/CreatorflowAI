import { useRef, useState } from 'react'
import {
  AIHighlight,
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
  useKnowledgeAsk,
  useUploadKnowledge,
} from '@/lib/queries'
import type { AnswerSource, DocType, KnowledgeDocument } from '@/lib/types'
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

function sourceLabel(s: AnswerSource) {
  return `${s.filename}${s.section ? ` · ${s.section}` : ''}${s.page ? ` · p.${s.page}` : ''}`
}

/** Ask a question; Gemini answers from this brand's documents only, citing them. */
function BrandMemory({ brandId }: { brandId: string }) {
  const ask = useKnowledgeAsk(brandId)
  const [question, setQuestion] = useState('What claims must we avoid?')
  const [showPassages, setShowPassages] = useState(false)
  const result = ask.data
  const cited = result?.sources.filter((s) => s.cited) ?? []

  return (
    <Card>
      <CardTitle title="Ask brand memory" />
      <form
        className="flex flex-col gap-2 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault()
          if (question.trim().length >= 3) {
            setShowPassages(false)
            ask.mutate(question.trim())
          }
        }}
      >
        <Field label="Your question" className="my-0 flex-1">
          <Input value={question} maxLength={500} onChange={(e) => setQuestion(e.target.value)} />
        </Field>
        <Button type="submit" loading={ask.isPending}>
          Ask
        </Button>
      </form>

      {ask.error && <ErrorState error={ask.error} className="mt-3" />}

      {result && (
        <section aria-label="Answer" aria-live="polite" className="mt-3">
          <AIHighlight className={result.found ? undefined : 'border-line bg-bg'}>
            <span className="text-[12px] text-ink">{result.answer}</span>
          </AIHighlight>
          {cited.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1">
              <span className="text-[10px] text-muted">Based on</span>
              {cited.map((s) => (
                <Tag key={s.chunk_id} tone="gray" title={`S${s.n}`}>
                  S{s.n} · {sourceLabel(s)}
                </Tag>
              ))}
            </div>
          )}
          {result.sources.length > 0 && (
            <>
              <Button
                variant="ghost"
                size="sm"
                className="mt-2 px-0"
                aria-expanded={showPassages}
                onClick={() => setShowPassages((v) => !v)}
              >
                {showPassages ? 'Hide' : 'Show'} retrieved passages ({result.sources.length})
              </Button>
              {showPassages && (
                <ol className="mt-1 grid list-none gap-2 p-0" aria-label="Retrieved passages">
                  {result.sources.map((s) => (
                    <li key={s.chunk_id} className="rounded-md border border-line p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <b className="text-[11px]">
                          S{s.n} · {sourceLabel(s)}
                        </b>
                        <span className="flex gap-1">
                          {s.cited && <Tag tone="green">cited</Tag>}
                          <Tag tone="violet">score {s.score.toFixed(2)}</Tag>
                        </span>
                      </div>
                      <p className="mt-1.5 mb-0 line-clamp-6 text-[11px] whitespace-pre-line text-muted">
                        {s.text}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}
        </section>
      )}
      <Note>
        Answers use only this brand's documents (filtered in the database); flagged files are left
        out.{result?.model ? ` Model: ${result.model}.` : ''}
      </Note>
    </Card>
  )
}

export function KnowledgePanel({ brandId, readOnly }: { brandId: string; readOnly: boolean }) {
  return (
    <div className="grid grid-cols-1 gap-4 min-[950px]:grid-cols-[1.25fr_1fr]">
      <DocumentList brandId={brandId} readOnly={readOnly} />
      <div className="grid content-start gap-4">
        {readOnly ? (
          <p className="m-0 rounded-md border border-line bg-bg p-3 text-[11px] text-muted">
            Only the workspace owner uploads or removes brand documents. You can still read them and
            ask brand memory below.
          </p>
        ) : (
          <UploadCard brandId={brandId} readOnly={readOnly} />
        )}
        <BrandMemory brandId={brandId} />
      </div>
    </div>
  )
}
