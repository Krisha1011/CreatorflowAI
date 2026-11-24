import { http, HttpResponse } from 'msw'
import { API } from '../utils'
import { authHandlers } from './auth'
import { brandHandlers } from './brands'
import { contentHandlers } from './content'
import { insightHandlers } from './insights'
import { planningHandlers } from './planning'
import { settingsHandlers } from './settings'

export const handlers = [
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
