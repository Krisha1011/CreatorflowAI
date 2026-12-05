import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { CONNECTED, db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'

/** Owner: find competitors and follow Knotty Tales, so there is something to analyse. */
async function followOne() {
  db.integrations.instagram = { available: true, account: CONNECTED }
  signInAsDemo()
  const page = renderRoute('/competitors')
  await userEvent.click(await screen.findByRole('button', { name: 'Find again' }))
  const suggestions = await screen.findByRole('region', { name: 'Suggestions' })
  const knotty = within(suggestions).getByText('Knotty Tales').closest('li')!
  await userEvent.click(within(knotty).getByRole('button', { name: 'Follow' }))
  await screen.findByRole('region', { name: 'Following (1 of 5)' })
  return page
}

async function analyse() {
  await userEvent.click(await screen.findByRole('button', { name: 'Analyse their posts' }))
  return screen.findByRole('region', { name: 'Post ideas' })
}

describe('Competitor insights', () => {
  it('analyses followed competitors: gaps, backed ideas and what each one posts', async () => {
    await followOne()
    expect(screen.getByText(/See what your competitors post/)).toBeInTheDocument()
    const ideas = await analyse()

    expect(screen.getByText(/Last analysed/)).toBeInTheDocument()
    const gaps = screen.getByRole('list', { name: 'Gaps' })
    expect(within(gaps).getByText(/post about 4 times a week/)).toBeInTheDocument()

    // Each idea says why, and links to the competitor post behind it.
    const making = within(ideas).getByRole('listitem', {
      name: 'Show a toy being made, start to finish',
    })
    expect(within(making).getByText(/Making-of reels did best/)).toBeInTheDocument()
    expect(
      within(making).getByRole('link', { name: /@knotty\.tales: a reel at 2\.2× their usual/ }),
    ).toHaveAttribute('href', 'https://www.instagram.com/p/knotty.tales-1/')
    expect(within(ideas).getByText('2 new')).toBeInTheDocument()

    // Per competitor: the numbers and the points, with the posts behind them.
    const each = screen.getByRole('region', { name: 'What each competitor posts' })
    await userEvent.click(within(each).getByText('@knotty.tales'))
    expect(within(each).getByText(/best: Reels \(1\.8×\)/)).toBeInTheDocument()
    expect(within(each).getByText('Behind-the-scenes making videos')).toBeInTheDocument()
    expect(within(each).getByText(/Soft pastel flat lays/)).toBeInTheDocument()

    // "Not for us" hides an idea.
    const care = within(ideas).getByRole('listitem', { name: '5 ways to care for a crochet toy' })
    await userEvent.click(within(care).getByRole('button', { name: 'Not for us' }))
    await waitFor(() =>
      expect(screen.queryByText('5 ways to care for a crochet toy')).not.toBeInTheDocument(),
    )
    expect(db.lastIdeaUpdate?.status).toBe('dismissed')
  })

  it('"Create post" opens the Studio with the idea filled in and marks it used', async () => {
    const page = await followOne()
    const ideas = await analyse()
    const care = within(ideas).getByRole('listitem', { name: '5 ways to care for a crochet toy' })
    await userEvent.click(within(care).getByRole('button', { name: 'Create post' }))

    await waitFor(() => expect(page.router.state.location.pathname).toBe('/studio'))
    expect(await screen.findByText(/From a post idea:/)).toHaveTextContent(
      'From a post idea: 5 ways to care for a crochet toy',
    )
    const brief = screen.getByLabelText('What do you want to create?') as HTMLTextAreaElement
    expect(brief.value).toMatch(/^5 ways to care for a crochet toy\. A carousel with five/)
    expect(brief.value).toContain('Keep your plushie soft for years')
    expect(screen.getByLabelText('Content format')).toHaveValue('carousel_outline')
    expect(screen.getByLabelText('Platform')).toHaveValue('instagram')

    await userEvent.click(screen.getByRole('button', { name: /Generate content/ }))
    await waitFor(() => expect(db.lastIdeaUpdate?.status).toBe('used'))
    expect(db.contentIdeas.find((i) => i.id === db.lastIdeaUpdate?.id)?.title).toBe(
      '5 ways to care for a crochet toy',
    )
  })

  it('Home shows new ideas; editors use them but the owner runs the analysis', async () => {
    const page = await followOne()
    await analyse()
    page.unmount()

    renderRoute('/')
    expect(await screen.findByText('2 new post ideas for you')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /See ideas/ })).toHaveAttribute(
      'href',
      '/competitors#ideas',
    )

    signInAsDemo('ws_violet', 'u_raj') // editor
    renderRoute('/competitors')
    const ideas = await screen.findByRole('region', { name: 'Post ideas' })
    expect(within(ideas).getAllByRole('button', { name: 'Create post' })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /Analyse/ })).not.toBeInTheDocument()
  })

  it('says when the followed competitors changed since the last analysis', async () => {
    await followOne()
    await analyse()
    const suggestions = screen.getByRole('region', { name: 'Suggestions' })
    const yarn = within(suggestions).getByText('Yarn Friends').closest('li')!
    await userEvent.click(within(yarn).getByRole('button', { name: 'Follow' }))
    expect(await screen.findByText(/You follow different competitors now/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Analyse again' })).toBeEnabled()
  })
})
