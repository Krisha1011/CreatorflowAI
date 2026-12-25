import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'

async function openDialog() {
  signInAsDemo()
  const view = renderRoute('/settings')
  await userEvent.click(await screen.findByRole('button', { name: 'Delete my account' }))
  return { ...view, dialog: within(await screen.findByRole('dialog')) }
}

describe('Delete account', () => {
  it('needs the right password', async () => {
    const { dialog } = await openDialog()
    await userEvent.click(dialog.getByRole('button', { name: 'Delete everything' }))
    expect(dialog.getByText('Enter your password')).toBeInTheDocument()
    await userEvent.type(dialog.getByLabelText('Your password'), 'not-my-password')
    await userEvent.click(dialog.getByRole('button', { name: 'Delete everything' }))
    expect(await dialog.findByText("Your password isn't right")).toBeInTheDocument()
    expect(db.users.some((u) => u.id === 'u_demo')).toBe(true)
  })

  it('deletes the account and its workspace, then signs out', async () => {
    const password = db.users.find((u) => u.id === 'u_demo')!.password
    const { dialog, router } = await openDialog()
    await userEvent.type(dialog.getByLabelText('Your password'), password)
    await userEvent.click(dialog.getByRole('button', { name: 'Delete everything' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(db.users.some((u) => u.id === 'u_demo')).toBe(false)
    expect(db.workspaces.some((w) => w.id === 'ws_violet')).toBe(false)
    expect(localStorage.getItem('cf-refresh')).toBeNull()
  })
})
