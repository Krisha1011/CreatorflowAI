import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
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
    await userEvent.click(screen.getByRole('button', { name: '＋ New campaign' }))
    const dialog = await screen.findByRole('dialog')

    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Instagram' }))
    const end = within(dialog).getByLabelText('End date')
    await userEvent.clear(end)
    await userEvent.type(end, '2020-01-01')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next →' }))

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
    await userEvent.click(screen.getByRole('button', { name: '＋ New campaign' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Campaign name'), 'Holiday gift guide')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'LinkedIn' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next →' }))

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

  it('prefills the wizard from the brief builder', async () => {
    signInAsDemo()
    renderRoute('/campaigns')
    await screen.findByRole('link', { name: 'Brand Awareness Month' })
    await userEvent.type(screen.getByRole('textbox', { name: 'Campaign name' }), 'Spring refresh')
    await userEvent.click(screen.getByRole('button', { name: 'Continue to outline →' }))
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
    expect(screen.getByRole('link', { name: '← All campaigns' })).toBeInTheDocument()
  })

  it('starts an AI outline for a campaign without one', async () => {
    signInAsDemo()
    renderRoute('/campaigns/cp_education')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Create AI campaign outline ✦' }),
    )
    expect(await screen.findByRole('link', { name: 'View agent run →' })).toHaveAttribute(
      'href',
      '/agents/runs/run_2',
    )
  })
})
