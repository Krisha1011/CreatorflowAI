/**
 * Shared TanStack Query hooks. Every feature uses these so cache keys and
 * invalidation stay consistent. Keys start with the workspace id, so switching
 * workspace never shows another workspace's cached data.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useWorkspaceStore } from '@/app/workspace'
import { api, qs } from './api'
import type {
  Brand,
  BrandGuidelines,
  Analytics,
  BrandAsset,
  Campaign,
  CampaignCreate,
  Integrations,
  BrandProposal,
  Competitor,
  CompetitorList,
  CompetitorInsights,
  VsYou,
  ContentIdea,
  BrandSuggestion,
  DraftProfile,
  Onboarding,
  OnboardingAnswers,
  ProductPick,
  AutofillInput,
  ContentDetail,
  ContentItem,
  ContentStatus,
  DashboardSummary,
  DraftPayload,
  GenerateRequest,
  Invitation,
  InvitationIssued,
  InvitationPreview,
  InviteRole,
  JobRef,
  KnowledgeDocument,
  Member,
  Role,
  Notification,
  Page,
  PushStatus,
  RetrievedChunk,
  Usage,
  User,
  WorkflowRun,
  WorkflowRunDetail,
  RunStatus,
} from './types'

function useWs() {
  return useWorkspaceStore((s) => s.workspaceId)
}

export const keys = {
  all: (ws: string | null) => ['ws', ws] as const,
  brands: (ws: string | null) => ['ws', ws, 'brands'] as const,
  brand: (ws: string | null, id: string) => ['ws', ws, 'brands', id] as const,
  guidelines: (ws: string | null, id: string) => ['ws', ws, 'brands', id, 'guidelines'] as const,
  knowledge: (ws: string | null, id: string) => ['ws', ws, 'brands', id, 'knowledge'] as const,
  brandAssets: (ws: string | null, id: string) => ['ws', ws, 'brands', id, 'assets'] as const,
  content: (ws: string | null) => ['ws', ws, 'content'] as const,
  contentList: (ws: string | null, f: object) => ['ws', ws, 'content', 'list', f] as const,
  contentItem: (ws: string | null, id: string) => ['ws', ws, 'content', 'item', id] as const,
  calendar: (ws: string | null, f: object) => ['ws', ws, 'content', 'calendar', f] as const,
  campaigns: (ws: string | null) => ['ws', ws, 'campaigns'] as const,
  campaign: (ws: string | null, id: string) => ['ws', ws, 'campaigns', id] as const,
  dashboard: (ws: string | null) => ['ws', ws, 'dashboard'] as const,
  analytics: (ws: string | null, part: string, f?: object) =>
    ['ws', ws, 'analytics', part, f] as const,
  runs: (ws: string | null) => ['ws', ws, 'runs'] as const,
  run: (ws: string | null, id: string) => ['ws', ws, 'runs', id] as const,
  notifications: (ws: string | null) => ['ws', ws, 'notifications'] as const,
  members: (ws: string | null) => ['ws', ws, 'members'] as const,
  invitations: (ws: string | null) => ['ws', ws, 'invitations'] as const,
  integrations: (ws: string | null) => ['ws', ws, 'integrations'] as const,
  usage: (ws: string | null) => ['ws', ws, 'usage'] as const,
}

// ---------------- brands ----------------
export function useBrands() {
  const ws = useWs()
  return useQuery({
    queryKey: keys.brands(ws),
    queryFn: () => api.get<Page<Brand>>('/brands').then((p) => p.items),
    enabled: !!ws,
  })
}

/** The active brand: the one picked in the store, else the workspace's first. */
export function useActiveBrand() {
  const brandId = useWorkspaceStore((s) => s.brandId)
  const brands = useBrands()
  const brand = brands.data?.find((b) => b.id === brandId) ?? brands.data?.[0] ?? null
  return { ...brands, brand }
}

export function useBrand(id: string | undefined) {
  const ws = useWs()
  return useQuery({
    queryKey: keys.brand(ws, id ?? ''),
    queryFn: () => api.get<Brand>(`/brands/${id}`),
    enabled: !!ws && !!id,
  })
}

export function useUpdateBrand(id: string) {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: Partial<Brand>) => api.put<Brand>(`/brands/${id}`, body),
    onSuccess: (b) => {
      qc.setQueryData(keys.brand(ws, id), b)
      void qc.invalidateQueries({ queryKey: keys.brands(ws) })
    },
  })
}

export function useGuidelines(brandId: string | undefined) {
  const ws = useWs()
  return useQuery({
    queryKey: keys.guidelines(ws, brandId ?? ''),
    queryFn: () => api.get<BrandGuidelines>(`/brands/${brandId}/guidelines`),
    enabled: !!ws && !!brandId,
  })
}

export type GuidelinesInput = Omit<BrandGuidelines, 'id' | 'brand_id' | 'version' | 'created_at'>

export function useSaveGuidelines(brandId: string) {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: GuidelinesInput) =>
      api.put<BrandGuidelines>(`/brands/${brandId}/guidelines`, body),
    onSuccess: (g) => qc.setQueryData(keys.guidelines(ws, brandId), g),
  })
}

export function useKnowledge(brandId: string | undefined) {
  const ws = useWs()
  return useQuery({
    queryKey: keys.knowledge(ws, brandId ?? ''),
    queryFn: () =>
      api.get<Page<KnowledgeDocument>>(`/brands/${brandId}/knowledge`).then((p) => p.items),
    enabled: !!ws && !!brandId,
    // Poll while any document is still being ingested.
    refetchInterval: (q) =>
      q.state.data?.some((d) => !['ready', 'failed'].includes(d.status)) ? 1500 : false,
  })
}

export function useUploadKnowledge(brandId: string) {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ file, docType }: { file: File; docType: KnowledgeDocument['doc_type'] }) => {
      const form = new FormData()
      form.append('file', file)
      form.append('doc_type', docType)
      return api.post<KnowledgeDocument>(`/brands/${brandId}/knowledge`, form)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.knowledge(ws, brandId) }),
  })
}

// ---------------- brand images (logo, product photos) ----------------
/** Owner: read the website / Instagram / a sentence and suggest a profile (not saved). */
export function useBrandAutofill(brandId: string) {
  return useMutation({
    mutationFn: (body: AutofillInput) =>
      api.post<BrandSuggestion>(`/brands/${brandId}/autofill`, body),
  })
}

/** Owner: save the logo the auto-fill found. */
export function useLogoFromUrl(brandId: string) {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (url: string) => api.post<BrandAsset>(`/brands/${brandId}/autofill/logo`, { url }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.brandAssets(ws, brandId) }),
  })
}

export function useBrandAssets(brandId: string | undefined) {
  const ws = useWs()
  return useQuery({
    queryKey: keys.brandAssets(ws, brandId ?? ''),
    queryFn: () =>
      api.get<{ items: BrandAsset[] }>(`/brands/${brandId}/assets`).then((r) => r.items),
    enabled: !!ws && !!brandId,
  })
}

export function useUploadBrandAsset(brandId: string) {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ file, kind, name }: { file: File; kind: BrandAsset['kind']; name?: string }) => {
      const form = new FormData()
      form.append('file', file)
      form.append('kind', kind)
      form.append('name', name ?? '')
      return api.post<BrandAsset>(`/brands/${brandId}/assets`, form)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.brandAssets(ws, brandId) }),
  })
}

export function useRenameBrandAsset(brandId: string) {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      api.patch<BrandAsset>(`/brand-assets/${id}`, { name }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.brandAssets(ws, brandId) }),
  })
}

export function useDeleteBrandAsset(brandId: string) {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/brand-assets/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.brandAssets(ws, brandId) }),
  })
}

/** Remake a post's images (or one carousel slide's) in the background. */
export interface RegenerateImagesVars {
  id: string
  slot?: number
  /** What should change, in the team's words ("darker background, add marigolds"). */
  feedback?: string
  /** "edit" changes the current image; "new" makes a fresh scene (the default). */
  mode?: 'new' | 'edit'
}

export function useRegenerateImages() {
  const invalidate = useInvalidateContent()
  return useMutation({
    mutationFn: ({ id, slot, feedback, mode }: RegenerateImagesVars) =>
      api.post<ContentDetail>(`/content/${id}/images/regenerate`, {
        ...(slot === undefined ? {} : { slot }),
        ...(feedback?.trim() ? { feedback: feedback.trim() } : {}),
        ...(mode ? { mode } : {}),
      }),
    onSuccess: (item) => invalidate(item),
  })
}

/** Bring back an earlier version of one of the post's images. */
export function useRestoreImage() {
  const invalidate = useInvalidateContent()
  return useMutation({
    mutationFn: ({ id, imageId }: { id: string; imageId: string }) =>
      api.post<ContentDetail>(`/content/${id}/images/${imageId}/restore`),
    onSuccess: (item) => invalidate(item),
  })
}

export function useDeleteKnowledge(brandId: string) {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (docId: string) => api.delete(`/knowledge/${docId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.knowledge(ws, brandId) }),
  })
}

export function useKnowledgeSearch(brandId: string) {
  return useMutation({
    mutationFn: (query: string) =>
      api
        .post<{ items: RetrievedChunk[] }>(`/brands/${brandId}/knowledge/search`, { query })
        .then((r) => r.items),
  })
}

// ---------------- content ----------------
export interface ContentFilter {
  status?: ContentStatus[]
  campaign_id?: string
  brand_id?: string
}

export function useContentList(filter: ContentFilter = {}) {
  const ws = useWs()
  return useQuery({
    queryKey: keys.contentList(ws, filter),
    queryFn: () =>
      api
        .get<Page<ContentItem>>(
          `/content${qs({ status: filter.status?.join(','), campaign_id: filter.campaign_id, brand_id: filter.brand_id })}`,
        )
        .then((p) => p.items),
    enabled: !!ws,
  })
}

export function useContent(id: string | null | undefined) {
  const ws = useWs()
  return useQuery({
    queryKey: keys.contentItem(ws, id ?? ''),
    queryFn: () => api.get<ContentDetail>(`/content/${id}`),
    enabled: !!ws && !!id,
    // Regenerate runs in the background: follow it until the new image is in.
    refetchInterval: (q) => (q.state.data?.image_pending ? 2000 : false),
  })
}

/** Invalidate everything that shows content (lists, calendar, dashboard, campaigns). */
export function useInvalidateContent() {
  const ws = useWs()
  const qc = useQueryClient()
  return (item?: ContentDetail | ContentItem) => {
    // Only a full detail (with versions) may replace the editor's cached item; list-shaped
    // responses (e.g. from the calendar) just trigger the refetch below.
    if (item && 'versions' in item) qc.setQueryData(keys.contentItem(ws, item.id), item)
    void qc.invalidateQueries({ queryKey: keys.content(ws) })
    void qc.invalidateQueries({ queryKey: keys.dashboard(ws) })
    void qc.invalidateQueries({ queryKey: keys.campaigns(ws) })
  }
}

/** Delete a post that hasn't gone out yet (drafts, sent-back, scheduled). */
export function useDeleteContent() {
  const ws = useWs()
  const qc = useQueryClient()
  const invalidate = useInvalidateContent()
  return useMutation({
    mutationFn: (id: string) => api.delete(`/content/${id}`),
    onSuccess: (_void, id) => {
      qc.removeQueries({ queryKey: keys.contentItem(ws, id) })
      // Lists, the calendar (under content), Home and campaigns refetch.
      invalidate()
    },
  })
}

export function useEditContent(id: string) {
  const invalidate = useInvalidateContent()
  return useMutation({
    mutationFn: (body: { title?: string; payload?: DraftPayload }) =>
      api.patch<ContentDetail>(`/content/${id}`, body),
    onSuccess: invalidate,
  })
}

export type ContentAction =
  'submit' | 'approve' | 'request-changes' | 'schedule' | 'unschedule' | 'retry'

export function useContentAction() {
  const invalidate = useInvalidateContent()
  return useMutation({
    mutationFn: ({
      id,
      action,
      comment,
    }: {
      id: string
      action: ContentAction
      comment?: string
    }) => api.post<ContentDetail>(`/content/${id}/${action}`, comment ? { comment } : {}),
    onSuccess: invalidate,
  })
}

/** Hand-off: the post was shared from a phone; mark it published (with its link). */
export function useMarkPosted() {
  const invalidate = useInvalidateContent()
  return useMutation({
    mutationFn: ({ id, url }: { id: string; url?: string }) =>
      api.post<ContentDetail>(`/content/${id}/posted`, url ? { url } : {}),
    onSuccess: invalidate,
  })
}

/** Editor: let the AI rewrite a sent-back draft from the reviewer's comment. */
export function useReviseWithAI() {
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note?: string }) =>
      api.post<JobRef>(`/content/${id}/revise`, note ? { note } : {}),
  })
}

export function useGenerate() {
  return useMutation({
    mutationFn: (req: GenerateRequest) => api.post<JobRef>('/content/generate', req),
  })
}

// ---------------- calendar ----------------
export interface CalendarFilter {
  from: string
  to: string
  platform?: string
  campaign_id?: string
}

export function useCalendar(filter: CalendarFilter) {
  const ws = useWs()
  return useQuery({
    queryKey: keys.calendar(ws, filter),
    queryFn: () => api.get<Page<ContentItem>>(`/calendar${qs({ ...filter })}`).then((p) => p.items),
    enabled: !!ws,
  })
}

export function useReschedule() {
  const invalidate = useInvalidateContent()
  return useMutation({
    mutationFn: ({ id, scheduled_at }: { id: string; scheduled_at: string }) =>
      api.patch<ContentItem>(`/calendar/${id}`, { scheduled_at }),
    onSuccess: (item) => invalidate(item),
  })
}

export function useAddCalendarItem() {
  const invalidate = useInvalidateContent()
  return useMutation({
    mutationFn: (body: {
      brand_id: string
      title: string
      platform: ContentItem['platform']
      format: ContentItem['format']
      scheduled_at: string
      campaign_id?: string | null
    }) => api.post<ContentItem>('/calendar', body),
    onSuccess: () => invalidate(),
  })
}

// ---------------- campaigns ----------------
export function useCampaigns() {
  const ws = useWs()
  return useQuery({
    queryKey: keys.campaigns(ws),
    queryFn: () => api.get<Page<Campaign>>('/campaigns').then((p) => p.items),
    enabled: !!ws,
  })
}

export function useCampaign(id: string | undefined) {
  const ws = useWs()
  return useQuery({
    queryKey: keys.campaign(ws, id ?? ''),
    queryFn: () => api.get<Campaign>(`/campaigns/${id}`),
    // Follow the agents while they draft this campaign's posts.
    refetchInterval: (q) =>
      q.state.data?.run_status === 'queued' || q.state.data?.run_status === 'running'
        ? 2000
        : false,
    enabled: !!ws && !!id,
  })
}

export function useGenerateOutline() {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      posts = 5,
      useDocuments = true,
    }: {
      id: string
      posts?: number
      useDocuments?: boolean
    }) => api.post<Campaign>(`/campaigns/${id}/generate`, { posts, use_documents: useDocuments }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.campaigns(ws) })
      void qc.invalidateQueries({ queryKey: keys.runs(ws) })
    },
  })
}

export function useScheduleRun() {
  const invalidate = useInvalidateContent()
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.post<WorkflowRunDetail>(`/workflows/runs/${id}/schedule`),
    onSuccess: () => {
      invalidate()
      void qc.invalidateQueries({ queryKey: keys.runs(ws) })
    },
  })
}

function useInvalidateCampaignWork() {
  const ws = useWs()
  const qc = useQueryClient()
  const invalidate = useInvalidateContent()
  return () => {
    invalidate()
    void qc.invalidateQueries({ queryKey: keys.runs(ws) })
    void qc.invalidateQueries({ queryKey: keys.notifications(ws) })
  }
}

/** Editor: send every draft of the campaign for review as one package. */
export function useSubmitCampaign() {
  const invalidate = useInvalidateCampaignWork()
  return useMutation({
    mutationFn: (id: string) => api.post<Campaign>(`/campaigns/${id}/submit`),
    onSuccess: invalidate,
  })
}

/** Reviewer/owner: approve the whole campaign, or send all of it back with one comment. */
export function useCampaignDecision() {
  const invalidate = useInvalidateCampaignWork()
  return useMutation({
    mutationFn: ({
      id,
      action,
      comment,
    }: {
      id: string
      action: 'approve' | 'request-changes'
      comment?: string
    }) => api.post<Campaign>(`/campaigns/${id}/${action}`, comment ? { comment } : {}),
    onSuccess: invalidate,
  })
}

export function useCreateCampaign() {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: CampaignCreate) => api.post<Campaign>('/campaigns', body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.campaigns(ws) })
      void qc.invalidateQueries({ queryKey: keys.content(ws) })
      void qc.invalidateQueries({ queryKey: keys.dashboard(ws) })
    },
  })
}

// ---------------- dashboard & analytics ----------------
export function useDashboard() {
  const ws = useWs()
  return useQuery({
    queryKey: keys.dashboard(ws),
    queryFn: () => api.get<DashboardSummary>('/dashboard/summary'),
    enabled: !!ws,
  })
}

/** Real activity for the period: created/approved/published, review time, AI usage. */
export function useAnalytics(days: number) {
  const ws = useWs()
  return useQuery({
    queryKey: keys.analytics(ws, 'activity', { days }),
    queryFn: () => api.get<Analytics>(`/analytics${qs({ days })}`),
    enabled: !!ws,
  })
}

// ---------------- agents ----------------
const ACTIVE_RUN: RunStatus[] = ['queued', 'running']

export function useRuns(filter: { status?: RunStatus[] } = {}) {
  const ws = useWs()
  return useQuery({
    queryKey: [...keys.runs(ws), filter.status?.join(',') ?? 'all'],
    queryFn: () =>
      api
        .get<Page<WorkflowRun>>(`/workflows/runs${qs({ status: filter.status?.join(',') })}`)
        .then((p) => p.items),
    enabled: !!ws,
    // Keep the history fresh while something is still running.
    refetchInterval: (q) =>
      q.state.data?.some((r) => ACTIVE_RUN.includes(r.status)) ? 3000 : false,
  })
}

export function useRun(id: string | undefined) {
  const ws = useWs()
  return useQuery({
    queryKey: keys.run(ws, id ?? ''),
    queryFn: () => api.get<WorkflowRunDetail>(`/workflows/runs/${id}`),
    enabled: !!ws && !!id,
    // Poll while the agents work; stop once it finishes or pauses for approval.
    refetchInterval: (q) =>
      q.state.data && ACTIVE_RUN.includes(q.state.data.status) ? 1500 : false,
  })
}

function useInvalidateRuns() {
  const ws = useWs()
  const qc = useQueryClient()
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: keys.runs(ws) }),
      qc.invalidateQueries({ queryKey: ['ws', ws, 'content'] }),
    ])
}

export function useRunDecision() {
  const invalidate = useInvalidateRuns()
  return useMutation({
    mutationFn: ({
      id,
      action,
      comment,
    }: {
      id: string
      action: 'approve' | 'request-changes'
      comment?: string
    }) =>
      api.post<WorkflowRunDetail>(`/workflows/runs/${id}/${action}`, comment ? { comment } : {}),
    onSuccess: invalidate,
  })
}

// ---------------- notifications & settings ----------------
export function useNotifications() {
  const ws = useWs()
  return useQuery({
    queryKey: keys.notifications(ws),
    queryFn: () => api.get<{ items: Notification[]; unread: number }>('/notifications'),
    enabled: !!ws,
    refetchInterval: 60_000,
  })
}

export function useMarkNotificationsRead() {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.post('/notifications/read'),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.notifications(ws) }),
  })
}

/** Phone notifications: the server's public key and how many of my devices get them. */
export function usePushStatus() {
  const ws = useWs()
  return useQuery({
    queryKey: ['push'],
    queryFn: () => api.get<PushStatus>('/notifications/push'),
    enabled: !!ws,
  })
}

export function usePushSubscription() {
  const qc = useQueryClient()
  const done = () => qc.invalidateQueries({ queryKey: ['push'] })
  return {
    subscribe: useMutation({
      mutationFn: (sub: PushSubscriptionJSON) => api.post('/notifications/push/subscribe', sub),
      onSuccess: done,
    }),
    unsubscribe: useMutation({
      mutationFn: (endpoint: string) => api.post('/notifications/push/unsubscribe', { endpoint }),
      onSuccess: done,
    }),
    test: useMutation({
      mutationFn: () => api.post<{ sent: number }>('/notifications/push/test'),
    }),
  }
}

export function useMembers() {
  const ws = useWs()
  return useQuery({
    queryKey: keys.members(ws),
    queryFn: () => api.get<{ items: Member[] }>('/workspace/members').then((r) => r.items),
    enabled: !!ws,
  })
}

// ---------------- team: invitations & members ----------------
export function useInvitations(enabled = true) {
  const ws = useWs()
  return useQuery({
    queryKey: keys.invitations(ws),
    queryFn: () => api.get<{ items: Invitation[] }>('/workspace/invitations').then((r) => r.items),
    enabled: !!ws && enabled,
  })
}

function useInvalidateTeam() {
  const ws = useWs()
  const qc = useQueryClient()
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: keys.invitations(ws) }),
      qc.invalidateQueries({ queryKey: keys.members(ws) }),
    ])
}

export function useInvite() {
  const invalidate = useInvalidateTeam()
  return useMutation({
    mutationFn: (body: { email: string; role: InviteRole }) =>
      api.post<InvitationIssued>('/workspace/invitations', body),
    onSuccess: invalidate,
  })
}

export function useResendInvite() {
  const invalidate = useInvalidateTeam()
  return useMutation({
    mutationFn: (id: string) => api.post<InvitationIssued>(`/workspace/invitations/${id}/resend`),
    onSuccess: invalidate,
  })
}

export function useRevokeInvite() {
  const invalidate = useInvalidateTeam()
  return useMutation({
    mutationFn: (id: string) => api.delete(`/workspace/invitations/${id}`),
    onSuccess: invalidate,
  })
}

export function useChangeRole() {
  const invalidate = useInvalidateTeam()
  return useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: Role }) =>
      api.patch<Member>(`/workspace/members/${userId}`, { role }),
    onSuccess: invalidate,
  })
}

export function useRemoveMember() {
  const invalidate = useInvalidateTeam()
  return useMutation({
    mutationFn: (userId: string) => api.delete(`/workspace/members/${userId}`),
    onSuccess: invalidate,
  })
}

/** Public: what an invite link is for (works signed in or out). */
export function useInvitePreview(token: string) {
  return useQuery({
    queryKey: ['invite', token],
    queryFn: () => api.get<InvitationPreview>(`/invitations/${token}`),
    retry: false,
  })
}

export function useUpdateProfile() {
  return useMutation({ mutationFn: (body: { name: string }) => api.patch<User>('/me', body) })
}

export function useIntegrations() {
  const ws = useWs()
  return useQuery({
    queryKey: keys.integrations(ws),
    queryFn: () => api.get<Integrations>('/integrations'),
    enabled: !!ws,
  })
}

/** The connected Instagram account that posts by itself, if any (null = phone hand-off). */
export function useInstagramAccount() {
  const ig = useIntegrations().data?.instagram
  return ig?.available ? (ig.account ?? null) : null
}

/** Owner: start Meta's login; resolves with the link to send the browser to. */
/** The Meta login link; after it, Meta returns to Settings or to the onboarding wizard. */
export function useConnectInstagram(returnTo: 'settings' | 'onboarding' = 'settings') {
  return useMutation({
    mutationFn: () =>
      api.post<{ url: string }>('/integrations/instagram/connect', {
        back_to: window.location.origin,
        return_to: returnTo,
      }),
  })
}

export function useDisconnectInstagram() {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.delete<void>('/integrations/instagram'),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.integrations(ws) }),
  })
}

/** Owner: post it to the connected Instagram account now. */
export function usePostToInstagram() {
  const invalidate = useInvalidateContent()
  return useMutation({
    mutationFn: (id: string) => api.post<ContentDetail>(`/integrations/instagram/posts/${id}`),
    onSuccess: invalidate,
  })
}

export function useSetImageLimit() {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (limit: number) => api.put<Usage>('/usage/image-limit', { limit }),
    onSuccess: (u) => qc.setQueryData(keys.usage(ws), u),
  })
}

export function useSetReelLimit() {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (limit: number) => api.put<Usage>('/usage/reel-limit', { limit }),
    onSuccess: (u) => qc.setQueryData(keys.usage(ws), u),
  })
}

export function useUsage() {
  const ws = useWs()
  return useQuery({
    queryKey: keys.usage(ws),
    queryFn: () => api.get<Usage>('/usage'),
    enabled: !!ws,
  })
}

// ---------- onboarding ----------
const onboardingKey = (ws: string | null) => ['ws', ws, 'onboarding'] as const

/** Owner: where onboarding is. While the agent works, ask again every 2 seconds. */
export function useOnboarding(enabled = true) {
  const ws = useWs()
  return useQuery({
    queryKey: onboardingKey(ws),
    queryFn: () => api.get<Onboarding>('/onboarding'),
    enabled: !!ws && enabled,
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 2000 : false),
  })
}

function useOnboardingStep<T>(path: string) {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: T) => api.post<Onboarding>(`/onboarding/${path}`, body),
    onSuccess: (data) => {
      qc.setQueryData(onboardingKey(ws), data)
      void qc.invalidateQueries({ queryKey: ['ws', ws, 'brands'] })
    },
  })
}

export const useStartOnboarding = () => useOnboardingStep<OnboardingAnswers>('start')
export const useAnswerOnboarding = () =>
  useOnboardingStep<{ answers: Record<string, string>; products: ProductPick[] }>('answers')
export const useConfirmOnboarding = () =>
  useOnboardingStep<{ draft: DraftProfile; products: ProductPick[] }>('confirm')
export const useSkipOnboarding = () => useOnboardingStep<Record<string, never>>('skip')

// ---------- brand change proposals ----------
const proposalsKey = (ws: string | null, brandId: string) =>
  ['ws', ws, 'brands', brandId, 'proposals'] as const

export function useProposals(brandId: string, enabled = true) {
  const ws = useWs()
  return useQuery({
    queryKey: proposalsKey(ws, brandId),
    queryFn: () => api.get<{ items: BrandProposal[] }>(`/brands/${brandId}/proposals`),
    select: (d) => d.items,
    enabled: !!ws && enabled,
  })
}

/** Accept or dismiss one proposal; accepting changes the brand, so refresh it too. */
export function useDecideProposal(brandId: string) {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'accept' | 'dismiss' }) =>
      api.post<BrandProposal>(`/brands/${brandId}/proposals/${id}/${action}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['ws', ws, 'brands'] }),
  })
}

// ---------- competitors ----------
const competitorsKey = (ws: string | null, brandId: string) =>
  ['ws', ws, 'brands', brandId, 'competitors'] as const

/** Followed and suggested competitors. While a discovery run works, ask every 3 seconds. */
export function useCompetitors(brandId: string | undefined, enabled = true) {
  const ws = useWs()
  return useQuery({
    queryKey: competitorsKey(ws, brandId ?? ''),
    queryFn: () => api.get<CompetitorList>(`/brands/${brandId}/competitors`),
    enabled: !!ws && !!brandId && enabled,
    refetchInterval: (q) => {
      const status = q.state.data?.run?.status
      return status === 'queued' || status === 'running' ? 3000 : false
    },
  })
}

function useCompetitorsRefresh(brandId: string) {
  const ws = useWs()
  const qc = useQueryClient()
  return () => void qc.invalidateQueries({ queryKey: competitorsKey(ws, brandId) })
}

/** Find competitors again (optionally in another market). */
export function useDiscoverCompetitors(brandId: string) {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (market: string) =>
      api.post<CompetitorList>(`/brands/${brandId}/competitors/discover`, { market }),
    onSuccess: (data) => qc.setQueryData(competitorsKey(ws, brandId), data),
  })
}

/** Add one by Instagram username or website; it's checked straight away. */
export function useAddCompetitor(brandId: string) {
  const refresh = useCompetitorsRefresh(brandId)
  return useMutation({
    mutationFn: (body: { username?: string; website?: string }) =>
      api.post<Competitor>(`/brands/${brandId}/competitors`, body),
    onSuccess: refresh,
  })
}

/** Follow, dismiss or move back to suggestions. */
export function useUpdateCompetitor(brandId: string) {
  const refresh = useCompetitorsRefresh(brandId)
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: Competitor['status'] }) =>
      api.patch<Competitor>(`/brands/${brandId}/competitors/${id}`, { status }),
    onSuccess: refresh,
  })
}

export function useRemoveCompetitor(brandId: string) {
  const refresh = useCompetitorsRefresh(brandId)
  return useMutation({
    mutationFn: (id: string) => api.delete<void>(`/brands/${brandId}/competitors/${id}`),
    onSuccess: refresh,
  })
}

// ---------- competitor insights and post ideas ----------
// Under the competitors key, so following or dropping one refreshes the insights too.
const insightsKey = (ws: string | null, brandId: string) =>
  [...competitorsKey(ws, brandId), 'insights'] as const

/** What the followed competitors post, the gaps with our account, and post ideas. While an
 * analysis runs, ask every 3 seconds. */
export function useCompetitorInsights(brandId: string | undefined, enabled = true) {
  const ws = useWs()
  return useQuery({
    queryKey: insightsKey(ws, brandId ?? ''),
    queryFn: () => api.get<CompetitorInsights>(`/brands/${brandId}/competitors/insights`),
    enabled: !!ws && !!brandId && enabled,
    refetchInterval: (q) => {
      const status = q.state.data?.run?.status
      return status === 'queued' || status === 'running' ? 3000 : false
    },
  })
}

/** A pair picked on the Compare page (one of their photos or carousels, one of ours), read
 * by the AI. The server saves it, so asking again is free; a new analysis numbers the posts
 * afresh, hence `analysedAt` in the key. */
export function useComparePair(
  brandId: string | undefined,
  competitorId: string,
  theirPost: number,
  yourPost: number | undefined,
  analysedAt: string | null | undefined,
  enabled = true,
) {
  const ws = useWs()
  return useQuery({
    queryKey: [
      'competitor-pair',
      ws,
      brandId,
      competitorId,
      analysedAt ?? '',
      theirPost,
      yourPost,
    ] as const,
    queryFn: () =>
      api.post<VsYou>(`/brands/${brandId}/competitors/${competitorId}/compare`, {
        their_post: theirPost,
        your_post: yourPost,
      }),
    enabled: !!ws && !!brandId && yourPost != null && enabled,
    staleTime: Infinity,
    retry: false,
  })
}

/** Read the followed competitors' latest posts and suggest ideas (owner). */
export function useAnalyseCompetitors(brandId: string) {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.post<CompetitorInsights>(`/brands/${brandId}/competitors/analyse`),
    onSuccess: (data) => qc.setQueryData(insightsKey(ws, brandId), data),
  })
}

/** Mark a post idea used (a post was started from it), hide it, or bring it back. */
export function useUpdateIdea(brandId: string) {
  const ws = useWs()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: ContentIdea['status'] }) =>
      api.patch<ContentIdea>(`/brands/${brandId}/competitors/ideas/${id}`, { status }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: insightsKey(ws, brandId) }),
  })
}
