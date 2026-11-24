import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'

describe('SettingsPage', () => {
  it('lists workspace members with roles', async () => {
    signInAsDemo()
    renderRoute('/settings')
    const list = await screen.findByRole('list', { name: 'Members' })
    expect(within(list).getByText('Krisha Patel')).toBeInTheDocument()
    expect(within(list).getByText('Ana Reviewer')).toBeInTheDocument()
    expect(within(list).getByText('reviewer')).toBeInTheDocument()
  })

  it('disconnects a simulated account', async () => {
    signInAsDemo()
    renderRoute('/settings')
    await userEvent.click(await screen.findByRole('button', { name: 'Disconnect LinkedIn' }))
    expect(await screen.findByRole('button', { name: 'Connect LinkedIn' })).toBeInTheDocument()
    expect(db.accounts.find((a) => a.platform === 'linkedin')!.connected).toBe(false)
  })

  it('disables integrations for non-owners', async () => {
    signInAsDemo('ws_north') // demo user is an editor there
    renderRoute('/settings')
    expect(await screen.findByRole('button', { name: 'Disconnect Instagram' })).toBeDisabled()
    expect(
      screen.getByText('Only workspace owners can manage connected accounts.'),
    ).toBeInTheDocument()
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
