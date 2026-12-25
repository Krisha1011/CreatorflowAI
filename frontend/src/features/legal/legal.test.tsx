import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { renderRoute, signInAsDemo } from '@/test/utils'

describe('Privacy, terms and data deletion', () => {
  it.each([
    ['/privacy', 'Privacy policy'],
    ['/terms', 'Terms of use'],
    ['/data-deletion', 'Data deletion'],
  ])('%s opens without signing in and gives the contact email', async (path, title) => {
    const { router } = renderRoute(path)
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(path)
    expect(screen.getAllByRole('link', { name: 'pkrisha644@gmail.com' })[0]).toHaveAttribute(
      'href',
      'mailto:pkrisha644@gmail.com',
    )
  })

  it('opens for someone signed in too', async () => {
    signInAsDemo()
    renderRoute('/privacy')
    expect(await screen.findByRole('heading', { name: 'Privacy policy' })).toBeInTheDocument()
  })

  it('is linked from the sign-up page', async () => {
    const { router } = renderRoute('/signup')
    await userEvent.click(await screen.findByRole('link', { name: 'Terms of use' }))
    expect(router.state.location.pathname).toBe('/terms')
  })
})
