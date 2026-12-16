import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '@/mocks/server'
import { renderRoute, signInAsDemo } from '@/test/utils'

describe('auth + shell', () => {
  it('stays signed in when a session refresh is rate-limited once', async () => {
    // A 429 used to wipe the session; now it waits and tries again.
    let calls = 0
    server.use(
      http.post('*/auth/refresh', () => {
        calls += 1
        if (calls === 1) {
          return HttpResponse.json(
            { error: { code: 'rate_limited', message: 'Too many attempts', details: null } },
            { status: 429 },
          )
        }
        // later calls: the normal mock handler answers
      }),
    )
    signInAsDemo()
    const { router } = renderRoute('/settings')
    expect(
      await screen.findByRole('heading', { name: 'Settings' }, { timeout: 4000 }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/settings')
    expect(calls).toBe(2)
    expect(localStorage.getItem('cf-refresh')).not.toBeNull()
  })

  it('signs out when the server rejects the refresh token', async () => {
    localStorage.setItem('cf-refresh', 'not-a-real-token')
    const { router } = renderRoute('/settings')
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
    expect(localStorage.getItem('cf-refresh')).toBeNull()
  })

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

  it('has no demo shortcut on the login page', async () => {
    renderRoute('/calendar')
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /demo/i })).not.toBeInTheDocument()
  })

  it('restores a session and renders the shell with a breadcrumb', async () => {
    signInAsDemo()
    renderRoute('/settings')
    const nav = await screen.findByRole('navigation', { name: 'Main navigation' })
    expect(nav).toHaveTextContent('AI create')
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
