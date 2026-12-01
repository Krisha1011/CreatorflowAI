/**
 * In-memory mock database used by the MSW handlers until the real backend
 * exists (Phase 2+). Seed data mirrors the prototype (Violet Atelier,
 * week of Nov 23–29 2026). Every number the UI shows is computed from here.
 *
 * Demo login (mock only): demo@creatorflow.ai / creatorflow-demo
 */
import type {
  Brand,
  BrandGuidelines,
  Campaign,
  ConnectedAccount,
  ContentItem,
  ContentVersion,
  DraftPayload,
  FormatPerformance,
  Insight,
  Invitation,
  KnowledgeDocument,
  Member,
  Notification,
  Role,
  TimeseriesPoint,
  User,
  ValidationReport,
  WorkflowRunDetail,
  WorkspaceSummary,
} from '@/lib/types'

export const DEMO_EMAIL = 'demo@creatorflow.ai'
export const DEMO_PASSWORD = 'creatorflow-demo'

/** IST wall-clock time on a November 2026 day → UTC ISO string. */
export function ist(day: number, hh: number, mm = 0): string {
  return new Date(Date.UTC(2026, 10, day, hh, mm) - 330 * 60_000).toISOString()
}

const CREATED = ist(1, 10)

interface MockUser extends User {
  password: string
}

/** Invitation plus the raw link token (the real backend only stores its hash). */
export interface MockInvite extends Invitation {
  workspace_id: string
  token: string
}

interface WorkspaceRow extends Omit<WorkspaceSummary, 'role'> {
  members: { user_id: string; role: Role; joined_at: string }[]
}

const ok: ValidationReport = { errors: [], warnings: [], voice_score: 4.5 }

function payload(
  hook: string,
  body: string,
  cta: string,
  hashtags: string[],
  visual: string,
): DraftPayload {
  return { hook, body, cta, hashtags, visual_brief: visual, alt_text: visual, slides: null }
}

function item(
  p: Partial<ContentItem> & Pick<ContentItem, 'id' | 'title' | 'format' | 'platform' | 'status'>,
): ContentItem {
  return {
    brand_id: 'b_violet',
    campaign_id: null,
    scheduled_at: null,
    published_url: null,
    published_at: null,
    publish_error: null,
    current: payload(
      p.title,
      `A short, practical post about "${p.title.toLowerCase()}" for small business owners.`,
      'Save this for your next shoot and tell us what you would add.',
      ['#CreativeTips', '#BrandBuilding'],
      'Soft daylight flat-lay in lavender and blush tones, product centred, generous negative space.',
    ),
    validation: ok,
    sources: [{ chunk_id: 'ch_1', label: 'Brand Guidelines p.2' }],
    review_comment: null,
    created_at: CREATED,
    updated_at: CREATED,
    ...p,
  }
}

function seed() {
  const users: MockUser[] = [
    {
      id: 'u_demo',
      name: 'Krisha Patel',
      email: DEMO_EMAIL,
      avatar_url: null,
      password: DEMO_PASSWORD,
    },
    {
      id: 'u_ana',
      name: 'Ana Reviewer',
      email: 'ana@violetatelier.studio',
      avatar_url: null,
      password: 'x',
    },
    {
      id: 'u_raj',
      name: 'Raj Editor',
      email: 'raj@violetatelier.studio',
      avatar_url: null,
      password: 'x',
    },
  ]

  const workspaces: WorkspaceRow[] = [
    {
      id: 'ws_violet',
      name: 'Violet Atelier',
      slug: 'violet-atelier',
      timezone: 'Asia/Kolkata',
      members: [
        { user_id: 'u_demo', role: 'owner', joined_at: CREATED },
        { user_id: 'u_ana', role: 'reviewer', joined_at: ist(3, 11) },
        { user_id: 'u_raj', role: 'editor', joined_at: ist(5, 15) },
      ],
    },
    {
      id: 'ws_north',
      name: 'Northwind Agency',
      slug: 'northwind',
      timezone: 'Asia/Kolkata',
      members: [{ user_id: 'u_demo', role: 'editor', joined_at: ist(10, 9) }],
    },
  ]

  const brands: Brand[] = [
    {
      id: 'b_violet',
      workspace_id: 'ws_violet',
      name: 'Violet Atelier',
      description:
        'A modern creative studio sharing design inspiration, branding advice, and behind-the-scenes stories.',
      industry: 'Creative studio',
      website: 'https://violetatelier.studio',
      primary_platform: 'instagram',
      created_at: CREATED,
      updated_at: CREATED,
    },
    {
      id: 'b_lumen',
      workspace_id: 'ws_north',
      name: 'Lumen Skincare',
      description: 'Handmade, small-batch skincare with plant-based ingredients.',
      industry: 'Beauty',
      website: null,
      primary_platform: 'instagram',
      created_at: CREATED,
      updated_at: CREATED,
    },
  ]

  const guidelines: BrandGuidelines[] = [
    {
      id: 'g_violet_3',
      brand_id: 'b_violet',
      version: 3,
      voice: {
        tone: 'Friendly, confident and creative',
        traits: ['helpful', 'optimistic', 'specific'],
      },
      audience: {
        segments: ['Small business owners'],
        pain_points: ['Inconsistent visuals', 'No time to plan content'],
      },
      words_to_use: ['thoughtful design', 'creative process', 'practical ideas'],
      words_to_avoid: ['guaranteed results', 'best in the world'],
      claims_to_avoid: ['misleading claims', '100% success'],
      platforms: ['instagram', 'linkedin'],
      cta_style: 'Soft, invitational ("Save this", "Tell us")',
      emoji_policy: 'light',
      hashtag_policy: '3–5 relevant hashtags, no banned or generic spam tags',
      notes:
        'Use clear language. Be helpful, optimistic and specific. Prefer practical examples. Avoid exaggerated promises. Keep captions conversational and include a relevant call to action.',
      created_at: ist(12, 10),
    },
    {
      id: 'g_lumen_1',
      brand_id: 'b_lumen',
      version: 1,
      voice: { tone: 'Calm, warm and honest', traits: ['gentle', 'transparent'] },
      audience: { segments: ['Conscious shoppers 25–40'], pain_points: ['Sensitive skin'] },
      words_to_use: ['small-batch', 'plant-based'],
      words_to_avoid: ['miracle', 'cure'],
      claims_to_avoid: ['clinically proven (unless cited)', 'cures acne'],
      platforms: ['instagram'],
      cta_style: 'Gentle',
      emoji_policy: 'none',
      hashtag_policy: 'Max 5',
      notes: 'Never make medical claims.',
      created_at: CREATED,
    },
  ]

  const knowledge: KnowledgeDocument[] = [
    doc('kd_1', 'brand-guidelines.pdf', 'application/pdf', 820_000, 'guideline', 'ready', 42),
    doc(
      'kd_2',
      'product-catalog.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      310_000,
      'product',
      'ready',
      18,
    ),
    doc('kd_3', 'customer-faq.txt', 'text/plain', 24_000, 'faq', 'embedding', 0),
    {
      ...doc('kd_4', 'past-posts-export.csv', 'text/csv', 96_000, 'past_post', 'failed', 0),
      error: 'CSV ingestion is not enabled yet (Stretch).',
    },
  ]

  // Derived per request in the campaign handlers (counts and review_state come from the posts).
  const NO_REVIEW = {
    draft_count: 0,
    blocked_count: 0,
    sent_back_count: 0,
    review_state: 'not_sent' as const,
    review_comment: null,
    submitted_at: null,
    reviewed_at: null,
  }
  const campaigns: Campaign[] = [
    {
      id: 'cp_awareness',
      brand_id: 'b_violet',
      name: 'Brand Awareness Month',
      objective: 'Brand awareness',
      audience_message: 'Small business owners — we make thoughtful design approachable.',
      start_date: ist(1, 0),
      end_date: ist(30, 23),
      channels: ['instagram', 'linkedin'],
      status: 'active',
      planned_count: 8,
      approved_count: 6,
      in_review_count: 0,
      run_id: null,
      run_status: null,
      ...NO_REVIEW,
      strategy: {
        theme: 'Thoughtful design, made approachable',
        pillars: ['Studio story', 'Practical tips', 'Community'],
        content_mix: { educational: 3, behind_the_scenes: 2, community: 2, product: 1 },
      },
      created_at: CREATED,
    },
    {
      id: 'cp_launch',
      brand_id: 'b_violet',
      name: 'New Product Launch',
      objective: 'Engagement',
      audience_message: 'Build interest before the brand-kit template release.',
      start_date: ist(20, 0),
      end_date: ist(40, 23), // Dec 10 (Date.UTC rolls over)
      channels: ['instagram', 'youtube'],
      status: 'needs_review',
      planned_count: 5,
      approved_count: 2,
      in_review_count: 2,
      run_id: 'run_2',
      run_status: 'awaiting_approval',
      ...NO_REVIEW,
      submitted_at: ist(24, 9, 10),
      strategy: {
        theme: 'Brand kit launch',
        pillars: ['Teaser', 'How it works', 'Social proof'],
        content_mix: { product: 3, educational: 1, community: 1 },
      },
      created_at: ist(15, 12),
    },
    {
      id: 'cp_education',
      brand_id: 'b_violet',
      name: 'Creator Education Series',
      objective: 'Engagement',
      audience_message: 'Share practical tips and build community.',
      start_date: ist(28, 0),
      end_date: ist(61, 23), // Dec 31
      channels: ['instagram', 'linkedin', 'youtube'],
      status: 'planning',
      planned_count: 6,
      approved_count: 1,
      in_review_count: 0,
      run_id: null,
      run_status: null,
      ...NO_REVIEW,
      strategy: null,
      created_at: ist(22, 9),
    },
  ]

  const content: ContentItem[] = [
    item({
      id: 'c1',
      title: 'Studio story',
      format: 'social_caption',
      platform: 'instagram',
      status: 'published',
      scheduled_at: ist(23, 10),
      published_url: 'https://sim.creatorflow.ai/ig/c1',
      campaign_id: 'cp_awareness',
    }),
    item({
      id: 'c2',
      title: 'Weekly idea',
      format: 'linkedin_post',
      platform: 'linkedin',
      status: 'published',
      scheduled_at: ist(23, 9),
      published_url: 'https://sim.creatorflow.ai/li/c2',
      campaign_id: 'cp_awareness',
    }),
    item({
      id: 'c3',
      title: 'Behind the scenes: Studio day',
      format: 'social_caption',
      platform: 'instagram',
      status: 'scheduled',
      scheduled_at: ist(24, 18, 30),
      campaign_id: 'cp_awareness',
    }),
    item({
      id: 'c4',
      title: '3 tips for better product photos',
      format: 'carousel_outline',
      platform: 'instagram',
      status: 'in_review',
      scheduled_at: ist(25, 11),
      campaign_id: null, // a single post: reviewed on its own
      validation: {
        errors: [],
        warnings: [
          {
            code: 'hashtag_count',
            message: '2 hashtags; brand policy suggests 3–5.',
            field: 'hashtags',
          },
        ],
        voice_score: 4.2,
      },
    }),
    item({
      id: 'c5',
      title: 'Short tutorial',
      format: 'video_script',
      platform: 'youtube',
      status: 'scheduled',
      scheduled_at: ist(25, 17),
      campaign_id: 'cp_launch',
    }),
    item({
      id: 'c6',
      title: 'Case study',
      format: 'linkedin_post',
      platform: 'linkedin',
      status: 'scheduled',
      scheduled_at: ist(25, 9, 30),
      campaign_id: 'cp_awareness',
    }),
    item({
      id: 'c7',
      title: 'Carousel: 5 lighting setups',
      format: 'carousel_outline',
      platform: 'instagram',
      status: 'in_review',
      scheduled_at: ist(26, 12),
      campaign_id: 'cp_launch',
    }),
    item({
      id: 'c8',
      title: 'Our creative process explained',
      format: 'linkedin_post',
      platform: 'linkedin',
      status: 'draft',
      scheduled_at: ist(27, 9),
    }),
    item({
      id: 'c9',
      title: 'Community Q&A',
      format: 'social_caption',
      platform: 'instagram',
      status: 'scheduled',
      scheduled_at: ist(28, 19),
      campaign_id: 'cp_awareness',
    }),
    item({
      id: 'c10',
      title: 'Weekly recap',
      format: 'carousel_outline',
      platform: 'instagram',
      status: 'draft',
      scheduled_at: ist(29, 18),
    }),
    item({
      id: 'c11',
      title: 'Client spotlight',
      format: 'linkedin_post',
      platform: 'linkedin',
      status: 'approved',
      scheduled_at: ist(26, 9),
      campaign_id: 'cp_awareness',
    }),
    item({
      id: 'c12',
      title: 'Moodboard Monday',
      format: 'social_caption',
      platform: 'instagram',
      status: 'failed',
      scheduled_at: ist(23, 20),
    }),
    item({
      id: 'c13',
      title: 'Launch teaser: brand-kit templates',
      format: 'social_caption',
      platform: 'instagram',
      status: 'in_review',
      campaign_id: 'cp_launch',
      validation: {
        errors: [
          {
            code: 'banned_claim',
            message: 'Contains a banned claim: "guaranteed results".',
            field: 'body',
          },
        ],
        warnings: [],
        voice_score: 3.4,
      },
    }),
    item({
      id: 'c14',
      title: 'Lighting on a budget',
      format: 'carousel_outline',
      platform: 'instagram',
      status: 'draft',
      campaign_id: 'cp_education',
    }),
  ]

  const versions: Record<string, ContentVersion[]> = Object.fromEntries(
    content.map((c) => [
      c.id,
      [
        {
          id: `${c.id}_v1`,
          version: 1,
          payload: c.current,
          edited_by_user: false,
          author: 'Content Creation Agent',
          model: 'claude-sonnet-5-5',
          prompt_version: 'content_create/v1',
          guideline_version: 3,
          created_at: c.created_at,
        },
      ],
    ]),
  )

  const runs: WorkflowRunDetail[] = [
    run(
      'run_1',
      'single_post',
      'completed',
      'Draft: 3 tips for better product photos',
      ist(24, 9, 12),
      14_200,
      6_840,
    ),
    run(
      'run_2',
      'campaign',
      'awaiting_approval',
      'Campaign: New Product Launch',
      ist(23, 16, 40),
      41_800,
      22_310,
    ),
    run('run_3', 'single_post', 'completed', 'Draft: Weekly tip', ist(23, 8), 9_600, 4_120),
    {
      ...run(
        'run_4',
        'single_post',
        'failed',
        'Draft: Moodboard Monday',
        ist(22, 19, 5),
        31_000,
        3_200,
      ),
    },
  ]
  runs[3]!.steps[2] = {
    ...runs[3]!.steps[2]!,
    status: 'failed',
    error: 'LLM timeout after 30s (retried 2x)',
  }
  runs[3]!.steps = runs[3]!.steps.slice(0, 3)
  runs[3]!.error = 'LLM timeout after 30s (retried 2x)'
  // The paused campaign run wrote two of the in-review sample posts.
  runs[1]!.approval_status = 'pending'
  runs[1]!.request = {
    objective: 'Launch the spring collection',
    channels: ['instagram', 'linkedin'],
    posts: 2,
  }
  runs[1]!.drafts = content.filter((c) => c.id === 'c7' || c.id === 'c13')
  runs[1]!.campaign_id = 'cp_launch'
  runs[1]!.strategy = {
    theme: 'Spring, made by hand',
    pillars: ['Product', 'Process'],
    posts: [],
  }

  const notifications: Notification[] = [
    {
      id: 'n1',
      kind: 'review_needed',
      message: '2 drafts need review',
      link: '/approvals',
      read: false,
      created_at: ist(24, 9, 30),
    },
    {
      id: 'n2',
      kind: 'published',
      message: '"Studio story" was published (simulated)',
      link: '/calendar',
      read: false,
      created_at: ist(23, 10, 1),
    },
    {
      id: 'n3',
      kind: 'publish_failed',
      message: '"Moodboard Monday" failed to publish',
      link: '/calendar',
      read: true,
      created_at: ist(23, 20, 1),
    },
  ]

  const accounts: ConnectedAccount[] = [
    { platform: 'instagram', handle: '@violetatelier', connected: true, simulated: true },
    { platform: 'linkedin', handle: 'Violet Atelier', connected: true, simulated: true },
    { platform: 'youtube', handle: null, connected: false, simulated: true },
    { platform: 'facebook', handle: null, connected: false, simulated: true },
  ]

  return {
    users,
    workspaces,
    brands,
    guidelines,
    knowledge,
    campaigns,
    content,
    versions,
    runs,
    notifications,
    accounts,
    /** refresh token -> user id */
    refreshTokens: new Map<string, string>(),
    invitations: [] as MockInvite[],
  }
}

function doc(
  id: string,
  filename: string,
  mime: string,
  size: number,
  doc_type: KnowledgeDocument['doc_type'],
  status: KnowledgeDocument['status'],
  chunks: number,
): KnowledgeDocument {
  return {
    id,
    brand_id: 'b_violet',
    filename,
    mime_type: mime,
    size_bytes: size,
    doc_type,
    status,
    chunk_count: chunks,
    error: null,
    flagged_injection: false,
    created_at: ist(12, 11),
  }
}

const NODES = [
  ['supervisor', 'Brief + brand id', 'intent=single_post, channels=[instagram]'],
  ['brand_intelligence', 'brand_id, query from brief', 'Brand context retrieved · 6 sources'],
  ['content_creation', 'context + constraints', 'Drafted 1 post (social_caption)'],
  ['creative_asset', 'draft', 'Visual brief: 4:5, lavender palette'],
  ['validation', 'draft', '0 errors · 1 warning'],
  ['human_approval', 'draft + report', 'Waiting for reviewer'],
] as const

export function run(
  id: string,
  intent: WorkflowRunDetail['intent'],
  status: WorkflowRunDetail['status'],
  title: string,
  started: string,
  duration: number,
  tokens: number,
): WorkflowRunDetail {
  const t0 = new Date(started).getTime()
  const per = Math.round(duration / NODES.length)
  return {
    id,
    intent,
    status,
    brand_id: 'b_violet',
    title,
    started_at: started,
    duration_ms: status === 'awaiting_approval' ? null : duration,
    total_tokens: tokens,
    cost_usd: Math.round(tokens * 0.000009 * 1000) / 1000,
    trace_id: `tr_${id}`,
    approval_status: status === 'awaiting_approval' ? 'pending' : 'none',
    request: {},
    campaign_id: null,
    error: null,
    review_comment: null,
    llm_calls: 3,
    drafts: [],
    strategy: null,
    schedule_proposal: [],
    steps: NODES.map(([node, input, output], i) => ({
      id: `${id}_s${i}`,
      node,
      status: node === 'human_approval' && status === 'awaiting_approval' ? 'running' : 'completed',
      input_summary: input,
      output_summary: output,
      latency_ms: node === 'human_approval' ? 0 : per,
      tokens_in: node === 'validation' || node === 'human_approval' ? 0 : Math.round(tokens / 6),
      tokens_out: node === 'content_creation' ? Math.round(tokens / 8) : 120,
      error: null,
      started_at: new Date(t0 + per * i).toISOString(),
    })),
  }
}

// ---- analytics (seeded patterns: carousels earn more saves, LinkedIn mornings do better) ----
export const formatPerformance: FormatPerformance[] = [
  { format: 'Carousel posts', engagement_rate: 8.4, posts: 18 },
  { format: 'Short-form video', engagement_rate: 7.2, posts: 11 },
  { format: 'Single image', engagement_rate: 5.1, posts: 22 },
  { format: 'Text-only', engagement_rate: 3.8, posts: 9 },
]

export function timeseries(days = 30): TimeseriesPoint[] {
  const end = Date.UTC(2026, 10, 24)
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(end - (days - 1 - i) * 86_400_000)
    const wave = Math.sin(i / 3) * 400
    const reach = Math.round(2400 + i * 38 + wave + (d.getUTCDay() === 2 ? 600 : 0))
    return { date: d.toISOString().slice(0, 10), reach, interactions: Math.round(reach * 0.068) }
  })
}

export const insights: Insight[] = [
  {
    id: 'in1',
    finding: 'Educational carousels are associated with higher saves per reach than single images.',
    evidence: [
      { metric: 'Carousel save rate', value: '3.1%' },
      { metric: 'Single-image save rate', value: '1.2%' },
      { metric: 'Carousel posts', value: '18' },
    ],
    confidence: 'high',
    experiment: {
      hypothesis: 'A weekly practical-tips carousel series increases saves per reach.',
      variant_a: 'Tips as carousel',
      variant_b: 'Same tips as single image',
      metric: 'saves ÷ reach',
      duration_days: 28,
      min_posts: 8,
    },
    source: 'seeded',
  },
  {
    id: 'in2',
    finding: 'LinkedIn posts published on weekday mornings are associated with higher engagement.',
    evidence: [
      { metric: 'Weekday 8–11 AM engagement', value: '6.9%' },
      { metric: 'Other times engagement', value: '4.4%' },
      { metric: 'LinkedIn posts', value: '14' },
    ],
    confidence: 'medium',
    experiment: {
      hypothesis: 'Posting at 9 AM vs 5 PM changes engagement rate for similar posts.',
      variant_a: '9:00 AM IST',
      variant_b: '5:00 PM IST',
      metric: 'engagement rate',
      duration_days: 21,
      min_posts: 6,
    },
    source: 'seeded',
  },
  {
    id: 'in3',
    finding: 'Not enough YouTube data to compare calls to action yet.',
    evidence: [{ metric: 'YouTube posts', value: '3' }],
    confidence: 'low',
    experiment: null,
    source: 'seeded',
  },
]

export type MockDb = ReturnType<typeof seed>
export let db: MockDb = seed()

/** Reset to the seed (used between tests). */
export function resetDb() {
  db = seed()
}

export function membersOf(workspaceId: string): Member[] {
  const ws = db.workspaces.find((w) => w.id === workspaceId)
  if (!ws) return []
  return ws.members.map((m) => {
    const { password: _pw, ...user } = db.users.find((u) => u.id === m.user_id)!
    return { user, role: m.role, joined_at: m.joined_at }
  })
}
