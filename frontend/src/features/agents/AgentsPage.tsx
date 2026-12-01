import { Link } from 'react-router'
import {
  AIHighlight,
  Card,
  CardTitle,
  EmptyState,
  ErrorState,
  PageHeader,
  SkeletonCard,
  Tag,
} from '@/components/ui'
import { useActiveWorkspace } from '@/app/auth'
import { formatDateTime, formatNumber } from '@/lib/format'
import { can } from '@/lib/permissions'
import { useRuns } from '@/lib/queries'
import { RunStatusTag } from './RunStatusTag'
import { StartCampaign } from './StartCampaign'
import { INTENT_LABEL, formatCost, formatDuration } from './runStatus'
import { Arrow } from '@/components/ui/Arrow'

const AGENTS = [
  {
    n: '01',
    name: 'Brand Intelligence Agent',
    desc: 'Maintains approved brand voice, audience, product facts, and content rules using retrieved knowledge.',
    tag: 'RAG',
  },
  {
    n: '02',
    name: 'Content Strategy Agent',
    desc: 'Turns goals and audience context into content pillars, campaign themes, and briefs.',
    tag: 'LLM planning',
  },
  {
    n: '03',
    name: 'Content Creation Agent',
    desc: 'Drafts captions, scripts, carousel outlines, blog structures, and platform variants.',
    tag: 'LLM generation',
  },
  {
    n: '04',
    name: 'Creative Asset Agent',
    desc: 'Creates visual briefs and can call an approved image-generation service for draft assets.',
    tag: 'Multimodal tools',
  },
  {
    n: '05',
    name: 'Calendar & Campaign Agent',
    desc: 'Organizes drafts, proposes schedules, checks content balance, and manages approval states.',
    tag: 'Tool calling',
  },
  {
    n: '06',
    name: 'Performance Insights Agent',
    desc: 'Analyzes connected metrics, detects patterns, and proposes measurable content experiments.',
    tag: 'Analytics + LLM',
  },
]

function AgentCard({ n, name, desc, tag }: (typeof AGENTS)[number]) {
  return (
    <article className="rounded-md border border-line bg-paper p-[15px]">
      <small className="text-[11px] font-semibold tracking-[0.08em] text-primary">AGENT {n}</small>
      <h2 className="my-1.5 text-[13px] font-bold">{name}</h2>
      <p className="m-0 mb-2 text-[12.5px] text-muted">{desc}</p>
      <Tag>{tag}</Tag>
    </article>
  )
}

function RunHistory() {
  const ws = useActiveWorkspace()
  const { data, isPending, error, refetch } = useRuns()
  return (
    <Card className="mt-4">
      <CardTitle
        title="Run history"
        action={<span className="text-[11.5px] text-muted">Every workflow run, traced</span>}
      />
      {isPending && <SkeletonCard lines={4} className="border-0 p-0 shadow-none" />}
      {error && <ErrorState error={error} onRetry={() => void refetch()} />}
      {data && !data.length && (
        <EmptyState
          title="No runs yet"
          description="Start a campaign run above, or generate a post in the AI Content Studio."
          action={
            <Link to="/studio" className="text-[13px] font-bold text-primary-ink">
              Open studio <Arrow />
            </Link>
          }
        />
      )}
      {data && data.length > 0 && (
        <div role="table" aria-label="Agent runs" className="text-[12.5px]">
          <div
            role="row"
            className="hidden grid-cols-[2fr_1fr_1.2fr_1.4fr_0.7fr_0.8fr_0.7fr] gap-3 pb-2 text-[11.5px] font-semibold text-muted md:grid"
          >
            {['Run', 'Intent', 'Status', 'Started', 'Duration', 'Tokens', 'Cost'].map((h) => (
              <span key={h} role="columnheader">
                {h}
              </span>
            ))}
          </div>
          {data.map((r) => (
            <Link
              key={r.id}
              to={`/agents/runs/${r.id}`}
              role="row"
              className="grid grid-cols-2 gap-x-3 gap-y-1 border-t border-line py-2.5 text-ink no-underline hover:bg-primary-wash md:grid-cols-[2fr_1fr_1.2fr_1.4fr_0.7fr_0.8fr_0.7fr] md:items-center md:gap-y-0"
            >
              <span role="cell" className="col-span-2 truncate font-bold md:col-span-1">
                {r.title}
              </span>
              <span role="cell" className="text-muted">
                {INTENT_LABEL[r.intent]}
              </span>
              <span role="cell" className="justify-self-end md:justify-self-start">
                <RunStatusTag status={r.status} />
              </span>
              <span role="cell" className="text-muted">
                {formatDateTime(r.started_at, ws?.timezone)}
              </span>
              <span role="cell" className="justify-self-end md:justify-self-start">
                {formatDuration(r.duration_ms)}
              </span>
              <span role="cell" className="text-muted">
                {formatNumber(r.total_tokens)} tokens
              </span>
              <span role="cell" className="justify-self-end md:justify-self-start">
                {formatCost(r.cost_usd)}
              </span>
            </Link>
          ))}
        </div>
      )}
    </Card>
  )
}

export function AgentsPage() {
  const ws = useActiveWorkspace()
  return (
    <>
      <PageHeader
        eyebrow="Specialized intelligence, coordinated"
        title="CreatorFlow AI Agents"
        subtitle="Agents collaborate to move from brand context to reviewed content and insights."
        action={<Tag tone="sage">Human approval built in</Tag>}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 min-[950px]:grid-cols-3">
        {AGENTS.map((a) => (
          <AgentCard key={a.n} {...a} />
        ))}
      </div>
      <article className="mt-4 rounded-md border border-dashed border-line bg-paper p-[15px]">
        <small className="text-[11px] font-semibold tracking-[0.08em] text-muted">
          ROUTING NODE
        </small>
        <h2 className="my-1.5 text-[13px] font-bold">Supervisor (routing node)</h2>
        <p className="m-0 text-[12.5px] text-muted">
          6 specialist agents plus 1 supervisor: the supervisor reads the request, decides the
          intent (single post, campaign, insights) and routes work between specialists. It never
          writes content itself.
        </p>
      </article>
      <AIHighlight title="Orchestration layer — LangGraph:" className="mt-4">
        Brand context → strategy → content draft → policy and quality checks → human approval →
        scheduling → performance analysis.
      </AIHighlight>
      {can(ws?.role, 'content.create') && <StartCampaign />}
      <RunHistory />
    </>
  )
}
