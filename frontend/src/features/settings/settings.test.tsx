import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { CONNECTED, db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'

describe('SettingsPage', () => {
  it('lists workspace members with their roles (owner)', async () => {
    signInAsDemo()
    renderRoute('/settings')
    const list = await screen.findByRole('list', { name: 'Members' })
    expect(within(list).getByText('Krisha Patel')).toBeInTheDocument()
    expect(within(list).getByText('Ana Reviewer')).toBeInTheDocument()
    expect(within(list).getByLabelText('Role for Ana Reviewer')).toHaveValue('reviewer')
  })

  it('without Meta app keys, posts are shared from the phone (no Connect button)', async () => {
    signInAsDemo()
    renderRoute('/settings')
    expect(await screen.findByText('Not connected')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Connect|Disconnect/ })).not.toBeInTheDocument()
    expect(screen.getByText(/Posts are shared from your phone/)).toBeInTheDocument()
  })

  it('an owner can connect Instagram once the server has Meta app keys', async () => {
    db.integrations.instagram.available = true
    signInAsDemo()
    renderRoute('/settings')
    expect(await screen.findByRole('button', { name: 'Connect Instagram' })).toBeInTheDocument()
  })

  it('shows the connected account and disconnects it', async () => {
    db.integrations.instagram = { available: true, account: CONNECTED }
    signInAsDemo()
    renderRoute('/settings?instagram=connected')
    expect(await screen.findByText('@violet.studio')).toBeInTheDocument()
    expect(await screen.findByText('Instagram connected')).toBeInTheDocument() // the toast
    expect(screen.getByText(/go out by themselves/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Disconnect' }))
    await waitFor(() => expect(db.integrations.instagram.account).toBeNull())
  })

  it('says when the Instagram login stopped working and offers Reconnect', async () => {
    db.integrations.instagram = {
      available: true,
      account: { ...CONNECTED, needs_reconnect: true, problem: 'Session revoked.' },
    }
    signInAsDemo()
    renderRoute('/settings')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Session revoked\. Until you reconnect/,
    )
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument()
    expect(screen.queryByText(/go out by themselves/)).not.toBeInTheDocument()
  })

  it('shows non-owners only their profile and role', async () => {
    signInAsDemo('ws_north') // demo user is an editor there
    renderRoute('/settings')
    expect(await screen.findByRole('heading', { name: 'Your role' })).toBeInTheDocument()
    expect(screen.getByText(/Creates posts and campaigns with AI/)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Team' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Connected accounts' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Leave Northwind Agency' })).toBeInTheDocument()
  })

  it('updates the profile name', async () => {
    signInAsDemo()
    renderRoute('/settings')
    const name = await screen.findByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Krisha P.')
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))
    expect(await screen.findByText('Profile updated')).toBeInTheDocument()
    expect(db.users.find((u) => u.id === 'u_demo')!.name).toBe('Krisha P.')
  })

  it('shows usage against the budget', async () => {
    signInAsDemo()
    renderRoute('/settings')
    expect(
      await screen.findByRole('progressbar', { name: 'Spend vs monthly budget' }),
    ).toBeInTheDocument()
  })
})

describe('Team management', () => {
  it('invites a teammate and shows the link to copy', async () => {
    signInAsDemo()
    renderRoute('/settings')
    const form = await screen.findByRole('form', { name: 'Invite a teammate' })
    await userEvent.type(within(form).getByLabelText('Email'), 'new.reviewer@example.com')
    await userEvent.selectOptions(within(form).getByLabelText('Role'), 'reviewer')
    await userEvent.click(within(form).getByRole('button', { name: 'Send invite' }))

    const link = await screen.findByRole('status', { name: 'Invite link' })
    const url = within(link).getByLabelText<HTMLInputElement>('Invite URL').value
    expect(url).toContain('/invite/invite-')
    const pending = await screen.findByRole('list', { name: 'Pending invitations' })
    expect(pending).toHaveTextContent('new.reviewer@example.com')
    expect(pending).toHaveTextContent('Reviewer')
    expect(db.invitations[0]).toMatchObject({ email: 'new.reviewer@example.com', role: 'reviewer' })
  })

  it('refuses to invite someone who is already a member', async () => {
    signInAsDemo()
    renderRoute('/settings')
    const form = await screen.findByRole('form', { name: 'Invite a teammate' })
    await userEvent.type(within(form).getByLabelText('Email'), 'ana@violetatelier.studio')
    await userEvent.click(within(form).getByRole('button', { name: 'Send invite' }))
    expect(await within(form).findByText('This person is already in the workspace')).toBeVisible()
  })

  it('cancels a pending invitation', async () => {
    signInAsDemo()
    renderRoute('/settings')
    const form = await screen.findByRole('form', { name: 'Invite a teammate' })
    await userEvent.type(within(form).getByLabelText('Email'), 'temp@example.com')
    await userEvent.click(within(form).getByRole('button', { name: 'Send invite' }))
    await userEvent.click(
      await screen.findByRole('button', { name: 'Cancel invite to temp@example.com' }),
    )
    await waitFor(() =>
      expect(screen.queryByRole('list', { name: 'Pending invitations' })).not.toBeInTheDocument(),
    )
    expect(db.invitations[0]!.status).toBe('revoked')
  })

  it('changes a member role and removes a member', async () => {
    signInAsDemo()
    renderRoute('/settings')
    const select = await screen.findByLabelText('Role for Raj Editor')
    await userEvent.selectOptions(select, 'reviewer')
    await waitFor(() =>
      expect(db.workspaces[0]!.members.find((m) => m.user_id === 'u_raj')!.role).toBe('reviewer'),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Remove Raj Editor' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.queryByText('Raj Editor')).not.toBeInTheDocument())
  })
})
