import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'

describe('AgentsPage', () => {
  it('shows the 6 agent cards and the supervisor', async () => {
    signInAsDemo()
    renderRoute('/agents')
    expect(
      await screen.findByRole('heading', { name: 'CreatorFlow AI Agents' }),
    ).toBeInTheDocument()
    for (const n of ['01', '02', '03', '04', '05', '06']) {
      expect(screen.getByText(`AGENT ${n}`)).toBeInTheDocument()
    }
    expect(screen.getByText('Performance Insights Agent')).toBeInTheDocument()
    expect(screen.getByText('Supervisor (routing node)')).toBeInTheDocument()
  })

  it('lists the seeded runs with their status', async () => {
    signInAsDemo()
    renderRoute('/agents')
    const table = await screen.findByRole('table', { name: 'Agent runs' })
    expect(await screen.findByText('Campaign: New Product Launch')).toBeInTheDocument()
    expect(table.querySelectorAll('a[href^="/agents/runs/"]')).toHaveLength(4)
    expect(screen.getByText('Awaiting approval')).toBeInTheDocument()
  })

  it('starts a campaign run and opens it', async () => {
    signInAsDemo()
    const { router } = renderRoute('/agents')
    const form = await screen.findByRole('form', { name: 'Start a campaign run' })
    await userEvent.type(
      within(form).getByLabelText('Campaign objective'),
      'Launch the spring candle collection',
    )
    await userEvent.selectOptions(within(form).getByLabelText('Posts'), '2')
    await userEvent.click(within(form).getByRole('button', { name: 'Run the agents ✦' }))
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/agents\/runs\/run_/))
    const created = db.runs[0]!
    expect(created.intent).toBe('campaign')
    expect(created.request).toMatchObject({ posts: 2, channels: ['instagram', 'linkedin'] })
  })

  it('validates the campaign form', async () => {
    signInAsDemo()
    renderRoute('/agents')
    const form = await screen.findByRole('form', { name: 'Start a campaign run' })
    await userEvent.click(within(form).getByLabelText('Instagram'))
    await userEvent.click(within(form).getByLabelText('LinkedIn'))
    await userEvent.click(within(form).getByRole('button', { name: 'Run the agents ✦' }))
    expect(await within(form).findByText('Pick at least one channel')).toBeInTheDocument()
    expect(within(form).getByText(/at least 10 characters/)).toBeInTheDocument()
  })

  it('reviewers cannot start runs', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/agents')
    expect(await screen.findByText("Your role doesn't include this")).toBeInTheDocument()
  })
})

describe('RunDetailPage', () => {
  it('shows the step timeline with the failed step error', async () => {
    signInAsDemo()
    renderRoute('/agents/runs/run_4')
    expect(
      await screen.findByRole('heading', { name: 'Draft: Moodboard Monday' }),
    ).toBeInTheDocument()
    expect(screen.getByText('tr_run_4')).toBeInTheDocument()
    expect(screen.getByText('Intake / Supervisor')).toBeInTheDocument()
    const alerts = screen.getAllByRole('alert')
    expect(alerts.every((a) => a.textContent?.includes('LLM timeout'))).toBe(true)
    expect(screen.getByRole('img', { name: 'Failed' })).toBeInTheDocument()
  })

  it('shows not-found for an unknown run', async () => {
    signInAsDemo()
    renderRoute('/agents/runs/nope')
    expect(await screen.findByText('Run not found')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to AI Agents →' })).toHaveAttribute(
      'href',
      '/agents',
    )
  })

  it('a paused campaign shows its strategy and drafts and can be approved', async () => {
    signInAsDemo()
    renderRoute('/agents/runs/run_2')
    const panel = await screen.findByRole('region', { name: 'Approval' })
    expect(screen.getByText('Spring, made by hand')).toBeInTheDocument()
    const drafts = screen.getByRole('list', { name: 'Run drafts' })
    expect(within(drafts).getAllByRole('listitem')).toHaveLength(2)

    await userEvent.click(within(panel).getByRole('button', { name: /Approve all/ }))
    expect(await screen.findByRole('list', { name: 'Proposed schedule' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Approval' })).not.toBeInTheDocument()
    expect(db.content.find((c) => c.id === 'c4')!.status).toBe('approved')

    // Accept the proposal: the approved posts land on the calendar.
    await userEvent.click(await screen.findByRole('button', { name: 'Schedule 2 posts' }))
    expect(await screen.findByRole('link', { name: /2 on the calendar/ })).toHaveAttribute(
      'href',
      '/calendar',
    )
    expect(db.content.find((c) => c.id === 'c4')!.status).toBe('scheduled')
  })

  it('request changes sends the drafts back with the comment', async () => {
    signInAsDemo()
    renderRoute('/agents/runs/run_2')
    const panel = await screen.findByRole('region', { name: 'Approval' })
    await userEvent.click(within(panel).getByRole('button', { name: 'Request changes' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('What should change?'), 'Shorter hooks')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send back' }))
    expect(await screen.findByRole('heading', { name: 'Changes requested' })).toBeInTheDocument()
    const c7 = db.content.find((c) => c.id === 'c7')!
    expect(c7.status).toBe('draft')
    expect(c7.review_comment).toBe('Shorter hooks')

    // The editor lets the AI revise every sent-back draft from the comment.
    await userEvent.click(screen.getByRole('button', { name: 'Revise 2 drafts with AI ✦' }))
    await waitFor(() => expect(c7.ai_revision?.feedback).toBe('Shorter hooks'))
    expect(c7.status).toBe('draft') // still waits for a person to check and resubmit
  })

  it('editors see the paused run but cannot approve it', async () => {
    signInAsDemo('ws_violet', 'u_raj')
    renderRoute('/agents/runs/run_2')
    const panel = await screen.findByRole('region', { name: 'Approval' })
    expect(within(panel).queryByRole('button', { name: /Approve all/ })).not.toBeInTheDocument()
    expect(within(panel).getByText(/Only reviewers and owners can approve/)).toBeInTheDocument()
  })

  it('reviewers reach paused runs from Approvals', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/approvals')
    const runs = await screen.findByRole('region', { name: 'Campaign runs waiting for approval' })
    const links = within(runs).getAllByRole('link', { name: 'Review run →' })
    expect(links.map((a) => a.getAttribute('href'))).toContain('/agents/runs/run_2')
  })
})
