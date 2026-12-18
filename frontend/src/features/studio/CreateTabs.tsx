import { useActiveWorkspace } from '@/app/auth'
import { PageTabs } from '@/components/ui'
import { canSee } from '@/lib/permissions'

/** AI create = one post (Studio) or a whole campaign, as two tabs of one place. */
export function CreateTabs() {
  const ws = useActiveWorkspace()
  return (
    <PageTabs
      label="AI create"
      tabs={[
        { to: '/studio', label: 'Post', end: true },
        { to: '/studio/reel', label: 'Reel' },
        { to: '/studio/ai-reel', label: 'AI reel' },
        ...(canSee(ws?.role, 'campaigns') ? [{ to: '/campaigns', label: 'Campaign' }] : []),
      ]}
    />
  )
}
