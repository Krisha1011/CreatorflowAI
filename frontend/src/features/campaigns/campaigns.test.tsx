import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { db } from '@/mocks/db'
import { server } from '@/mocks/server'
import { renderRoute, signInAsDemo } from '@/test/utils'

describe('CampaignsPage', () => {
  it('lists seeded campaigns with computed progress', async () => {
    signInAsDemo()
    renderRoute('/campaigns')
    expect(await screen.findByRole('link', { name: 'Brand Awareness Month' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'New Product Launch' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Creator Education Series' })).toBeInTheDocument()
    const bars = screen.getAllByRole('progressbar', { name: 'Campaign progress' })
    expect(bars.map((b) => b.getAttribute('aria-valuenow'))).toEqual(['75', '40', '17'])
    expect(screen.getByText('Needs review')).toBeInTheDocument()
  })

  it('validates each wizard step', async () => {
    signInAsDemo()
    renderRoute('/campaigns')
    await screen.findByRole('link', { name: 'Brand Awareness Month' })
    await userEvent.click(screen.getByRole('button', { name: 'New campaign' }))
    const dialog = await screen.findByRole('dialog')

    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Instagram' }))
    const end = within(dialog).getByLabelText('End date')
    await userEvent.clear(end)
    await userEvent.type(end, '2020-01-01')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }))

    expect(await within(dialog).findByText('Give the campaign a name')).toBeInTheDocument()
    expect(within(dialog).getByText('Pick at least one channel')).toBeInTheDocument()
    expect(
      within(dialog).getByText('End date must be on or after the start date'),
    ).toBeInTheDocument()
    expect(within(dialog).getByText(/Step 1 of 2/)).toBeInTheDocument()
  })

  it('creates a campaign and lands on its detail page', async () => {
    signInAsDemo()
    const { router } = renderRoute('/campaigns')
    await screen.findByRole('link', { name: 'Brand Awareness Month' })
    await userEvent.click(screen.getByRole('button', { name: 'New campaign' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Campaign name'), 'Holiday gift guide')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'LinkedIn' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }))

    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Create AI campaign outline' }),
    )
    expect(await within(dialog).findByText(/at least 10 characters/)).toBeInTheDocument()

    await userEvent.type(
      within(dialog).getByLabelText('Audience and key message'),
      'Small business owners shopping for thoughtful client gifts.',
    )
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Create AI campaign outline' }),
    )

    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/campaigns\/cp_/))
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Holiday gift guide' }),
    ).toBeInTheDocument()
    expect(await screen.findByText('Educate')).toBeInTheDocument()
    expect(screen.getByText('Show the process')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Linked content (5)' })).toBeInTheDocument()
  })

  it('opens from the AI agent page link and sends the chosen tone', async () => {
    let sent: Record<string, unknown> | null = null
    server.use(
      http.post('*/campaigns', async ({ request }) => {
        sent = (await request.clone().json()) as Record<string, unknown>
        // no response: the normal mock handler answers
      }),
    )
    signInAsDemo()
    const { router } = renderRoute('/campaigns?new=1')
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Campaign name'), 'Christmas gifting')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }))
    await userEvent.type(
      await within(dialog).findByLabelText('Audience and key message'),
      'Gift buyers who want a hands-on present.',
    )
    await userEvent.selectOptions(within(dialog).getByLabelText('Tone'), 'Storytelling')
    // Like a post: the brand documents can be left out of this campaign.
    const docs = within(dialog).getByRole('switch', { name: 'Use my brand documents' })
    expect(docs).toBeChecked()
    await userEvent.click(docs)
    expect(within(dialog).getByText(/Off for this campaign/)).toBeInTheDocument()
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Create AI campaign outline' }),
    )
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/campaigns\/cp_/))
    expect(sent).toMatchObject({ generate: true, tone: 'Storytelling', use_documents: false })
  })

  it('prefills the wizard from the first-campaign form', async () => {
    // The quick form is the way in while there are no campaigns yet.
    server.use(http.get('*/campaigns', () => HttpResponse.json({ items: [], next_cursor: null })))
    signInAsDemo()
    renderRoute('/campaigns')
    await screen.findByRole('heading', { name: 'Start your first campaign' })
    expect(screen.queryByRole('button', { name: 'New campaign' })).not.toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: 'Campaign name' }), 'Spring refresh')
    await userEvent.click(screen.getByRole('button', { name: 'Continue to outline' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText('Campaign name')).toHaveValue('Spring refresh')
  })
})

describe('CampaignDetailPage', () => {
  it('shows strategy and linked content for a seeded campaign', async () => {
    signInAsDemo()
    renderRoute('/campaigns/cp_launch')
    expect(await screen.findByRole('heading', { name: 'New Product Launch' })).toBeInTheDocument()
    expect(screen.getByText('Teaser')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Linked content (3)' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Short tutorial/ }))
    const dialog = await screen.findByRole('dialog')
    expect(
      await within(dialog).findByRole('heading', { name: 'Short tutorial' }),
    ).toBeInTheDocument()
  })

  it('shows the empty strategy state', async () => {
    signInAsDemo()
    renderRoute('/campaigns/cp_education')
    expect(await screen.findByText("Strategy Agent hasn't run yet")).toBeInTheDocument()
  })

  it('shows not-found for an unknown or foreign campaign', async () => {
    signInAsDemo()
    renderRoute('/campaigns/nope')
    expect(await screen.findByText('Campaign not found')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'All campaigns' })).toBeInTheDocument()
  })

  it('starts an AI outline for a campaign without one', async () => {
    signInAsDemo()
    renderRoute('/campaigns/cp_education')
    await userEvent.click(await screen.findByRole('button', { name: 'Create AI campaign outline' }))
    expect(await screen.findByRole('link', { name: 'View agent run' })).toHaveAttribute(
      'href',
      '/agents/runs/run_2',
    )
  })

  it('the editor sends the whole campaign for review in one step', async () => {
    signInAsDemo('ws_violet', 'u_raj') // editor
    renderRoute('/campaigns/cp_education')
    const review = await screen.findByRole('region', { name: 'Campaign review' })
    expect(within(review).getByText('Not sent for review')).toBeInTheDocument()
    expect(within(review).getByText(/1 draft ready/)).toBeInTheDocument()

    // A campaign post can't be sent on its own.
    await userEvent.click(screen.getByRole('button', { name: /Lighting on a budget/ }))
    const drawer = await screen.findByRole('dialog')
    expect(
      await within(drawer).findByText(/goes for review, and is approved, together/),
    ).toBeInTheDocument()
    expect(
      within(drawer).queryByRole('button', { name: 'Send for review' }),
    ).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')

    await userEvent.click(
      within(review).getByRole('button', { name: 'Send campaign for review (1 post)' }),
    )
    await waitFor(() => expect(db.content.find((c) => c.id === 'c14')!.status).toBe('in_review'))
    expect(await within(review).findByText('In review')).toBeInTheDocument()
    expect(within(review).getByText(/1 post waiting for a reviewer/)).toBeInTheDocument()
  })

  it('a reviewer cannot send a campaign', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/campaigns/cp_education')
    expect(await screen.findByText("Your role doesn't include this")).toBeInTheDocument()
  })
})
