import type { WorkflowRun } from '@/lib/types'

export const INTENT_LABEL: Record<WorkflowRun['intent'], string> = {
  single_post: 'Single post',
  campaign: 'Campaign',
  revise: 'Revision',
  onboarding: 'Onboarding',
  brand_update: 'Brand check',
  competitor_discovery: 'Finding competitors',
  competitor_insights: 'Analysing competitors',
}

/** The onboarding, brand-check and competitor agents' steps, in plain words. */
export const ONBOARDING_NODES: Record<string, string> = {
  collect_answers: 'Your answers',
  read_instagram: 'Reading Instagram',
  read_website: 'Reading your website',
  look_at_photos: 'Looking at your photos',
  assess_gaps: 'What else we need',
  draft_profile: 'Drafting your profile',
  check_draft: 'Checking the facts',
  human_confirm: 'Your check',
  brand_update: 'Brand check',
  // competitor discovery
  load_profile: 'Your brand',
  find_candidates: 'Searching for brands like yours',
  read_websites: 'Reading their websites',
  verify_accounts: 'Checking with Instagram',
  pick_official: 'Official accounts',
  score_and_save: 'Scoring and saving',
  // competitor insights
  load_insights: 'Your account and competitors',
  read_posts: 'Reading their posts',
  measure_posts: 'Counting what works',
  describe_posts: 'Looking at their posts',
  suggest_ideas: 'Post ideas for you',
  save_insights: 'Saving',
}

export const NODE_LABEL: Record<string, string> = {
  supervisor: 'Reading your brief',
  brand_intelligence: 'Checking your brand',
  content_strategy: 'Planning the content',
  content_creation: 'Writing',
  creative_asset: 'Making the image',
  validation: 'Checking the rules',
  save_drafts: 'Saving drafts',
  human_approval: 'Ready for a person to approve',
  calendar: 'Planning the calendar',
  performance_insights: 'Reading your results',
  ...ONBOARDING_NODES,
}

export function formatDuration(ms: number | null) {
  return ms === null ? '—' : `${(ms / 1000).toFixed(1)}s`
}

export function formatCost(usd: number) {
  return `$${usd.toFixed(3)}`
}
