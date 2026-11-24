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
  it('shows KPIs from the API and labels data as seeded', async () => {
    signInAsDemo()
    renderRoute('/analytics')
    expect(await screen.findByText('84.2K')).toBeInTheDocument()
    expect(screen.getByText('5,720')).toBeInTheDocument()
    expect(screen.getByText('Seeded demo data')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'AI Content Analytics' })).toBeInTheDocument()
  })

  it('renders format performance rows', async () => {
    signInAsDemo()
    renderRoute('/analytics')
    expect(await screen.findByText('Carousel posts')).toBeInTheDocument()
    expect(screen.getByText('8.4% engagement')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Carousel posts' })).toHaveAttribute(
      'aria-valuenow',
      '84',
    )
  })

  it('expands insight evidence and hides experiments for low-confidence insights', async () => {
    signInAsDemo()
    renderRoute('/analytics')
    const finding = await screen.findByText(/Educational carousels are associated with/)
    const card = finding.closest('article')!
    expect(within(card).queryByText(/Carousel save rate/)).not.toBeInTheDocument()
    const toggle = within(card).getByRole('button', { name: /Based on 3 metrics/ })
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(within(card).getByText(/Carousel save rate/)).toBeInTheDocument()

    expect(screen.getAllByRole('button', { name: 'Create experiment' })).toHaveLength(2)
    const low = screen.getByText(/Not enough YouTube data/).closest('article')!
    expect(within(low).queryByRole('button', { name: 'Create experiment' })).not.toBeInTheDocument()
  })

  it('navigates to campaigns from Create experiment', async () => {
    signInAsDemo()
    const { router } = renderRoute('/analytics')
    const [btn] = await screen.findAllByRole('button', { name: 'Create experiment' })
    await userEvent.click(btn!)
    expect(router.state.location.pathname).toBe('/campaigns')
  })
})
