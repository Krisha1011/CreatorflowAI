import { screen, waitFor, within } from '@testing-library/react'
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
  it('rejects a weak password before calling the API', async () => {
    const { router } = renderRoute('/signup')
    await fill('mira@example.com', 'short')
    expect(
      await screen.findByText(
        'Password needs at least 8 characters, a capital letter, a number, a special character such as ! @ # $',
      ),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/signup')
  })

  it('ticks off each password rule as you type', async () => {
    renderRoute('/signup')
    const rules = await screen.findByRole('list', { name: 'Your password needs' })
    const rule = (name: RegExp) => within(rules).getByRole('listitem', { name })
    expect(rule(/^A capital letter: not yet$/)).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Password'), 'Crafty')
    expect(rule(/^A capital letter: done$/)).toBeInTheDocument()
    expect(rule(/^A small letter: done$/)).toBeInTheDocument()
    expect(rule(/^A number: not yet$/)).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Password'), '#2026')
    expect(within(rules).getAllByRole('listitem', { name: /: done$/ })).toHaveLength(5)
  })

  it('shows email_taken on the email field', async () => {
    renderRoute('/signup')
    await fill('demo@creatorflow.ai', 'Longenough1!')
    expect(await screen.findByText('An account with this email already exists')).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true')
  })

  it('creates the account and starts setting up the brand', async () => {
    const { router } = renderRoute('/signup')
    await fill('mira@example.com', 'Longenough1!')
    await waitFor(() => expect(router.state.location.pathname).toBe('/onboarding'))
    expect(await screen.findByRole('heading', { name: 'Set up your brand' })).toBeInTheDocument()
    expect(
      await screen.findByRole('button', { name: 'Skip and find my brand' }),
    ).toBeInTheDocument()
  })
})
