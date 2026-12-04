import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, describe, expect, it } from 'vitest'
import { renderRoute, signInAsDemo } from '@/test/utils'

beforeAll(() => {
  // Recharts' ResponsiveContainer needs ResizeObserver (absent in jsdom).
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

describe('AnalyticsPage', () => {
  it('shows real workspace counts, not invented engagement', async () => {
    signInAsDemo()
    renderRoute('/analytics')
    expect(await screen.findByRole('heading', { name: 'Insights' })).toBeInTheDocument()
    const created = (await screen.findByText('Posts created')).parentElement!
    expect(within(created).getByText('14')).toBeInTheDocument()
    const published = screen.getByText('Posts published').parentElement!
    expect(within(published).getByText('2')).toBeInTheDocument()
    expect(screen.queryByText('Seeded demo data')).not.toBeInTheDocument()
    // Reach and engagement need connected accounts.
    expect(screen.getByText('Connect your accounts to see this')).toBeInTheDocument()
  })

  it('breaks posts down by format and status', async () => {
    signInAsDemo()
    renderRoute('/analytics')
    expect(await screen.findByRole('progressbar', { name: 'Carousel outline' })).toBeInTheDocument()
    const pipeline = screen.getByRole('list', { name: 'Posts by status' })
    expect(within(pipeline).getAllByRole('listitem')).toHaveLength(6)
    expect(screen.getByRole('heading', { name: 'Recently published' })).toBeInTheDocument()
  })

  it('reloads for another period', async () => {
    signInAsDemo()
    renderRoute('/analytics')
    await screen.findByText('Posts created')
    await userEvent.selectOptions(screen.getByLabelText('Period'), '7')
    expect(await screen.findAllByText('Last 7 days')).not.toHaveLength(0)
  })
})
