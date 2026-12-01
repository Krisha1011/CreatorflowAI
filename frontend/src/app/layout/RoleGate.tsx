import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import { EmptyState } from '@/components/ui'
import { ROLE_LABEL, canSee, type Area } from '@/lib/permissions'

/**
 * Shows a page only to roles that have it in their sidebar. Someone who types a
 * hidden URL gets a friendly explanation instead of a page full of disabled
 * buttons. The API still refuses the actions (403) either way.
 */
export function RoleGate({ area, children }: { area: Area; children: ReactNode }) {
  const ws = useActiveWorkspace()
  if (!ws || canSee(ws.role, area)) return <>{children}</>
  return (
    <EmptyState
      icon="🔒"
      title="Your role doesn't include this"
      description={`You're ${ws.role === 'reviewer' ? 'a' : 'an'} ${ROLE_LABEL[ws.role]} in ${ws.name}. Ask the workspace owner if you need access.`}
      action={
        <Link to="/" className="text-[12px] font-bold text-violet-ink">
          Back to Overview →
        </Link>
      }
    />
  )
}
