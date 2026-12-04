import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/mocks/db'
import { TEST_NOW } from '@/test/setup'
import { renderRoute, signInAsDemo } from '@/test/utils'

describe('Home', () => {
  // "now" is frozen to 2026-11-24 06:00Z in src/test/setup.ts.
  beforeEach(() => signInAsDemo())

  it('starts with the to-do list', async () => {
    renderRoute('/')
    const todo = await screen.findByRole('region', { name: 'To do' })
    expect(await within(todo).findByRole('link', { name: 'Review now' })).toHaveAttribute(
      'href',
      '/content?tab=review',
    )
  })

  it('shows the week at a glance, with the way into Insights', async () => {
    renderRoute('/')
    const week = await screen.findByRole('region', { name: 'Your week' })
    expect(await within(week).findByText('Posts published')).toBeInTheDocument()
    expect(within(week).getByText('Avg. time to approval')).toBeInTheDocument()
    expect(within(week).getByText('5.5 h')).toBeInTheDocument()
    expect(
      within(week).getByText(/^You made \d+ posts? and published \d+ this week\./),
    ).toBeInTheDocument()
    expect(within(week).getByRole('link', { name: 'See insights' })).toHaveAttribute(
      'href',
      '/analytics',
    )
  })

  it('editors get the week too', async () => {
    signInAsDemo('ws_violet', 'u_raj')
    renderRoute('/')
    const week = await screen.findByRole('region', { name: 'Your week' })
    expect(await within(week).findByText('Posts published')).toBeInTheDocument()
    expect(within(week).getByRole('link', { name: 'See insights' })).toBeInTheDocument()
  })

  it('reviewers do not get the numbers', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/')
    expect(await screen.findByRole('region', { name: 'To do' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Your week' })).not.toBeInTheDocument()
  })

  it('lists what is coming up in schedule order', async () => {
    renderRoute('/')
    expect(await screen.findByText('Behind the scenes: Studio day')).toBeInTheDocument()
    // Only scheduled posts are coming up; an in-review post with a date isn't.
    expect(screen.queryByText('3 tips for better product photos')).not.toBeInTheDocument()
    expect(screen.queryByText('Studio story')).not.toBeInTheDocument() // already published
    expect(screen.getByRole('link', { name: 'Open calendar' })).toHaveAttribute('href', '/calendar')
  })

  it('offers one Create button', async () => {
    renderRoute('/')
    expect(await screen.findByRole('link', { name: 'Create post' })).toHaveAttribute(
      'href',
      '/studio',
    )
  })

  it('keeps a post whose time has passed in view until it is marked posted', async () => {
    const c = db.content.find((x) => x.id === 'c3')! // scheduled, Instagram
    c.scheduled_at = new Date(TEST_NOW.getTime() - 60 * 60 * 1000).toISOString()
    renderRoute('/')
    const attention = await screen.findByRole('region', { name: 'To do' })
    expect(
      await within(attention).findByText(
        `“${c.title}” is due: post it from your phone, then tap I posted it`,
      ),
    ).toBeInTheDocument()
    expect(within(attention).getByRole('link', { name: 'Post now' })).toHaveAttribute(
      'href',
      `/content?tab=scheduled&open=${c.id}`,
    )
    const row = (await screen.findByRole('link', { name: c.title })).closest('div.flex')!
    expect(within(row as HTMLElement).getByText('Due')).toBeInTheDocument()
    expect(within(row as HTMLElement).getByText(/not marked as posted yet/)).toBeInTheDocument()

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
    const attention = await screen.findByRole('region', { name: 'To do' })
    // Wait for the list to load (editors still see their own tasks), then check.
    expect(await within(attention).findByText(/approved: pick a time to post/)).toBeInTheDocument()
    expect(within(attention).queryByText(/is due/)).not.toBeInTheDocument()
  })
})
