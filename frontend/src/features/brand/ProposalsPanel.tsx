import { Check, Lightbulb, X } from 'lucide-react'
import { Button, Card, CardTitle, Tag, toast } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { useDecideProposal, useProposals } from '@/lib/queries'
import type { BrandProposal } from '@/lib/types'

const SOURCE: Record<BrandProposal['source'], string> = {
  document: 'From a document',
  product_photo: 'From a product photo',
  manual_edit: 'From your edit',
}

function asList(v: unknown): string[] {
  return Array.isArray(v) ? v.map(String) : []
}

/** What the proposal changes, in a sentence: added items, added notes, or a new value. */
export function proposalChange(p: BrandProposal): { verb: string; value: string } {
  if (Array.isArray(p.proposed_value)) {
    const before = asList(p.current_value).map((x) => x.toLowerCase())
    const added = asList(p.proposed_value).filter((x) => !before.includes(x.toLowerCase()))
    return { verb: 'Add', value: added.join(', ') }
  }
  const now = String(p.proposed_value ?? '')
  const was = String(p.current_value ?? '')
  if (p.field === 'notes' && was && now.startsWith(was)) {
    return { verb: 'Add', value: now.slice(was.length).trim() }
  }
  return { verb: was ? 'Change to' : 'Set to', value: now }
}

/** The agent's suggested profile changes. Nothing applies until the owner accepts. */
export function ProposalsPanel({ brandId }: { brandId: string }) {
  const { data } = useProposals(brandId)
  const decide = useDecideProposal(brandId)
  if (!data?.length) return null

  function act(p: BrandProposal, action: 'accept' | 'dismiss') {
    decide.mutate(
      { id: p.id, action },
      {
        onSuccess: () =>
          toast.success(action === 'accept' ? `${p.field_label} updated` : 'Suggestion dismissed'),
        onError: (e) =>
          toast.error(e instanceof ApiError ? e.message : 'Could not save that decision'),
      },
    )
  }

  return (
    <Card className="mb-4">
      <CardTitle
        icon={<Lightbulb />}
        tone="amber"
        title="Suggested changes"
        subtitle="The agent noticed something new. Nothing changes until you accept."
      />
      <ul className="m-0 grid list-none gap-2.5 p-0">
        {data.map((p) => {
          const change = proposalChange(p)
          const busy = decide.isPending && decide.variables?.id === p.id
          return (
            <li
              key={p.id}
              className="flex flex-col gap-2 rounded-[12px] border border-line bg-paper p-3 sm:flex-row sm:items-center"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <b className="text-[13.5px]">{p.field_label}</b>
                  <Tag tone="gray">
                    {SOURCE[p.source]}
                    {p.source_ref ? `: ${p.source_ref}` : ''}
                  </Tag>
                </div>
                <p className="m-0 mt-1 text-[13px]">
                  {change.verb} <q className="font-medium">{change.value}</q>
                </p>
                {p.evidence && <p className="m-0 mt-0.5 text-[12px] text-muted">{p.evidence}</p>}
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => act(p, 'accept')}
                  aria-label={`Accept: ${p.field_label}`}
                >
                  <Check aria-hidden />
                  Accept
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => act(p, 'dismiss')}
                  aria-label={`Dismiss: ${p.field_label}`}
                >
                  <X aria-hidden />
                  Dismiss
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
