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
/** Reels are made in the Reel editor, not from a written brief, so they aren't in FORMATS. */
export type ContentFormat = (typeof FORMATS)[number] | 'reel'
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
  status:
    | 'started'
    | 'progress'
    | 'completed'
    | 'failed'
    | 'waiting'
    | 'done'
    | 'awaiting_approval'
    | 'awaiting_input'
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
export type Campaign = Schemas['CampaignRead']
export type CampaignStatus = Campaign['status']
/** Where the campaign is in review: it is sent and decided as one package. */
export type CampaignReviewState = Campaign['review_state']
export type CampaignCreate = Schemas['CampaignCreate']
export type CampaignUpdate = Schemas['CampaignUpdate']

// ---------- overview & analytics (generated: real counts, no engagement yet) ----------
export type DashboardSummary = Schemas['DashboardRead']
export type ChannelActivity = Schemas['ChannelActivity']
export type PlatformActivity = Schemas['PlatformActivity']
export type Analytics = Schemas['AnalyticsRead']
export type Kpi = Schemas['Kpi']

// ---------- agents (generated, Phase 5) ----------
export type WorkflowRun = Schemas['RunRead']
export type RunStatus = WorkflowRun['status']
export type WorkflowStep = Schemas['StepRead']
export type WorkflowRunDetail = Schemas['RunDetail']
export type CampaignRunRequest = Schemas['CampaignRunIn']
export type SlotProposal = Schemas['SlotProposal']

// ---------- misc ----------
export type Notification = Omit<Schemas['NotificationRead'], 'kind'> & {
  kind:
    | 'review_needed'
    | 'published'
    | 'publish_failed'
    | 'post_due'
    | 'posts_today'
    | 'ingestion_ready'
}
export type PushStatus = Schemas['PushStatus']

// ---------- images (Phase 7) ----------
export type BrandAsset = Schemas['BrandAssetRead']
export type BrandVisual = Schemas['BrandVisual-Output']
export type BrandSuggestion = Schemas['BrandSuggestion']
export type AutofillInput = Schemas['AutofillIn']
export type PostImage = Schemas['PostImage']

export type Integrations = Schemas['Integrations']
export type SocialAccount = Schemas['AccountRead']
export type Usage = Schemas['UsageRead']

export interface Page<T> {
  items: T[]
  next_cursor: string | null
}

// ---------- onboarding ----------
export type Onboarding = Schemas['OnboardingRead']
export type OnboardingStatus = Onboarding['status']
export type OnboardingAnswers = Schemas['OnboardingAnswers']
export type DraftProfile = Schemas['DraftProfile-Output']
export type OnboardingQuestion = Schemas['Question']
export type OnboardingPhoto = Schemas['Photo']
export type ProductPick = Schemas['ProductPick']
export type BrandProposal = Schemas['ProposalRead']
export type Competitor = Schemas['CompetitorRead']
export type CompetitorList = Schemas['CompetitorList']
export type CompetitorInsights = Schemas['InsightsRead']
export type CompetitorInsight = Schemas['CompetitorInsight']
export type VsYou = Schemas['VsYou']
export type AccountStats = Schemas['AccountStats']
export type InsightPoint = Schemas['Point']
export type ContentIdea = Schemas['IdeaRead']
export type CompetitorMove = Schemas['Move']
