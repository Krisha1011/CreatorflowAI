import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { CONNECTED, db } from '@/mocks/db'
import { formatDate } from '@/lib/format'
import { renderRoute, signInAsDemo } from '@/test/utils'
import type { AccountStats } from '@/lib/types'
import {
  ahead,
  bestByFormat,
  bestKind,
  bestOfKind,
  firstWords,
  fromLine,
  glance,
  leadWords,
  likesVs,
  isStill,
  matchPosts,
  matchStills,
  per100,
  perWeek,
  postRate,
  postedAgo,
  postedOn,
  postsOf,
  postsSpan,
  score,
  takeaway,
  topicEmoji,
  yourMix,
  type TopPost,
} from './compare'

const post = (n: number, format: TopPost['format'], relative: number): TopPost => ({
  n,
  permalink: `https://www.instagram.com/p/${n}/`,
  format,
  relative,
  likes: 100,
  comments: 5,
  timestamp: null,
  caption: '',
  image_url: null,
})

const stats = (over: Partial<AccountStats>): AccountStats => ({
  posts: 20,
  followers: 1000,
  posts_per_week: 3,
  top_days: [],
  week: [],
  formats: {},
  best_format: null,
  engagement_rate: 0.02,
  hashtags_per_post: 3,
  top_hashtags: [],
  caption_words: 30,
  question_share: 0.2,
  top: [],
  recent: [],
  ...over,
})

describe('compare numbers', () => {
  it('picks who is ahead, calling near-equal numbers even', () => {
    expect(ahead(10, 5)).toBe('them')
    expect(ahead(5, 10)).toBe('you')
    expect(ahead(100, 97)).toBe('even')
    expect(ahead(0, 0)).toBe('even')
    expect(ahead(null, 5)).toBeNull()
  })

  it('counts who leads on followers, posts a week and fans who react', () => {
    const t = stats({ followers: 5000, posts_per_week: 1, engagement_rate: 0.02 })
    const y = stats({ followers: 1000, posts_per_week: 4, engagement_rate: 0.02 })
    expect(score(t, y)).toEqual({ them: 1, you: 1, of: 3 })
    expect(score(t, null)).toEqual({ them: 0, you: 0, of: 0 })
  })

  it('finds the best post of each kind', () => {
    const best = bestByFormat([post(1, 'reel', 1.2), post(2, 'reel', 2.5), post(3, 'photo', 0.8)])
    expect(best.reel?.n).toBe(2)
    expect(best.photo?.n).toBe(3)
    expect(best.carousel).toBeUndefined()
  })

  it('finds their best post of a kind among all we read, the newest when two tie', () => {
    const s = stats({
      top: [post(1, 'reel', 1.2), post(2, 'video', 2.5), post(3, 'photo', 0.8)],
      recent: [{ ...post(4, 'photo', 0.8), timestamp: '2026-12-09T10:00:00+0000' }],
    })
    expect(bestOfKind(s, 'video')?.n).toBe(2) // reels and videos together
    expect(bestOfKind(s, 'photo')?.n).toBe(4)
    expect(bestOfKind(s, 'carousel')).toBeUndefined()
  })

  it('says how a post or a kind of post does, in plain words', () => {
    expect(likesVs(1.8)).toEqual({
      short: 'almost 2×',
      full: 'almost 2× the likes and comments of their average post',
    })
    expect(likesVs(2.2).short).toBe('2×')
    expect(likesVs(2.3).short).toBe('2.5×')
    expect(likesVs(10.4).short).toBe('10×')
    expect(likesVs(1.4).full).toBe('40% more likes and comments than their average post')
    expect(likesVs(1.02).full).toBe('about the same likes and comments as their average post')
    expect(likesVs(0.5)).toEqual({
      short: '50% fewer',
      full: '50% fewer likes and comments than their average post',
    })
    // Fans who react: of every 100 followers, for big and small brands alike.
    expect(per100(0.031)).toBe('3.1 in 100')
    expect(per100(0.125)).toBe('13 in 100')
    expect(per100(0.004)).toBe('0.4 in 100')
    expect(per100(0.0004)).toBe('Under 0.1 in 100')
    expect(per100(0)).toBe('0 in 100')
  })

  it('says who is ahead in a sentence', () => {
    const t = stats({ followers: 5000, posts_per_week: 1, engagement_rate: 0.02 })
    const y = stats({ followers: 1000, posts_per_week: 4, engagement_rate: 0.02 })
    expect(leadWords(t, y, 'Puma')).toBe(
      'Puma is ahead on followers. You’re ahead on posts a week. You’re level on fans who react.',
    )
    expect(leadWords(t, t, 'Puma')).toBe('You’re level on all of them.')
    expect(leadWords(t, null, 'Puma')).toBe('')
  })

  it('titles a post from its first words, and says when it went out', () => {
    expect(firstWords('Meet Bun! Made by hand.')).toBe('Meet Bun!')
    expect(
      firstWords('one two three four five six seven eight nine ten eleven twelve thirteen'),
    ).toBe('one two three four five six seven eight nine ten eleven twelve…')
    expect(firstWords('')).toBe('')
    const now = new Date('2026-12-09T12:00:00Z')
    expect(postedAgo('2026-12-07T12:00:00+0000', now)).toBe('2 days ago')
    expect(postedAgo('2026-12-08T12:00:00Z', now)).toBe('yesterday')
    expect(postedAgo(null, now)).toBe('')
    expect(postedAgo('not a date', now)).toBe('')
    expect(postedOn('2026-12-07T12:00:00+0000')).toBe(formatDate('2026-12-07T12:00:00Z'))
    expect(postedOn('not a date')).toBe('')
  })

  it('sums up the brands you follow in a few lines, from the numbers only', () => {
    const reel = stats({ best_format: 'reel', posts_per_week: 5, engagement_rate: 0.04 })
    const carousel = stats({ best_format: 'carousel', posts_per_week: 3, engagement_rate: 0.01 })
    const you = stats({ best_format: 'photo', posts_per_week: 1, engagement_rate: 0.02 })
    expect(
      glance(
        [
          { name: 'A', s: reel },
          { name: 'B', s: reel },
          { name: 'C', s: carousel },
        ],
        you,
      ),
    ).toEqual([
      {
        id: 'kind',
        fact: 'Reels work best for 2 of the 3 brands you follow.',
        tip: 'Try a few reels this week.',
      },
      {
        id: 'rhythm',
        fact: 'They post about 5 times a week. You post once a week.',
        tip: 'Try adding one more post a week.',
      },
      {
        id: 'reactions',
        fact: '2 of the 3 brands get more of their followers to react than you do.',
        tip: 'Compare shows which of their posts people react to.',
      },
    ])
    // One brand, and videos count with reels.
    const video = stats({ best_format: 'video', posts_per_week: 0.3, engagement_rate: 0.04 })
    expect(glance([{ name: 'Puma', s: reel }], video).map((g) => [g.fact, g.tip])).toEqual([
      ['Reels work best for Puma.', 'They work best for you too. Keep posting them.'],
      [
        'Puma posts about 5 times a week. You post less than once a week.',
        'Try adding one more post a week.',
      ],
      [
        'Your followers react as much as theirs, or more (4 in 100).',
        'Keep doing what gets people talking.',
      ],
    ])
    // Without your numbers: only what we know about them.
    expect(glance([{ name: 'Puma', s: reel }], null).map((g) => g.fact)).toEqual([
      'Reels work best for Puma.',
      'Puma posts about 5 times a week.',
    ])
    expect(glance([], you)).toEqual([])
    const fresh = stats({ posts: 6, posts_per_week: 8.8, engagement_rate: null })
    expect(glance([{ name: 'Puma', s: reel }], fresh)[1]).toEqual({
      id: 'rhythm',
      fact: 'Puma posts about 5 times a week. You’ve posted 6 times in 4 days.',
      tip: 'Keep a steady rhythm. We compare it once you’ve posted for a few weeks.',
    })
    expect([perWeek(0.3), perWeek(1.2), perWeek(4.5)]).toEqual([
      'less than once a week',
      'once a week',
      '5 times a week',
    ])
  })

  it('works out a post’s fans who react, and never shows a missing one as zero', () => {
    expect(postRate({ ...post(1, 'reel', 1), likes: 90, comments: 10 }, 1000)).toEqual({
      value: 0.1,
      why: '',
    })
    expect(postRate({ ...post(1, 'reel', 1), likes: null }, 1000)).toEqual({
      value: null,
      why: 'Likes are hidden on this post',
    })
    // No followers is a real count, said as such; an unknown count is not available.
    expect(postRate(post(1, 'reel', 1), 0)).toEqual({
      value: null,
      why: 'No followers yet, so there’s nothing to count from',
    })
    expect(postRate(post(1, 'reel', 1), null)).toEqual({
      value: null,
      why: 'The follower count isn’t available',
    })
  })

  it('says how far back the posts go, and when they were checked', () => {
    expect(postsSpan(25, 4.5)).toBe('5 weeks')
    expect(postsSpan(10, 7)).toBe('9 days')
    expect(postsSpan(25, 1)).toBe('6 months')
    expect(postsSpan(1, 3)).toBe('')
    expect(postsSpan(5, 5)).toBe('') // all on one day: no rate to go by
    expect(postsSpan(20, null)).toBe('')
    expect(
      fromLine(
        stats({ posts: 25, posts_per_week: 4.5 }),
        '2026-12-09T10:00:00Z',
        new Date('2026-12-09T12:00:00Z'),
      ),
    ).toBe('From their last 25 posts, over about 5 weeks · Updated 2 hours ago')
    expect(fromLine(stats({ posts: 1, posts_per_week: 1 }), null)).toBe('From their last 1 post')
  })

  it('pairs their post with one of yours of the same kind', () => {
    const theirs = [post(1, 'reel', 2), post(2, 'photo', 1.5)]
    const mine = [post(10, 'photo', 1.2), post(11, 'carousel', 2)]
    expect(matchPosts(theirs, mine).map((p) => p?.n)).toEqual([2, 10])
    // Videos count with reels.
    expect(matchPosts(theirs, [post(12, 'video', 1)]).map((p) => p?.n)).toEqual([1, 12])
    // None of yours of a kind they post: theirs alone.
    expect(matchPosts(theirs, [post(11, 'carousel', 2)]).map((p) => p?.n)).toEqual([1, undefined])
    expect(matchPosts([], mine)).toEqual([undefined, undefined])
    // The side by side: photos and carousels only, the same kind first, else your best one.
    expect(matchStills(theirs, mine).map((p) => p?.n)).toEqual([2, 10])
    const stillsOnly = [post(1, 'reel', 3), post(4, 'carousel', 1), post(5, 'photo', 0.5)]
    expect(matchStills(stillsOnly, [post(12, 'photo', 1)]).map((p) => p?.n)).toEqual([5, 12])
    expect(
      matchStills(stillsOnly, [post(11, 'carousel', 2), post(13, 'reel', 9)]).map((p) => p?.n),
    ).toEqual([4, 11])
    expect(matchStills([post(1, 'reel', 3)], mine)).toEqual([undefined, undefined])
    expect(matchStills([post(5, 'photo', 1)], [post(13, 'reel', 9)])[1]).toBeUndefined()
    expect([post(1, 'reel', 1), post(2, 'video', 1)].some(isStill)).toBe(false)
    // Their best and newest posts, each once.
    const s = stats({
      top: [post(1, 'reel', 2), post(2, 'photo', 1)],
      recent: [post(2, 'photo', 1), post(3, 'reel', 1)],
    })
    expect(postsOf(s).map((p) => p.n)).toEqual([1, 2, 3])
  })
  it('names a best kind of post only when the posts show one', () => {
    const quiet = (n: number, format: TopPost['format']) => ({
      ...post(n, format, 1),
      likes: 0,
      comments: 0,
    })
    const flat = stats({
      posts: 6,
      formats: {
        photo: { count: 4, share: 0.67, relative: 1 },
        carousel: { count: 2, share: 0.33, relative: 1 },
      },
      top: [quiet(1, 'photo'), quiet(2, 'carousel')],
    })
    expect(bestKind(flat, true)).toEqual({
      row: null,
      why: 'Your 6 posts haven’t had likes or comments yet.',
      flat: true,
    })
    const one = stats({
      formats: { photo: { count: 5, share: 1, relative: 1 } },
      top: [post(1, 'photo', 1)],
    })
    expect(bestKind(one).why).toBe('They’ve only posted photos so far.')
    const even = stats({
      formats: {
        photo: { count: 5, share: 0.5, relative: 1.02 },
        reel: { count: 5, share: 0.5, relative: 0.98 },
      },
      top: [post(1, 'photo', 1)],
    })
    expect(bestKind(even).why).toBe('Every kind of post does about the same so far.')
    expect(bestKind(null, true).why).toBe('We haven’t read any posts of yours yet.')
    expect(bestKind(reels).row?.label).toBe('Reels')
  })

  it('gives each topic an emoji from its own words', () => {
    expect(topicEmoji('Pink Friday sales')).toBe('🛍️')
    expect(topicEmoji('Under-eye blush looks')).toBe('🌸')
    expect(topicEmoji('Kajal and eyeliner close-ups')).toBe('👁️')
    expect(topicEmoji('Lip liner swatches')).toBe('💄')
    expect(topicEmoji('Behind-the-scenes making videos')).toBe('🎬')
    expect(topicEmoji('Morning stretches')).toBe('✨')
  })

  it('sums up what works for each side and the next step, from the numbers only', () => {
    const carousels = stats({
      formats: {
        carousel: { count: 4, share: 0.5, relative: 1.6 },
        photo: { count: 4, share: 0.5, relative: 0.5 },
      },
      top: [post(1, 'carousel', 1.6)],
    })
    const both = takeaway('Peak Run', reels, carousels)
    expect(both.headline).toBe('Reels do best for Peak Run; carousels do best for you.')
    expect(both.next).toBe('Keep your carousels, and borrow one idea from their reels.')
    expect(both.kind?.id).toBe('carousel')
    expect(both.why).toBe('Your carousels get 60% more likes and comments than your average post.')
    const quiet = stats({
      posts: 6,
      formats: { photo: { count: 6, share: 1, relative: 1 } },
      top: [{ ...post(1, 'photo', 1), likes: 0, comments: 0 }],
    })
    // No likes yet: still a read of what you post, and the next step from what works for them.
    const early = takeaway('Peak Run', reels, quiet)
    expect(early.headline).toBe('Reels do best for Peak Run; you post only photos.')
    expect(early.next).toBe('Make your first reel, your own way.')
    expect(early.why).toBe('Their reels get 50% more likes and comments than their average post.')
    expect(early.kind?.id).toBe('video')
    expect(yourMix(quiet)).toBe('Only photos (6), about 3 times a week.')
    // Some of their kind already posted: more of it.
    const some = stats({
      posts: 6,
      posts_per_week: 0.3,
      formats: {
        photo: { count: 4, share: 0.67, relative: 1 },
        reel: { count: 2, share: 0.33, relative: 1 },
      },
      top: [{ ...post(1, 'photo', 1), likes: 0, comments: 0 }],
    })
    const more = takeaway('Peak Run', reels, some)
    expect(more.headline).toBe('Reels do best for Peak Run; you post mostly photos.')
    expect(more.next).toBe('Post more reels, made your own way.')
    expect(yourMix(some)).toBe('Mostly photos (4 of 6), less than once a week.')
  })
})

const reels = stats({
  formats: {
    reel: { count: 3, share: 0.3, relative: 1.5 },
    photo: { count: 7, share: 0.7, relative: 0.8 },
  },
  top: [post(1, 'reel', 1.5)],
})

/** Tap an idea's card in the row: the whole idea opens in a window. */
async function openIdea(scope: HTMLElement, name: string) {
  const card = within(scope).getByRole('listitem', { name })
  await userEvent.click(within(card).getByRole('button'))
  return screen.findByRole('dialog', { name })
}

async function closeIdea() {
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
}

/** Owner: follow two brands and analyse them. */
async function analyseTwo() {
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
  await userEvent.click(await screen.findByRole('button', { name: 'Add competitors' }))
  const dialog = await screen.findByRole('dialog', { name: 'Add competitors' })
  const row = within(dialog).getByText('Yarn Friends').closest('li')!
  await userEvent.click(within(row).getByRole('button', { name: 'Follow' }))
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await userEvent.click(await screen.findByRole('button', { name: 'Analyse their posts' }))
  await screen.findByRole('region', { name: 'At a glance' })
  return page
}

describe('Compare page', () => {
  it('reads in order: numbers and news, takeaway, the pair, what works for them, examples, ideas', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await analyseTwo()
    await userEvent.click(screen.getByRole('link', { name: 'Compare one by one' }))

    const tabs = await screen.findByRole('tablist', { name: 'Brand to compare with' })
    const [first, second] = within(tabs).getAllByRole('tab')
    expect(first).toHaveAccessibleName('Knotty Tales vs you')
    expect(first).toHaveAttribute('aria-selected', 'true')
    expect(second).toHaveAccessibleName('Yarn Friends vs you')

    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Key takeaway',
      'Your post vs theirs',
      'What works for them',
      'Their best content',
      'Your next posts',
    ])
    const panel = screen.getByRole('tabpanel', { name: 'Knotty Tales vs you' })
    const part = (name: string) => within(panel).getByRole('region', { name })
    const before = (a: HTMLElement, b: HTMLElement) =>
      expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    // First, open: every number, them against you, and what each side posts.
    const numbers = part('All the numbers')
    before(numbers, part('Key takeaway'))
    expect(within(numbers).getByRole('button', { name: /All the numbers/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    const head = within(numbers).getByRole('region', { name: 'Knotty Tales vs you' })
    expect(
      within(head).getByText(
        'Knotty Tales is ahead on followers. You’re level on posts a week and fans who react.',
      ),
    ).toBeInTheDocument()
    const followers = within(head).getByRole('listitem', { name: 'Followers' })
    expect(within(followers).getByText('3,100')).toBeInTheDocument()
    expect(within(followers).getByText('1,200')).toBeInTheDocument()
    expect(within(followers).getByLabelText('ahead')).toBeInTheDocument()
    // What they post, out of every 10 posts, and how each kind does: the best one crowned.
    expect(
      within(numbers).getByRole('img', {
        name: 'Out of every 10 posts: 4 reels, 4 photos, 2 carousels',
      }),
    ).toBeInTheDocument()
    expect(
      within(numbers).getByRole('list', { name: 'Kinds of post for Knotty Tales' }),
    ).toHaveTextContent(
      /^Reels10 of their 25 postsAlmost 2× likes \(works best\)Photos10 of their 25 posts50% fewer likesCarousels5 of their 25 posts10% more likes$/,
    )
    expect(within(numbers).getByRole('list', { name: 'Kinds of post for you' })).toHaveTextContent(
      /^Carousels10 of your 25 postsAlmost 2× likes \(works best\)/,
    )

    // Their news, right under the numbers and open: what they did, and your move back.
    const news = part('Their news and your move')
    before(numbers, news)
    before(news, part('Key takeaway'))
    expect(news).toHaveTextContent('1 recent move')
    const signed = within(news).getByRole('listitem', {
      name: 'Signed a craft creator as ambassador',
    })
    expect(signed).toHaveTextContent('What they didSigned a craft creator as ambassador')
    expect(signed).toHaveTextContent(
      'Your moveTeam up with a small local crochet creator for a monthly pattern.',
    )

    // Key takeaway: what works for them and for you in one line, the next step, why it
    // matters and where the numbers come from. Nothing here posts anything.
    const key = part('Key takeaway')
    expect(
      within(key).getByText('Reels do best for Knotty Tales; carousels do best for you.'),
    ).toBeInTheDocument()
    expect(
      within(key).getByText('Keep your carousels, and borrow one idea from their reels.'),
    ).toBeInTheDocument()
    expect(key).toHaveTextContent(
      'Why this matters: Your carousels get almost 2× the likes and comments of your average post.',
    )
    expect(
      within(key).getByText(/^From their last 25 posts, over about 5 weeks · Updated/),
    ).toBeInTheDocument()
    expect(within(key).queryByRole('button', { name: /^(post|publish|create)/i })).toBeNull()
    expect(within(key).getByRole('button', { name: 'See your next posts' })).toBeInTheDocument()

    // 1. Your post vs theirs: the pair matched on what the pictures show, photos and
    // carousels only (never a reel).
    const pair = part('Your post vs theirs')
    expect(within(pair).getByText('Both show crochet toys')).toBeInTheDocument()
    expect(within(pair).queryByText(/Matched by/)).toBeNull()
    const theirs = within(pair).getByRole('article', { name: 'Knotty Tales’s post' })
    expect(theirs).toHaveTextContent('Knotty Tales @knotty.tales')
    expect(theirs).toHaveTextContent(/Photo · \d{1,2} \w{3} \d{4}/)
    expect(theirs).not.toHaveTextContent('A sample caption')
    expect(
      within(theirs).getByRole('link', { name: 'Open Knotty Tales’s post on Instagram' }),
    ).toHaveAttribute('href', 'https://www.instagram.com/p/knotty.tales-3/')
    // Likes, comments and fans who react: 630 of 3,100 followers.
    expect(theirs).toHaveTextContent('Likes600Comments30Fans who react20 in 100')
    const yours = within(pair).getByRole('article', { name: 'Your post' })
    expect(yours).toHaveTextContent('Likes800Comments30Fans who react69 in 100')
    expect(within(yours).getByLabelText('more fans reacted')).toBeInTheDocument()
    // Both measured the same way, so they are compared.
    expect(within(pair).getByText(/^How they did:/).parentElement).toHaveTextContent(
      'How they did: More of your followers reacted: 69 in 100, against 20 in 100 for theirs.',
    )
    // What their post does, and what yours shows: one line each, not on the cards too.
    expect(within(pair).getByRole('region', { name: 'What they did' })).toHaveTextContent(
      /^What they didIt feels like a hug you can see: a happy child squeezing the bunny makes you want one too\.$/,
    )
    expect(within(pair).getByRole('region', { name: 'Your post' })).toHaveTextContent(
      'Your crochet bunny sits alone on a wooden table.',
    )
    expect(within(pair).queryByText(/^Shows:/)).not.toBeInTheDocument()
    // Your next step: what to do in your next post, and why.
    expect(within(pair).getByRole('region', { name: 'Your next step' })).toHaveTextContent(
      'Your next stepIn your next post, show someone holding your toy up close.' +
        'Why: Theirs shows a child hugging the toy; yours shows the toy on a table.',
    )
    // No box about your own posts: the takeaway and the numbers already say it.
    expect(within(pair).queryByRole('region', { name: 'What works for your brand' })).toBeNull()
    // The comparison only says what they did: what to post next is in its own part below.
    expect(within(pair).queryByRole('region', { name: 'Try this' })).toBeNull()
    expect(within(pair).queryByRole('button', { name: 'Create draft' })).toBeNull()
    expect(within(pair).queryByText(/of every 100 followers/)).toBeNull()
    // Their reels can't be picked: only their photos and carousels, and yours.
    const pickTheirs = within(pair).getByRole('combobox', { name: 'Their post' })
    expect(
      within(pickTheirs)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([expect.stringMatching(/^Photo · /)])
    expect(
      within(within(pair).getByRole('combobox', { name: 'Your post' }))
        .getAllByRole('option')
        .map((o) => o.textContent?.split(' · ')[0]),
    ).toEqual(['Carousel', 'Carousel', 'Photo'])
    // Another post of yours: the AI reads that pair too, with a way back to the matched one.
    await userEvent.selectOptions(within(pair).getByRole('combobox', { name: 'Your post' }), '3')
    const nextStep = await within(pair).findByRole('region', { name: 'Your next step' })
    expect(nextStep).toHaveTextContent(
      'In your next post, show one toy up close so its stitches show.',
    )
    expect(nextStep).toHaveTextContent(
      'Why: Theirs shows one toy up close; yours shows many toys, far away.',
    )
    expect(within(pair).getByText('Both show plush toys')).toBeInTheDocument()
    expect(within(pair).getByRole('region', { name: 'What they did' })).toHaveTextContent(
      'It feels like meeting one new friend instead of a crowd.',
    )
    expect(within(pair).getByRole('region', { name: 'Your post' })).toHaveTextContent(
      'A shelf full of your toys.',
    )
    expect(within(pair).queryByRole('status')).toBeNull()
    await userEvent.click(within(pair).getByRole('button', { name: 'Show the pair we matched' }))
    expect(within(pair).getByText('Both show crochet toys')).toBeInTheDocument()
    expect(within(pair).getByRole('region', { name: 'What they did' })).toBeInTheDocument()

    // 2. What works for them: their side only, each fact with its evidence.
    const works = part('What works for them')
    const card = within(works).getByRole('article', { name: 'What works for Knotty Tales' })
    const tile = (name: string) => within(card).getByRole('region', { name })
    // A hero for the kind that wins, and a podium of every kind, best first, with a crown on
    // the winner. Its best post shows under it; tap a bar for their best of another kind.
    const hero = tile('Best kind of post')
    expect(hero).toHaveTextContent('Reels get almost 2× the likes of their average post')
    expect(
      within(hero)
        .getAllByRole('listitem')
        .map((k) => k.textContent),
    ).toEqual(['👑almost 2×🎬Reels', '10% more🗂️Carousels', '50% fewer📸Photos'])
    expect(
      within(hero).getByRole('button', { name: 'Reels, almost 2× likes, works best' }),
    ).toHaveAttribute('aria-pressed', 'true')
    expect(hero).toHaveTextContent('10 reels of their 25 posts')
    const bestReel = within(hero).getByRole('figure', { name: 'Their best reel' })
    expect(bestReel).toHaveTextContent('A bunny plushie being stitched by hand.')
    expect(bestReel).toHaveTextContent('2× the likes and comments of their average post')
    expect(
      within(bestReel).getByRole('link', { name: 'Open Knotty Tales’s best reel on Instagram' }),
    ).toHaveAttribute('href', 'https://www.instagram.com/p/knotty.tales-1/')

    await userEvent.click(within(hero).getByRole('button', { name: 'Photos, 50% fewer likes' }))
    expect(within(hero).getByRole('button', { name: 'Photos, 50% fewer likes' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    const bestPhoto = within(hero).getByRole('figure', { name: 'Their best photo' })
    expect(bestPhoto).toHaveTextContent('A sleepy fox toy, back in stock.')
    expect(bestPhoto).toHaveTextContent('40% more likes and comments than their average post')
    expect(hero).toHaveTextContent('10 photos of their 25 posts')
    // No carousel among the posts we kept: it says so.
    await userEvent.click(within(hero).getByRole('button', { name: 'Carousels, 10% more likes' }))
    expect(hero).toHaveTextContent('We didn’t save a carousel of theirs to show.')
    expect(within(hero).queryByRole('figure')).toBeNull()

    expect(within(tile('They post about')).getByRole('listitem')).toHaveTextContent(
      '🎬Behind-the-scenes making videos2 posts',
    )
    expect(tile('Their look')).toHaveTextContent('Soft pastel flat lays')
    // Openers, offers and tone aren't shown here.
    for (const gone of ['What grabs attention', 'What they promote', 'How they sound']) {
      expect(within(card).queryByRole('region', { name: gone })).toBeNull()
    }
    expect(within(works).queryByText('What works for you')).not.toBeInTheDocument()

    // 3. Their best content: the post already compared above isn't shown again.
    const best = part('Their best content')
    const kinds = within(best).getByRole('tablist', { name: 'Kind of post' })
    expect(
      within(kinds)
        .getAllByRole('tab')
        .map((t) => t.textContent),
    ).toEqual(['All posts', 'Reels (works best)'])
    let cards = within(best).getByRole('list', { name: 'Knotty Tales’s best posts' })
    const ranked = within(cards).getAllByRole('listitem')
    expect(ranked.map((li) => li.getAttribute('aria-label'))).toEqual([
      'A bunny plushie being stitched by hand.',
      'A shelf full of new toys.',
    ])
    expect(ranked[0]).toHaveTextContent('2× the likes and comments of their average post')
    expect(ranked[0]).toHaveTextContent('800 likes30 comments')
    expect(within(ranked[0]!).getByText('You see the toy come to life.')).toBeInTheDocument()
    await userEvent.click(within(kinds).getByRole('tab', { name: 'Reels (works best)' }))
    cards = within(best).getByRole('list', { name: 'Knotty Tales’s best reels' })
    expect(within(cards).getAllByRole('listitem')).toHaveLength(2)
    // Their latest posts are gone: they repeated these.
    expect(within(panel).queryByRole('region', { name: 'Their latest posts' })).toBeNull()

    // 4. Your next posts: new posts for your brand, learned from them, each shown as it would
    // look on Instagram (the Studio's frame): the AI's picture with the words and stickers it
    // picked, and the caption. Nothing to edit here; the draft is reviewed in the Studio.
    const ideas = part('Your next posts')
    expect(ideas).not.toHaveTextContent('In your brand’s voice')
    const ready = within(ideas).getByRole('list', { name: 'Post ideas' })
    // A row of cards: the picture, the title and its kind; a card opens the whole idea.
    expect(
      within(ready).getByRole('listitem', { name: 'Show a toy being made, start to finish' }),
    ).toHaveTextContent('Photo')
    const making = await openIdea(ready, 'Show a toy being made, start to finish')
    expect(
      within(making).getByRole('link', { name: 'Learned from @knotty.tales' }),
    ).toHaveAttribute('href', 'https://www.instagram.com/p/knotty.tales-1/')
    const post = within(making).getByRole('figure', { name: 'Post preview' })
    expect(
      post.querySelector('img[src="https://media.example.test/ideas/making.jpg"]'),
    ).not.toBeNull()
    expect(post).toHaveTextContent('Yarn to bunny!')
    expect(post).toHaveTextContent(
      'Watch one ball of yarn become a bunny. Made by hand, just for you. #crochet #handmade #bunny',
    )
    expect(post).toHaveTextContent('Picture by AI')
    // No picture editing: the look, the stickers and the words are the AI's.
    expect(within(making).queryByRole('radiogroup', { name: 'Look' })).toBeNull()
    expect(within(making).queryByRole('textbox')).toBeNull()
    expect(within(making).getByRole('list', { name: 'What to show' })).toHaveTextContent(
      /1A ball of soft yarn on the table\.2Hands crocheting the bunny\.3The finished bunny\./,
    )
    await userEvent.click(within(making).getByRole('button', { name: 'Copy caption' }))
    expect(writeText).toHaveBeenLastCalledWith(
      'Watch one ball of yarn become a bunny. Made by hand, just for you.\n\n#crochet #handmade #bunny',
    )
    // Why this idea: folded, so the card stays short.
    await userEvent.click(within(making).getByText('Why this idea'))
    expect(making).toHaveTextContent(
      'Why it fits your brand: Hands-on making suits your warm voice and parents who love handmade toys.',
    )
    expect(making).toHaveTextContent(
      'What worked for them: Making-of reels did best for @knotty.tales',
    )
    expect(within(making).getByRole('button', { name: 'Create draft' })).toBeInTheDocument()
    expect(making).toHaveTextContent('You review it before posting.')
    expect(within(making).queryByRole('button', { name: /publish|^post$/i })).toBeNull()
    expect(within(ideas).getByText(/^Written and drawn by AI in your voice/)).toBeInTheDocument()
    // An older idea, without a picture, steps, tags or brand fit: its brief stands in, the
    // brand's colour stands in for the picture, and its opening line is its words and caption.
    await closeIdea()
    expect(
      within(ready).getByRole('listitem', { name: '5 ways to care for a crochet toy' }),
    ).toHaveTextContent('Carousel')
    const care = await openIdea(ready, '5 ways to care for a crochet toy')
    expect(within(care).getByText(/five simple care tips/)).toBeInTheDocument()
    const plain = within(care).getByRole('figure', { name: 'Post preview' })
    expect(plain.querySelector('img[src*="ideas"]')).toBeNull()
    expect(plain).toHaveTextContent('Keep your plushie soft for years')
    expect(plain).toHaveTextContent('The picture comes with the next analysis')
    expect(care).toHaveTextContent('What worked for them: How-to carousels get saved and shared')
    expect(care).not.toHaveTextContent('Why it fits your brand')
    await closeIdea()

    // The other brand: an older analysis, so the pair is matched by kind of post, and nothing
    // the analysis didn't say is made up.
    await userEvent.click(second!)
    expect(second).toHaveAttribute('aria-selected', 'true')
    const yarn = screen.getByRole('tabpanel', { name: 'Yarn Friends vs you' })
    const yPart = (name: string) => within(yarn).getByRole('region', { name })
    const yKey = yPart('Key takeaway')
    expect(
      within(yKey).getByText('Carousels do best for Yarn Friends, and for you too.'),
    ).toBeInTheDocument()
    expect(within(yKey).getByText('Keep posting carousels, made your own way.')).toBeInTheDocument()
    const yPair = yPart('Your post vs theirs')
    expect(within(yPair).getByText('Both are carousels')).toBeInTheDocument()
    expect(
      within(yPair).getByText('What they did shows after the next analysis.'),
    ).toBeInTheDocument()
    expect(within(yPair).queryByRole('region', { name: 'What they did' })).toBeNull()
    expect(
      within(yPart('Their best content')).queryByText('Why it may have worked'),
    ).not.toBeInTheDocument()
    // No ideas learned from them this time: the best of the others fill the part.
    const yRow = within(yPart('Your next posts')).getByRole('list', { name: 'Post ideas' })
    const yIdeas = within(yRow).getAllByRole('listitem', { name: /./ })
    expect(yIdeas.map((li) => li.getAttribute('aria-label'))).toEqual([
      'Show a toy being made, start to finish',
      '5 ways to care for a crochet toy',
      'Film a bunny coming to life',
    ])
    const yFirst = await openIdea(yRow, 'Show a toy being made, start to finish')
    expect(
      within(yFirst).getByRole('link', { name: 'Learned from @knotty.tales' }),
    ).toBeInTheDocument()
    await closeIdea()
    // A reel idea is only the idea: what to film, where, and the style. No caption to copy;
    // the owner films it and opens the reel page.
    const reel = await openIdea(yRow, 'Film a bunny coming to life')
    expect(within(reel).getByRole('list', { name: 'What to film' })).toHaveTextContent(
      'Close-up: the hook pulling yarn through.',
    )
    expect(within(reel).getByText('Where and background')).toBeInTheDocument()
    expect(
      within(reel).getByText('Handheld close-ups, quick cuts on the beat, calm acoustic music.'),
    ).toBeInTheDocument()
    expect(within(reel).queryByRole('button', { name: /Copy caption/ })).toBeNull()
    expect(within(reel).getByRole('link', { name: 'Make this reel' })).toHaveAttribute(
      'href',
      '/studio/reel',
    )
    await closeIdea()
    expect(within(yarn).getByText('No news lately')).toBeInTheDocument()
  }, 30_000) // a long walk-through; slow when the whole suite runs

  it('Create draft on a next post starts it in the Studio with its caption and look', async () => {
    const page = await analyseTwo()
    await userEvent.click(screen.getByRole('link', { name: 'Compare one by one' }))
    const ideas = await screen.findByRole('region', { name: 'Your next posts' })
    const making = await openIdea(ideas, 'Show a toy being made, start to finish')
    await userEvent.click(within(making).getByRole('button', { name: 'Create draft' }))

    await waitFor(() => expect(page.router.state.location.pathname).toBe('/studio'))
    const brief = (await screen.findByLabelText(
      'What do you want to create?',
    )) as HTMLTextAreaElement
    expect(brief.value).toMatch(/^Show a toy being made, start to finish\./)
    expect(brief.value).toContain(
      'Caption to start from: “Watch one ball of yarn become a bunny. Made by hand, just for you.”',
    )
    expect(brief.value).toContain(
      'Words on the picture: “Yarn to bunny!”, in a handwritten marker font, slightly tilted, with a squiggly underline.',
    )
    expect(brief.value).toContain(
      'Add: a hand-drawn arrow pointing at the product; small hand-drawn sparkles.',
    )
    expect(brief.value).toContain('Colours: our brand colours (#7657e8).')
  })

  it('a brand in the ranked numbers opens its own tab', async () => {
    await analyseTwo()
    const ranked = screen.getByRole('list', { name: 'Ranked by followers' })
    await userEvent.click(
      within(ranked).getByRole('link', { name: 'Compare Yarn Friends with you' }),
    )
    const tab = await screen.findByRole('tab', { name: 'Yarn Friends vs you' })
    expect(tab).toHaveAttribute('aria-selected', 'true')
  })

  it('an older reading of the pair updates right there for a lively read', async () => {
    const page = await analyseTwo()
    // As if read before the lively read came in.
    const a = Object.values(db.competitorAnalyses)[0]!
    a.competitors[0]!.vs_you = { ...a.competitors[0]!.vs_you!, why_it_works: '', fun_ideas: [] }
    page.unmount()
    renderRoute('/competitors/compare')
    const pair = await screen.findByRole('region', { name: 'Your post vs theirs' })
    expect(within(pair).getByText('See what makes their picture work')).toBeInTheDocument()
    expect(within(pair).getByRole('region', { name: 'What they did' })).toHaveTextContent(
      'A child hugs a soft crochet bunny on a sofa.',
    )
    await userEvent.click(within(pair).getByRole('button', { name: 'Update the analysis' }))
    expect(await within(pair).findByText(/^It feels like a hug you can see/)).toBeInTheDocument()
    expect(within(pair).queryByText('See what makes their picture work')).not.toBeInTheDocument()
  })

  it('never names a best kind for you from posts nobody has reacted to', async () => {
    const page = await analyseTwo()
    // Like a new account: no followers, and no likes or comments on any post yet.
    const a = Object.values(db.competitorAnalyses)[0]!
    const s = a.own.stats
    a.own.stats = {
      ...s,
      followers: 0,
      engagement_rate: null,
      formats: {
        photo: { count: 4, share: 0.67, relative: 1 },
        carousel: { count: 2, share: 0.33, relative: 1 },
      },
      best_format: 'carousel',
      posts: 6,
      top: s.top.map((p) => ({ ...p, likes: 0, comments: 0, relative: 1 })),
      recent: s.recent.map((p) => ({ ...p, likes: 0, comments: 0, relative: 1 })),
    }
    page.unmount()
    renderRoute('/competitors/compare')
    // Still a read of your posts: what you post and how often, never "too early to tell".
    const key = await screen.findByRole('region', { name: 'Key takeaway' })
    expect(
      within(key).getByText('Reels do best for Knotty Tales; you post mostly photos.'),
    ).toBeInTheDocument()
    expect(within(key).getByText('Make your first reel, your own way.')).toBeInTheDocument()
    expect(key).toHaveTextContent(
      'Why this matters: Their reels get almost 2× the likes and comments of their average post.',
    )
    expect(key).not.toHaveTextContent(/too early|proven/i)
    const pair = screen.getByRole('region', { name: 'Your post vs theirs' })
    expect(within(pair).queryByRole('region', { name: 'What works for your brand' })).toBeNull()
    expect(within(pair).queryByRole('region', { name: 'Your posts so far' })).toBeNull()
    // Unavailable, not zero, and not compared.
    expect(within(pair).getByRole('article', { name: 'Your post' })).toHaveTextContent(
      'Fans who reactNot available',
    )
    expect(within(pair).getByText(/^How they did:/).parentElement).toHaveTextContent(
      'How they did: Not compared: for your post, no followers yet, so there’s nothing to count from.',
    )
    const numbers = screen.getByRole('region', { name: 'All the numbers' })
    const mine = within(numbers).getByRole('list', { name: 'Kinds of post for you' })
    expect(mine).not.toHaveTextContent(/likes and comments/)
    expect(mine).toHaveTextContent('Photos')
  })

  it('says what to do when nothing is followed yet', async () => {
    db.integrations.instagram = { available: true, account: CONNECTED }
    signInAsDemo()
    renderRoute('/competitors/compare')
    expect(await screen.findByText('Nothing to compare yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to Competitors' })).toHaveAttribute(
      'href',
      '/competitors',
    )
  })
})
