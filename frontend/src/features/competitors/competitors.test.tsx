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

    // Look in another market, then search.
    const where = screen.getByLabelText('Looking in')
    expect(where).toHaveValue('India')
    await userEvent.clear(where)
    await userEvent.type(where, 'Sri Lanka')
    await userEvent.click(screen.getByRole('button', { name: 'Find again' }))
    const suggestions = await screen.findByRole('region', { name: 'Suggestions' })
    expect(db.competitorMarket.b_violet).toBe('Sri Lanka')

    // Each card says what kind of competitor it is and why it was suggested.
    const knotty = within(suggestions).getByText('Knotty Tales').closest('li')!
    expect(within(knotty).getByText('Direct rival')).toBeInTheDocument()
    expect(within(knotty).getByText(/Also sells handmade crochet toys/)).toBeInTheDocument()
    expect(within(suggestions).getByText('Leader to learn from')).toBeInTheDocument()

    await userEvent.click(within(knotty).getByRole('button', { name: 'Follow' }))
    // Following starts folded to a row of avatars and names; open it to see the cards.
    const following = await screen.findByRole('region', { name: 'Following (1 of 5)' })
    const toggle = within(following).getByRole('button', { name: /Following \(1 of 5\)/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(within(following).getByText('@knotty.tales')).toBeInTheDocument()
    expect(within(following).queryByText('Knotty Tales')).not.toBeInTheDocument()
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(within(following).getByText('Knotty Tales')).toBeInTheDocument()

    // Once one is followed, the other suggestions leave the page: they're in "Add a brand",
    // beside Analyse, with the box to add one we missed.
    expect(screen.queryByRole('region', { name: 'Suggestions' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Instagram username or website')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add a brand' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add a brand' })
    const more = within(dialog).getByRole('region', { name: 'More suggestions' })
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
    expect(await screen.findByRole('region', { name: 'Following (2 of 5)' })).toBeInTheDocument()
  }, 20_000) // a long walk-through; slow when the whole suite runs

  it('an empty "Looking in" searches the whole world', async () => {
    signInAsDemo()
    connect()
    renderRoute('/competitors')
    const where = await screen.findByLabelText('Looking in')
    expect(where).toHaveAccessibleDescription('A country, or Anywhere for the whole world')
    await userEvent.clear(where)
    await userEvent.click(screen.getByRole('button', { name: 'Find again' }))
    await waitFor(() => expect(db.competitorMarket.b_violet).toBe('Anywhere'))
    await screen.findByRole('region', { name: 'Suggestions' })
    expect(screen.queryByText(/Also in/)).not.toBeInTheDocument()
  })

  it('asks the owner to connect Instagram first', async () => {
    signInAsDemo()
    renderRoute('/competitors')
    expect(await screen.findByText('Connect Instagram first')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Find again' })).not.toBeInTheDocument()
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
    await userEvent.click(await screen.findByRole('button', { name: 'Find again' }))
    await screen.findByRole('region', { name: 'Suggestions' })
    owner.unmount()

    signInAsDemo('ws_violet', 'u_raj') // editor
    renderRoute('/competitors')
    const list = await screen.findByRole('region', { name: 'Suggestions' })
    expect(within(list).getByText('Knotty Tales')).toBeInTheDocument()
    expect(within(list).queryByRole('button', { name: 'Follow' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Looking in')).not.toBeInTheDocument()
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
    await userEvent.click(await screen.findByRole('button', { name: 'Find again' }))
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
