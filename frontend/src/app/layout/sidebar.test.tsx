import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { setSidebarClosed } from '@/lib/sidebar'
import { renderRoute, signInAsDemo } from '@/test/utils'

afterEach(() => setSidebarClosed(false))

describe('Sidebar', () => {
  it('closes to icons, shows labels on hover, and remembers it', async () => {
    signInAsDemo()
    renderRoute('/settings')
    const nav = await screen.findByRole('navigation', { name: 'Main navigation' })
    const home = within(nav).getByRole('link', { name: 'Home' })
    expect(within(home).getByText('Home')).not.toHaveClass('sr-only')

    await userEvent.click(screen.getByRole('button', { name: 'Close sidebar' }))
    expect(localStorage.getItem('cf-sidebar')).toBe('closed')
    // Icons only: the label stays for screen readers, and shows on hover.
    expect(within(home).getByText('Home')).toHaveClass('sr-only')
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    await userEvent.hover(home)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Home')
    await userEvent.unhover(home)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()

    const open = screen.getByRole('button', { name: 'Open sidebar' })
    expect(open).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(open)
    expect(localStorage.getItem('cf-sidebar')).toBeNull()
    expect(within(home).getByText('Home')).not.toHaveClass('sr-only')
    await userEvent.hover(home)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })
})
