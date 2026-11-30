import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { postText } from '@/lib/postText'
import { db } from '@/mocks/db'
import { renderRoute, signInAsDemo } from '@/test/utils'

describe('Content Library', () => {
  let writeText: ReturnType<typeof vi.fn>

  beforeEach(() => {
    signInAsDemo()
    writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  })
  afterEach(() => vi.restoreAllMocks())

  it('lists every post and filters by status tab', async () => {
    renderRoute('/content')
    const list = await screen.findByRole('list', { name: 'Posts' })
    expect(within(list).getByText('Client spotlight')).toBeInTheDocument()
    expect(within(list).getByText('Our creative process explained')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('tab', { name: /Ready to post/ }))
    const ready = screen.getByRole('list', { name: 'Posts' })
    expect(within(ready).getByText('Client spotlight')).toBeInTheDocument() // approved
    expect(within(ready).queryByText('Our creative process explained')).not.toBeInTheDocument() // draft

    await userEvent.click(screen.getByRole('tab', { name: /In review/ }))
    expect(screen.getByRole('list', { name: 'Posts' })).toHaveTextContent(
      '3 tips for better product photos',
    )
  })

  it('filters by platform', async () => {
    renderRoute('/content')
    await screen.findByRole('list', { name: 'Posts' })
    await userEvent.selectOptions(screen.getByLabelText('Platform'), 'linkedin')
    const list = screen.getByRole('list', { name: 'Posts' })
    expect(within(list).queryByText('Studio story')).not.toBeInTheDocument() // instagram
    expect(within(list).getByText('Weekly idea')).toBeInTheDocument()
  })

  it('copies a post as ready-to-paste text', async () => {
    renderRoute('/content')
    const list = await screen.findByRole('list', { name: 'Posts' })
    const row = within(list).getByText('Client spotlight').closest('li')!
    await userEvent.click(within(row).getByRole('button', { name: 'Copy post' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce())
    const text = writeText.mock.calls[0]![0] as string
    expect(text.startsWith('Client spotlight')).toBe(true)
    expect(text).toContain('#CreativeTips #BrandBuilding')
  })

  it('schedules an approved post from the editor', async () => {
    const c11 = db.content.find((c) => c.id === 'c11')!
    c11.campaign_id = null // no campaign date limits for this check
    renderRoute('/content')
    const list = await screen.findByRole('list', { name: 'Posts' })
    const row = within(list).getByText('Client spotlight').closest('li')!
    await userEvent.click(within(row).getByRole('button', { name: 'Open' }))
    const panel = await screen.findByRole('region', { name: 'Schedule' })
    const date = within(panel).getByLabelText('Date')
    await userEvent.clear(date)
    await userEvent.type(date, '2030-01-15')
    await userEvent.click(within(panel).getByRole('button', { name: 'Schedule post' }))
    await waitFor(() => expect(c11.status).toBe('scheduled'))
    expect(c11.scheduled_at!.startsWith('2030-01-15')).toBe(true)
    // Regression: the editor kept working after the calendar update (no crash).
    expect(await screen.findByRole('tab', { name: /Versions/ })).toBeInTheDocument()
  })

  it('opens a post in the editor drawer', async () => {
    renderRoute('/content')
    const list = await screen.findByRole('list', { name: 'Posts' })
    const row = within(list).getByText('Client spotlight').closest('li')!
    await userEvent.click(within(row).getByRole('button', { name: 'Open' }))
    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getByRole('button', { name: 'Copy post' })).toBeInTheDocument()
  })
})

describe('postText', () => {
  const base = {
    hook: 'Hook line',
    body: 'Body text.',
    cta: 'Shop now.',
    hashtags: ['#A', '#B'],
    visual_brief: 'x',
    alt_text: null,
    slides: null,
  }

  it('joins caption parts with blank lines', () => {
    expect(postText(base, 'social_caption')).toBe('Hook line\n\nBody text.\n\nShop now.\n\n#A #B')
  })

  it('appends carousel slides after the caption', () => {
    const text = postText(
      { ...base, slides: [{ heading: 'Tip 1', text: 'Trim the wick', visual_note: 'close-up' }] },
      'carousel_outline',
    )
    expect(text).toContain('Carousel slides')
    expect(text).toContain('Slide 1: Tip 1\nTrim the wick\n(Visual: close-up)')
  })
})
