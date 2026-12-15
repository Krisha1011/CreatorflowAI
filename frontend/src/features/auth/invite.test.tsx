import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { db, type MockInvite } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'

function addInvite(over: Partial<MockInvite> = {}): MockInvite {
  const inv: MockInvite = {
    id: 'inv_1',
    workspace_id: 'ws_violet',
    email: 'newbie@example.com',
    role: 'editor',
    status: 'pending',
    invited_by_name: 'Krisha Patel',
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    email_sent_at: new Date().toISOString(),
    token: 'tok-123456789',
    ...over,
  }
  db.invitations.push(inv)
  return inv
}

describe('Invite link', () => {
  it('lets a new person create an account and join the workspace', async () => {
    addInvite()
    const { router } = renderRoute('/invite/tok-123456789')
    expect(await screen.findByRole('heading', { name: 'Join Violet Atelier' })).toBeInTheDocument()
    expect(screen.getByText('Editor')).toBeInTheDocument()
    expect(screen.getByDisplayValue('newbie@example.com')).toBeDisabled()

    await userEvent.type(screen.getByLabelText('Your name'), 'Nia')
    await userEvent.type(screen.getByLabelText('Password'), 'Password123!')
    await userEvent.click(screen.getByRole('button', { name: 'Create account & join' }))

    expect(await screen.findByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/')
    const user = db.users.find((u) => u.email === 'newbie@example.com')!
    const ws = db.workspaces.find((w) => w.id === 'ws_violet')!
    expect(ws.members.find((m) => m.user_id === user.id)?.role).toBe('editor')
    // Joined the inviting workspace; no workspace of their own was created.
    expect(db.workspaces.filter((w) => w.members.some((m) => m.user_id === user.id))).toHaveLength(
      1,
    )
  })

  it('asks an existing user to sign in', async () => {
    addInvite({ email: 'ana@violetatelier.studio' })
    renderRoute('/invite/tok-123456789')
    expect(await screen.findByRole('button', { name: 'Sign in to accept' })).toBeInTheDocument()
  })

  it('lets a signed-in user accept', async () => {
    addInvite({ workspace_id: 'ws_north', email: 'ana@violetatelier.studio', role: 'reviewer' })
    signInAsDemo('ws_violet', 'u_ana')
    renderRoute('/invite/tok-123456789')
    await userEvent.click(await screen.findByRole('button', { name: 'Accept invitation' }))
    expect(await screen.findByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument()
    expect(
      db.workspaces.find((w) => w.id === 'ws_north')!.members.some((m) => m.user_id === 'u_ana'),
    ).toBe(true)
  })

  it('warns when signed in with a different email', async () => {
    addInvite()
    signInAsDemo()
    renderRoute('/invite/tok-123456789')
    expect(
      await screen.findByRole('button', { name: /Sign out and continue as newbie@example.com/ }),
    ).toBeInTheDocument()
  })

  it('explains expired and unknown links', async () => {
    addInvite({ expires_at: new Date(Date.now() - 1000).toISOString() })
    renderRoute('/invite/tok-123456789')
    expect(await screen.findByText(/This invitation has expired/)).toBeInTheDocument()
  })

  it('handles a link that does not exist', async () => {
    renderRoute('/invite/nope-nope-nope')
    expect(await screen.findByRole('heading', { name: 'Invitation not found' })).toBeInTheDocument()
  })
})
