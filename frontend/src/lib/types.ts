/**
 * API types. Auth, workspaces and brands come from the backend's OpenAPI spec
 * (`npm run gen:api` -> api-schema.d.ts). The rest are hand-written until their
 * backend modules land; then they switch to generated types the same way.
 */
import type { components } from './api-schema'

type Schemas = components['schemas']

export type ID = string
export type ISODate = string

// ---------- auth & tenancy (generated) ----------
export type Role = Schemas['Role']
export type User = Schemas['UserRead']
export type WorkspaceSummary = Schemas['WorkspaceSummary']
export type Me = Schemas['MeOut']
export type AuthTokens = Omit<Schemas['LoginOut'], 'user'>
export type LoginResponse = Schemas['LoginOut']
export type Member = Schemas['MemberRead']
export type SignupRequest = Schemas['SignupIn']
export type Invitation = Schemas['InvitationRead']
export type InvitationIssued = Schemas['InvitationIssued']
export type InvitationPreview = Schemas['InvitationPreview']
export type InviteRole = Schemas['InvitationCreate']['role']

// ---------- brands (generated) & knowledge ----------
export const PLATFORMS = ['instagram', 'linkedin', 'youtube', 'facebook'] as const
export type Platform = (typeof PLATFORMS)[number]

export type Brand = Schemas['BrandRead']
export type BrandGuidelines = Schemas['GuidelinesRead']
export type GuidelinesInput = Schemas['GuidelinesIn']

// Knowledge (generated, Phase 3)
export type KnowledgeDocument = Schemas['KnowledgeDocumentRead']
export type KnowledgeStatus = KnowledgeDocument['status']
export type DocType = KnowledgeDocument['doc_type']
export type RetrievedChunk = Schemas['RetrievedChunkRead']
export type KnowledgeAnswer = Schemas['AskOut']
export type AnswerSource = Schemas['AskSource']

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

// Content (generated, Phase 4)
export type DraftPayload = Schemas['DraftPayload-Output']
export type DraftPayloadInput = Schemas['DraftPayload-Input']
export type ValidationIssue = Schemas['ValidationIssue']
export type ValidationReport = Schemas['ValidationReport']
export type SourceRef = Schemas['SourceRef']
export type ContentVersion = Schemas['ContentVersionRead']
export type ContentItem = Schemas['ContentRead']
export type ContentDetail = Schemas['ContentDetail']
export type GenerateRequest = Schemas['GenerateIn']
export type JobRef = Schemas['JobRef']

/** One server-sent event from /workflows/runs/{id}/events (or /jobs/{id}/events). */
export interface JobEvent {
  run_id: ID
  node: string
  /** progress = a step's message changed; waiting = paused for human approval. */
  status: 'started' | 'progress' | 'completed' | 'failed' | 'waiting' | 'done' | 'awaiting_approval'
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

// ---------- agents (generated, Phase 5) ----------
export type WorkflowRun = Schemas['RunRead']
export type RunStatus = WorkflowRun['status']
export type WorkflowStep = Schemas['StepRead']
export type WorkflowRunDetail = Schemas['RunDetail']
export type CampaignRunRequest = Schemas['CampaignRunIn']
export type SlotProposal = Schemas['SlotProposal']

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
