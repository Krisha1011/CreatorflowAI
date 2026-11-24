import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { renderRoute, signInAsDemo } from '@/test/utils'

describe('auth + shell', () => {
  it('redirects anonymous users to /login', async () => {
    const { router } = renderRoute('/calendar')
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
  })

  it('shows an error for wrong credentials', async () => {
    renderRoute('/login')
    await userEvent.type(await screen.findByLabelText('Email'), 'demo@creatorflow.ai')
    await userEvent.type(screen.getByLabelText('Password'), 'wrong')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect')
  })

  it('validates the form before calling the API', async () => {
    renderRoute('/login')
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText('Enter a valid email')).toBeInTheDocument()
  })

  it('signs in with the demo account and returns to the requested page', async () => {
    const { router } = renderRoute('/calendar')
    await userEvent.click(await screen.findByRole('button', { name: 'Try the demo workspace' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/calendar'))
    expect(await screen.findByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument()
  })

  it('restores a session and renders the shell with a breadcrumb', async () => {
    signInAsDemo()
    renderRoute('/settings')
    const nav = await screen.findByRole('navigation', { name: 'Main navigation' })
    expect(nav).toHaveTextContent('AI Content Studio')
    expect(await screen.findByRole('button', { name: 'Switch workspace' })).toHaveTextContent(
      'Violet Atelier',
    )
  })

  it('shows a not-found page for unknown routes', async () => {
    signInAsDemo()
    renderRoute('/nope')
    expect(await screen.findByText('Page not found')).toBeInTheDocument()
  })
})
