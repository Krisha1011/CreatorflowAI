import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router'
import { createQueryClient, Providers } from '@/app/providers'
import { createRouter } from '@/app/router'
import './index.css'

/**
 * Mock API (MSW). VITE_USE_MOCKS: 'true' (default) mocks everything, 'partial' sends
 * auth/workspaces/brands to the real backend, 'false' disables mocks entirely.
 */
async function enableMocks() {
  if (import.meta.env.VITE_USE_MOCKS === 'false') return
  try {
    const { worker } = await import('./mocks/browser')
    // Registration normally takes <1s; where service workers are blocked it can
    // hang for ~20s before failing, so cap the wait.
    await Promise.race([
      worker.start({ quiet: true, onUnhandledFrame: 'bypass' }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('MSW start timed out')), 3000)),
    ])
  } catch (err) {
    // Some browsers/contexts block service workers (private mode, embedded
    // browsers). Still render: real-API screens keep working; mocked ones
    // will show their error states instead of a blank page.
    console.warn('[CreatorFlow] Mock API unavailable; continuing without it.', err)
  }
}

void enableMocks().then(() => {
  const router = createRouter()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Providers client={createQueryClient()}>
        <RouterProvider router={router} />
      </Providers>
    </StrictMode>,
  )
})
