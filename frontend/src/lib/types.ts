/**
 * Hand-written API types. They mirror the backend contract in the build plan
 * and are replaced by OpenAPI-generated types in Phase 2.
 */

export type ID = string
export type ISODate = string

// ---------- auth & tenancy ----------
export type Role = 'owner' | 'editor' | 'reviewer' | 'viewer'

export interface User {
  id: ID
  name: string
  email: string
  avatar_url: string | null
}

export interface WorkspaceSummary {
  id: ID
  name: string
  slug: string
  role: Role
  timezone: string
}

export interface Me {
  user: User
  workspaces: WorkspaceSummary[]
}

export interface AuthTokens {
  access_token: string
  refresh_token: string
  token_type: 'bearer'
}

export interface LoginResponse extends AuthTokens {
  user: User
}

export interface Member {
  user: User
  role: Role
  joined_at: ISODate
}

// ---------- brands & knowledge ----------
export const PLATFORMS = ['instagram', 'linkedin', 'youtube', 'facebook'] as const
export type Platform = (typeof PLATFORMS)[number]

export interface Brand {
  id: ID
  workspace_id: ID
  name: string
  description: string
  industry: string | null
  website: string | null
  primary_platform: Platform
  created_at: ISODate
  updated_at: ISODate
}

export interface BrandGuidelines {
  id: ID
  brand_id: ID
  version: number
  voice: { tone: string; traits: string[] }
  audience: { segments: string[]; pain_points: string[] }
  words_to_use: string[]
  words_to_avoid: string[]
  claims_to_avoid: string[]
  platforms: Platform[]
  cta_style: string
  emoji_policy: 'none' | 'light' | 'expressive'
  hashtag_policy: string
  notes: string
  created_at: ISODate
}

export type KnowledgeStatus =
  'uploaded' | 'extracting' | 'chunking' | 'embedding' | 'ready' | 'failed'
export type DocType = 'guideline' | 'product' | 'faq' | 'past_post'

export interface KnowledgeDocument {
  id: ID
  brand_id: ID
  filename: string
  mime_type: string
  size_bytes: number
  doc_type: DocType
  status: KnowledgeStatus
  chunk_count: number
  error: string | null
  flagged_injection: boolean
  created_at: ISODate
}

export interface RetrievedChunk {
  chunk_id: ID
  document_id: ID
  filename: string
  section: string | null
  page: number | null
  score: number
  text: string
}

// ---------- content ----------
export const CONTENT_STATUSES = [
  'draft',
  'in_review',
  'approved',
  'scheduled',
  'published',
  'failed',
] as const
export type ContentStatus = (typeof CONTENT_STATUSES)[number]

/** MVP formats (ADR 0001); the others are Stretch and shown disabled. */
export const FORMATS = [
  'social_caption',
  'carousel_outline',
  'linkedin_post',
  'video_script',
  'blog_outline',
  'campaign_ideas',
] as const
export type ContentFormat = (typeof FORMATS)[number]
export const MVP_FORMATS: ContentFormat[] = ['social_caption', 'carousel_outline', 'linkedin_post']

export const TONES = [
  'Friendly and engaging',
  'Professional',
  'Bold and energetic',
  'Educational',
  'Storytelling',
] as const
export const GOALS = [
  'Engagement',
  'Brand awareness',
  'Lead generation',
  'Product promotion',
  'Education',
] as const

export interface DraftPayload {
  hook: string
  body: string
  cta: string
  hashtags: string[]
  visual_brief: string
  alt_text?: string
  slides?: { heading: string; text: string; visual_note: string }[]
}

export interface ValidationIssue {
  code: string
  message: string
  field?: string
}

export interface ValidationReport {
  errors: ValidationIssue[]
  warnings: ValidationIssue[]
  voice_score: number | null
}

export interface SourceRef {
  chunk_id: ID
  label: string
}

export interface ContentVersion {
  id: ID
  version: number
  payload: DraftPayload
  edited_by_user: boolean
  author: string
  model: string | null
  prompt_version: string | null
  guideline_version: number | null
  created_at: ISODate
}

export interface ContentItem {
  id: ID
  brand_id: ID
  campaign_id: ID | null
  title: string
  format: ContentFormat
  platform: Platform
  status: ContentStatus
  scheduled_at: ISODate | null
  published_url: string | null
  current: DraftPayload
  validation: ValidationReport
  sources: SourceRef[]
  review_comment: string | null
  updated_at: ISODate
  created_at: ISODate
}

export interface ContentDetail extends ContentItem {
  versions: ContentVersion[]
}

export interface GenerateRequest {
  brand_id: ID
  brief: string
  format: ContentFormat
  platform: Platform
  tone: string
  goal: string
}

export interface JobRef {
  job_id: ID
  run_id: ID
}

/** One server-sent event from /jobs/{id}/events. */
export interface JobEvent {
  run_id: ID
  node: string
  status: 'started' | 'completed' | 'failed' | 'done'
  message: string
  ts: ISODate
  content_id?: ID
}

// ---------- campaigns ----------
export const CAMPAIGN_OBJECTIVES = [
  'Brand awareness',
  'Engagement',
  'Lead generation',
  'Sales / conversion',
] as const
export type CampaignStatus = 'planning' | 'active' | 'needs_review' | 'completed' | 'archived'

export interface Campaign {
  id: ID
  brand_id: ID
  name: string
  objective: (typeof CAMPAIGN_OBJECTIVES)[number]
  audience_message: string
  start_date: ISODate
  end_date: ISODate
  channels: Platform[]
  status: CampaignStatus
  planned_count: number
  approved_count: number
  strategy: { pillars: string[]; content_mix: Record<string, number> } | null
  created_at: ISODate
}

export interface CampaignCreate {
  brand_id: ID
  name: string
  objective: Campaign['objective']
  audience_message: string
  start_date: ISODate
  end_date: ISODate
  channels: Platform[]
}

// ---------- analytics ----------
export interface Kpi {
  key: 'reach' | 'interactions' | 'saves' | 'link_clicks' | 'engagement_rate'
  label: string
  value: number
  change_pct: number | null
  unit?: '%'
}

export interface FormatPerformance {
  format: string
  engagement_rate: number
  posts: number
}

export interface ChannelPerformance {
  platform: Platform
  engagement_rate: number
  posts: number
}

export interface TimeseriesPoint {
  date: ISODate
  reach: number
  interactions: number
}

export interface Insight {
  id: ID
  finding: string
  evidence: { metric: string; value: string }[]
  confidence: 'low' | 'medium' | 'high'
  experiment: {
    hypothesis: string
    variant_a: string
    variant_b: string
    metric: string
    duration_days: number
    min_posts: number
  } | null
  source: 'seeded' | 'api'
}

export interface DashboardSummary {
  content_created: number
  content_created_change_pct: number
  scheduled: number
  scheduled_channels: number
  engagement_rate: number
  engagement_change_pct: number
  active_campaigns: number
  campaigns_need_review: number
  upcoming: ContentItem[]
  channels: ChannelPerformance[]
}

// ---------- agents ----------
export type RunStatus = 'queued' | 'running' | 'awaiting_approval' | 'completed' | 'failed'

export interface WorkflowStep {
  id: ID
  node: string
  status: 'completed' | 'failed' | 'running' | 'skipped'
  input_summary: string
  output_summary: string
  latency_ms: number
  tokens_in: number
  tokens_out: number
  error: string | null
  started_at: ISODate
}

export interface WorkflowRun {
  id: ID
  intent: 'single_post' | 'campaign' | 'insights' | 'repurpose'
  status: RunStatus
  brand_id: ID
  title: string
  started_at: ISODate
  duration_ms: number | null
  total_tokens: number
  cost_usd: number
  trace_id: string
}

export interface WorkflowRunDetail extends WorkflowRun {
  steps: WorkflowStep[]
}

// ---------- misc ----------
export interface Notification {
  id: ID
  kind: 'review_needed' | 'published' | 'publish_failed' | 'ingestion_ready'
  message: string
  link: string | null
  read: boolean
  created_at: ISODate
}

export interface ConnectedAccount {
  platform: Platform
  handle: string | null
  connected: boolean
  simulated: boolean
}

export interface Usage {
  period: string
  llm_calls: number
  tokens: number
  cost_usd: number
  budget_usd: number
  generations: number
}

export interface Page<T> {
  items: T[]
  next_cursor: string | null
}
