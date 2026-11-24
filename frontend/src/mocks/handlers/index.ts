import { http, HttpResponse, passthrough } from 'msw'
import { API, MOCK_MODE } from '../utils'
import { authHandlers } from './auth'
import { brandHandlers } from './brands'
import { contentHandlers } from './content'
import { insightHandlers } from './insights'
import { planningHandlers } from './planning'
import { settingsHandlers } from './settings'

/**
 * Routes the real backend serves (Phase 2). In 'partial' mode they bypass the
 * mocks. First matching handler wins, so these go first.
 */
const REAL_ROUTES = [
  `${API}/health`,
  `${API}/health/ready`,
  `${API}/auth/*`,
  `${API}/me`,
  `${API}/workspaces`,
  `${API}/workspace/members`,
  `${API}/brands`,
  `${API}/brands/:id`,
  `${API}/brands/:id/guidelines`,
  `${API}/jobs/ping`,
]

const passthroughHandlers =
  MOCK_MODE === 'partial' ? REAL_ROUTES.map((path) => http.all(path, () => passthrough())) : []

export const handlers = [
  ...passthroughHandlers,
  http.get(`${API}/health`, () =>
    HttpResponse.json({ status: 'ok', app: 'CreatorFlow AI', version: '0.1.0', env: 'mock' }),
  ),
  ...authHandlers,
  ...brandHandlers,
  // planning before content so /calendar isn't shadowed; content's /content/:id/:action is last-resort
  ...planningHandlers,
  ...contentHandlers,
  ...insightHandlers,
  ...settingsHandlers,
]
