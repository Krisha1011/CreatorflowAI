import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'

async function row(id: string) {
  return within(await screen.findByTestId(`row-${id}`))
}

describe('Approvals', () => {
  it('lists single posts one by one and campaigns as one item', async () => {
    signInAsDemo()
    renderRoute('/approvals')
    expect(await screen.findByTestId('row-c4')).toBeInTheDocument()
    // c7 and c13 belong to "New Product Launch": they are reviewed with it.
    const campaigns = await screen.findByRole('region', { name: 'Campaigns waiting for review' })
    expect(within(campaigns).getByText('New Product Launch')).toBeInTheDocument()
    expect(within(campaigns).getByText(/2 posts/)).toBeInTheDocument()
    expect(within(campaigns).getByRole('link', { name: 'Review campaign →' })).toHaveAttribute(
      'href',
      '/approvals/campaigns/cp_launch',
    )
    for (const id of ['c1', 'c7', 'c13'])
      expect(screen.queryByTestId(`row-${id}`)).not.toBeInTheDocument()
  })

  it('approves an item and removes it from the queue', async () => {
    signInAsDemo()
    renderRoute('/approvals')
    const r = await row('c4')
    await userEvent.click(r.getByRole('button', { name: /Approve 3 tips/ }))
    await waitFor(() => expect(screen.queryByTestId('row-c4')).not.toBeInTheDocument())
    expect(db.content.find((c) => c.id === 'c4')!.status).toBe('approved')
  })

  it('blocks approval when validation has errors', async () => {
    db.content.find((c) => c.id === 'c4')!.validation.errors = [
      { code: 'banned_word', message: 'Avoid “cheap”', field: 'body' },
    ]
    signInAsDemo()
    renderRoute('/approvals')
    const r = await row('c4')
    expect(r.getByRole('button', { name: /Approve 3 tips/ })).toBeDisabled()
    expect(r.getByText('1 error')).toBeInTheDocument()
  })

  it('requests changes with a comment', async () => {
    signInAsDemo()
    renderRoute('/approvals')
    const r = await row('c4')
    await userEvent.click(r.getByRole('button', { name: /Request changes on 3 tips/ }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('What should change?'), 'Shorter slide 2')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send back' }))
    await waitFor(() => expect(screen.queryByTestId('row-c4')).not.toBeInTheDocument())
    const c4 = db.content.find((c) => c.id === 'c4')!
    expect(c4.status).toBe('draft')
    expect(c4.review_comment).toBe('Shorter slide 2')
  })

  it('is not part of an editor’s workspace', async () => {
    signInAsDemo('ws_north') // demo user is an editor there
    renderRoute('/approvals')
    expect(await screen.findByText("Your role doesn't include this")).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(within(nav).queryByRole('link', { name: /Approvals/ })).not.toBeInTheDocument()
  })

  it('lets a reviewer approve', async () => {
    signInAsDemo('ws_violet', 'u_ana') // Ana is a reviewer in Violet Atelier
    renderRoute('/approvals')
    const r = await row('c4')
    expect(r.getByRole('button', { name: /Approve/ })).toBeEnabled()
  })
})

describe('Campaign review', () => {
  const posts = () => db.content.filter((c) => c.campaign_id === 'cp_launch')

  it('shows the whole campaign with every post', async () => {
    signInAsDemo('ws_violet', 'u_ana') // reviewer
    renderRoute('/approvals/campaigns/cp_launch')
    expect(await screen.findByRole('heading', { name: 'New Product Launch' })).toBeInTheDocument()
    const list = await screen.findByRole('list', { name: 'Campaign posts' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(3) // incl. the scheduled one
    expect(within(list).getByText('Carousel: 5 lighting setups')).toBeInTheDocument()
    expect(within(list).getByText('Launch teaser: brand-kit templates')).toBeInTheDocument()
    // One post still has a validation error, so the campaign can't be approved yet.
    expect(screen.getByRole('button', { name: 'Approve campaign (2 posts)' })).toBeDisabled()
    expect(screen.getByText(/1 post has validation errors/)).toBeInTheDocument()
  })

  it('approves every post at once', async () => {
    db.content.find((c) => c.id === 'c13')!.validation.errors = []
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/approvals/campaigns/cp_launch')
    await userEvent.click(await screen.findByRole('button', { name: 'Approve campaign (2 posts)' }))
    await waitFor(() =>
      expect(posts().map((c) => c.status)).toEqual(['scheduled', 'approved', 'approved']),
    )
    expect(await screen.findByText(/Nothing is waiting for review/)).toBeInTheDocument()
    // The paused agent run continued to its schedule proposal.
    expect(db.runs.find((r) => r.id === 'run_2')!.status).toBe('completed')
  })

  it('sends the whole campaign back with one comment', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/approvals/campaigns/cp_launch')
    await userEvent.click(await screen.findByRole('button', { name: 'Send whole campaign back' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('What should change?'), 'Shorter hooks')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send back' }))
    await waitFor(() =>
      expect(
        posts()
          .filter((c) => c.status === 'draft')
          .map((c) => c.review_comment),
      ).toEqual(['Shorter hooks', 'Shorter hooks']),
    )
  })

  it('sends one post back with its own comment and approves the rest', async () => {
    db.content.find((c) => c.id === 'c13')!.validation.errors = []
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/approvals/campaigns/cp_launch')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Request changes on Carousel: 5 lighting setups' }),
    )
    const dialog = await screen.findByRole('dialog')
    const send = within(dialog).getByRole('button', { name: 'Send this post back' })
    expect(send).toBeDisabled() // a single post needs its own comment
    await userEvent.type(
      within(dialog).getByLabelText('What should change in this post?'),
      'Show the ring light',
    )
    await userEvent.click(send)
    const c7 = db.content.find((c) => c.id === 'c7')!
    await waitFor(() => expect(c7.status).toBe('draft'))
    expect(c7.review_comment).toBe('Show the ring light')
    expect(db.content.find((c) => c.id === 'c13')!.status).toBe('in_review')
    expect(await screen.findByText(/1 post sent back to the editor/)).toBeInTheDocument()
    expect(screen.getByText('Show the ring light')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Approve the other 1 post' }))
    await waitFor(() => expect(db.content.find((c) => c.id === 'c13')!.status).toBe('approved'))
    expect(c7.status).toBe('draft')
  })

  it('a campaign post has no approve button of its own', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/approvals/campaigns/cp_launch')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Read Carousel: 5 lighting setups' }),
    )
    const drawer = await screen.findByRole('dialog')
    expect(
      await within(drawer).findByText(/goes for review, and is approved, together/),
    ).toBeInTheDocument()
    expect(within(drawer).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
    expect(within(drawer).getByRole('button', { name: 'Request changes' })).toBeInTheDocument()
  })
})

describe('Open and Preview (owner)', () => {
  it('opens a post waiting for approval, or goes straight to its preview', async () => {
    signInAsDemo() // owner
    renderRoute('/approvals')
    const r = await row('c4')
    await userEvent.click(
      r.getByRole('button', { name: 'Preview 3 tips for better product photos' }),
    )
    let drawer = within(await screen.findByRole('dialog'))
    expect(drawer.getByRole('tab', { name: 'Preview' })).toHaveAttribute('aria-selected', 'true')
    expect(drawer.getByRole('region', { name: 'Instagram preview' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await userEvent.click(r.getByRole('button', { name: 'Open 3 tips for better product photos' }))
    drawer = within(await screen.findByRole('dialog'))
    expect(drawer.getByRole('tab', { name: 'Content' })).toHaveAttribute('aria-selected', 'true')
    expect(drawer.getByLabelText('Hook')).toBeInTheDocument()
  })

  it('previews a post from the campaign review page', async () => {
    signInAsDemo()
    renderRoute('/approvals/campaigns/cp_launch')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Preview Carousel: 5 lighting setups' }),
    )
    const drawer = within(await screen.findByRole('dialog'))
    expect(drawer.getByRole('region', { name: 'Instagram preview' })).toBeInTheDocument()
  })
})
