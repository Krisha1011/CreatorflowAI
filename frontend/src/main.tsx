import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router'
import { createQueryClient, Providers } from '@/app/providers'
import { createRouter } from '@/app/router'
import { initTheme } from '@/lib/theme'
import './index.css'

/**
 * Mock API (MSW), off unless asked for: the app talks to the real backend. Set
 * VITE_USE_MOCKS=true (everything mocked, sample data) or 'partial' to demo without one.
 */
async function enableMocks() {
  const mode = import.meta.env.VITE_USE_MOCKS
  if (mode !== 'true' && mode !== 'partial') return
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

initTheme()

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
