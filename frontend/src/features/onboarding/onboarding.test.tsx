import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { CONNECTED, db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'

const ANSWERING = {
  status: 'answering' as const,
  run_id: null,
  brand_id: 'b_violet',
  answers: { kind: null, about: '', goal: null, website: '', rivals: '' },
  instagram: {
    available: false,
    username: null,
    posts: null,
    enough_posts: 5,
    needs_reconnect: false,
  },
  questions: [],
  draft: null,
  evidence: {},
  dropped: [],
  products: [],
  error: null,
  next: null,
}

const latest = (brandId: string) => db.guidelines.filter((g) => g.brand_id === brandId).at(-1)!

describe('Onboarding wizard', () => {
  it('without Instagram: questions, follow-ups, an edited draft, then Studio', async () => {
    signInAsDemo()
    const { router } = renderRoute('/onboarding')
    // No Meta app keys on this server: straight to the questions.
    // Topics are picked like on LinkedIn: suggestions, or your own.
    const topics = await screen.findByRole('group', { name: 'What do you post about?' })
    expect(topics).toHaveTextContent('0/5 picked')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Handmade & crafts' }))
    await userEvent.type(screen.getByLabelText('Add your own topic'), 'Crochet toys{Enter}')
    expect(screen.getByRole('checkbox', { name: 'Crochet toys' })).toBeChecked()
    expect(topics).toHaveTextContent('2/5 picked')
    await userEvent.click(screen.getByRole('radio', { name: 'Buy something' }))
    await userEvent.type(
      screen.getByLabelText('Who do your customers compare you with?'),
      '@knotty.tales, loopy.com',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Find my brand' }))
    expect(db.onboarding.ws_violet!.answers).toMatchObject({
      about: 'Handmade & crafts, Crochet toys',
      goal: 'buy',
      rivals: '@knotty.tales, loopy.com',
    })

    // Little to go on: the agent asks (at most two questions).
    expect(await screen.findByRole('heading', { name: 'Two quick questions' })).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText(/Paste 2 or 3 captions/), 'Warm, lots of questions')
    const [first] = screen.getAllByRole('checkbox', { name: /I sell this/ })
    await userEvent.click(first!)
    const name = screen.getByLabelText('Name for photo 1')
    await userEvent.clear(name)
    await userEvent.type(name, 'Bunny plushie')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() =>
      expect(db.lastOnboardingAnswers).toEqual({
        answers: { voice: 'Warm, lots of questions' },
        products: [{ n: 1, name: 'Bunny plushie' }],
      }),
    )

    // The draft: nothing saved yet, every field editable, unbacked claims explained.
    expect(await screen.findByRole('heading', { name: 'We found your brand' })).toBeInTheDocument()
    const before = latest('b_violet').version
    expect(screen.getByText(/isn’t in your posts, bio or site/)).toBeInTheDocument()
    expect(screen.getByText(/From your answer about what you post/)).toBeInTheDocument()
    const brandName = screen.getByLabelText('Brand name')
    await userEvent.clear(brandName)
    await userEvent.type(brandName, 'Violet Crochet')
    await userEvent.click(screen.getByRole('button', { name: 'Looks right, save it' }))
    await waitFor(() => expect(db.lastOnboardingConfirm?.draft.name).toBe('Violet Crochet'))
    expect(db.lastOnboardingConfirm?.products).toEqual([{ n: 1, name: 'Bunny plushie' }])
    expect(latest('b_violet').version).toBe(before + 1)

    // Saved: setup is done (no sample posts), on to Create.
    await waitFor(() => expect(router.state.location.pathname).toBe('/studio'))
    expect(db.onboarding.ws_violet!.status).toBe('done')
    expect(screen.queryByText('Sample, not saved')).not.toBeInTheDocument()
  })

  it('a connected account whose login stopped working asks to reconnect first', async () => {
    db.integrations.instagram = {
      available: true,
      account: { ...CONNECTED, needs_reconnect: true, problem: 'Session revoked.' },
    }
    db.instagramPosts = 12
    signInAsDemo()
    renderRoute('/onboarding')
    expect(await screen.findByRole('alert')).toHaveTextContent(/@violet\.studio stopped working/)
    expect(screen.getByRole('button', { name: 'Reconnect Instagram' })).toBeInTheDocument()
    // Its posts can't be read, so it doesn't jump straight to building from them.
    expect(screen.queryByRole('button', { name: 'Build my brand profile' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Skip, I.ll answer/ }))
    expect(screen.getByRole('group', { name: 'What do you post about?' })).toBeInTheDocument()
  })

  it('Instagram with more than 5 posts: no questions, straight to the draft', async () => {
    db.integrations.instagram = { available: true, account: CONNECTED }
    db.instagramPosts = 12
    signInAsDemo()
    const { router } = renderRoute('/onboarding?instagram=connected')
    // Back from Meta: the profile is built from the posts right away.
    expect(await screen.findByRole('heading', { name: 'We found your brand' })).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'What do you post about?' })).not.toBeInTheDocument()
    expect(screen.queryByText(/quick question/)).not.toBeInTheDocument()
    expect(db.onboarding.ws_violet!.answers.about).toBe('')
    const steps = screen.getByRole('list', { name: 'Setup steps' })
    expect(steps).not.toHaveTextContent('About you')
    // Photos that look like products are offered, unticked.
    const boxes = screen.getAllByRole('checkbox', { name: /I sell this/ })
    expect(boxes.every((b) => !(b as HTMLInputElement).checked)).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Looks right, save it' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/studio'))
    expect(db.lastOnboardingConfirm?.products).toEqual([])
  })

  it('already connected with enough posts: one click builds the profile', async () => {
    db.integrations.instagram = { available: true, account: CONNECTED }
    db.instagramPosts = 8
    signInAsDemo()
    renderRoute('/onboarding')
    expect(await screen.findByText(/You have 8 posts/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Build my brand profile' }))
    expect(await screen.findByRole('heading', { name: 'We found your brand' })).toBeInTheDocument()
  })

  it('Instagram with 5 posts or fewer still asks the questions', async () => {
    db.integrations.instagram = { available: true, account: CONNECTED }
    db.instagramPosts = 3
    signInAsDemo()
    renderRoute('/onboarding?instagram=connected')
    expect(await screen.findByText(/With only 3 posts yet/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('group', { name: 'What do you post about?' })).toBeInTheDocument()
  })

  it('with Instagram connected and enough answers, goes straight to the draft', async () => {
    db.integrations.instagram = { available: true, account: CONNECTED }
    signInAsDemo()
    renderRoute('/onboarding?instagram=connected')
    expect(await screen.findByText('Instagram connected')).toBeInTheDocument() // the toast
    // Wait for the page itself: an earlier test's toast can still be on screen.
    expect(await screen.findByText(/Connected as/)).toHaveTextContent('@violet.studio')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Handmade & crafts' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Kids & parenting' }))
    await userEvent.type(screen.getByLabelText('Website'), 'https://violet.studio')
    await userEvent.click(screen.getByRole('button', { name: 'Find my brand' }))
    expect(await screen.findByRole('heading', { name: 'We found your brand' })).toBeInTheDocument()
    expect(screen.queryByText(/quick question/)).not.toBeInTheDocument()
  })

  it('stops at 5 topics', async () => {
    signInAsDemo()
    renderRoute('/onboarding')
    await screen.findByRole('group', { name: 'What do you post about?' })
    for (const name of ['Fashion', 'Fitness', 'Travel', 'Pets', 'Music'])
      await userEvent.click(screen.getByRole('checkbox', { name }))
    expect(screen.getByRole('checkbox', { name: 'Sports' })).toBeDisabled()
    expect(screen.getByLabelText('Add your own topic')).toBeDisabled()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Pets' }))
    expect(screen.getByRole('checkbox', { name: 'Sports' })).toBeEnabled()
  })

  it('offers Connect or Skip when the server can connect Instagram', async () => {
    db.integrations.instagram.available = true
    signInAsDemo()
    renderRoute('/onboarding')
    expect(await screen.findByRole('button', { name: 'Connect Instagram' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Skip, I'll answer/ }))
    expect(screen.getByRole('button', { name: 'Continue without answers' })).toBeInTheDocument()
  })

  it('Home offers to resume, and the wizard opens where it paused', async () => {
    signInAsDemo()
    const { router } = renderRoute('/onboarding')
    await userEvent.click(await screen.findByRole('button', { name: 'Continue without answers' }))
    expect(await screen.findByRole('heading', { name: 'Two quick questions' })).toBeInTheDocument()

    await router.navigate('/')
    expect(await screen.findByText('One more question about your brand')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: /Answer it/ }))
    expect(await screen.findByRole('heading', { name: 'Two quick questions' })).toBeInTheDocument()
  })

  it('a new owner sees the Home setup card', async () => {
    db.onboarding.ws_violet = structuredClone(ANSWERING)
    signInAsDemo()
    renderRoute('/')
    expect(await screen.findByText('Finish setting up your brand')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Set up my brand/ })).toHaveAttribute(
      'href',
      '/onboarding',
    )
  })

  it('"Set it up by hand" skips to the Brand page', async () => {
    signInAsDemo()
    const { router } = renderRoute('/onboarding')
    await userEvent.click(await screen.findByRole('button', { name: 'Set it up by hand' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/brands/b_violet'))
    expect(db.onboarding.ws_violet!.status).toBe('skipped')
  })

  it('only the owner sets up the brand', async () => {
    signInAsDemo('ws_violet', 'u_raj') // editor
    renderRoute('/onboarding')
    expect(await screen.findByText(/Your role doesn't include this/)).toBeInTheDocument()
  })
})

describe('Brand change proposals', () => {
  it('the owner accepts or dismisses what the agent suggests', async () => {
    signInAsDemo()
    renderRoute('/brands/b_violet')
    expect(await screen.findByRole('heading', { name: 'Suggested changes' })).toBeInTheDocument()
    expect(screen.getByText('made by hand', { selector: 'q' })).toBeInTheDocument()
    expect(screen.getByText(/From a document: faq.md/)).toBeInTheDocument()
    const before = latest('b_violet')
    await userEvent.click(screen.getByRole('button', { name: 'Accept: Words to use' }))
    await waitFor(() => expect(latest('b_violet').version).toBe(before.version + 1))
    expect(latest('b_violet').words_to_use).toContain('made by hand')
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Suggested changes' })).not.toBeInTheDocument(),
    )
  })

  it('only the owner gets the Home setup card', async () => {
    db.onboarding.ws_violet = { ...structuredClone(ANSWERING), brand_id: 'b_violet' }
    signInAsDemo('ws_violet', 'u_raj') // editor
    renderRoute('/')
    expect(await screen.findByRole('heading', { name: 'Coming up' })).toBeInTheDocument()
    expect(screen.queryByText('Finish setting up your brand')).not.toBeInTheDocument()
  })
})
