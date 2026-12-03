import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/mocks/db'
import { TEST_NOW } from '@/test/setup'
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

  it('keeps a post whose time has passed in view until it is marked posted', async () => {
    const c = db.content.find((x) => x.id === 'c3')! // scheduled, Instagram
    c.scheduled_at = new Date(TEST_NOW.getTime() - 60 * 60 * 1000).toISOString()
    renderRoute('/')
    const attention = await screen.findByRole('region', { name: 'Needs your attention' })
    expect(
      await within(attention).findByText(
        `“${c.title}” is due: post it from your phone, then tap I posted it`,
      ),
    ).toBeInTheDocument()
    expect(within(attention).getByRole('link', { name: 'Post now' })).toHaveAttribute(
      'href',
      `/content?tab=approved&open=${c.id}`,
    )
    const row = (await screen.findByRole('link', { name: c.title })).closest('div.flex')!
    expect(within(row as HTMLElement).getByText('Due')).toBeInTheDocument()
    expect(
      within(row as HTMLElement).getByText(/Due: not marked as posted yet/),
    ).toBeInTheDocument()

    // Already shared from the phone: one tap counts it.
    await userEvent.click(screen.getByRole('button', { name: `Mark “${c.title}” as posted` }))
    await waitFor(() => expect(c.status).toBe('published'))
    expect(await screen.findByText('Marked as posted')).toBeInTheDocument()
  })

  it('only tells owners that a post is due', async () => {
    const c = db.content.find((x) => x.id === 'c3')!
    c.scheduled_at = new Date(TEST_NOW.getTime() - 60 * 60 * 1000).toISOString()
    signInAsDemo('ws_violet', 'u_raj') // an editor
    renderRoute('/')
    const attention = await screen.findByRole('region', { name: 'Needs your attention' })
    // Wait for the list to load (editors still see their own tasks), then check.
    expect(await within(attention).findByText(/approved and ready to post/)).toBeInTheDocument()
    expect(within(attention).queryByText(/is due/)).not.toBeInTheDocument()
  })
})
