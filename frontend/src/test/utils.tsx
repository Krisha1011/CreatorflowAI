import { render } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { createQueryClient, Providers } from '@/app/providers'
import { routes } from '@/app/router'
import { useWorkspaceStore } from '@/app/workspace'
import { db } from '@/mocks/db'

/**
 * Start the test signed in (default: the demo user, owner of Violet Atelier).
 * Violet Atelier also has u_ana (reviewer) and u_raj (editor).
 */
export function signInAsDemo(workspaceId = 'ws_violet', userId = 'u_demo') {
  db.refreshTokens.set('test-refresh', userId)
  localStorage.setItem('cf-refresh', 'test-refresh')
  useWorkspaceStore.setState({ workspaceId, brandId: null })
}

/** Render the full app (real routes, providers, MSW mock API) at a URL. */
export function renderRoute(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  const client = createQueryClient()
  client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } })
  const utils = render(
    <Providers client={client}>
      <RouterProvider router={router} />
    </Providers>,
  )
  return { ...utils, router, client }
}
