import { http, HttpResponse, passthrough } from 'msw'
import { API, MOCK_MODE } from '../utils'
import { authHandlers } from './auth'
import { brandHandlers } from './brands'
import { competitorHandlers } from './competitors'
import { contentHandlers } from './content'
import { insightHandlers } from './insights'
import { onboardingHandlers } from './onboarding'
import { planningHandlers } from './planning'
import { settingsHandlers } from './settings'
import { teamHandlers } from './team'

/**
 * Routes the real backend serves (Phases 2-3). In 'partial' mode they bypass the
 * mocks. First matching handler wins, so these go first.
 */
const REAL_ROUTES = [
  `${API}/health`,
  `${API}/health/ready`,
  `${API}/auth/*`,
  `${API}/me`,
  `${API}/workspaces`,
  `${API}/workspace/members`,
  `${API}/workspace/members/:id`,
  // Team invitations
  `${API}/workspace/invitations`,
  `${API}/workspace/invitations/:id`,
  `${API}/workspace/invitations/:id/resend`,
  `${API}/invitations/:token`,
  `${API}/invitations/:token/accept`,
  `${API}/brands`,
  `${API}/brands/:id`,
  `${API}/brands/:id/guidelines`,
  // Phase 3: brand knowledge (upload, ingestion status, search)
  `${API}/brands/:id/knowledge`,
  `${API}/brands/:id/knowledge/search`,
  `${API}/brands/:id/knowledge/ask`,
  `${API}/knowledge/:id`,
  `${API}/jobs/ping`,
  // Phase 6: campaigns, calendar, notifications
  `${API}/campaigns`,
  `${API}/campaigns/:id`,
  `${API}/campaigns/:id/generate`,
  `${API}/calendar`,
  `${API}/calendar/:id`,
  `${API}/notifications`,
  `${API}/notifications/read`,
  `${API}/notifications/push`,
  `${API}/notifications/push/:action`,
  // Phase 5: agent workflow runs
  `${API}/workflows/runs`,
  `${API}/workflows/runs/:id`,
  `${API}/workflows/runs/:id/:action`,
  // The onboarding agent and brand change proposals
  `${API}/onboarding`,
  `${API}/onboarding/*`,
  `${API}/brands/:id/proposals`,
  `${API}/brands/:id/proposals/:pid/:action`,
  // Competitor discovery
  `${API}/brands/:id/competitors`,
  `${API}/brands/:id/competitors/*`,
]

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isUuid = (v: unknown) => typeof v === 'string' && UUID.test(v)

/**
 * Phase 4: content lives in the real backend (UUID ids). Calendar and Campaign
 * screens still show sample items (ids like "c3") until Phase 6, so those keep
 * falling through to the mocks: returning undefined lets the next handler answer.
 */
const contentRoutes = [
  http.post(`${API}/content/generate`, () => passthrough()),
  http.get(`${API}/content`, ({ request }) => {
    const campaign = new URL(request.url).searchParams.get('campaign_id')
    return !campaign || isUuid(campaign) ? passthrough() : undefined
  }),
  http.all(`${API}/content/:id`, ({ params }) => (isUuid(params.id) ? passthrough() : undefined)),
  http.all(`${API}/content/:id/:action`, ({ params }) =>
    isUuid(params.id) ? passthrough() : undefined,
  ),
  http.all(`${API}/jobs/:id/events`, ({ params }) =>
    isUuid(params.id) ? passthrough() : undefined,
  ),
  http.all(`${API}/workflows/runs/:id/events`, ({ params }) =>
    isUuid(params.id) ? passthrough() : undefined,
  ),
]

const passthroughHandlers =
  MOCK_MODE === 'partial'
    ? [...REAL_ROUTES.map((path) => http.all(path, () => passthrough())), ...contentRoutes]
    : []

export const handlers = [
  ...passthroughHandlers,
  http.get(`${API}/health`, () =>
    HttpResponse.json({ status: 'ok', app: 'CreatorFlow AI', version: '0.1.0', env: 'mock' }),
  ),
  ...authHandlers,
  ...brandHandlers,
  // before content: the onboarding run's events are answered here
  ...onboardingHandlers,
  ...competitorHandlers,
  // planning before content so /calendar isn't shadowed; content's /content/:id/:action is last-resort
  ...planningHandlers,
  ...contentHandlers,
  ...insightHandlers,
  ...settingsHandlers,
  ...teamHandlers,
]
