import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { renderRoute, signInAsDemo } from '@/test/utils'

function scrollTo(y: number) {
  act(() => {
    Object.defineProperty(window, 'scrollY', { value: y, configurable: true })
    fireEvent.scroll(window)
  })
}

afterEach(() => Object.defineProperty(window, 'scrollY', { value: 0, configurable: true }))

describe('Top bar', () => {
  it('hides once the page scrolls down and comes back only at the top', async () => {
    signInAsDemo()
    renderRoute('/settings')
    const bar = (await screen.findByRole('button', { name: 'Account menu' })).closest('header')!
    const hidden = () => bar.className.includes('-translate-y-')
    expect(hidden()).toBe(false)

    scrollTo(600)
    expect(hidden()).toBe(true)
    // Scrolling back up part of the way keeps it out of the way.
    scrollTo(300)
    expect(hidden()).toBe(true)
    scrollTo(0)
    expect(hidden()).toBe(false)
  })
})
