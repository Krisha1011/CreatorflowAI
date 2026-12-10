import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { CONNECTED, db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'
import { parseEntry } from './entries'

function connect() {
  db.integrations.instagram = { available: true, account: CONNECTED }
}

describe('Competitors', () => {
  it('finds competitors, follows one, dismisses one and adds one by hand', async () => {
    signInAsDemo()
    connect()
    renderRoute('/competitors')
    expect(await screen.findByText('No competitors yet')).toBeInTheDocument()
    // Three first steps, ticked off as they're done: the brand is set, competitors next.
    const steps = screen.getByRole('list', { name: 'Getting started' })
    const [brandStep, addStep, compareStep] = within(steps).getAllByRole('listitem')
    expect(brandStep).toHaveTextContent(/Your brand \(done\)/)
    expect(addStep).toHaveAttribute('aria-current', 'step')
    expect(addStep).toHaveTextContent('Follow up to 5 brands like yours on Instagram.')
    expect(compareStep).toHaveTextContent('Opens once you follow a brand.')
    // Two clearly named ways to add one.
    expect(screen.getByRole('region', { name: 'Find competitors' })).toBeInTheDocument()
    expect(
      within(screen.getByRole('region', { name: 'Add an Instagram account' })).getByLabelText(
        'Instagram username or website',
      ),
    ).toBeInTheDocument()

    // Look in another market, then search.
    const where = screen.getByLabelText('Country')
    expect(where).toHaveValue('India')
    await userEvent.clear(where)
    await userEvent.type(where, 'Sri Lanka')
    await userEvent.click(screen.getByRole('button', { name: 'Find competitors' }))
    const suggestions = await screen.findByRole('region', { name: 'Suggestions' })
    expect(db.competitorMarket.b_violet).toBe('Sri Lanka')

    // Each card says what kind of competitor it is and why it was suggested.
    const knotty = within(suggestions).getByText('Knotty Tales').closest('li')!
    expect(within(knotty).getByText('Direct rival')).toBeInTheDocument()
    expect(within(knotty).getByText(/Also sells handmade crochet toys/)).toBeInTheDocument()
    expect(within(suggestions).getByText('Leader to learn from')).toBeInTheDocument()

    await userEvent.click(within(knotty).getByRole('button', { name: 'Follow' }))
    // The list starts folded to a row of avatars and names; open it to see the cards.
    const following = await screen.findByRole('region', { name: 'Your competitors (1 of 5)' })
    const toggle = within(following).getByRole('button', { name: /Your competitors \(1 of 5\)/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(within(following).getByText('@knotty.tales')).toBeInTheDocument()
    expect(within(following).queryByText('Knotty Tales')).not.toBeInTheDocument()
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(within(following).getByText('Knotty Tales')).toBeInTheDocument()
    expect(within(following).getByText(/You can follow 4 more/)).toBeInTheDocument()
    expect(within(steps).getAllByRole('listitem')[1]).toHaveTextContent('You follow 1 of 5.')

    // Once one is followed, the other suggestions leave the page: they're in "Add
    // competitors", beside Analyse, with the box to add one we missed.
    expect(screen.queryByRole('region', { name: 'Suggestions' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Instagram username or website')).not.toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Add competitors' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add competitors' })
    expect(within(dialog).queryByText(/Your list is full/)).not.toBeInTheDocument()
    const more = within(dialog).getByRole('region', { name: 'Find competitors' })
    const yarn = within(more).getByText('Yarn Friends').closest('li')!
    await userEvent.click(within(yarn).getByRole('button', { name: 'Dismiss' }))
    await waitFor(() => expect(within(dialog).queryByText('Yarn Friends')).not.toBeInTheDocument())

    // A dismiss by mistake can be undone from the Dismissed list.
    await userEvent.click(within(dialog).getByText('Dismissed (1)'))
    const dismissed = within(dialog).getByRole('list', { name: 'Dismissed' })
    expect(within(dismissed).getByText('@yarnfriends')).toBeInTheDocument()
    await userEvent.click(
      within(dismissed).getByRole('button', { name: 'Undo dismiss: @yarnfriends' }),
    )
    expect(await screen.findByText('@yarnfriends is back in Suggestions')).toBeInTheDocument()
    expect(await within(dialog).findByText('Yarn Friends')).toBeInTheDocument()
    expect(within(dialog).queryByText(/^Dismissed \(/)).not.toBeInTheDocument()

    // Adding by hand: an unreadable account says why; a website goes in as a website.
    const add = within(dialog).getByLabelText('Instagram username or website')
    await userEvent.type(add, '@ghost.brand')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add' }))
    expect(await screen.findByText(/can't be read/)).toBeInTheDocument()
    await userEvent.clear(add)
    await userEvent.type(add, 'puma.com')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(db.lastCompetitorAdd).toEqual({ website: 'puma.com' }))
    await userEvent.keyboard('{Escape}')
    expect(
      await screen.findByRole('region', { name: 'Your competitors (2 of 5)' }),
    ).toBeInTheDocument()
  }, 20_000) // a long walk-through; slow when the whole suite runs

  it('says how to make room when five are followed', async () => {
    signInAsDemo()
    connect()
    const now = new Date().toISOString()
    db.competitors.push(
      ...['one', 'two', 'three', 'four', 'five'].map((u, i) => ({
        id: `comp_full_${i}`,
        brand_id: 'b_violet',
        username: `brand.${u}`,
        name: `Brand ${u}`,
        website: null,
        picture_url: null,
        biography: '',
        followers: 1000 + i,
        engagement_rate: 0.02,
        label: 'direct_rival' as const,
        score: 50,
        reasons: [],
        last_post_at: now,
        market: 'India',
        source: 'search',
        status: 'tracked' as const,
        created_at: now,
      })),
    )
    renderRoute('/competitors')
    const list = await screen.findByRole('region', { name: 'Your competitors (5 of 5)' })
    expect(within(list).getByText('Full')).toBeInTheDocument()
    const toggle = within(list).getByRole('button', { name: /Your competitors/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')

    // "Add competitors" says the list is full, and "Manage the list" opens it.
    await userEvent.click(await screen.findByRole('button', { name: 'Add competitors' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add competitors' })
    expect(within(dialog).getByRole('note')).toHaveTextContent(
      'Your list is full. You follow 5, the most at a time. To add another, stop following one first.',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Manage the list' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(
      within(list).getByText(
        'You can follow 5 at a time. To add another, stop following one here first.',
      ),
    ).toBeInTheDocument()
    expect(within(list).getAllByRole('button', { name: 'Stop following' })).toHaveLength(5)
  })

  it('an empty Country searches the whole world', async () => {
    signInAsDemo()
    connect()
    renderRoute('/competitors')
    const where = await screen.findByLabelText('Country')
    expect(where).toHaveAccessibleDescription(
      'Where your customers are. Type Anywhere for the whole world.',
    )
    await userEvent.clear(where)
    await userEvent.click(screen.getByRole('button', { name: 'Find competitors' }))
    await waitFor(() => expect(db.competitorMarket.b_violet).toBe('Anywhere'))
    await screen.findByRole('region', { name: 'Suggestions' })
    expect(screen.queryByText(/Also in/)).not.toBeInTheDocument()
  })

  it('asks the owner to connect Instagram first', async () => {
    signInAsDemo()
    renderRoute('/competitors')
    expect(await screen.findByText('Connect Instagram first')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Find competitors' })).not.toBeInTheDocument()
    expect(
      within(screen.getByRole('list', { name: 'Getting started' })).getAllByRole('listitem')[0],
    ).toHaveTextContent('connect its Instagram account first')
    expect(screen.getByRole('link', { name: 'Go to Settings' })).toHaveAttribute(
      'href',
      '/settings',
    )
  })

  it('editors can look but not change the list', async () => {
    connect()
    db.competitorMarket.b_violet = 'India'
    signInAsDemo()
    const owner = renderRoute('/competitors')
    await userEvent.click(await screen.findByRole('button', { name: 'Find competitors' }))
    await screen.findByRole('region', { name: 'Suggestions' })
    owner.unmount()

    signInAsDemo('ws_violet', 'u_raj') // editor
    renderRoute('/competitors')
    const list = await screen.findByRole('region', { name: 'Suggestions' })
    expect(within(list).getByText('Knotty Tales')).toBeInTheDocument()
    expect(within(list).queryByRole('button', { name: 'Follow' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Country')).not.toBeInTheDocument()
  })

  it('reviewers have no Competitors page', async () => {
    signInAsDemo('ws_violet', 'u_ana') // reviewer
    renderRoute('/')
    await screen.findByRole('navigation')
    expect(screen.queryByRole('link', { name: 'Competitors' })).not.toBeInTheDocument()
  })

  it('Home tells the owner when competitors were found', async () => {
    connect()
    signInAsDemo()
    const first = renderRoute('/competitors')
    await userEvent.click(await screen.findByRole('button', { name: 'Find competitors' }))
    await screen.findByRole('region', { name: 'Suggestions' })
    first.unmount()

    renderRoute('/')
    const card = await screen.findByText('We found 3 brands like yours')
    expect(card).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /See competitors/ })).toHaveAttribute(
      'href',
      '/competitors',
    )
  })

  it('tells usernames from websites', () => {
    expect(parseEntry('@puma')).toEqual({ username: '@puma' })
    expect(parseEntry('instagram.com/puma')).toEqual({ username: 'instagram.com/puma' })
    expect(parseEntry('crafty.k')).toEqual({ username: 'crafty.k' })
    expect(parseEntry('puma.com')).toEqual({ website: 'puma.com' })
    expect(parseEntry('https://www.nike.co.in/')).toEqual({ website: 'https://www.nike.co.in/' })
  })
})
