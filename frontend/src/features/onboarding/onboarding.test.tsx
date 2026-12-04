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
  instagram: { available: false, username: null },
  questions: [],
  draft: null,
  evidence: {},
  dropped: [],
  products: [],
  samples: [],
  sample_round: 0,
  error: null,
  next: null,
}

const latest = (brandId: string) => db.guidelines.filter((g) => g.brand_id === brandId).at(-1)!

describe('Onboarding wizard', () => {
  it('without Instagram: questions, follow-ups, an edited draft, a retry, then Studio', async () => {
    signInAsDemo()
    const { router } = renderRoute('/onboarding')
    // No Meta app keys on this server: straight to the questions.
    await userEvent.type(await screen.findByLabelText('What do you post about?'), 'Crochet toys')
    await userEvent.click(screen.getByRole('radio', { name: 'Buy something' }))
    await userEvent.type(
      screen.getByLabelText('Who do your customers compare you with?'),
      '@knotty.tales, loopy.com',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Find my brand' }))
    expect(db.onboarding.ws_violet!.answers).toMatchObject({
      about: 'Crochet toys',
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
    const brandName = screen.getByLabelText('Name')
    await userEvent.clear(brandName)
    await userEvent.type(brandName, 'Violet Crochet')
    await userEvent.click(screen.getByRole('button', { name: 'Looks right, save it' }))
    await waitFor(() => expect(db.lastOnboardingConfirm?.draft.name).toBe('Violet Crochet'))
    expect(db.lastOnboardingConfirm?.products).toEqual([{ n: 1, name: 'Bunny plushie' }])
    expect(latest('b_violet').version).toBe(before + 1)

    // Sample posts are labelled and never saved. "Not quite" retries once.
    expect(await screen.findAllByText('Sample, not saved')).toHaveLength(3)
    const content = db.content.length
    await userEvent.click(screen.getByRole('button', { name: 'Not quite' }))
    const retry = screen.getByRole('button', { name: 'Try again' })
    expect(retry).toBeDisabled() // say what's off first
    await userEvent.type(screen.getByLabelText("What's off?"), 'Too formal')
    await userEvent.click(retry)
    expect(await screen.findByRole('heading', { name: 'Second try' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Not quite' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Sounds like me' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/studio'))
    expect(db.onboarding.ws_violet!.status).toBe('done')
    expect(db.content).toHaveLength(content)
  })

  it('with Instagram connected and enough answers, goes straight to the draft', async () => {
    db.integrations.instagram = { available: true, account: CONNECTED }
    signInAsDemo()
    renderRoute('/onboarding?instagram=connected')
    expect(await screen.findByText('Instagram connected')).toBeInTheDocument() // the toast
    expect(screen.getByText(/Connected as/)).toHaveTextContent('@violet.studio')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await userEvent.type(
      screen.getByLabelText('What do you post about?'),
      'Handmade crochet toys for babies and toddlers, made to order in Pune',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Find my brand' }))
    expect(await screen.findByRole('heading', { name: 'We found your brand' })).toBeInTheDocument()
    expect(screen.queryByText(/quick question/)).not.toBeInTheDocument()
  })

  it('offers Connect or Skip when the server can connect Instagram', async () => {
    db.integrations.instagram.available = true
    signInAsDemo()
    renderRoute('/onboarding')
    expect(await screen.findByRole('button', { name: 'Connect Instagram' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Skip, I'll answer/ }))
    expect(screen.getByRole('button', { name: 'Skip and find my brand' })).toBeInTheDocument()
  })

  it('Home offers to resume, and the wizard opens where it paused', async () => {
    signInAsDemo()
    const { router } = renderRoute('/onboarding')
    await userEvent.click(await screen.findByRole('button', { name: 'Skip and find my brand' }))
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
