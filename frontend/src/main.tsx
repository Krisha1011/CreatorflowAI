import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router'
import { createQueryClient, Providers } from '@/app/providers'
import { createRouter } from '@/app/router'
import './index.css'

/** Mock API (MSW) is on until the real backend endpoints exist; set VITE_USE_MOCKS=false to disable. */
async function enableMocks() {
  if (import.meta.env.VITE_USE_MOCKS === 'false') return
  const { worker } = await import('./mocks/browser')
  await worker.start({ quiet: true, onUnhandledFrame: 'bypass' })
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
