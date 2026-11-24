import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'

async function row(id: string) {
  return within(await screen.findByTestId(`row-${id}`))
}

describe('Approvals', () => {
  it('lists the items waiting for review', async () => {
    signInAsDemo()
    renderRoute('/approvals')
    for (const id of ['c4', 'c7', 'c13'])
      expect(await screen.findByTestId(`row-${id}`)).toBeInTheDocument()
    expect(screen.queryByTestId('row-c1')).not.toBeInTheDocument()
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
    signInAsDemo()
    renderRoute('/approvals')
    const r = await row('c13')
    expect(r.getByRole('button', { name: /Approve Launch teaser/ })).toBeDisabled()
    expect(r.getByText('1 error')).toBeInTheDocument()
  })

  it('requests changes with a comment', async () => {
    signInAsDemo()
    renderRoute('/approvals')
    const r = await row('c7')
    await userEvent.click(r.getByRole('button', { name: /Request changes on Carousel/ }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('What should change?'), 'Shorter slide 2')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send back' }))
    await waitFor(() => expect(screen.queryByTestId('row-c7')).not.toBeInTheDocument())
    const c7 = db.content.find((c) => c.id === 'c7')!
    expect(c7.status).toBe('draft')
    expect(c7.review_comment).toBe('Shorter slide 2')
  })

  it('disables actions for non-reviewers', async () => {
    signInAsDemo('ws_north') // demo user is an editor there
    db.content.push({ ...db.content.find((c) => c.id === 'c4')!, id: 'cx', brand_id: 'b_lumen' })
    renderRoute('/approvals')
    const r = await row('cx')
    expect(r.getByRole('button', { name: /Approve/ })).toBeDisabled()
    expect(screen.getByText(/Only reviewers and owners can approve/)).toBeInTheDocument()
  })
})
