import * as Tabs from '@radix-ui/react-tabs'
import { useEffect } from 'react'
import { Link, useParams } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import { useWorkspaceStore } from '@/app/workspace'
import { EmptyState, ErrorState, PageHeader, SkeletonCard, Tag } from '@/components/ui'
import { ApiError } from '@/lib/api'
import { can } from '@/lib/permissions'
import { useBrand, useGuidelines } from '@/lib/queries'
import { BrandProfileForm } from './BrandProfileForm'
import { KnowledgePanel } from './KnowledgePanel'
import { VisualIdentityPanel } from './VisualIdentityPanel'

const tabClass =
  '-mb-px border-b-2 border-transparent px-3 py-2 text-[12px] font-semibold text-muted data-[state=active]:border-violet data-[state=active]:text-violet-ink'

export function BrandStudioPage() {
  const { id = '' } = useParams()
  const ws = useActiveWorkspace()
  const setBrand = useWorkspaceStore((s) => s.setBrand)
  const brand = useBrand(id)
  const guidelines = useGuidelines(brand.data ? id : undefined)
  // Reviewers read the brand rules to judge drafts, but don't change them.
  const readOnly = !can(ws?.role, 'brand.edit')

  useEffect(() => {
    if (brand.data) setBrand(brand.data.id)
  }, [brand.data, setBrand])

  const header = (
    <PageHeader
      eyebrow="Consistent identity across every post"
      title="Brand Studio"
      subtitle={
        brand.data
          ? `Set the context the AI follows when creating content for ${brand.data.name}.`
          : 'Set the context the AI should follow when creating content.'
      }
      action={readOnly ? <Tag tone="gray">Read-only</Tag> : undefined}
    />
  )

  if (brand.error) {
    const notFound = brand.error instanceof ApiError && brand.error.status === 404
    return (
      <>
        {header}
        {notFound ? (
          <EmptyState
            icon="🔒"
            title="Brand not found"
            description="This brand doesn't exist in your current workspace."
            action={
              <Link to="/brands" className="text-[12px] font-bold text-violet-ink">
                Go to your brand →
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
      <Tabs.Root defaultValue="profile">
        <Tabs.List aria-label="Brand sections" className="mb-4 flex gap-1 border-b border-line">
          <Tabs.Trigger value="profile" className={tabClass}>
            Profile &amp; guardrails
          </Tabs.Trigger>
          <Tabs.Trigger value="knowledge" className={tabClass}>
            Knowledge
          </Tabs.Trigger>
          <Tabs.Trigger value="visual" className={tabClass}>
            Visual identity
          </Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="profile" className="outline-none">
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
