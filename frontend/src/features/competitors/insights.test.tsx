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

/** Follow another suggestion from the "Add a brand" window, then close it. */
async function followFromAddBrand(name: string) {
  await userEvent.click(screen.getByRole('button', { name: 'Add a brand' }))
  const dialog = await screen.findByRole('dialog', { name: 'Add a brand' })
  const row = within(dialog).getByText(name).closest('li')!
  await userEvent.click(within(row).getByRole('button', { name: 'Follow' }))
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
}

/** Analyse, then open the suggested posts (folded behind a button). */
async function analyse() {
  await userEvent.click(await screen.findByRole('button', { name: 'Analyse their posts' }))
  return openIdeas()
}

async function openIdeas() {
  const ideas = await screen.findByRole('region', { name: 'Suggested posts' })
  const button = within(ideas).getByRole('button', { name: /^See \d+ post ideas?/ })
  expect(button).toHaveAttribute('aria-expanded', 'false')
  expect(within(ideas).queryByRole('listitem')).not.toBeInTheDocument()
  await userEvent.click(button)
  return ideas
}

const MAKING = 'Show a toy being made, start to finish'

describe('Competitor insights', () => {
  it('shows the charts first, then takeaways, suggested posts and their moves', async () => {
    await followOne()
    expect(screen.getByText(/get post ideas for your brand/)).toBeInTheDocument()
    // The Analyse bar sits right under "Looking in", above the followed accounts.
    const looking = screen.getByLabelText('Looking in')
    const start = screen.getByRole('button', { name: 'Analyse their posts' })
    const following = screen.getByRole('region', { name: 'Following (1 of 5)' })
    expect(looking.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(start.compareDocumentPosition(following) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const ideas = await analyse()

    expect(screen.getByText(/We check again by itself every 7 days/)).toBeInTheDocument()
    const tiles = screen.getByRole('list', { name: 'Takeaways' })
    // Each box asks a question, answers it in plain words and says how we compare.
    const bestTile = within(tiles).getByRole('listitem', { name: 'What works best' })
    expect(within(bestTile).getByText('Reels')).toBeInTheDocument()
    expect(
      within(bestTile).getByText(
        'For 1 of 1 competitors, reels get 80% more likes & comments than their average post.',
      ),
    ).toBeInTheDocument()
    expect(
      within(bestTile).getByText(/You: carousels do best for you\. Try more reels/),
    ).toBeInTheDocument()
    const often = within(tiles).getByRole('listitem', { name: 'How often to post' })
    expect(within(often).getByText('About 4.5 a week')).toBeInTheDocument()
    expect(within(often).getByText(/You: 4\.5 a week\. You keep up/)).toBeInTheDocument()
    const react = within(tiles).getByRole('listitem', { name: 'How many followers react' })
    expect(within(react).getByText('3 in 100')).toBeInTheDocument()
    const lately = within(tiles).getByRole('listitem', { name: 'What they did lately' })
    expect(within(lately).getByText('1 move')).toBeInTheDocument()
    expect(within(lately).getByRole('link', { name: /See them below/ })).toHaveAttribute(
      'href',
      '#moves',
    )

    // Suggested posts: each with its opening line and what it's based on. No ready-made posts.
    const post = within(ideas).getByRole('listitem', { name: MAKING })
    // A preview of how the post could look: the opening line on the picture.
    const preview = within(post).getByRole('figure', { name: `Preview: ${MAKING}` })
    expect(within(preview).getByText('Watch one ball of yarn become a bunny')).toBeInTheDocument()
    expect(within(post).getByText('Inspired by')).toBeInTheDocument()
    expect(within(post).getByRole('button', { name: 'Create post' })).toBeInTheDocument()
    expect(within(ideas).getByText('5 ways to care for a crochet toy')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Use this post' })).not.toBeInTheDocument()

    // The charts sit above everything else; "What works for them" says it in words.
    const works = screen.getByText('What works for them')
    expect(screen.getByText('How often they post')).toBeInTheDocument()
    expect(works.compareDocumentPosition(ideas) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // A podium of the kinds of post, the winner on the top step with a percentage (never
    // "1.6×"); the picked step says each competitor's result in words underneath.
    expect(screen.getByText(/^Which kind of post gets the most likes/)).toBeInTheDocument()
    expect(screen.getByText('Reels win for 1 of 1 competitor')).toBeInTheDocument()
    const podium = screen.getByRole('list', { name: 'Kinds of post on the podium' })
    const kinds = within(podium).getAllByRole('button')
    const reels = within(podium).getByRole('button', { name: /^Reels, place 1: / })
    expect(reels).toHaveAccessibleName(
      /^Reels, place 1: \d+% more likes & comments than their average post for a typical competitor · best for 1 of 1/,
    )
    // The winner stands in the middle.
    expect(kinds.indexOf(reels)).toBe(kinds.length > 1 ? 1 : 0)
    expect(reels).toHaveAttribute('aria-pressed', 'true')
    expect(reels).toHaveTextContent(/\+\d+%/)
    expect(screen.getByText('Your next reel could be your best post')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /See post ideas/ })).toHaveAttribute(
      'href',
      '/competitors#ideas',
    )
    // Underneath, a scoreboard: each brand's score at a glance, the sentence only in its label.
    const board = within(screen.getByRole('list', { name: 'Reels for each account' }))
    const knotty = board.getByRole('listitem', {
      name: /^@knotty\.tales: \d+% more likes & comments than their average post \(\d+ of \d+ posts\)$/,
    })
    expect(knotty).toHaveTextContent(/^@knotty\.tales\+\d+%$/)
    await userEvent.click(kinds.find((b) => /^Photos,/.test(b.getAttribute('aria-label') ?? ''))!)
    expect(
      within(screen.getByRole('list', { name: 'Photos for each account' })).getAllByRole('listitem')
        .length,
    ).toBeGreaterThan(0)
    expect(reels).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getAllByText('Show as a table').length).toBe(2)

    // Their best posts: picture cards, ranked, linking to Instagram.
    const best = screen.getByRole('list', { name: '@knotty.tales best posts' })
    const top = within(best).getAllByRole('link')[0]!
    expect(top).toHaveAttribute('href', 'https://www.instagram.com/p/knotty.tales-1/')
    expect(top).toHaveAccessibleName(/^#1: Reel, 800 likes, \d+ comments$/)
    expect(screen.queryByText(/\d×/)).not.toBeInTheDocument()
    expect(within(top).getByText('800')).toBeInTheDocument() // likes

    // The gaps list is gone.
    expect(screen.queryByRole('region', { name: /What they do that you/ })).not.toBeInTheDocument()

    // Your competitors: one card each, merging their numbers and moves. Folded to the name
    // and a summary; open it for the numbers, topics and what they did lately.
    const cards = screen.getByRole('region', { name: 'Your competitors' })
    expect(screen.queryByRole('region', { name: 'What they are doing' })).not.toBeInTheDocument()
    expect(
      screen.queryByRole('region', { name: 'What each competitor posts' }),
    ).not.toBeInTheDocument()
    const profile = within(cards).getByRole('article', { name: '@knotty.tales profile' })
    expect(
      within(profile).getByText(/4\.5 posts a week · Reels work best · 1 move/),
    ).toBeInTheDocument()
    expect(within(profile).queryByText('Behind-the-scenes making videos')).not.toBeInTheDocument()
    const open = within(profile).getByRole('button', { name: /Knotty Tales/ })
    await userEvent.click(open)
    expect(open).toHaveAttribute('aria-expanded', 'true')
    expect(within(profile).getByText('posts a week')).toBeInTheDocument()
    expect(within(profile).getByText('Behind-the-scenes making videos')).toBeInTheDocument()
    // Only what's useful: how their captions start is no longer listed.
    expect(
      within(profile).queryByText('Ends with a question to the reader'),
    ).not.toBeInTheDocument()
    const move = within(profile).getByRole('listitem', {
      name: 'Signed a craft creator as ambassador',
    })
    expect(within(move).getByText(/Ambassador · Nov 2026/)).toBeInTheDocument()
    expect(within(move).getByText(/Team up with a small local crochet creator/)).toBeInTheDocument()
    expect(within(move).getByRole('link', { name: 'news.example' })).toHaveAttribute(
      'href',
      'https://news.example/craft',
    )
    expect(within(cards).queryByTitle('Google Search suggestions')).not.toBeInTheDocument()
  })

  it('Analyse again works by itself once the wait is over', async () => {
    await followOne()
    await analyse()
    const brandId = Object.keys(db.competitorAnalyses)[0]!
    db.competitorAnalyses[brandId]!.next_analysis_at = new Date(Date.now() + 1500).toISOString()
    // Following another competitor refetches the insights (and makes them stale).
    await followFromAddBrand('Yarn Friends')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Analyse again' })).toBeDisabled(),
    )
    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Analyse again' })).toBeEnabled(),
      { timeout: 4000 },
    )
  })

  it('Not for us hides a suggested post', async () => {
    await followOne()
    const ideas = await analyse()
    const post = within(ideas).getByRole('listitem', { name: MAKING })
    await userEvent.click(within(post).getByRole('button', { name: 'Not for us' }))
    await waitFor(() =>
      expect(within(ideas).queryByRole('listitem', { name: MAKING })).not.toBeInTheDocument(),
    )
    expect(db.lastIdeaUpdate?.status).toBe('dismissed')
  })

  it('Create post on an idea opens the Studio filled in and marks it used', async () => {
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

  it('a #ideas link opens the suggested posts; editors use them but the owner analyses', async () => {
    const page = await followOne()
    await analyse()
    page.unmount()

    // Home leads with Your week and no longer has a suggested-posts card.
    const home = renderRoute('/')
    expect(await screen.findByRole('region', { name: 'Your week' })).toBeInTheDocument()
    expect(screen.queryByText(/suggested posts? for you/)).not.toBeInTheDocument()
    home.unmount()

    signInAsDemo('ws_violet', 'u_raj') // editor
    // A link to #ideas opens the suggested posts straight away.
    renderRoute('/competitors#ideas')
    const ideas = await screen.findByRole('region', { name: 'Suggested posts' })
    expect(within(ideas).getByRole('button', { name: 'Hide ideas' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    expect(within(ideas).getAllByRole('button', { name: 'Create post' }).length).toBe(2)
    expect(screen.queryByRole('button', { name: /Analyse/ })).not.toBeInTheDocument()
  })

  it('says when the followed competitors changed since the last analysis', async () => {
    await followOne()
    await analyse()
    await followFromAddBrand('Yarn Friends')
    expect(await screen.findByText(/You follow different competitors now/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Analyse again' })).toBeEnabled()
  })
})
