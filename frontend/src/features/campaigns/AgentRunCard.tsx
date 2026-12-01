import { Link } from 'react-router'
import { useActiveWorkspace } from '@/app/auth'
import { AIHighlight, Button, toast } from '@/components/ui'
import { RunStatusTag } from '@/features/agents/RunStatusTag'
import { ApiError } from '@/lib/api'
import { can } from '@/lib/permissions'
import { useGenerateOutline } from '@/lib/queries'
import type { Campaign, RunStatus } from '@/lib/types'
import { Arrow, Spark } from '@/components/ui/Arrow'

/** The campaign's "AI outline" agent run: its status, a link, or a button to start one. */
export function AgentRunCard({ campaign }: { campaign: Campaign }) {
  const ws = useActiveWorkspace()
  const generate = useGenerateOutline()
  const canCreate = can(ws?.role, 'content.create')
  const status = campaign.run_status as RunStatus | null

  async function start() {
    try {
      await generate.mutateAsync({ id: campaign.id })
      toast.success('The agents are drafting this campaign')
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not start the agents')
    }
  }

  if (!campaign.run_id) {
    return (
      <AIHighlight title="AI campaign outline:" className="mt-4">
        The Strategy agent can plan pillars and a content mix, then the Content Creation agent
        drafts the posts for review.{' '}
        {canCreate && (
          <Button size="sm" className="ml-1" loading={generate.isPending} onClick={start}>
            <Spark />
            Create AI campaign outline
          </Button>
        )}
      </AIHighlight>
    )
  }
  return (
    <AIHighlight title="Agent run:" className="mt-4">
      <span className="inline-flex flex-wrap items-center gap-2 align-middle">
        {status && <RunStatusTag status={status} />}
        <span className="text-[13px]">
          {status === 'awaiting_approval'
            ? campaign.review_state === 'in_review'
              ? 'Waiting for a reviewer to approve the campaign.'
              : 'Drafts are ready: check them, then send the campaign for review.'
            : status === 'completed'
              ? 'Done. Approved posts can be scheduled from the run.'
              : status === 'failed'
                ? 'The run stopped. Open it to see why.'
                : 'The agents are planning and drafting…'}
        </span>
        <Link
          to={`/agents/runs/${campaign.run_id}`}
          className="text-[13px] font-bold text-primary-ink no-underline"
        >
          View agent run <Arrow />
        </Link>
      </span>
    </AIHighlight>
  )
}
