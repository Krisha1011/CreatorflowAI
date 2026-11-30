import type { WorkflowRun } from '@/lib/types'

export const INTENT_LABEL: Record<WorkflowRun['intent'], string> = {
  single_post: 'Single post',
  campaign: 'Campaign',
  revise: 'Revision',
}

export const NODE_LABEL: Record<string, string> = {
  supervisor: 'Intake / Supervisor',
  brand_intelligence: 'Brand Intelligence',
  content_strategy: 'Content Strategy',
  content_creation: 'Content Creation',
  creative_asset: 'Creative Asset',
  validation: 'Validation',
  save_drafts: 'Save drafts',
  human_approval: 'Human approval',
  calendar: 'Calendar & Campaign',
  performance_insights: 'Performance Insights',
}

export function formatDuration(ms: number | null) {
  return ms === null ? '—' : `${(ms / 1000).toFixed(1)}s`
}

export function formatCost(usd: number) {
  return `$${usd.toFixed(3)}`
}
