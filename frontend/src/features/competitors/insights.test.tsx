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
  await userEvent.click(
    await screen.findByRole('button', { name: 'Find competitors' }, { timeout: 5000 }),
  )
  const suggestions = await screen.findByRole('region', { name: 'Suggestions' })
  const knotty = within(suggestions).getByText('Knotty Tales').closest('li')!
  await userEvent.click(within(knotty).getByRole('button', { name: 'Follow' }))
  await screen.findByRole('region', { name: 'Your competitors (1 of 5)' })
  return page
}

/** Follow another suggestion from the "Add competitors" window, then close it. */
async function followFromAddBrand(name: string) {
  await userEvent.click(await screen.findByRole('button', { name: 'Add competitors' }))
  const dialog = await screen.findByRole('dialog', { name: 'Add competitors' })
  const row = within(dialog).getByText(name).closest('li')!
  await userEvent.click(within(row).getByRole('button', { name: 'Follow' }))
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
}

/** Analyse, then find the suggested posts: one row of cards. */
async function analyse() {
  await userEvent.click(await screen.findByRole('button', { name: 'Analyse their posts' }))
  return openIdeas()
}

async function openIdeas() {
  return screen.findByRole('region', { name: 'Suggested posts' })
}

/** Tap an idea's card: its whole story opens in a window. */
async function openIdea(ideas: HTMLElement, title: string) {
  const card = within(ideas).getByRole('listitem', { name: title })
  await userEvent.click(within(card).getByRole('button'))
  return screen.findByRole('dialog', { name: title })
}

const MAKING = 'Show a toy being made, start to finish'

describe('Competitor insights', () => {
  it('sums up what we found first, with every number open below', async () => {
    await followOne()
    expect(await screen.findByText(/get post ideas for your brand/)).toBeInTheDocument()
    // "Add competitors" and the Analyse button sit at the top, beside the page title.
    const title = screen.getByRole('heading', { level: 1, name: 'Competitors' })
    const add = screen.getByRole('button', { name: 'Add competitors' })
    const start = screen.getByRole('button', { name: 'Analyse their posts' })
    expect(title.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(add.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The third first step waits for the analysis.
    const steps = screen.getByRole('list', { name: 'Getting started' })
    expect(within(steps).getAllByRole('listitem')[2]).toHaveTextContent(
      'Press “Analyse their posts” at the top.',
    )
    const ideas = await analyse()
    expect(screen.queryByText(/Last checked|We check again by itself/)).not.toBeInTheDocument()
    expect(await within(steps).findByRole('link', { name: 'Open Compare' })).toHaveAttribute(
      'href',
      '/competitors/compare',
    )

    // At a glance: a few lines, each with something to try, and where they come from.
    const glance = screen.getByRole('region', { name: 'At a glance' })
    expect(
      within(glance).getByText(/From each brand’s last 25 posts · Updated/),
    ).toBeInTheDocument()
    // What we found sits under the tile each finding is about, not in a card of its own.
    const found = (tile: string) =>
      within(glance)
        .getByRole('list', { name: `What we found: ${tile}` })
        .querySelectorAll('li')
    expect([...found('What wins for them')].map((li) => li.textContent)).toEqual([
      'Reels work best for Knotty Tales.Try a few reels this week.',
    ])
    expect([...found('Likes on a post')].map((li) => li.textContent)).toEqual([
      'Knotty Tales posts about 5 times a week. You post 5 times a week.You keep up with them.',
      'Your followers react as much as theirs, or more (3.1 in 100).Keep doing what gets people talking.',
    ])
    expect(within(glance).getByRole('link', { name: 'Compare one by one' })).toHaveAttribute(
      'href',
      '/competitors/compare',
    )
    // Every number: open from the start, and it folds away with the same button.
    const more = within(glance).getByRole('button', { name: /See all the numbers/ })
    expect(more).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('tablist', { name: 'Rank brands by' })).not.toBeInTheDocument()
    await userEvent.click(more)

    // One number at a time, the brands ranked on it; a crown on the leader.
    const by = screen.getByRole('tablist', { name: 'Rank brands by' })
    expect(within(by).getByRole('tab', { name: 'Followers' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByText('Knotty Tales has the most followers: 3,100.')).toBeInTheDocument()
    expect(screen.getByText('You’re 2nd of 2')).toBeInTheDocument()
    const ranked = screen.getByRole('list', { name: 'Ranked by followers' })
    const [first, second] = within(ranked).getAllByRole('listitem')
    expect(first).toHaveTextContent('Knotty Tales')
    expect(first).toHaveTextContent('3,100')
    expect(within(first!).getByText('(leads)')).toBeInTheDocument()
    expect(
      within(first!).getByRole('link', { name: 'Compare Knotty Tales with you' }),
    ).toHaveAttribute('href', '/competitors/compare?with=knotty.tales')
    expect(second).toHaveTextContent('You')
    expect(second).toHaveTextContent('1,200')
    // Another number ranks them again.
    await userEvent.click(within(by).getByRole('tab', { name: 'Fans who react' }))
    expect(within(by).getByRole('tab', { name: 'Fans who react' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(screen.getByRole('list', { name: 'Ranked by fans who react' })).toBeInTheDocument()
    // What works best for each, grouped by kind of post.
    const works = screen.getByRole('region', { name: 'What works best' })
    expect(within(works).getByText('Reels').closest('li')).toHaveTextContent('Knotty Tales')
    expect(within(works).getByText('Carousels').closest('li')).toHaveTextContent('You')
    // The old sections are gone: the tabs on the Compare page have the detail.
    expect(screen.queryByRole('list', { name: 'Takeaways' })).not.toBeInTheDocument()

    // Suggested posts: each with its opening line and what it's based on. No ready-made posts.
    expect(by.compareDocumentPosition(ideas) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The card shows the opening line; the window it opens has the rest.
    const card = within(ideas).getByRole('listitem', { name: MAKING })
    expect(within(card).getByText('Watch one ball of yarn become a bunny')).toBeInTheDocument()
    const post = await openIdea(ideas, MAKING)
    // A preview of how the post could look: the opening line on the picture.
    const preview = within(post).getByRole('figure', { name: `Preview: ${MAKING}` })
    expect(within(preview).getByText('Watch one ball of yarn become a bunny')).toBeInTheDocument()
    expect(within(post).getByText('Learned from')).toBeInTheDocument()
    // Our own ideas: no brand-voice label on top, each says how it fits the brand.
    expect(within(ideas).queryByText(/In your brand’s voice/)).not.toBeInTheDocument()
    expect(
      within(post).getByText(
        'Hands-on making suits your warm voice and parents who love handmade toys.',
      ),
    ).toBeInTheDocument()
    expect(within(post).getByText('Made for your brand:')).toBeInTheDocument()
    expect(within(post).getByRole('button', { name: 'Create post' })).toBeInTheDocument()
    expect(within(ideas).getByText('5 ways to care for a crochet toy')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Use this post' })).not.toBeInTheDocument()
  })

  it('Update the analysis works by itself once the wait is over', async () => {
    await followOne()
    await analyse()
    const brandId = Object.keys(db.competitorAnalyses)[0]!
    db.competitorAnalyses[brandId]!.next_analysis_at = new Date(Date.now() + 1500).toISOString()
    // Following another competitor refetches the insights (and makes them stale).
    await followFromAddBrand('Yarn Friends')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Update the analysis' })).toBeDisabled(),
    )
    await waitFor(
      () => expect(screen.getByRole('button', { name: 'Update the analysis' })).toBeEnabled(),
      { timeout: 4000 },
    )
  })

  it('Not for us hides a suggested post', async () => {
    await followOne()
    const ideas = await analyse()
    const post = await openIdea(ideas, MAKING)
    await userEvent.click(within(post).getByRole('button', { name: 'Not for us' }))
    await waitFor(() =>
      expect(within(ideas).queryByRole('listitem', { name: MAKING })).not.toBeInTheDocument(),
    )
    expect(db.lastIdeaUpdate?.status).toBe('dismissed')
  })

  it('Create post on an idea opens the Studio filled in and marks it used', async () => {
    const page = await followOne()
    const ideas = await analyse()
    const care = await openIdea(ideas, '5 ways to care for a crochet toy')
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

  it('a #ideas link goes to the suggested posts; editors use them but the owner analyses', async () => {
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
    expect(within(ideas).getAllByRole('listitem').length).toBeGreaterThan(1)
    const care = await openIdea(ideas, '5 ways to care for a crochet toy')
    expect(within(care).getByRole('button', { name: 'Create post' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Analyse/ })).not.toBeInTheDocument()
  })

  it('says when the followed competitors changed since the last analysis', async () => {
    await followOne()
    await analyse()
    await followFromAddBrand('Yarn Friends')
    expect(await screen.findByText(/You follow different competitors now/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Update the analysis' })).toBeEnabled()
  })
})
