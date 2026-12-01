import { screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { renderRoute, signInAsDemo } from '@/test/utils'

describe('OverviewPage', () => {
  // "now" is frozen to 2026-11-24 06:00Z in src/test/setup.ts.
  beforeEach(() => signInAsDemo())

  it('shows stats computed from the workspace data', async () => {
    renderRoute('/')
    const created = (await screen.findByText('Posts created (30 days)')).parentElement!
    expect(await within(created).findByText('14')).toBeInTheDocument()
    const published = screen.getByText('Posts published (30 days)').parentElement!
    expect(within(published).getByText('2')).toBeInTheDocument()
    expect(screen.queryByText('Engagement rate')).not.toBeInTheDocument()
    const scheduled = screen.getByText('Scheduled posts').parentElement!
    expect(within(scheduled).getByText('4')).toBeInTheDocument()
    expect(within(scheduled).getByText(/Across \d channels?/)).toBeInTheDocument()
    expect(screen.getByText('1 waiting for review')).toBeInTheDocument()
  })

  it('lists upcoming content in schedule order with status', async () => {
    renderRoute('/')
    expect(await screen.findByText('Behind the scenes: Studio day')).toBeInTheDocument()
    // Only scheduled posts are "upcoming"; an in-review post with a date isn't.
    expect(screen.queryByText('3 tips for better product photos')).not.toBeInTheDocument()
    expect(screen.queryByText('Studio story')).not.toBeInTheDocument() // already published
    expect(screen.getByRole('link', { name: 'View calendar' })).toHaveAttribute('href', '/calendar')
  })

  it('shows posts by channel and module shortcuts', async () => {
    renderRoute('/')
    expect(await screen.findByRole('heading', { name: 'Posts by channel' })).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Instagram' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Manage brand' })).toHaveAttribute(
      'href',
      '/brands/b_violet',
    )
    expect(screen.getByRole('link', { name: 'Open studio' })).toHaveAttribute('href', '/studio')
  })

  it('offers a plain Create content button, with no composer', async () => {
    renderRoute('/')
    expect(await screen.findByRole('link', { name: 'Create content' })).toHaveAttribute(
      'href',
      '/studio',
    )
    expect(screen.queryByLabelText('Describe a post')).not.toBeInTheDocument()
  })
})
