import { screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { renderRoute, signInAsDemo } from '@/test/utils'

describe('OverviewPage', () => {
  // "now" is frozen to 2026-11-24 06:00Z in src/test/setup.ts.
  beforeEach(() => signInAsDemo())

  it('shows stats computed from the workspace data', async () => {
    renderRoute('/')
    const created = (await screen.findByText('Content pieces created')).parentElement!
    expect(await within(created).findByText('14')).toBeInTheDocument()
    const scheduled = screen.getByText('Scheduled posts').parentElement!
    expect(within(scheduled).getByText('4')).toBeInTheDocument()
    expect(within(scheduled).getByText(/Across \d channels?/)).toBeInTheDocument()
    expect(screen.getByText('1 need your review')).toBeInTheDocument()
  })

  it('lists upcoming content in schedule order with status', async () => {
    renderRoute('/')
    expect(await screen.findByText('Behind the scenes: Studio day')).toBeInTheDocument()
    expect(screen.getByText('3 tips for better product photos')).toBeInTheDocument()
    expect(screen.queryByText('Studio story')).not.toBeInTheDocument() // already published
    expect(screen.getByRole('link', { name: 'View calendar →' })).toHaveAttribute(
      'href',
      '/calendar',
    )
  })

  it('shows channel performance and module shortcuts', async () => {
    renderRoute('/')
    expect(await screen.findByRole('progressbar', { name: 'Instagram' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Manage brand →' })).toHaveAttribute(
      'href',
      '/brands/b_violet',
    )
    expect(screen.getByRole('link', { name: 'Create content ✦' })).toHaveAttribute(
      'href',
      '/studio',
    )
  })
})
