import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'

function sendBack(id: string, comment: string) {
  const c = db.content.find((x) => x.id === id)!
  c.status = 'draft'
  c.review_comment = comment
  c.ai_revision = null
  return c
}

describe('Changes requested (editor)', () => {
  it('lists sent-back drafts with the comment and revises one with AI', async () => {
    const c = sendBack('c4', 'Add the wick-trimming tip')
    signInAsDemo('ws_violet', 'u_raj') // editor
    renderRoute('/changes')
    const list = await screen.findByRole('list', { name: 'Change requests' })
    const row = within(list).getByText(c.title).closest('li')!
    expect(within(row).getByText('Add the wick-trimming tip')).toBeInTheDocument()

    await userEvent.click(within(row).getByRole('button', { name: 'Revise with AI ✦' }))
    await waitFor(() => expect(c.ai_revision?.feedback).toBe('Add the wick-trimming tip'))
    expect(c.current.body).toContain('Revised: Add the wick-trimming tip')
    expect(c.status).toBe('draft') // the editor checks it first

    // The row now offers to check the new version and send it.
    const updated = await within(list).findByText(/AI revised \(v\d+\)/)
    await userEvent.click(within(updated.closest('li')!).getByRole('button', { name: /Check/ }))
    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getByText(/The AI rewrote this from the request/)).toBeInTheDocument()
    await userEvent.click(within(drawer).getByRole('button', { name: 'Send for review' }))
    await waitFor(() => expect(c.status).toBe('in_review'))
  })

  it('lets the editor add a note in the editor drawer', async () => {
    const c = sendBack('c7', 'Shorter, please')
    signInAsDemo('ws_violet', 'u_raj')
    renderRoute('/changes')
    const list = await screen.findByRole('list', { name: 'Change requests' })
    const row = within(list).getByText(c.title).closest('li')!
    await userEvent.click(within(row).getByRole('button', { name: 'Open draft' }))
    const drawer = await screen.findByRole('dialog')
    await userEvent.type(
      within(drawer).getByLabelText('Extra note for the AI (optional)'),
      'Keep the emoji',
    )
    await userEvent.click(within(drawer).getByRole('button', { name: 'Revise with AI ✦' }))
    await waitFor(() => expect(c.ai_revision?.feedback).toContain('Keep the emoji'))
  })

  it('is not open to reviewers (they ask for changes, editors make them)', async () => {
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/changes')
    expect(await screen.findByText("Your role doesn't include this")).toBeInTheDocument()
  })

  it('shows an empty state when nothing was sent back', async () => {
    signInAsDemo('ws_violet', 'u_raj')
    renderRoute('/changes')
    expect(await screen.findByText('No change requests')).toBeInTheDocument()
  })
})
