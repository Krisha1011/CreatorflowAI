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
  return screen.findByRole('region', { name: 'Ready-made posts' })
}

const READY = 'Show a toy being made, start to finish'

describe('Competitor insights', () => {
  it('shows headline numbers, ready-made posts, their moves and charts', async () => {
    await followOne()
    expect(screen.getByText(/get ready-made posts for your brand/)).toBeInTheDocument()
    const ready = await analyse()

    expect(screen.getByText(/We check again by itself every 7 days/)).toBeInTheDocument()
    const tiles = screen.getByRole('list', { name: 'Takeaways' })
    expect(within(tiles).getByText('Reels')).toBeInTheDocument()
    expect(within(tiles).getByText(/do best for 1 of 1 · 1\.8× their usual/)).toBeInTheDocument()
    expect(within(tiles).getByText('4.5 a week')).toBeInTheDocument()
    expect(within(tiles).getByText('1 move')).toBeInTheDocument()

    // A ready-made post: the hook on its picture, the caption, and why.
    const post = within(ready).getByRole('listitem', { name: READY })
    expect(within(post).getByText('Watch one ball of yarn become a bunny')).toBeInTheDocument()
    expect(within(post).getAllByText(/From one ball of yarn to a bunny/).length).toBeGreaterThan(0)
    expect(within(post).getByText(/Making-of reels did best/)).toBeInTheDocument()

    // What they are doing, with the source and what we could do.
    const moves = screen.getByRole('region', { name: 'What they are doing' })
    const move = within(moves).getByRole('listitem', {
      name: 'Signed a craft creator as ambassador',
    })
    expect(within(move).getByText(/@knotty\.tales · Ambassador · Nov 2026/)).toBeInTheDocument()
    expect(within(move).getByText(/Team up with a small local crochet creator/)).toBeInTheDocument()
    expect(within(move).getByRole('link', { name: 'news.example' })).toHaveAttribute(
      'href',
      'https://news.example/craft',
    )
    // Google's search suggestions, in a frame that can't run scripts.
    const chips = within(moves).getByTitle('Google Search suggestions')
    expect(chips).toHaveAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox')
    expect(chips.getAttribute('srcdoc')).toContain('knotty tales news')

    // Charts come with a table of the same numbers.
    expect(screen.getByText('What works for them')).toBeInTheDocument()
    expect(screen.getByText('How often they post')).toBeInTheDocument()
    expect(screen.getAllByText('Show as a table').length).toBe(2)

    // Their best posts link to Instagram.
    const best = screen.getByRole('list', { name: '@knotty.tales best posts' })
    expect(within(best).getAllByRole('link')[0]).toHaveAttribute(
      'href',
      'https://www.instagram.com/p/knotty.tales-1/',
    )

    // The second idea has no ready-made post: it's in More ideas.
    const more = screen.getByRole('region', { name: 'More post ideas' })
    expect(within(more).getByText('5 ways to care for a crochet toy')).toBeInTheDocument()

    // The long details stay folded away.
    const each = screen.getByRole('region', { name: 'What each competitor posts' })
    await userEvent.click(within(each).getByText('@knotty.tales'))
    expect(within(each).getByText('Behind-the-scenes making videos')).toBeInTheDocument()
  })

  it('a ready-made post goes to Content only when picked', async () => {
    await followOne()
    const ready = await analyse()
    const title = 'Watch one ball of yarn become a bunny'
    expect(db.content.some((c) => c.title === title)).toBe(false)

    const post = within(ready).getByRole('listitem', { name: READY })
    await userEvent.click(within(post).getByRole('button', { name: 'Use this post' }))
    expect(
      await screen.findByText('Added to Content. Its image is being made.'),
    ).toBeInTheDocument()
    const made = db.content.find((c) => c.title === title)
    expect(made?.status).toBe('draft')
    expect(db.contentIdeas.find((i) => i.content_id === made?.id)?.status).toBe('used')
    // It opens in the editor, to send for approval from there.
    expect(await screen.findByRole('dialog')).toBeInTheDocument()

    // Once used, the idea links to the post it became.
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const more = screen.getByRole('region', { name: 'More post ideas' })
    const used = within(more).getByRole('listitem', { name: READY })
    expect(within(used).getByText('Used')).toBeInTheDocument()
    await userEvent.click(within(used).getByRole('button', { name: 'Open post' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('Analyse again works by itself once the wait is over', async () => {
    await followOne()
    await analyse()
    const brandId = Object.keys(db.competitorAnalyses)[0]!
    db.competitorAnalyses[brandId]!.next_analysis_at = new Date(Date.now() + 1500).toISOString()
    // Following another competitor refetches the insights (and makes them stale).
    const suggestions = screen.getByRole('region', { name: 'Suggestions' })
    const yarn = within(suggestions).getByText('Yarn Friends').closest('li')!
    await userEvent.click(within(yarn).getByRole('button', { name: 'Follow' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Analyse again' })).toBeDisabled(),
    )
    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Analyse again' })).toBeEnabled(),
      { timeout: 4000 },
    )
  })

  it('Not for us hides a ready-made post', async () => {
    await followOne()
    const ready = await analyse()
    const post = within(ready).getByRole('listitem', { name: READY })
    await userEvent.click(within(post).getByRole('button', { name: 'Not for us' }))
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Ready-made posts' })).not.toBeInTheDocument(),
    )
    expect(db.lastIdeaUpdate?.status).toBe('dismissed')
  })

  it('Create post on an idea opens the Studio filled in and marks it used', async () => {
    const page = await followOne()
    await analyse()
    const more = screen.getByRole('region', { name: 'More post ideas' })
    const care = within(more).getByRole('listitem', { name: '5 ways to care for a crochet toy' })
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

  it('Home points to the ready-made posts; editors use them but the owner analyses', async () => {
    const page = await followOne()
    await analyse()
    page.unmount()

    renderRoute('/')
    expect(await screen.findByText('1 ready-made post for you')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Pick a post/ })).toHaveAttribute(
      'href',
      '/competitors#ready',
    )

    signInAsDemo('ws_violet', 'u_raj') // editor
    renderRoute('/competitors')
    const ready = await screen.findByRole('region', { name: 'Ready-made posts' })
    expect(within(ready).getByRole('button', { name: 'Use this post' })).toBeInTheDocument()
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
