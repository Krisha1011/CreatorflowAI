import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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

/** The Studio brief starts empty: type the example brief the tests used to get prefilled. */
export const EXAMPLE_BRIEF = '5 practical tips to make product photography look more professional'
export async function typeBrief(text = EXAMPLE_BRIEF) {
  await userEvent.type(await screen.findByLabelText('What do you want to create?'), text)
}
