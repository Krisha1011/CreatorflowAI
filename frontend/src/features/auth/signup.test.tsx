import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { renderRoute } from '@/test/utils'

async function fill(email: string, password: string) {
  await userEvent.type(await screen.findByLabelText('Your name'), 'Mira Shah')
  await userEvent.type(screen.getByLabelText('Email'), email)
  await userEvent.type(screen.getByLabelText('Password'), password)
  await userEvent.type(screen.getByLabelText('Workspace name'), 'Mira Studio')
  await userEvent.click(screen.getByRole('button', { name: 'Create account' }))
}

describe('SignupPage', () => {
  it('rejects a short password before calling the API', async () => {
    renderRoute('/signup')
    await fill('mira@example.com', 'short')
    expect(await screen.findByText('Use at least 8 characters')).toBeInTheDocument()
  })

  it('shows email_taken on the email field', async () => {
    renderRoute('/signup')
    await fill('demo@creatorflow.ai', 'longenough1')
    expect(await screen.findByText('An account with this email already exists')).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true')
  })

  it('creates the account and starts setting up the brand', async () => {
    const { router } = renderRoute('/signup')
    await fill('mira@example.com', 'longenough1')
    await waitFor(() => expect(router.state.location.pathname).toBe('/onboarding'))
    expect(await screen.findByRole('heading', { name: 'Set up your brand' })).toBeInTheDocument()
    expect(
      await screen.findByRole('button', { name: 'Skip and find my brand' }),
    ).toBeInTheDocument()
  })
})
