import { useActiveWorkspace } from '@/app/auth'
import { can } from './permissions'
import { useContentAction, useMembers } from './queries'
import type { ContentStatus } from './types'

/**
 * Solo mode: one person runs the whole workspace, so there is nobody to review.
 * The loop is Create → Schedule → Post, and review screens stay out of the way.
 */
export function useSolo(): boolean {
  const ws = useActiveWorkspace()
  const members = useMembers()
  return ws?.role === 'owner' && members.data?.length === 1
}

/**
 * Owners may approve their own drafts: "Approve & schedule" sends the draft for
 * review and approves it in one go, so the next step is picking a time.
 */
export function useApproveNow() {
  const act = useContentAction()
  return {
    isPending: act.isPending,
    run: async (id: string) => {
      await act.mutateAsync({ id, action: 'submit' })
      return act.mutateAsync({ id, action: 'approve' })
    },
  }
}

/** True when this person approves their own drafts instead of sending them for review. */
export function useApprovesOwnDrafts(): boolean {
  const ws = useActiveWorkspace()
  return can(ws?.role, 'content.review') && can(ws?.role, 'content.submit')
}

export type Stage = 'draft' | 'review' | 'approved' | 'scheduled' | 'posted'

export const STAGE_LABEL: Record<Stage, string> = {
  draft: 'Draft',
  review: 'Review',
  approved: 'Approved',
  scheduled: 'Scheduled',
  posted: 'Posted',
}

/** Where a post is in the loop; a failed publish is still at the Scheduled step. */
export function stageOf(status: ContentStatus): Stage {
  switch (status) {
    case 'draft':
      return 'draft'
    case 'in_review':
      return 'review'
    case 'approved':
      return 'approved'
    case 'scheduled':
    case 'failed':
      return 'scheduled'
    case 'published':
      return 'posted'
  }
}

/** The steps a post goes through: solo workspaces skip review. */
export function stagesFor(solo: boolean): Stage[] {
  return solo
    ? ['draft', 'approved', 'scheduled', 'posted']
    : ['draft', 'review', 'approved', 'scheduled', 'posted']
}

/** A scheduled post whose time has come (the owner posts it from their phone). */
export function isDue(
  item: { status: ContentStatus; scheduled_at?: string | null },
  now = Date.now(),
) {
  return item.status === 'scheduled' && !!item.scheduled_at && Date.parse(item.scheduled_at) <= now
}
