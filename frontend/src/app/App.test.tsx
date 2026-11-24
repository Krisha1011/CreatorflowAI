import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { App } from './App'

function renderApp() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  )
}

describe('App', () => {
  it('shows API status when /health responds', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ status: 'ok', app: 'CreatorFlow AI', version: '0.1.0', env: 'test' }),
        { status: 200 },
      ),
    )
    renderApp()
    expect(await screen.findByText(/API ok · v0\.1\.0 · test/)).toBeInTheDocument()
  })

  it('shows an error when the API is down', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    renderApp()
    expect(await screen.findByRole('alert')).toHaveTextContent('API unreachable')
  })
})
