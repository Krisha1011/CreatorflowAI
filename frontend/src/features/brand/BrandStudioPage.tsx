import { BookOpen, Lock, Palette, ShieldCheck, Sparkles } from 'lucide-react'
import * as Tabs from '@radix-ui/react-tabs'
import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import { useWorkspaceStore } from '@/app/workspace'
import { Button, EmptyState, ErrorState, PageHeader, SkeletonCard, Tag } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { can } from '@/lib/permissions'
import { useBrand, useGuidelines } from '@/lib/queries'
import { AutofillCard } from './AutofillCard'
import { BrandProfileForm } from './BrandProfileForm'
import { KnowledgePanel } from './KnowledgePanel'
import { ProposalsPanel } from './ProposalsPanel'
import { VisualIdentityPanel } from './VisualIdentityPanel'
import { Arrow } from '@/components/ui/Arrow'

const tabClass =
  'inline-flex items-center gap-2 rounded-[10px] px-3.5 py-1.5 text-[13.5px] font-medium text-muted transition-[background-color,color,box-shadow] duration-200 hover:text-ink data-[state=active]:bg-paper data-[state=active]:text-ink data-[state=active]:shadow-card'

const TABS = ['profile', 'knowledge', 'visual']

export function BrandStudioPage() {
  const { id = '' } = useParams()
  // ?tab=knowledge|visual opens that section (links from AI create and post images).
  const tabParam = useSearchParams()[0].get('tab') ?? ''
  const startTab = TABS.includes(tabParam) ? tabParam : 'profile'
  const ws = useActiveWorkspace()
  const setBrand = useWorkspaceStore((s) => s.setBrand)
  const brand = useBrand(id)
  const guidelines = useGuidelines(brand.data ? id : undefined)
  // Reviewers read the brand rules to judge drafts, but don't change them.
  const readOnly = !can(ws?.role, 'brand.edit')
  const [autofill, setAutofill] = useState(false)
  // A brand with nothing written yet starts with "fill in automatically".
  const empty = !!brand.data && !brand.data.description.trim()
  const showAutofill = !readOnly && (autofill || empty)

  useEffect(() => {
    if (brand.data) setBrand(brand.data.id)
  }, [brand.data, setBrand])

  const header = (
    <PageHeader
      title="Brand"
      icon={<Palette />}
      action={
        readOnly ? (
          <Tag tone="gray">Read-only</Tag>
        ) : !showAutofill && brand.data ? (
          <Button variant="light" onClick={() => setAutofill(true)}>
            <Sparkles aria-hidden />
            Fill in automatically
          </Button>
        ) : undefined
      }
    />
  )

  if (brand.error) {
    const notFound = brand.error instanceof ApiError && brand.error.status === 404
    return (
      <>
        {header}
        {notFound ? (
          <EmptyState
            icon={<Lock />}
            title="Brand not found"
            description="This brand doesn't exist in your current workspace."
            action={
              <Link to="/brands" className="text-[13px] font-bold text-primary-ink">
                Go to your brand <Arrow />
              </Link>
            }
          />
        ) : (
          <ErrorState error={brand.error} onRetry={() => void brand.refetch()} />
        )}
      </>
    )
  }

  return (
    <>
      {header}
      <Tabs.Root defaultValue={startTab}>
        <Tabs.List
          aria-label="Brand sections"
          className="mb-3 inline-flex flex-wrap gap-1 rounded-[14px] border border-line bg-ink/[0.04] p-1"
        >
          <Tabs.Trigger value="profile" className={tabClass}>
            <ShieldCheck aria-hidden className="size-4" />
            Profile
          </Tabs.Trigger>
          <Tabs.Trigger value="knowledge" className={tabClass}>
            <BookOpen aria-hidden className="size-4" />
            Knowledge
          </Tabs.Trigger>
          <Tabs.Trigger value="visual" className={tabClass}>
            <Palette aria-hidden className="size-4" />
            Visual identity
          </Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="profile" className="outline-none">
          {!readOnly && brand.data && <ProposalsPanel brandId={brand.data.id} />}
          {showAutofill && brand.data && guidelines.data && (
            <AutofillCard
              brand={brand.data}
              guidelines={guidelines.data}
              onDone={empty ? undefined : () => setAutofill(false)}
            />
          )}
          {guidelines.error ? (
            <ErrorState error={guidelines.error} onRetry={() => void guidelines.refetch()} />
          ) : brand.data && guidelines.data ? (
            <BrandProfileForm
              key={`${brand.data.id}-${guidelines.data.version}`}
              brand={brand.data}
              guidelines={guidelines.data}
              readOnly={readOnly}
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 min-[950px]:grid-cols-2">
              <SkeletonCard lines={6} />
              <SkeletonCard lines={6} />
            </div>
          )}
        </Tabs.Content>
        <Tabs.Content value="knowledge" className="outline-none">
          {brand.data ? (
            <KnowledgePanel brandId={brand.data.id} readOnly={readOnly} />
          ) : (
            <SkeletonCard lines={5} />
          )}
        </Tabs.Content>
        <Tabs.Content value="visual" className="outline-none">
          {brand.data ? <VisualIdentityPanel brand={brand.data} /> : <SkeletonCard lines={5} />}
        </Tabs.Content>
      </Tabs.Root>
    </>
  )
}
