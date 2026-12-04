import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'

describe('AgentsPage', () => {
  it('is the Activity log tab of Insights', async () => {
    signInAsDemo()
    renderRoute('/agents')
    expect(await screen.findByRole('heading', { name: 'Insights' })).toBeInTheDocument()
    const tabs = screen.getByRole('navigation', { name: 'Insights' })
    expect(within(tabs).getByRole('link', { name: 'Activity log' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(within(tabs).getByRole('link', { name: 'Results' })).toHaveAttribute(
      'href',
      '/analytics',
    )
    expect(screen.getByRole('heading', { name: 'Run history' })).toBeInTheDocument()
  })

  it('splits the AI cost between the text model and the image model', async () => {
    signInAsDemo()
    renderRoute('/agents')
    const text = await screen.findByRole('region', { name: 'Text model' })
    expect(within(text).getByText('Gemini 3.8 Flash')).toBeInTheDocument()
    expect(within(text).getByText('$0.035')).toBeInTheDocument()
    const image = screen.getByRole('region', { name: 'Image model' })
    expect(within(image).getByText('Nano Banana 2.1')).toBeInTheDocument()
    expect(within(image).getByText('$0.135')).toBeInTheDocument()
    expect(within(image).getByText('4 images made')).toBeInTheDocument()
    expect(screen.getByText(/\$0\.170 in total/)).toBeInTheDocument()
    // Each run shows both costs too.
    const table = await screen.findByRole('table', { name: 'Agent runs' })
    expect(within(table).getByRole('columnheader', { name: 'Text cost' })).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: 'Image cost' })).toBeInTheDocument()
  })

  it('lists the seeded runs with their status', async () => {
    signInAsDemo()
    renderRoute('/agents')
    const table = await screen.findByRole('table', { name: 'Agent runs' })
    expect(await screen.findByText('Campaign: New Product Launch')).toBeInTheDocument()
    expect(table.querySelectorAll('a[href^="/agents/runs/"]')).toHaveLength(4)
    expect(screen.getByText('Awaiting approval')).toBeInTheDocument()
  })

  it('editors see the Activity log without any costs', async () => {
    signInAsDemo('ws_violet', 'u_raj')
    renderRoute('/agents')
    const table = await screen.findByRole('table', { name: 'Agent runs' })
    expect(await screen.findByText('Campaign: New Product Launch')).toBeInTheDocument()
    expect(within(table).getByRole('columnheader', { name: 'Tokens' })).toBeInTheDocument()
    expect(within(table).queryByRole('columnheader', { name: 'Text cost' })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'AI cost' })).not.toBeInTheDocument()
    expect(screen.queryByText(/\$\d/)).not.toBeInTheDocument()
  })

  it('editors open a run without its cost', async () => {
    signInAsDemo('ws_violet', 'u_raj')
    renderRoute('/agents/runs/run_4')
    expect(await screen.findByText('tr_run_4')).toBeInTheDocument()
    expect(screen.queryByText('Estimated cost')).not.toBeInTheDocument()
  })

  it('reviewers do not see the agents page', async () => {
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
    expect(screen.getByRole('link', { name: 'Back to Activity log' })).toHaveAttribute(
      'href',
      '/agents',
    )
  })

  it('a paused campaign run waits on its campaign review', async () => {
    signInAsDemo() // owner
    renderRoute('/agents/runs/run_2')
    const review = await screen.findByRole('region', { name: 'Campaign review' })
    expect(screen.getByText('Spring, made by hand')).toBeInTheDocument()
    const drafts = screen.getByRole('list', { name: 'Run drafts' })
    expect(within(drafts).getAllByRole('listitem')).toHaveLength(2)
    expect(within(review).getByText(/2 posts waiting for a reviewer/)).toBeInTheDocument()
    expect(within(review).getByRole('link', { name: 'Review campaign' })).toHaveAttribute(
      'href',
      '/approvals/campaigns/cp_launch',
    )
    expect(
      screen.getByRole('link', { name: /Open the campaign “New Product Launch”/ }),
    ).toBeInTheDocument()
  })

  it('approving the campaign continues the run to its schedule', async () => {
    db.content.find((c) => c.id === 'c13')!.validation.errors = []
    signInAsDemo()
    const { router } = renderRoute('/approvals/campaigns/cp_launch')
    await userEvent.click(await screen.findByRole('button', { name: 'Approve campaign (2 posts)' }))
    await waitFor(() => expect(db.content.find((c) => c.id === 'c7')!.status).toBe('approved'))
    await router.navigate('/agents/runs/run_2')
    expect(await screen.findByRole('list', { name: 'Proposed schedule' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Campaign review' })).not.toBeInTheDocument()

    // Accept the proposal: the approved posts land on the calendar.
    await userEvent.click(await screen.findByRole('button', { name: 'Schedule 2 posts' }))
    expect(await screen.findByRole('link', { name: /2 on the calendar/ })).toHaveAttribute(
      'href',
      '/calendar',
    )
    expect(db.content.find((c) => c.id === 'c7')!.status).toBe('scheduled')
  })

  it('a sent-back campaign run offers to revise its drafts with AI', async () => {
    signInAsDemo()
    const { router } = renderRoute('/approvals/campaigns/cp_launch')
    await userEvent.click(await screen.findByRole('button', { name: 'Send whole campaign back' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('What should change?'), 'Shorter hooks')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send back' }))
    const c7 = db.content.find((c) => c.id === 'c7')!
    await waitFor(() => expect(c7.review_comment).toBe('Shorter hooks'))
    expect(c7.status).toBe('draft')

    await router.navigate('/agents/runs/run_2')
    expect(await screen.findByRole('heading', { name: 'Changes requested' })).toBeInTheDocument()
    // The editor lets the AI revise every sent-back draft from the comment.
    await userEvent.click(screen.getByRole('button', { name: 'Revise 2 drafts with AI' }))
    await waitFor(() => expect(c7.ai_revision?.feedback).toBe('Shorter hooks'))
    expect(c7.status).toBe('draft') // still waits for a person to check and resend the campaign
  })

  it('the editor sends a drafted campaign run for review', async () => {
    for (const id of ['c7', 'c13']) {
      const c = db.content.find((x) => x.id === id)!
      c.status = 'draft'
      c.validation.errors = []
    }
    signInAsDemo('ws_violet', 'u_raj') // editor
    renderRoute('/agents/runs/run_2')
    const review = await screen.findByRole('region', { name: 'Campaign review' })
    expect(within(review).getByText(/2 drafts ready/)).toBeInTheDocument()
    expect(within(review).queryByRole('link', { name: 'Review campaign' })).not.toBeInTheDocument()
    await userEvent.click(
      within(review).getByRole('button', { name: 'Send campaign for review (2 posts)' }),
    )
    await waitFor(() => expect(db.content.find((c) => c.id === 'c7')!.status).toBe('in_review'))
    expect(db.content.find((c) => c.id === 'c13')!.status).toBe('in_review')
  })
})
